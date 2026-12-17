import snapshot from '../data/systems.json';
import type { Flow, Region } from './catalog';

export type Tech = { id: string; name: string; region: string; layer: string; category: string; default: boolean;
  needs: string[]; points: number; cost: Flow[]; conditions: string[] };
export type RecipeMeta = { mode?: string; tech?: string; modeTech?: string; chanceOutput?: [string, number, number] };
export type Profile = { tracked: boolean; researched: string[]; power: number | null; tiles: number | null; cappedInputs: boolean };
export type Plot = { id: string; name: string; facility: string; seconds: number; water: number;
  fertilizer: number; normal: [string, number][]; mutation: [string, number][]; rare: string[];
  unlockCount: number; unlock: string; levels: string[]; playerPlot: boolean };
export type Fertilizer = { id: string; name: string; seconds: number; bonus: number; uses: number };
export type Craft = { id: string; method: string; region: string; inputs: Flow[]; outputs: Flow[]; unlock: string[]; default: boolean; level: number };
export const techs = snapshot.techs as Tech[];
export const techById = new Map(techs.map(tech => [tech.id,tech]));
export const techName = (id: string) => techById.get(id)?.name ?? id;
export const layers = snapshot.layers;
export const facilityGates: Record<string, string[]> = snapshot.facilityGates;
export const recipeMeta = snapshot.recipeMeta as unknown as Record<string, RecipeMeta>;
export const itemIndex = snapshot.itemIndex;
export const indexedItem = new Map(itemIndex.map(item => [item.id,item]));
export const itemLabel = (id: string) => indexedItem.get(id)?.name ?? id;
export const crafts = snapshot.crafts as Craft[];
export const extraction = snapshot.extraction as (Omit<typeof snapshot.extraction[number], 'consume'> & { consume: Flow[] })[];
export const plots = snapshot.plots as unknown as Plot[];
export const fertilizer = snapshot.fertilizer as Fertilizer[];
export const animals = snapshot.animals;
export const ranchFeeds = snapshot.ranchFeeds;
export const arrays = snapshot.arrays;
export const effects = snapshot.effects;
export const gather: Record<string,string> = snapshot.gather;
export const equipment = snapshot.equipment;
export const regionalLimits = snapshot.limits as { machine: string; region: string; base: number; steps: [string,number][] }[];
export const baseLimits = snapshot.unique as { machine: string; limits: [string,number][] }[];
export const buildingItems: Record<string,string> = snapshot.buildingItems;
export const defaultProfile: Profile = { tracked: false, researched: [], power: null, tiles: null, cappedInputs: false };

export function readProfile(value: unknown): Profile {
  if (!value || typeof value !== 'object') return defaultProfile;
  const raw = value as Partial<Profile>;
  const limit = (amount: unknown) => typeof amount === 'number' && Number.isSafeInteger(amount) && amount >= 0 ? amount : null;
  return {
    tracked: raw.tracked === true, cappedInputs: raw.cappedInputs === true,
    researched: Array.isArray(raw.researched) ? [...new Set(raw.researched.filter(id => techById.has(id)))] : [],
    power: limit(raw.power), tiles: limit(raw.tiles),
  };
}

export function researchSet(profile: Profile) {
  if (!profile.tracked) return new Set(techById.keys());
  const result = new Set(techs.filter(tech=>tech.default).map(tech=>tech.id));
  for (const id of profile.researched) result.add(id);
  for (const id of result) for (const parent of techById.get(id)?.needs ?? []) result.add(parent);
  return result;
}

export function removeResearchSet(profile: Profile, ids: string[]) {
  const removed = new Set(ids);
  for (let i=0; i < techs.length; i++) {
    const previous = removed.size;
    for (const tech of techs) if (tech.needs.some(req=>removed.has(req))) removed.add(tech.id);
    if (previous === removed.size) break;
  }
  return profile.researched.filter(key=>!removed.has(key));
}

export function removeResearch(profile: Profile, id: string) {
  return removeResearchSet(profile, [id]);
}

export function missingFacilityTech(machine: string, unlocked: Set<string>) {
  const gates = facilityGates[machine] ?? [];
  return gates.some(id=>unlocked.has(id)) ? [] : gates;
}

export function facilityLimit(machine: string, region: Region, unlocked: Set<string>): number | undefined {
  const steps = regionalLimits.find(entry=>entry.machine===machine && entry.region===region);
  if (steps) return Math.max(steps.base, ...steps.steps.filter(([id])=>unlocked.has(id)).map(([,limit])=>limit));
  return baseLimits.find(entry=>entry.machine===machine)?.limits.find(([area])=>area===region)?.[1];
}

export function missingRecipeTech(recipe: { id: string; machine: string }, unlocked: Set<string>) {
  const meta = recipeMeta[recipe.id];
  return [...missingFacilityTech(recipe.machine,unlocked), ...[meta?.tech,meta?.modeTech]
    .filter((id): id is string => !!id && !unlocked.has(id))];
}
