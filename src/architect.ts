import { canonicalSite, fuels, itemName, rate, zoneList, type Flow, type Region, type ZoneSpec } from './catalog';
import { billForFacilities } from './crafting';
import { deliveredTargets, planProduction, type Goal, type Options, type Plan } from './engine';
import {
  createBoard, fitBoardBounds, masterAssemblyGuide, packPlan, powerModularLayout, routeBridges, splitBoardIntoModules,
  type Board, type ModularBlueprintPack, type ModuleCutOptions,
} from './layout';
import { defaultProfile, type Profile } from './systems';

export type ArchitectFocus = 'balanced' | 'profit' | 'gear';

export type ArchitectInput = {
  region: Region;
  unlockedZones: string[];
  focus?: ArchitectFocus;
  miningPowerHeadroom?: number;
  profile?: Profile;
  cutOptions?: ModuleCutOptions;
  packLayouts?: boolean;
  oreCaps?: Partial<Record<string, number>>;
  metastorageBoost?: boolean;
};

export type ZoneBlueprintPlan = {
  zone: ZoneSpec;
  role: string;
  pillar: 'power' | 'gear' | 'trade' | 'mixed';
  goals: Goal[];
  options: Options;
  plan: Plan;
  board?: Board;
  pack?: ModularBlueprintPack;
  pylonsAdded: number;
  uncoveredFacilities: number;
  skippedFacilities: number;
};

export type RegionalAutoPlan = {
  region: Region;
  focus: ArchitectFocus;
  unlockedZones: string[];
  zones: ZoneBlueprintPlan[];
  battery: {
    fuelId: string;
    powerPerBank: number;
    burnPerBank: number;
    factoryPower: number;
    miningHeadroom: number;
    totalPowerNeeded: number;
    banksNeeded: number;
    powerGenerated: number;
    powerSurplus: number;
    batteryProduced: number;
    batteryBurned: number;
    netBatterySurplus: number;
    selfPowered: boolean;
  };
  pillars: { batteries: Flow[]; gear: Flow[]; trade: Flow[] };
  regionalFeed: Flow[];
  metastorageTransfer?: Flow[];
  oreUsage: { item: string; used: number; cap: number; ratio: number }[];
  totalMachines: number;
  totalModules: number;
  notes: string[];
};

export const REGIONAL_ORE_CAPS: Record<Region, Record<string, number>> = {
  'Valley IV': { item_originium_ore: 560, item_iron_ore: 1080, item_quartz_sand: 240 },
  Wuling: { item_originium_ore: 360, item_iron_ore: 360, item_copper_ore: 540, item_quartz_sand: 240 },
};

const valleyBatteries = ['item_proc_battery_3', 'item_proc_battery_2', 'item_proc_battery_1'];
const valleyGear = ['item_equip_script_3', 'item_equip_script_2', 'item_equip_script_1'];
const buckCapsules = ['item_bottled_rec_hp_3', 'item_bottled_rec_hp_2', 'item_bottled_rec_hp_1'];
const cannedCitrome = ['item_bottled_food_3', 'item_bottled_food_2', 'item_bottled_food_1'];
const wulingBattery = 'item_proc_battery_4';
const densePowder = 'item_originium_enr_powder';
const metastorageCap = 60;
const epsilon = 1e-6;
const isBattery = (item: string) => item.startsWith('item_proc_battery_');
const isGear = (item: string) => item.startsWith('item_equip_script_');
const isTrade = (item: string) => /^item_bottled_(rec_hp|food)_/.test(item);

type ZoneProduction = Pick<ZoneBlueprintPlan, 'zone' | 'goals' | 'options' | 'plan'>;
type AssignGoal = (zone: ZoneSpec, tiers: string[], ...rates: number[]) => string | undefined;

function sumFlows(flows: Flow[]) {
  const totals = new Map<string, number>();
  for (const [item, amount] of flows) totals.set(item, (totals.get(item) ?? 0) + amount);
  return totals;
}

function valleyBatteryTarget(siteCount: number, focus: ArchitectFocus) {
  return (siteCount >= 3 && focus !== 'gear') || (siteCount === 2 && focus === 'profit') ? 12 : 6;
}

