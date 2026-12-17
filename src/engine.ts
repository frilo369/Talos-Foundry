import solver, { type Model } from 'javascript-lp-solver';
import { isPipe, canBuild, facilityById, isArrayRecord, itemName, recipes, recommendedZoneFor, transportCapacity,
  zoneList, zoneMeetsNeeds, zoneSpec, zoneUtilities, type Flow, type Recipe, type Region, type ZoneNeeds, type ZoneSpec } from './catalog';
import { arrays, defaultProfile, extraction, facilityLimit, missingFacilityTech, missingRecipeTech, recipeMeta, researchSet, techName, type Profile } from './systems';

export type Goal = { item: string; amount: number };
export type Options = {
  goals: Goal[]; region: Region; priority: 'power' | 'machines' | 'materials' | 'space';
  limits: Record<string, number>; supply: string[]; exclusions: string[]; includeEvents: boolean;
  profile?: Profile; wholeMachines?: boolean; excludedRecipes?: string[]; zone?: string;
};
export type Stage = { recipe: Recipe; machines: number; load: number; cycles: number; power: number };
export type PlanHints = {
  needsWuling?: boolean;
  needsEvents?: boolean;
  needsWater?: boolean;
  needsGasVents?: boolean;
  needsAcidPools?: boolean;
  needsCatalyticEnv?: boolean;
  suggestedZone?: string;
  missingArrayItems: string[];
  missingByproductItems: string[];
  missingTechIds: string[];
};
export type Plan = {
  stages: Stage[]; feed: Flow[]; surplus: Flow[]; missing: Flow[];
  power: number; machines: number; area: number; notes: string[];
  hints: PlanHints;
};

const positive = (value: number) => value > 0.00001;
const groupInputs = (list: Flow[]) => new Set(list.map(([id]) => id));
const extractionItems = new Set(extraction.map(source => source.item));
const allProduced = groupInputs(recipes.flatMap(recipe => recipe.outputs));
const implicitFeed = (id: string) => !allProduced.has(id) && !extractionItems.has(id);
const sum = (acc: Map<string, number>, list: Flow[], factor: number) => {
  for (const [id, count] of list) acc.set(id, (acc.get(id) ?? 0) + count * factor);
};

export function deliveredTargets(goals: Goal[], plan: Plan): Flow[] {
  const totals = new Map<string, number>();
  sum(totals, goals.map(goal => [goal.item, goal.amount]), 1);
  sum(totals, plan.missing, -1);
  return [...totals].map(([id, n]) => [id, Math.max(0, n)]);
}

function buildOrder(stages: Stage[], feed: Flow[], notes: string[]) {
  const remaining = new Set(stages);
  const available = groupInputs(feed);
  const order: Stage[] = [];
  function put(stage: Stage) {
    remaining.delete(stage);
    order.push(stage);
    for (const [id] of stage.recipe.outputs) available.add(id);
  }
  while (remaining.size) {
    const ready = [...remaining].filter(stage=>stage.recipe.inputs.every(([id])=>available.has(id)));
    if (ready.length) {
      ready.forEach(put);
      continue;
    }
    // Start the feedback group whose prerequisites are inside the group.
    // This keeps downstream consumers after a seed loop rather than ahead of it.
    const dependencies = new Map([...remaining].map(stage=>[stage,
      [...remaining].filter(other=>stage.recipe.inputs.some(([id])=>!available.has(id) && other.recipe.outputs.some(([out])=>out===id)))]));
    const reachable = (stage: Stage) => {
      const visited = new Set([stage]);
      for (const current of visited) for (const next of dependencies.get(current) ?? []) visited.add(next);
      return visited;
    };
    const group = [...remaining].map(stage=>reachable(stage))
      .sort((a,b)=>a.size-b.size)[0];
    const inputs = new Set([...group].flatMap(stage => stage.recipe.inputs.map(([id]) => id))
      .filter(id => !available.has(id)));
    if (inputs.size) notes.push('Prime this feedback loop with starter stock before starting downstream machines: ' + [...inputs].map(itemName).join(', ') + '.');
    group.forEach(put);
  }
  return order;
}

