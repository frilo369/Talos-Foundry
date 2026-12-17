import { rate, transportCapacity, zoneList, zoneMeetsNeeds, zoneSpec, zoneUtilities, type Region, type ZoneSpec } from './catalog';
import { planProduction, type Goal, type Options, type Plan } from './engine';
import type { SavedLine } from './base';
import type { Profile } from './systems';

export type ZoneStrategy = {
  id: string;
  zone: string;
  region: Region;
  tier: 'Endgame' | 'Mid-game';
  title: string;
  role: string;
  whyThisZone: string;
  metastorageTip?: string;
  goals: Goal[];
};

export const zoneStrategies: ZoneStrategy[] = [
  {
    id: 'the-hub', zone: 'The Hub', region: 'Valley IV', tier: 'Endgame',
    title: 'Valley IV Core Power & Stock Bill Hub',
    role: 'Fuel Thermal Banks with HC Valley Batteries and fill endgame Stock Bills with Buck Capsule [A].',
    whyThisZone: 'The 70 × 70 Core AIC has room for both production chains and their shared processing stages.',
    metastorageTip: 'Export surplus Dense Originium Powder or Packed Origocrust to Wuling.',
    goals: [{ item: 'item_proc_battery_3', amount: 6 }, { item: 'item_bottled_rec_hp_3', amount: 6 }],
  },
  {
    id: 'originium-science-park', zone: 'Originium Science Park', region: 'Valley IV', tier: 'Endgame',
    title: 'Buck Capsule [A] Stock Bill Outpost',
    role: 'Produce Buck Capsule [A] for endgame Stock Bills.',
    whyThisZone: 'The capsule line fits the 40 × 40 Outpost AIC and leaves the Core AIC available for larger builds.',
    goals: [{ item: 'item_bottled_rec_hp_3', amount: 6 }],
  },
  {
    id: 'refugee-camp', zone: 'Refugee Camp', region: 'Valley IV', tier: 'Mid-game',
    title: 'Mid-Game Power & Capsules',
    role: 'Produce SC Valley Batteries for power and Buck Capsule [B] for Stock Bills.',
    whyThisZone: 'Both chains run on solid feeds and fit the 40 × 40 outpost.',
    goals: [{ item: 'item_proc_battery_2', amount: 6 }, { item: 'item_bottled_rec_hp_2', amount: 6 }],
  },
  {
    id: 'power-plateau', zone: 'Power Plateau', region: 'Valley IV', tier: 'Endgame',
    title: 'Metastorage Feedstock & Cryston',
    role: 'Make Dense Originium Powder for export and Cryston Components for equipment.',
    whyThisZone: 'Both targets share early Originium processing and run on solid feeds.',
    metastorageTip: 'Send Dense Originium Powder to Wuling through Metastorage.',
    goals: [{ item: 'item_originium_enr_powder', amount: 30 }, { item: 'item_equip_script_3', amount: 6 }],
  },
  {
    id: 'wuling-city', zone: 'Wuling City', region: 'Wuling', tier: 'Endgame',
    title: 'Wuling Core Power & Xiranite Engine',
    role: 'Make LC Wuling Batteries and reserve extra Xiranite for other production lines.',
    whyThisZone: 'Direct canal water feeds the Forge of the Sky, and the Core AIC has room for its upstream processing.',
    goals: [{ item: 'item_proc_battery_4', amount: 6 }, { item: 'item_xiranite_powder', amount: 15 }],
  },
  {
    id: 'sky-king-flats', zone: 'Sky King Flats', region: 'Wuling', tier: 'Endgame',
    title: 'Water-Free Solid Parts & Steel',
    role: 'Produce Cryston Components and Steel.',
    whyThisZone: 'Both chains run without water, leaving the canal sites available for fluid processing.',
    goals: [{ item: 'item_equip_script_3', amount: 6 }, { item: 'item_iron_enr', amount: 30 }],
  },
  {
    id: 'cardiac-remediation-station', zone: 'Cardiac Remediation Station', region: 'Wuling', tier: 'Endgame',
    title: 'Acid & Hetonite Chemical Outpost',
    role: 'Produce Hetonite and Yazhen Syringe [A].',
    whyThisZone: 'Direct water feeds both chains. Native acid pools also support acid-fed copper processing on site.',
    goals: [{ item: 'item_copper_enr', amount: 15 }, { item: 'item_bottled_rec_hp_5', amount: 6 }],
  },
  {
    id: 'xiranflow-cloudseeder-station', zone: 'Xiranflow Cloudseeder Station', region: 'Wuling', tier: 'Endgame',
    title: 'Catalytic Xiranite & Gas Outpost',
    role: 'Produce Xiranite and Hetonite Gas.',
    whyThisZone: 'Requires a gas feed and the correct environment around the Forge of the Sky.',
    goals: [{ item: 'item_xiranite_powder', amount: 30 }, { item: 'item_gas_copper_enr', amount: 15 }],
  },
  {
    id: 'old-dam', zone: 'Old Dam', region: 'Wuling', tier: 'Endgame',
    title: 'Dam Heavy Xiranite & Cuprium Hub',
    role: 'Produce Heavy Xiranite and Cuprium Components.',
    whyThisZone: 'Confirm water, gas and acid supply for these chains on your save.',
    goals: [{ item: 'item_xiranite_enr_powder', amount: 15 }, { item: 'item_equip_script_4_1', amount: 6 }],
  },
];