function allocateValley(zones: ZoneSpec[], hub: ZoneSpec, focus: ArchitectFocus, assign: AssignGoal) {
  const outposts = zones.filter(zone => zone !== hub);
  if (zones.length === 4 && focus === 'profit') {
    assign(hub, ['item_proc_battery_2'], 6);
    assign(hub, valleyGear, 3);
  } else {
    const gearTarget = zones.length === 3 && focus === 'gear' ? 12
      : zones.length === 1 && hub.kind === 'outpost' ? 3 : 6;
    assign(hub, valleyGear, gearTarget, 6, 3);
  }

  if (!outposts.length) {
    if (hub.kind === 'core') assign(hub, buckCapsules, 6, 3);
    return;
  }
  for (const [index, zone] of outposts.entries()) {
    const last = index === outposts.length - 1;
    if (zones.length === 4 && last && focus === 'gear') assign(zone, valleyGear, 6, 3);
    else assign(zone, last && index > 0 && focus !== 'profit' ? cannedCitrome : buckCapsules, 6, 3);
  }
}

function allocateWuling(zones: ZoneSpec[], focus: ArchitectFocus, assign: AssignGoal) {
  const core = zones.find(zone => zone.kind === 'core' && zone.waterAccess === 'direct');
  const canal = zones.find(zone => zone.kind === 'outpost' && zone.waterAccess === 'direct' && !zone.gasVents && !zone.acidPools);
  const dry = zones.find(zone => zone.waterAccess === 'none');
  const cloudseeder = zones.find(zone => zone.catalyticEnv);
  const dam = zones.find(zone => zone.gasVents && zone.acidPools);
  const cardiac = zones.find(zone => zone.waterAccess === 'direct' && zone.acidPools && !zone.gasVents);

  if (core) assign(core, ['item_equip_script_4', ...valleyGear], 6, 3);
  if (canal) {
    assign(canal, ['item_bottled_food_4', ...cannedCitrome], 6, 3);
    assign(canal, ['item_bottled_rec_hp_4', ...buckCapsules], 6, 3);
  }
  if (cardiac) assign(cardiac, ['item_bottled_rec_hp_5', 'item_bottled_rec_hp_4', ...buckCapsules], 6, 3);
  if (cloudseeder) {
    assign(cloudseeder, ['item_equip_script_4_3', 'item_equip_script_4', ...valleyGear], focus === 'profit' ? 3 : 6, 3);
  }
  if (dam) assign(dam, ['item_equip_script_4_1', 'item_equip_script_4_2', ...valleyGear], 6, 3);

  if (dry && !assign(dry, ['item_equip_script_3'], focus === 'gear' ? 6 : 3, 3)) {
    assign(dry, ['item_iron_enr', 'item_originium_enr_powder'], 30, 15);
  }
  if (core && !canal) assign(core, ['item_bottled_food_4', ...cannedCitrome], 6, 3);
  if (cloudseeder && focus === 'profit') assign(cloudseeder, ['item_xiranite_powder'], 15);
  if (dam && focus !== 'profit') {
    assign(dam, ['item_equip_script_4_2'], 3, 1.5);
    if (focus === 'gear') assign(dam, ['item_equip_script_4_1'], 12, 9);
  }
  if (cardiac && !assign(cardiac, ['item_copper_enr'], 15, 7.5)) {
    assign(cardiac, ['item_bottled_food_4'], 6, 3);
  }
}

function thermalBalance(zones: ZoneProduction[], fuel: typeof fuels[number], miningHeadroom: number): RegionalAutoPlan['battery'] {
  const factoryPower = zones.reduce((total, zone) => total + zone.plan.power, 0);
  const totalPowerNeeded = factoryPower + miningHeadroom;
  const banksNeeded = Math.ceil(totalPowerNeeded / fuel.power);
  const burnPerBank = 60 / fuel.seconds;
  const batteryBurned = banksNeeded * burnPerBank;
  const batteryProduced = sumFlows(zones.flatMap(({ goals, plan }) => [...deliveredTargets(goals, plan), ...plan.surplus]))
    .get(fuel.id) ?? 0;
  const powerGenerated = banksNeeded * fuel.power;
  const netBatterySurplus = batteryProduced - batteryBurned;
  return {
    fuelId: fuel.id, powerPerBank: fuel.power, burnPerBank, factoryPower, miningHeadroom, totalPowerNeeded,
    banksNeeded, powerGenerated, powerSurplus: powerGenerated - totalPowerNeeded, batteryProduced, batteryBurned,
    netBatterySurplus, selfPowered: netBatterySurplus >= -epsilon,
  };
}