export function cyclesPerFacility(recipe: Recipe) {
  const machine = facilityById.get(recipe.machine)!;
  const maximum = 60 / recipe.seconds;
  function fits(cycles: number) {
    return ([[recipe.inputs, false], [recipe.outputs, true]] as const).every(([flows,out]) =>
      [false,true].every(pipe => {
        const relevant = flows.filter(([id]) => isPipe(id) === pipe);
        const ports = machine.ports.filter(port => port.out === out && port.pipe === pipe).length;
        // Older mode footprints may omit virtual or fluid ports. Keep the recipe
        // available and surface the discrepancy in the plan rather than zeroing it.
        if (ports < relevant.length) return true;
        return relevant.reduce((lanes,[id,count]) => lanes + Math.ceil(count*cycles/transportCapacity(id)-1e-9),0) <= ports;
      }));
  }
  if (fits(maximum)) return maximum;
  let lower = 0, upper = maximum;
  for (let i=0;i<40;i++) {
    const midpoint = (lower+upper)/2;
    if (fits(midpoint)) lower = midpoint; else upper = midpoint;
  }
  return lower;
}

function productionModel(options: Options, activeZone = zoneSpec(options.zone, options.region)) {
  const profile = options.profile ?? defaultProfile;
  const unlocked = researchSet(profile);
  const integral = options.priority === 'space' || options.wholeMachines || profile.power !== null || profile.tiles !== null;
  const excludedRecipes = new Set(options.excludedRecipes);
  const region = activeZone.region;
  const regionalRecipes = recipes.filter(recipe => {
    const machine = facilityById.get(recipe.machine);
    return machine && canBuild(machine, region) && recipe.outputs.length && recipe.seconds > 0 && !isArrayRecord(recipe)
      && (!recipe.event || options.includeEvents) && !options.exclusions.includes(machine.id) && !excludedRecipes.has(recipe.id);
  });
  const availableRecipes = regionalRecipes.filter(recipe => recipe.env <= 0 || activeZone.catalyticEnv);
  const pool = availableRecipes.filter(recipe => !missingRecipeTech(recipe,unlocked).length);
  const canExtract = (id: string) => {
    const machine = facilityById.get(id);
    return machine && canBuild(machine, region) && (!profile.tracked || !missingFacilityTech(id, unlocked).length);
  };
  const directlySourced = new Set(extraction.filter(source => source.kind === 'Mineral'
    && (source.item !== 'item_copper_ore' || region === 'Wuling') && canExtract(source.machine)).map(source => source.item));
  for (const { item, machine, need } of zoneUtilities) {
    if (zoneMeetsNeeds(activeZone, { [need]: true })
      && (canExtract(machine) || (need === 'water' && canExtract('pump_2')))) directlySourced.add(item);
  }
  const external = new Set([...options.supply, ...Object.keys(options.limits)]);
  const active = new Map<string, Recipe>();
  const targets = new Map<string, number>();
  sum(targets, options.goals.map(goal => [goal.item, goal.amount]), 1);
  const needed = new Set(targets.keys());
  const products = new Map<string, Recipe[]>();
  for (const recipe of pool) {
    for (const [id] of recipe.outputs) {
      const matches = products.get(id) ?? [];
      matches.push(recipe);
      products.set(id, matches);
    }
  }
  for (const item of needed) {
    for (const recipe of products.get(item) ?? []) {
      if (active.has(recipe.id)) continue;
      active.set(recipe.id, recipe);
      for (const [input] of recipe.inputs) needed.add(input);
    }
  }
  const model: Model = { optimize: 'cost', opType: 'min', constraints: {}, variables: {} };
  if (integral) {
    model.ints = {};
    model.timeout = 750;
  }
  if (profile.power !== null) model.constraints.gridPower = { max: profile.power };
  if (profile.tiles !== null) model.constraints.floorTiles = { max: profile.tiles };
  for (const id of needed) {
    model.constraints[id] = { min: targets.get(id) ?? 0 };
    if (options.limits[id] !== undefined || (!profile.cappedInputs && (external.has(id) || implicitFeed(id) || directlySourced.has(id)))) {
      const key = 'limit_' + id;
      if (options.limits[id] !== undefined) model.constraints[key] = { max: options.limits[id] };
      model.variables['feed_' + id] = { cost: options.priority === 'materials' ? 10 : options.priority==='space' ? 0.000001 : 0.2, [id]: 1, [key]: 1 };
    }
    if (targets.has(id)) model.variables['short_' + id] = { cost: 1e6, [id]: 1 };
  }
  const perMachine = new Map<string,number>();
  for (const recipe of active.values()) {
    const machine = facilityById.get(recipe.machine)!;
    const pace = integral ? cyclesPerFacility(recipe) : 60 / recipe.seconds;
    perMachine.set(recipe.id,pace);
    const unit = 1 / pace;
    const cost = options.priority === 'power' ? (machine.power + 0.5) * unit
      : options.priority === 'machines' ? unit : unit * 0.1;
    const levels = new Map<string, number>();
    sum(levels, recipe.inputs, -1);
    sum(levels, recipe.outputs, 1);
    model.variables['r_' + recipe.id] = { ...Object.fromEntries(levels), cost: cost + 0.0001 };
    const limit = facilityLimit(machine.id, region, unlocked);
    if (integral) {
      const count = 'n_' + recipe.id, capacity = 'cap_' + recipe.id, regional = 'facility_' + machine.id;
      model.ints![count] = 1;
      model.constraints[capacity] = { max: 0 };
      model.variables['r_' + recipe.id][capacity] = 1;
      const costPerMachine = options.priority === 'space' ? machine.width*machine.height : options.priority === 'power' ? machine.power + 0.01 : options.priority === 'machines' ? 1 : 0.01;
      model.variables[count] = { [capacity]: -pace, gridPower: machine.power, floorTiles: machine.width*machine.height,
        [regional]: 1, cost: costPerMachine };
      model.variables['r_' + recipe.id].cost = 0.000001;
      if (limit !== undefined) model.constraints[regional] = { max: limit };
    } else if (limit !== undefined && profile.tracked) {
      const regional = 'facility_' + machine.id;
      model.constraints[regional] = { max: limit };
      model.variables['r_' + recipe.id][regional] = unit;
    }
  }
  return { model, integral, active, activeZone, availableRecipes, regionalRecipes, directlySourced, external, needed, pool, perMachine, profile, targets, unlocked };
}

