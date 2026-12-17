import { rules, facilityById, type Region } from './catalog';
import { extraction, facilityLimit, missingFacilityTech, researchSet, type Fertilizer, type Plot, type Profile } from './systems';
import solver, { type Model } from 'javascript-lp-solver';

export function plotPlan(plot: Plot, product: string, units: number, hours: number, available: number, boost?: Fertilizer, xiranite = false) {
  const harvest = xiranite && plot.mutation.length ? plot.mutation : plot.normal;
  const baseYield = harvest.find(([item])=>item===product)?.[1] ?? 0;
  const automaticCycles = Math.floor(hours * 3600 / (plot.seconds+rules.harvest));
  const firstCycle = Math.max(0,plot.seconds - (boost?.seconds ?? 0)) + rules.harvest;
  // Only the first harvest receives the selected manual application.
  const assistedCycles = hours * 3600 < firstCycle ? 0 : 1 + Math.floor((hours*3600-firstCycle)/(plot.seconds+rules.harvest));
  const cycles = boost ? assistedCycles : automaticCycles;
  const yieldPerPlot = cycles * baseYield + (baseYield && cycles > 0 ? boost?.bonus ?? 0 : 0);
  const required = units<=0?0:yieldPerPlot > 0 ? Math.ceil(units / yieldPerPlot) : Infinity;
  const placed = Math.min(required, available);
  return { required, placed, cycles, yieldPerPlot, output: placed*yieldPerPlot,
    sprinklers: Math.ceil(placed / (xiranite && plot.mutation.length ? 3 : 4)),
    shortfall: Math.max(0,units-placed*yieldPerPlot) };
}

export function rigOptions(item: string, region: Region, measured: number | null, target: number, slots: number, profile: Profile) {
  const unlocked = researchSet(profile);
  return extraction.filter(source=>source.item===item).map(source=>{
    const facility = facilityById.get(source.machine);
    const disabled = !facility || (facility.region && facility.region!==region)
      || (source.kind==='Gas' && region!=='Wuling') || (item==='item_copper_ore' && region!=='Wuling')
      || missingFacilityTech(source.machine,unlocked).length>0;
    const nominal = 60 * source.batch / source.seconds;
    const each = measured ?? nominal;
    const need = Math.ceil(target / each);
    const count = disabled ? 0 : Math.min(need,slots,facilityLimit(source.machine,region,unlocked) ?? Infinity);
    const perMinute = each*count;
    const power = (facility?.power ?? 0)*count;
    const consumePerMinute = source.consume.map(([id, n]) => [id, count * n * 60 / source.seconds] as [string, number]);
    return { ...source, disabled: !!disabled, nominal, each, need, count, perMinute, power, consumePerMinute };
  }).sort((a,b)=>Math.min(target,b.perMinute)-Math.min(target,a.perMinute) || a.power-b.power || a.count-b.count);
}

export function arrayPasses(chance: number, confidence: number) {
  if (chance <= 0) return Infinity;
  if (chance >= 1) return 1;
  return Math.ceil(Math.log(1-confidence) / Math.log(1-chance));
}

export function arrayOutput(chance: number, attempts: number, supply: number, sharedLane: boolean) {
  const success = 1-Math.pow(1-chance,attempts);
  const attemptsPerUnit = chance>0 ? success/chance : attempts;
  const freshFeed = sharedLane ? Math.min(supply,rules.belt/attemptsPerUnit) : supply;
  return { freshFeed, output: freshFeed*success };
}

export function allocatePlots(options: Plot[], goals: [string,number][], hours: number, slots: number, gas: boolean) {
  const model: Model = {
    optimize:'cost', opType:'min', constraints:{ total:{max:slots}, irrigated:{max:0}, refined:{max:0} },
    variables:{
      ordinarySprinklers:{irrigated:-4,cost:.05},
      refinedSprinklers:{refined:-3,cost:.05},
    },
    ints:{ordinarySprinklers:1,refinedSprinklers:1}, timeout:350,
  };
  const targets = new Map<string,number>();
  for (const [item,count] of goals) targets.set(item,(targets.get(item)??0)+count);
  for (const [item,count] of targets) {
    model.constraints['crop_'+item] = { min: count };
    model.variables['short_'+item] = { ['crop_'+item]:1,cost:10000 };
  }
  const kinds = options.flatMap(plot => {
    const regular = { plot, name:plot.id, gas:false, crop:plot.normal };
    return gas && plot.mutation.length ? [regular,{plot,name:plot.id+'_refined',gas:true,crop:plot.mutation}] : [regular];
  }).map(kind=>({...kind,cycles:Math.floor(hours*3600/(kind.plot.seconds+rules.harvest))}))
    .filter(kind=>kind.cycles>0 && kind.crop.some(([name])=>targets.has(name)));
  for (const kind of kinds) {
    const field = 'p_'+kind.name;
    model.ints![field]=1;
    model.variables[field] = { total:1,[kind.gas?'refined':'irrigated']:1,cost:1 };
    for (const [item,count] of kind.crop) {
      if (targets.has(item)) model.variables[field]['crop_'+item] = count*kind.cycles;
    }
  }
  const start = Date.now();
  const result = solver.Solve(model);
  if (!result.feasible || !result.isIntegral) return null;
  return {
    plots:kinds.map(kind=>({...kind,count:Math.round(result['p_'+kind.name]??0)})).filter(kind=>kind.count>0),
    shortfall:[...targets].map(([item])=>({item,quantity:result['short_'+item]??0})).filter(row=>row.quantity>0.0001),
    sprinklers:Math.round((result.ordinarySprinklers??0)+(result.refinedSprinklers??0)),
    stopped:Date.now()-start>=(model.timeout??Infinity),
  };
}