export function strategyForZone(zone: string): ZoneStrategy | undefined {
  return zoneStrategies.find(strategy => strategy.zone === zone);
}

export type ZoneRecommendation = {
  best: ZoneSpec;
  bestPlan: Plan;
  reason: string;
  savesResources?: string;
  currentCanBuild: boolean;
  betterThanCurrent: boolean;
};

function evaluateZone(options: Options, zone: ZoneSpec) {
  const sameRegion = zone.region === options.region;
  const plan = planProduction({
    ...options, region: zone.region, zone: zone.name,
    limits: sameRegion ? options.limits : {}, supply: sameRegion ? options.supply : [],
  });
  const fits = plan.area * 2.1 <= zone.gridWidth * zone.gridHeight;
  const flows = [...plan.feed, ...plan.stages.flatMap(({ recipe }) => [...recipe.inputs, ...recipe.outputs])];
  const catalytic = plan.stages.some(({ recipe }) => recipe.env > 0);
  const solidOnly = !catalytic && flows.every(([id]) => transportCapacity(id) === 30);
  const dryOutpost = fits && solidOnly && plan.stages.length > 0 && zone.kind === 'outpost' && zone.waterAccess === 'none';
  const feed = plan.feed.reduce((total, [, amount]) => total + amount, 0);
  const shortfall = plan.missing.reduce((total, [, amount]) => total + amount, 0);
  const localUtilities = zoneUtilities.filter(({ item, need }) =>
    plan.feed.some(([id]) => id === item) && zoneMeetsNeeds(zone, { [need]: true }));
  // Acid co-products make a native acid source useful when switching copper formulas.
  const acidChain = flows.some(([id]) => id === 'item_liquid_acid');
  return { zone, plan, fits, dryOutpost, sameRegion, feed, shortfall, localUtilities, catalytic, acidChain };
}

type ZoneEvaluation = ReturnType<typeof evaluateZone>;

function compareZones(a: ZoneEvaluation, b: ZoneEvaluation, current: ZoneSpec) {
  return a.plan.missing.length - b.plan.missing.length
    || a.shortfall - b.shortfall
    || Number(b.fits) - Number(a.fits)
    || a.plan.power - b.plan.power
    || a.plan.machines - b.plan.machines
    || a.feed - b.feed
    || Number(b.sameRegion) - Number(a.sameRegion)
    || Number(b.dryOutpost) - Number(a.dryOutpost)
    || Number(b.acidChain && b.zone.acidPools) - Number(a.acidChain && a.zone.acidPools)
    || Number(b.zone.name === current.name) - Number(a.zone.name === current.name);
}