function zoneRecovery(options: Options, activeZone: ZoneSpec, missing: Flow[], regionalRecipes: Recipe[],
  unlocked: Set<string>, hints: PlanHints, notes: string[]) {
  const dependencies = new Set(missing.map(([id]) => id));
  const eligible = regionalRecipes.filter(recipe => !missingRecipeTech(recipe, unlocked).length);
  const needs: ZoneNeeds = {};
  for (const id of dependencies) {
    for (const recipe of eligible) {
      if (!recipe.outputs.some(([item]) => item === id)) continue;
      if (recipe.env > 0) needs.catalytic = true;
      for (const [input] of recipe.inputs) dependencies.add(input);
    }
  }
  for (const { item, need } of zoneUtilities) {
    if (dependencies.has(item) && options.limits[item] === undefined && !options.profile?.cappedInputs) needs[need] = true;
  }
  const capabilities = ['catalytic', 'gas', 'acid', 'water'] as const;
  for (const capability of capabilities) {
    if (zoneMeetsNeeds(activeZone, { [capability]: true })) delete needs[capability];
  }
  if (!Object.keys(needs).length) return;

  const baseline = missing.reduce((sum, [, amount]) => sum + amount, 0);
  const probes = new Map<string, number>();
  function shortfall(zone: ZoneSpec) {
    const key = [zone.waterAccess, zone.gasVents, zone.acidPools, zone.catalyticEnv].join('/');
    const previous = probes.get(key);
    if (previous !== undefined) return previous;
    const { model, integral, active, targets } = productionModel(options, zone);
    const result = solver.Solve(model);
    const amount = result.feasible && result.bounded !== false && (!integral || !active.size || result.isIntegral)
      ? [...targets.keys()].reduce((total, id) => {
        const deficit = result['short_' + id] ?? 0;
        return total + (positive(deficit) ? deficit : 0);
      }, 0)
      : Infinity;
    probes.set(key, amount);
    return amount;
  }
  const withNeeds = (): ZoneSpec => ({
    ...activeZone,
    waterAccess: needs.water ? 'direct' : activeZone.waterAccess,
    gasVents: !!needs.gas || activeZone.gasVents,
    acidPools: !!needs.acid || activeZone.acidPools,
    catalyticEnv: !!needs.catalytic || activeZone.catalyticEnv,
  });
  const best = shortfall(withNeeds());
  if (!positive(baseline - best)) return;
  // Keep only features required for this improvement. Prefer shoreline supply
  // when a water-based chain can meet the same target as a specialized route.
  for (const capability of capabilities) {
    if (!needs[capability]) continue;
    delete needs[capability];
    if (positive(shortfall(withNeeds()) - best)) needs[capability] = true;
  }

  if (needs.water) hints.needsWater = true;
  if (needs.gas) hints.needsGasVents = true;
  if (needs.acid) hints.needsAcidPools = true;
  if (needs.catalytic) hints.needsCatalyticEnv = true;
  const suggested = [recommendedZoneFor(needs), ...zoneList].find(zone => zone.region === 'Wuling'
    && zone.name !== activeZone.name && zoneMeetsNeeds(zone, needs) && positive(baseline - shortfall(zone)));
  if (suggested) hints.suggestedZone = suggested.name;
  const missingUtilities: string[] = [...new Set(zoneUtilities.filter(entry => needs[entry.need]).map(entry => entry.label))];
  if (needs.catalytic) missingUtilities.push('a catalytic environment');
  const supply = needs.water ? 'Pipe in Clean Water or supply Bottled Water.'
    : 'Supply the missing resource or a processed intermediate from another site.';
  notes.push(activeZone.name + ' lacks ' + missingUtilities.join(', ') + '. '
    + (suggested ? 'Try ' + suggested.name + '.' + (needs.water ? ' ' + supply : '') : supply));
}