export function autoArchitectRegion(input: ArchitectInput): RegionalAutoPlan {
  const { region, focus = 'balanced', profile = defaultProfile,
    cutOptions = { maxWidth: 35, maxHeight: 35, maxFacilities: 40 } } = input;
  const zones = zoneList.filter(zone => zone.region === region && input.unlockedZones.map(canonicalSite).includes(zone.name));
  if (!zones.length) throw new Error('Select at least one unlocked AIC area in this region.');
  const valley = region === 'Valley IV';
  const miningHeadroom = Math.max(0, input.miningPowerHeadroom ?? (valley ? 400 : 600));
  const hub = zones.find(zone => zone.kind === 'core') ?? zones.find(zone => zone.waterAccess === 'direct') ?? zones[0];
  const effectiveCaps = new Map(Object.entries(REGIONAL_ORE_CAPS[region]));
  for (const [ore, cap] of Object.entries(input.oreCaps ?? {})) {
    if (typeof cap === 'number' && Number.isFinite(cap)) effectiveCaps.set(ore, Math.max(0, cap));
  }
  const caps = [...effectiveCaps];
  const boost = !valley && !!input.metastorageBoost;

  const solved = new Map<string, ZoneProduction>();
  function solve(zone: ZoneSpec, goals: Goal[]): ZoneProduction {
    const key = JSON.stringify([zone.name, goals]);
    const previous = solved.get(key);
    if (previous) return previous;
    const usesMetastorage = boost && zone === hub;
    const options: Options = {
      region, zone: zone.name, goals, profile, priority: 'power', wholeMachines: true, includeEvents: false,
      limits: usesMetastorage ? { [densePowder]: metastorageCap } : {},
      supply: usesMetastorage ? [densePowder] : [], exclusions: [],
    };
    const result = { zone, goals, options, plan: planProduction(options) };
    solved.set(key, result);
    return result;
  }

  const emptyZones = zones.map(zone => solve(zone, []));
  let production = [...emptyZones];
  const assign: AssignGoal = (zone, tiers, ...rates) => {
    const index = zones.indexOf(zone);
    const current = production[index];
    const otherFeed = sumFlows(production.flatMap((site, i) => i === index ? [] : site.plan.feed));
    // Test each tier in the actual zone and profile. Keep only fully solved targets within the shared ore budget.
    for (const item of tiers) {
      const existing = current.goals.find(goal => goal.item === item);
      for (const amount of new Set(rates)) {
        if (existing && existing.amount >= amount) continue;
        const goals = existing ? current.goals.map(goal => goal === existing ? { item, amount } : goal)
          : [...current.goals, { item, amount }];
        const candidate = solve(zone, goals);
        if (candidate.plan.missing.length || candidate.plan.area > zone.gridWidth * zone.gridHeight) continue;
        const localFeed = new Map(candidate.plan.feed);
        if (caps.some(([ore, cap]) => (otherFeed.get(ore) ?? 0) + (localFeed.get(ore) ?? 0) > cap)) continue;
        production[index] = candidate;
        return item;
      }
    }
  };

  const fuelTiers = !valley && hub.waterAccess === 'direct' ? [wulingBattery, ...valleyBatteries] : valleyBatteries;
  const batteryTarget = valley ? valleyBatteryTarget(zones.length, focus)
    : boost && hub.kind === 'core' ? 12 : 6;
  const fuelId = assign(hub, fuelTiers, batteryTarget, 6, 3) ?? fuelTiers[0];
  const fuel = fuels.find(entry => entry.id === fuelId)!;
  const allocate = () => valley ? allocateValley(zones, hub, focus, assign) : allocateWuling(zones, focus, assign);
  allocate();
  if (fuelId === wulingBattery && focus !== 'gear') assign(hub, [fuelId], 12);

  let battery = thermalBalance(production, fuel, miningHeadroom);
  for (let iteration = 0; iteration < 3 && !battery.selfPowered; iteration++) {
    const required = Math.ceil(battery.batteryBurned / 3) * 3;
    if (!assign(hub, [fuelId], required)) {
      // Reserve fuel first when the existing secondary goals leave too little ore or room for it.
      const previous = production;
      production = [...emptyZones];
      if (!assign(hub, [fuelId], required)) {
        production = previous;
        break;
      }
      allocate();
    }
    battery = thermalBalance(production, fuel, miningHeadroom);
  }

  const plans = production.map((site): ZoneBlueprintPlan => {
    const { zone, goals, plan } = site;
    const pillars = new Set<ZoneBlueprintPlan['pillar']>(
      goals.map(({ item }) => isBattery(item) ? 'power' : isTrade(item) ? 'trade' : 'gear'),
    );
    const pillar = pillars.size === 1 ? [...pillars][0] : 'mixed';
    const role = zone === hub ? 'Regional power hub' : !goals.length ? 'Available for expansion'
      : pillar === 'trade' ? 'Stock Bill production' : pillar === 'gear' ? 'Components and processing' : 'Mixed production';
    const result: ZoneBlueprintPlan = { ...site, pillar, role, pylonsAdded: 0, uncoveredFacilities: 0, skippedFacilities: 0 };
    if (input.packLayouts === false) return result;
    const base = createBoard(region, zone.name);
    const grid = { ...base, width: zone.gridWidth, height: zone.gridHeight };
    const { board: placed, skipped } = packPlan(plan, grid, { reservePylonSpace: true });
    const fitted = fitBoardBounds(placed, 2);
    const compact = fitted.width <= zone.gridWidth && fitted.height <= zone.gridHeight ? fitted : fitBoardBounds(placed, 0);
    const { board, remaining } = powerModularLayout(compact);
    return {
      ...result, board, pack: splitBoardIntoModules(board, cutOptions),
      pylonsAdded: board.pieces.length - (plan.machines - skipped), uncoveredFacilities: remaining, skippedFacilities: skipped,
    };
  });

  const feed = sumFlows(production.flatMap(site => site.plan.feed));
  const metastorageTransfer: Flow[] = boost
    ? production[zones.indexOf(hub)].plan.feed.filter(([item]) => item === densePowder) : [];
  const outputs = sumFlows(production.flatMap(({ goals, plan }) => [...deliveredTargets(goals, plan), ...plan.surplus]));
  outputs.set(fuelId, battery.netBatterySurplus);
  const positiveOutputs = [...outputs].filter(([, amount]) => amount > epsilon);
  const oreUsage = caps.map(([item, cap]) => {
    const used = feed.get(item) ?? 0;
    return { item, used, cap, ratio: cap ? used / cap : 0 };
  });
  const notes = [
    `${battery.banksNeeded} Thermal Banks at ${rate(fuel.power)} W each burn ${rate(battery.batteryBurned)}/min ${itemName(fuelId)}.`,
  ];
  if (!battery.selfPowered) {
    notes.push(`The selected profile and regional budget leave a fuel deficit of ${rate(-battery.netBatterySurplus)}/min.`);
  }
  if (!valley) {
    if (boost) {
      const imported = metastorageTransfer[0]?.[1] ?? 0;
      notes.push(`${hub.name} draws ${rate(imported)}/min Dense Originium Powder from Valley IV via Metastorage (${metastorageCap}/min available).`);
    } else {
      notes.push('Dense Originium Powder from Valley IV via Metastorage can supplement Wuling production when local Originium is tight.');
    }
    if (zones.some(zone => zone.waterAccess === 'none')) {
      notes.push('Sky King Flats runs solid production without Clean Water. Canal sites handle the fluid chains.');
    }
  }
  for (const { zone, goals, skippedFacilities, uncoveredFacilities } of plans) {
    if (!goals.length) notes.push(`${zone.name} has room for a future line when research and supply allow.`);
    if (skippedFacilities) notes.push(`${zone.name} has ${skippedFacilities} production facilities still to place.`);
    if (uncoveredFacilities) notes.push(`${zone.name} has ${uncoveredFacilities} facilities still needing pylon coverage.`);
  }

  return {
    region, focus, unlockedZones: zones.map(zone => zone.name), zones: plans, battery,
    pillars: {
      batteries: positiveOutputs.filter(([item]) => isBattery(item)),
      gear: positiveOutputs.filter(([item]) => isGear(item)),
      trade: positiveOutputs.filter(([item]) => isTrade(item)),
    },
    regionalFeed: [...feed], oreUsage, notes,
    ...(boost && { metastorageTransfer }),
    totalMachines: plans.reduce((total, zone) => total + zone.plan.machines, 0),
    totalModules: plans.reduce((total, zone) => total + (zone.pack?.modules.length ?? 0), 0),
  };
}