export function recommendZoneForGoals(options: Options): ZoneRecommendation {
  const currentZone = zoneSpec(options.zone, options.region);
  const evaluations = zoneList.map(zone => evaluateZone(options, zone));
  const current = evaluations.find(({ zone }) => zone.name === currentZone.name)!;
  const best = evaluations.sort((a, b) => compareZones(a, b, currentZone))[0];
  const saves = [
    { before: current.plan.power, after: best.plan.power, label: 'power' },
    { before: current.plan.machines, after: best.plan.machines, label: 'facilities' },
    { before: current.feed, after: best.feed, label: 'external feed' },
  ].filter(({ before, after }) => before > 0 && after <= before * 0.9)
    .map(({ before, after, label }) => rate(100 * (before - after) / before) + '% less ' + label);
  const fewerShortfalls = best.plan.missing.length < current.plan.missing.length
    || (best.plan.missing.length === current.plan.missing.length && best.shortfall < current.shortfall);
  const resolvesOverflow = best.fits && !current.fits;
  const preservesCanals = best.dryOutpost && best.zone.region === 'Wuling'
    && currentZone.region === 'Wuling' && currentZone.waterAccess === 'direct' && !best.plan.missing.length;
  const betterThanCurrent = best.zone.name !== currentZone.name
    && (fewerShortfalls || resolvesOverflow || preservesCanals || saves.length > 0);
  const usesLocal = (need: string) => best.localUtilities.some(utility => utility.need === need);
  let reason = best.zone.name + ' meets the targets with the current constraints.';
  if (best.plan.missing.length) {
    reason = best.zone.name + ' gives the closest result with the current constraints. Some targets still have shortfalls.';
  } else if (preservesCanals) {
    reason = 'The water-free chain fits ' + best.zone.name + ', leaving canal space available at ' + currentZone.name + '.';
  } else if (resolvesOverflow) {
    reason = 'The factory fits the estimated grid at ' + best.zone.name + '. It exceeds the grid at ' + currentZone.name + '.';
  } else if (best.plan.stages.some(({ recipe }) => recipe.id === 'xiranite_oven_xiranite_powder_2')) {
    reason = 'The catalytic Forge of the Sky at ' + best.zone.name + ' uses one carbon input per Xiranite.';
  } else if (best.catalytic) {
    reason = 'The catalytic environment at ' + best.zone.name + ' unlocks more efficient recipes';
    reason += usesLocal('gas') ? ' and local vents supply the required gas.' : '.';
  } else if (usesLocal('acid')) {
    reason = 'Native acid pools at ' + best.zone.name + ' supply Precipitation Acid directly.';
  } else if (usesLocal('gas')) {
    reason = 'Local gas vents at ' + best.zone.name + ' feed the production chain directly.';
  } else if (best.acidChain && best.zone.acidPools) {
    reason = best.zone.name + ' fits the chemical chain and has direct water and native acid pools.';
  } else if (usesLocal('water')) {
    reason = 'Direct canal water at ' + best.zone.name + ' supplies the fluid chain on site.';
  } else if (best.dryOutpost) {
    reason = 'The water-free chain fits the outpost at ' + best.zone.name + '.';
  } else if (fewerShortfalls) {
    reason = best.zone.name + ' can deliver targets that are short at ' + currentZone.name + '.';
  } else if (saves.length) {
    reason = best.zone.name + ' meets the targets with ' + saves.join(', ') + '.';
  }
  if (best.zone.name !== currentZone.name && !betterThanCurrent) reason += ' Staying at ' + currentZone.name + ' gives a comparable result.';
  return {
    best: best.zone, bestPlan: best.plan, reason,
    savesResources: betterThanCurrent && saves.length ? saves.join(', ') : undefined,
    currentCanBuild: current.plan.missing.length === 0, betterThanCurrent,
  };
}

export function combineSiteLines(lines: SavedLine[], zone: string, profile?: Profile): {
  options: Options; plan: Plan; mergedCount: number; savedMachines: number; savedPower: number;
} {
  const active = lines.filter(line => line.active && line.zone === zone);
  const site = zoneSpec(zone);
  const totals = new Map<string, number>();
  const limits = new Map<string, number>();
  for (const { options } of active) {
    for (const { item, amount } of options.goals) totals.set(item, (totals.get(item) ?? 0) + amount);
    for (const [item, cap] of Object.entries(options.limits)) limits.set(item, Math.max(limits.get(item) ?? 0, cap));
  }
  const options: Options = {
    goals: [...totals].map(([item, amount]) => ({ item, amount })),
    region: site.region, zone: site.name, profile, wholeMachines: true,
    priority: active[0]?.options.priority ?? 'power',
    includeEvents: active.some(line => line.options.includeEvents),
    limits: Object.fromEntries(limits),
    supply: [...new Set(active.flatMap(line => line.options.supply))],
    exclusions: [...new Set(active.flatMap(line => line.options.exclusions))],
    excludedRecipes: [...new Set(active.flatMap(line => line.options.excludedRecipes ?? []))],
  };
  const plan = planProduction(options);
  return {
    options, plan, mergedCount: active.length,
    savedMachines: Math.max(0, active.reduce((total, line) => total + line.summary.machines, 0) - plan.machines),
    savedPower: Math.max(0, active.reduce((total, line) => total + line.summary.power, 0) - plan.power),
  };
}