export function planProduction(options: Options): Plan {
  const { model, integral, active, activeZone, availableRecipes, regionalRecipes, directlySourced, external, needed, pool, perMachine, profile, targets, unlocked } = productionModel(options);
  const started = Date.now();
  const result = solver.Solve(model);
  const searchLimited = !!integral && Date.now() - started >= (model.timeout ?? Infinity);
  if (!result.feasible || result.bounded === false) throw new Error('No stable production result. Check your inputs and try again.');
  if (integral && active.size && !result.isIntegral) throw new Error('The search timed out before finding a whole-machine plan. Try fewer targets or loosen the budgets.');

  const stages = Array.from(active.values(), recipe => {
    const cycles = result['r_' + recipe.id] ?? 0;
    const load = cycles / perMachine.get(recipe.id)!;
    const machines = integral ? Math.round(result['n_' + recipe.id] ?? 0) : Math.ceil(load - 0.00001);
    return { recipe, cycles, machines, load, power: machines * facilityById.get(recipe.machine)!.power };
  }).filter(stage => stage.machines > 0);
  const net = new Map<string, number>();
  const feed: Flow[] = [], missing: Flow[] = [];
  for (const id of needed) {
    const amount = result['feed_' + id] ?? 0;
    const deficit = result['short_' + id] ?? 0;
    if (positive(amount)) feed.push([id, amount]);
    if (positive(deficit)) missing.push([id, deficit]);
    net.set(id, amount + deficit - (targets.get(id) ?? 0));
  }
  for (const { recipe, cycles } of stages) {
    sum(net, recipe.inputs, -cycles);
    sum(net, recipe.outputs, cycles);
  }

  // Prefer steps whose ingredients are already available. Keep feedback loops
  // together and identify the seed stock they may need.
  const notes: string[] = [];
  const hints: PlanHints = { missingArrayItems: [], missingByproductItems: [], missingTechIds: [] };
  if (searchLimited) notes.push('Search limit reached. This is the best whole-machine solution found within the time limit.');
  if (missing.length && profile.tracked) {
    const missingTech = new Set<string>();
    const dependencies = new Set(missing.map(([id])=>id));
    for (const id of dependencies) {
      for (const recipe of availableRecipes) {
        if (!recipe.outputs.some(([item])=>item===id)) continue;
        for (const unresearched of missingRecipeTech(recipe,unlocked)) missingTech.add(unresearched);
        for (const [input] of recipe.inputs) dependencies.add(input);
      }
    }
    if (missingTech.size) {
      hints.missingTechIds = [...missingTech];
      notes.push('Research to check for blocked chains: ' + hints.missingTechIds.slice(0,12).map(techName).join(', ') + '.');
    }
  }
  if (missing.length) {
    const arrayOutputs = new Set(arrays.map(row=>row.output));
    const canMakeWithoutArrays = new Set<string>();
    for (const id of needed) {
      if (directlySourced.has(id) || external.has(id) || (implicitFeed(id) && !arrayOutputs.has(id))) {
        canMakeWithoutArrays.add(id);
      }
    }
    let changed = true;
    while (changed) {
      changed = false;
      for (const recipe of pool) {
        if (recipe.inputs.every(([id]) => canMakeWithoutArrays.has(id))) {
          for (const [id] of recipe.outputs) {
            if (!canMakeWithoutArrays.has(id)) {
              canMakeWithoutArrays.add(id);
              changed = true;
            }
          }
        }
      }
    }
    const missingDeps = new Set(missing.map(([id])=>id));
    const visitedDeps = new Set<string>();
    const arrayFeeds = new Set<string>();
    for (const id of missingDeps) {
      if (visitedDeps.has(id)) continue;
      visitedDeps.add(id);
      if (arrayOutputs.has(id) && !canMakeWithoutArrays.has(id) && (options.limits[id] ?? 0) === 0) {
        arrayFeeds.add(id);
        continue;
      }
      const matching = availableRecipes.filter(r => r.outputs.some(([out]) => out === id));
      for (const recipe of matching) {
        for (const [input] of recipe.inputs) {
          if (arrayOutputs.has(input) && !canMakeWithoutArrays.has(input) && (options.limits[input] ?? 0) === 0) {
            arrayFeeds.add(input);
          } else if (!canMakeWithoutArrays.has(input)) {
            missingDeps.add(input);
          }
        }
      }
    }
    if (arrayFeeds.size) {
      hints.missingArrayItems = [...arrayFeeds];
      notes.push('Check array access and supply for ' + hints.missingArrayItems.map(itemName).join(', ') +
        '. Enter a measured rate in Supply & unlock constraints or size it in Farm Planner.');
    }
    const chanceProduced = new Set(Object.values(recipeMeta).map(m => m.chanceOutput?.[0]).filter((id): id is string => !!id));
    if (chanceProduced.size) {
      const canMakeDet = new Set<string>();
      for (const id of needed) {
        if (directlySourced.has(id) || external.has(id) || (implicitFeed(id) && !chanceProduced.has(id))) {
          canMakeDet.add(id);
        }
      }
      let detChanged = true;
      while (detChanged) {
        detChanged = false;
        for (const r of pool) {
          if (r.inputs.every(([inp]) => canMakeDet.has(inp))) {
            for (const [out] of r.outputs) {
              if (!canMakeDet.has(out)) {
                canMakeDet.add(out);
                detChanged = true;
              }
            }
          }
        }
      }
      const chanceMissing = new Set<string>();
      const chanceClosure = new Set(missing.map(([id]) => id));
      for (const id of chanceClosure) {
        if (chanceProduced.has(id) && !canMakeDet.has(id) && (options.limits[id] ?? 0) === 0) chanceMissing.add(id);
        for (const r of availableRecipes) {
          if (!r.outputs.some(([out]) => out === id)) continue;
          for (const [input] of r.inputs) chanceClosure.add(input);
        }
      }
      if (chanceMissing.size) {
        hints.missingByproductItems = [...chanceMissing];
        notes.push('Chance byproduct ' + hints.missingByproductItems.map(itemName).join(', ')
          + ' has no deterministic machine formula; supply it via an external feed limit.');
      }
    }
    if (!options.includeEvents) {
      const allNonArray = recipes.filter(r=>!isArrayRecord(r) && r.outputs.length);
      const closure = new Set(missing.map(([id])=>id));
      let hasEventRecipe = false;
      for (const id of closure) {
        if (arrayOutputs.has(id)) continue;
        const matching = allNonArray.filter(r=>r.outputs.some(([out])=>out===id));
        const nonEvent = matching.filter(r=>!r.event);
        if (matching.length && !nonEvent.length) hasEventRecipe = true;
        for (const recipe of (nonEvent.length ? nonEvent : matching)) {
          for (const [input] of recipe.inputs) closure.add(input);
        }
      }
      if (hasEventRecipe) {
        hints.needsEvents = true;
        notes.push('This target uses an event formula. Enable "Include event formulas" in Supply & unlock constraints to plan it.');
      }
    }
    if (activeZone.region === 'Wuling') {
      zoneRecovery(options, activeZone, missing, regionalRecipes, unlocked, hints, notes);
    } else {
      const allRegional = recipes.filter(r=>!isArrayRecord(r) && r.outputs.length && (!r.event || options.includeEvents));
      const closure = new Set(missing.map(([id])=>id));
      let wulingRequired = false;
      for (const id of closure) {
        if (arrayOutputs.has(id) && !canMakeWithoutArrays.has(id) && (options.limits[id] ?? 0) === 0) wulingRequired = true;
        const isWulingSource = extraction.some(s=>s.item===id && (s.kind==='Gas' || s.kind==='Liquid' || s.item==='item_copper_ore'));
        const hasValleyRecipe = allRegional.some(r=>canBuild(facilityById.get(r.machine)!, 'Valley IV') && r.outputs.some(([out])=>out===id));
        if (isWulingSource && !hasValleyRecipe && (options.limits[id] ?? 0) === 0) wulingRequired = true;
        if (arrayOutputs.has(id)) continue;
        for (const recipe of allRegional) {
          if (!recipe.outputs.some(([out])=>out===id)) continue;
          if (facilityById.get(recipe.machine)?.region === 'Wuling') wulingRequired = true;
          for (const [input] of recipe.inputs) closure.add(input);
        }
      }
      if (wulingRequired) {
        hints.needsWuling = true;
        notes.push('This production chain requires Wuling facilities or resources (such as Clean Water, Cuprium, gas, or Wuling machines). Switch Build location to Wuling City.');
      }
    }
  }
  if (missing.length && (profile.power !== null || profile.tiles !== null || profile.cappedInputs)) {
    notes.push('Current power, facility tile and external supply limits may prevent higher output. Review the player profile and measured rates.');
  }
  const modes = new Set(stages.map(stage=>recipeMeta[stage.recipe.id]?.mode).filter(mode=>mode && mode!=='normal'));
  if (modes.size) notes.push('Non-standard machine modes in this plan: ' + [...modes].join(', ') + '.');
  const order = buildOrder(stages,feed,notes);
  if (stages.some(stage => stage.recipe.env)) notes.push('Some recipes require a specific gas environment. Check the formula before placing.');
  for (const stage of stages) {
    const machine = facilityById.get(stage.recipe.machine)!;
    for (const [flows, out] of [[stage.recipe.inputs, false], [stage.recipe.outputs, true]] as const) {
      for (const pipe of [false, true]) {
        const lanes = flows.filter(([id]) => isPipe(id) === pipe)
          .reduce((total, [id, count]) => total + Math.ceil(count * stage.cycles / stage.machines / transportCapacity(id) - 0.00001), 0);
        const sockets = machine.ports.filter(port => port.out === out && port.pipe === pipe).length;
        if (lanes > sockets) notes.push(machine.name + ' needs ' + lanes + ' ' + (pipe ? 'pipe' : 'belt') + ' ' + (out ? 'output' : 'input') +
          ' lanes per facility at this rate. The default footprint shows ' + sockets + '. Check its mode, add parallel facilities or split the flow.');
      }
    }
  }
  if (feed.some(([id]) => /_(ming|hui|heng)$/.test(id))) notes.push('Array-infused feed needs an upstream array, activation gas and belt passes. The board does not simulate infusion.');
  const surplus = [...net].filter(([, count]) => positive(count));
  const power = stages.reduce((total, stage) => total + stage.power, 0);
  const machines = stages.reduce((total, stage) => total + stage.machines, 0);
  const area = stages.reduce((total, stage) => {
    const facility = facilityById.get(stage.recipe.machine)!;
    return total + stage.machines * facility.width * facility.height;
  }, 0);
  return { stages: order, feed, missing, surplus, power, machines, area, notes, hints };
}