export type RegionalConstructionBill = ReturnType<typeof billForFacilities> & {
  totalFacilities: number;
  totalPylons: number;
  beltBridges: number;
  pipeBridges: number;
};

export function regionalConstructionBill(autoPlan: RegionalAutoPlan): RegionalConstructionBill {
  const counts = new Map<string, number>();
  const add = (id: string, count: number) => counts.set(id, (counts.get(id) ?? 0) + count);
  let beltBridges = 0, pipeBridges = 0;
  for (const { board, plan } of autoPlan.zones) {
    if (board) {
      for (const piece of board.pieces) add(piece.facility, 1);
      for (const bridge of routeBridges(board)) {
        if (bridge.pipe) pipeBridges++;
        else beltBridges++;
      }
    } else {
      for (const { recipe, machines } of plan.stages) add(recipe.machine, machines);
    }
  }
  if (beltBridges) add('log_connector', beltBridges);
  return {
    ...billForFacilities(counts, autoPlan.region),
    totalFacilities: [...counts.values()].reduce((total, count) => total + count, 0),
    totalPylons: (counts.get('power_diffuser_1') ?? 0) + (counts.get('power_diffuser_2') ?? 0),
    beltBridges, pipeBridges,
  };
}

export function regionalMasterGuide(autoPlan: RegionalAutoPlan): string {
  const { region, focus, battery, pillars, oreUsage, zones, notes, metastorageTransfer } = autoPlan;
  const { totalFacilities, totalPylons, beltBridges, pipeBridges } = regionalConstructionBill(autoPlan);
  const fuel = itemName(battery.fuelId);
  const summary = (label: string, flows: Flow[]) => label + ' | '
    + (flows.map(([item, amount]) => rate(amount) + '/min ' + itemName(item)).join(', ') || 'None');
  return [
    'TALOS FOUNDRY — REGIONAL MASTER GUIDE',
    `${region} / ${focus} focus`,
    '', 'Regional Power & Thermal Bank Balance',
    `Factory draw ${rate(battery.factoryPower)} W + mining reserve ${rate(battery.miningHeadroom)} W = ${rate(battery.totalPowerNeeded)} W required.`,
    `${battery.banksNeeded} Thermal Banks × ${rate(battery.powerPerBank)} W = ${rate(battery.powerGenerated)} W, with ${rate(battery.powerSurplus)} W spare at full fueling.`,
    `${fuel} | ${rate(battery.batteryProduced)}/min produced, ${rate(battery.batteryBurned)}/min burned, ${rate(battery.netBatterySurplus)}/min net.`,
    battery.selfPowered ? 'Fuel production covers the regional draw.' : 'Additional fuel is required to cover the regional draw.',
    '', '3-Pillar Outputs',
    summary('Battery surplus', pillars.batteries), summary('Gear components', pillars.gear), summary('Trade consumables', pillars.trade),
    '', 'Regional Ore Budget',
    ...oreUsage.map(({ item, used, cap, ratio }) => `${itemName(item)} | ${rate(used)}/${rate(cap)} per min (${rate(ratio * 100)}%)`),
    ...(metastorageTransfer ? ['', summary('Metastorage Transfer from Valley IV', metastorageTransfer)] : []),
    '', 'Regional Construction Summary',
    `${totalFacilities} facilities total · ${totalPylons} pylons · ${beltBridges} × Belt Bridge · ${pipeBridges} × Pipe Bridge`,
    ...zones.flatMap(({ zone, role, goals, board, pack }) => [
      '', `${zone.name} — ${role}`, summary('Production targets', goals.map(({ item, amount }) => [item, amount])),
      ...(board && pack ? [`Layout grid ${board.width} × ${board.height} tiles`, masterAssemblyGuide(pack)]
        : [`AIC grid limit ${zone.gridWidth} × ${zone.gridHeight} tiles. No layout generated.`]),
    ]),
    '', 'Planning Notes', ...notes,
  ].join('\n');
}
