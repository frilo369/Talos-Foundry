import { canonicalSite, itemName, zoneList, type Flow, type Region } from './catalog';
import { deliveredTargets, type Options, type Plan } from './engine';
import { readBoard, type Board } from './layout';
import { readProfile, type Profile } from './systems';
import {readSiteBackup,type SiteBackup} from './siteBackup';

export type SavedLine = {
  id: string;
  name: string;
  zone: string;
  region: Region;
  active: boolean;
  options: Omit<Options, 'profile'>;
  summary: {
    machines: number;
    power: number;
    area: number;
    feed: Flow[];
    outputs: Flow[];
    stages: { machine: string; count: number }[];
  };
  updatedAt: number;
};

import {readPlayer,type Player} from './player';
export type WorkspaceBackup = {
  sites?:SiteBackup;
  player?:Player;
  app: 'talos-foundry';
  schema: 1;
  exportedAt: string;
  profile: Profile;
  planner?: { zone: string; options: Omit<Options, 'profile'> };
  board?: Board;
  saved: { id: string; name: string; board: Board; code?: string; server?: string; revision?:string }[];
  savedLines: SavedLine[];
  checklist: Record<string, boolean>;
  builtModules?: Record<string, boolean>;
  unlockedZones?: Partial<Record<Region, string[]>>;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function readStringList(value: unknown): string[] | undefined {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : undefined;
}

function readCheckmarks(raw: unknown): Record<string, boolean> | undefined {
  if (!isRecord(raw)) return;
  return Object.fromEntries(Object.entries(raw).filter((entry): entry is [string, true] => entry[1] === true));
}

function readUnlockedZones(raw: unknown): WorkspaceBackup['unlockedZones'] {
  if (!isRecord(raw)) return;
  const unlockedZones: NonNullable<WorkspaceBackup['unlockedZones']> = {};
  for (const region of ['Valley IV', 'Wuling'] as const) {
    const names = readStringList(raw[region]);
    if (!names) continue;
    const valid = new Set(zoneList.filter(zone => zone.region === region).map(zone => zone.name));
    unlockedZones[region] = [...new Set(names.map(canonicalSite).filter(name => valid.has(name)))];
  }
  return unlockedZones;
}

export function createSavedLine(name: string, zone: string, options: Options, plan: Plan): SavedLine {
  const { profile: _ignored, ...cleanOptions } = options;
  const outputsMap = new Map(deliveredTargets(options.goals, plan).filter(([, n]) => n > 0.00001));
  for (const [id, amount] of plan.surplus) {
    if (amount > 0.00001) outputsMap.set(id, (outputsMap.get(id) ?? 0) + amount);
  }
  const cleanName = name.trim() || options.goals.map(g => itemName(g.item)).join(' + ') || 'Production line';
  return {
    id: crypto.randomUUID(),
    name: cleanName.slice(0, 80),
    zone,
    region: options.region,
    active: true,
    options: cleanOptions,
    summary: {
      machines: plan.machines,
      power: plan.power,
      area: plan.area,
      feed: plan.feed,
      outputs: [...outputsMap],
      stages: plan.stages.map(s => ({ machine: s.recipe.machine, count: s.machines })),
    },
    updatedAt: Date.now(),
  };
}

export function readSavedLines(raw: unknown): SavedLine[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap(entry => {
    try {
      if (!entry || typeof entry !== 'object') return [];
      const row = entry as Partial<SavedLine>;
      if (typeof row.id !== 'string' || typeof row.name !== 'string' || typeof row.zone !== 'string') return [];
      if (row.region !== 'Valley IV' && row.region !== 'Wuling') return [];
      if (!row.options || !Array.isArray(row.options.goals) || !row.summary) return [];
      const validZone = zoneList.some(z => z.name === canonicalSite(row.zone!) && z.region===row.region) ? canonicalSite(row.zone) : (row.region === 'Wuling' ? 'Wuling City' : 'The Hub');
      const { excludedRecipes: rawExclusions, zone: optionZone, ...options } = row.options;
      const excludedRecipes = readStringList(rawExclusions);
      return [{
        id: row.id,
        name: row.name,
        zone: validZone,
        region: row.region,
        active: row.active !== false,
        options: { ...options, ...(excludedRecipes && { excludedRecipes }),
          ...(typeof optionZone === 'string' && optionZone.trim() && { zone: canonicalSite(optionZone) }) },
        summary: {
          machines: Number(row.summary.machines) || 0,
          power: Number(row.summary.power) || 0,
          area: Number(row.summary.area) || 0,
          feed: Array.isArray(row.summary.feed) ? row.summary.feed : [],
          outputs: Array.isArray(row.summary.outputs) ? row.summary.outputs : [],
          stages: Array.isArray(row.summary.stages) ? row.summary.stages : [],
        },
        updatedAt: Number(row.updatedAt) || Date.now(),
      }];
    } catch {
      return [];
    }
  });
}

function readBackupPlanner(raw: unknown): WorkspaceBackup['planner'] {
  if (!isRecord(raw) || typeof raw.zone !== 'string' || !raw.zone.trim() || !isRecord(raw.options)) return;
  const { region, priority, includeEvents } = raw.options;
  if ((region !== 'Valley IV' && region !== 'Wuling')
    || (priority !== 'power' && priority !== 'machines' && priority !== 'materials' && priority !== 'space')
    || typeof includeEvents !== 'boolean' || !Array.isArray(raw.options.goals)) return;

  const goals = raw.options.goals.flatMap((goal: unknown) => {
    if (!isRecord(goal) || typeof goal.item !== 'string' || !goal.item
      || typeof goal.amount !== 'number' || !Number.isFinite(goal.amount) || goal.amount <= 0) return [];
    return [{ item: goal.item, amount: goal.amount }];
  });
  if (!goals.length) return;
  const limits = isRecord(raw.options.limits) ? Object.fromEntries(Object.entries(raw.options.limits)
    .filter((entry): entry is [string, number] => typeof entry[1] === 'number' && Number.isFinite(entry[1]) && entry[1] >= 0)) : {};
  const options: Omit<Options, 'profile'> = {
    goals, region, priority, limits, includeEvents,
    supply: readStringList(raw.options.supply) ?? [],
    exclusions: readStringList(raw.options.exclusions) ?? [],
  };
  if (typeof raw.options.wholeMachines === 'boolean') options.wholeMachines = raw.options.wholeMachines;
  if (typeof raw.options.zone === 'string' && raw.options.zone.trim()) options.zone = canonicalSite(raw.options.zone);
  const excludedRecipes = readStringList(raw.options.excludedRecipes);
  if (excludedRecipes) options.excludedRecipes = excludedRecipes;
  return { zone: canonicalSite(raw.zone), options };
}

export function createWorkspaceBackup(data: Omit<WorkspaceBackup, 'app' | 'schema' | 'exportedAt'>): WorkspaceBackup {
  return readWorkspaceBackup({ ...data, app: 'talos-foundry', schema: 1, exportedAt: new Date().toISOString() });
}

export function readWorkspaceBackup(raw: unknown, strict=false): WorkspaceBackup {
  if (!isRecord(raw) || raw.app !== 'talos-foundry') throw new Error('This file is not a Talos Foundry workspace backup.');
  if (raw.schema !== 1) throw new Error('Unsupported Talos Foundry workspace backup schema.');
  if (typeof raw.exportedAt !== 'string') throw new Error('Invalid Talos Foundry workspace backup export timestamp.');

  const saved: WorkspaceBackup['saved'] = Array.isArray(raw.saved) ? raw.saved.flatMap((entry: unknown) => {
    if (!isRecord(entry) || typeof entry.id !== 'string' || typeof entry.name !== 'string') return [];
    try {
      const layout = { id: entry.id, name: entry.name, board: readBoard(entry.board,strict) };
      return [{ ...layout,
        ...(typeof entry.code === 'string' && { code: entry.code }),
        ...(typeof entry.revision==='string'&&{revision:entry.revision}),
        ...(typeof entry.server === 'string' && { server: entry.server }),
      }];
    } catch {
      return [];
    }
  }) : [];
  const checklist = readCheckmarks(raw.checklist) ?? {};
  const builtModules = readCheckmarks(raw.builtModules);
  const planner = readBackupPlanner(raw.planner);
  const board = raw.board === undefined ? undefined : readBoard(raw.board,strict);
  const savedLines=readSavedLines(raw.savedLines);
  if(strict){
    if(!Array.isArray(raw.saved)||raw.saved.length!==saved.length||new Set(saved.map(s=>s.id)).size!==saved.length)
      throw Error('Some layouts are invalid or duplicated. Restore cancelled to protect your library.');
    if(!Array.isArray(raw.savedLines)||raw.savedLines.length!==savedLines.length||
       savedLines.some(l=>!readBackupPlanner({zone:l.zone,options:l.options})||
        ![...l.summary.feed,...l.summary.outputs].every(r=>Array.isArray(r)&&typeof r[0]==='string'&&Number.isFinite(r[1])&&r[1]>=0)))
      throw Error('Invalid production line. Restore cancelled.');
    if(raw.planner!==undefined&&!planner)throw Error('Invalid production settings. Restore cancelled.');
  }
  const unlockedZones = readUnlockedZones(raw.unlockedZones);
  return {
    app: 'talos-foundry', schema: 1, ...(raw.player!==undefined&&{player:readPlayer(raw.player)}), exportedAt: raw.exportedAt, profile: readProfile(raw.profile),
    ...(planner && { planner }), ...(board && { board }), ...(unlockedZones && { unlockedZones }),
    saved, savedLines, checklist, ...(builtModules && { builtModules }),
    ...(raw.sites!==undefined&&{sites:readSiteBackup(raw.sites)}),
  };
}

export function baseRollup(lines: SavedLine[], region?: Region) {
  const active = lines.filter(line => line.active && (!region || line.region === region));
  let totalMachines = 0;
  let totalPower = 0;
  let totalArea = 0;
  const outputs = new Map<string, number>();
  const feeds = new Map<string, number>();
  const net = new Map<string, number>();
  const bySite: Record<string, { lines: number; power: number; area: number; machines: number }> = {};

  for (const line of active) {
    totalMachines += line.summary.machines;
    totalPower += line.summary.power;
    totalArea += line.summary.area;
    const site = bySite[line.zone] ?? { lines: 0, power: 0, area: 0, machines: 0 };
    site.lines += 1;
    site.power += line.summary.power;
    site.area += line.summary.area;
    site.machines += line.summary.machines;
    bySite[line.zone] = site;

    for (const [id, n] of line.summary.outputs) {
      outputs.set(id, (outputs.get(id) ?? 0) + n);
      net.set(id, (net.get(id) ?? 0) + n);
    }
    for (const [id, n] of line.summary.feed) {
      feeds.set(id, (feeds.get(id) ?? 0) + n);
      net.set(id, (net.get(id) ?? 0) - n);
    }
  }

  const netSurplus: Flow[] = [];
  const netExternalFeed: Flow[] = [];
  for (const [id, amount] of net) {
    if (amount > 0.0001) netSurplus.push([id, amount]);
    else if (amount < -0.0001) netExternalFeed.push([id, -amount]);
  }
  netSurplus.sort((a, b) => b[1] - a[1]);
  netExternalFeed.sort((a, b) => b[1] - a[1]);

  return {
    activeCount: active.length,
    totalMachines,
    totalPower,
    totalArea,
    grossOutputs: [...outputs] as Flow[],
    grossFeeds: [...feeds] as Flow[],
    netSurplus,
    netExternalFeed,
    bySite,
  };
}