export function planUtilization(plan: Plan): { averageLoad: number; peakLoad: number; bottleneckStage?: Stage } {
  let totalLoad = 0, machineCount = 0;
  let peakLoad = 0;
  let bottleneckStage: Stage | undefined;
  for (const stage of plan.stages) {
    const utilization = stage.machines > 0 ? Math.min(1, Math.max(0, stage.load / stage.machines)) : 0;
    totalLoad += utilization * stage.machines;
    machineCount += stage.machines;
    if (!bottleneckStage || utilization > peakLoad) {
      peakLoad = utilization;
      bottleneckStage = stage;
    }
  }
  if (!bottleneckStage) return { averageLoad: 0, peakLoad: 0 };
  return { averageLoad: machineCount ? totalLoad / machineCount : 0, peakLoad, bottleneckStage };
}

export function scaleToFullCapacity(options: Options, currentPlan?: Plan): { scale: number; goals: Goal[]; plan: Plan } {
  const plan = currentPlan ?? planProduction(options);
  const original = { scale: 1, goals: options.goals, plan };
  if (!plan.stages.length || plan.missing.length > 0) return original;

  const maxFactor = Math.min(...plan.stages.filter(stage => stage.cycles > 0)
    .map(stage => cyclesPerFacility(stage.recipe) * stage.machines / stage.cycles),
    ...plan.feed.map(([id, n]) => (options.limits[id] ?? Infinity) / n),
    ...options.goals.map(goal => 100000 / goal.amount));
  if (!Number.isFinite(maxFactor) || maxFactor <= 1.005) return original;
  const scaleFlows = (flows: Flow[]) => flows.map(([id, n]): Flow => [id, n * maxFactor]);
  return {
    scale: maxFactor,
    goals: options.goals.map(goal => ({ ...goal, amount: goal.amount * maxFactor })),
    plan: { ...plan, feed: scaleFlows(plan.feed), surplus: scaleFlows(plan.surplus),
      stages: plan.stages.map(stage => ({ ...stage, cycles: stage.cycles * maxFactor, load: stage.load * maxFactor })) },
  };
}

export function maximizeProduction(options: Options): { scale: number; goals: Goal[]; plan: Plan } {
  const hasCap = Object.keys(options.limits).length > 0
    || (options.profile?.power !== null && options.profile?.power !== undefined)
    || (options.profile?.tiles !== null && options.profile?.tiles !== undefined)
    || options.profile?.cappedInputs === true;
  if (!hasCap) {
    throw new Error('Add at least one supply cap, power budget, or tile limit before solving for maximum output.');
  }
  if (!options.goals.length || options.goals.some(g => !g.item || !Number.isFinite(g.amount) || g.amount <= 0)) {
    throw new Error('Set a positive production target first.');
  }
  const { model, targets, integral } = productionModel(options);
  model.opType = 'max';
  model.optimize = 'targetScale';
  const largestGoal = Math.max(...targets.values());
  const targetMix: Record<string, number> = { targetScale: 1 };
  for (const [id, amount] of targets) {
    delete model.variables['short_' + id];
    model.constraints[id] = { min: 0 };
    targetMix[id] = -amount / largestGoal;
  }
  model.variables.deliverTargets = targetMix;
  const started = Date.now();
  const result = solver.Solve(model);
  if (result.bounded === false) throw new Error('These caps do not bound the selected targets. Limit an input this line uses or set a power or tile budget.');
  if (!result.feasible || (integral && model.ints && Object.keys(model.ints).length && !result.isIntegral)
    || (integral && Date.now() - started >= (model.timeout ?? Infinity))) {
    throw new Error('Could not confirm a maximum within the search limit. Try fewer targets or tighter budgets.');
  }
  const scale = (result.deliverTargets ?? 0) / largestGoal;
  if (scale <= 0) return { scale: 0, goals: options.goals, plan: planProduction(options) };
  const goals = options.goals.map(g => ({ ...g, amount: Number((g.amount * scale).toPrecision(12)) }));
  if (goals.some(g => g.amount > 100000)) throw new Error('Maximum exceeds the planner limit of 100,000 units/min. Enter a smaller target or tighten a cap.');
  const plan = planProduction({ ...options, goals });
  if (plan.missing.length) throw new Error('Could not confirm the maximum at these budgets. Check your measured input caps.');
  return { scale, goals, plan };
}
