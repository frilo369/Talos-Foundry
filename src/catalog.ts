import intelligence from '../data/intelligence.json';
import snapshot from '../data/catalog.json';
import { itemLabel } from './systems';

export type Region = 'Valley IV' | 'Wuling';
export type Transport = 'belt' | 'pipe';
export type Flow = [string, number];
export type Port = { i: number; out: boolean; pipe: boolean; x: number; y: number; face: number };
export type Facility = {
  id: string; name: string; width: number; height: number; power: number;
  kind: string; limit: number; capacity: number; region: string; ports: Port[];
};
export type Recipe = {
  id: string; machine: string; seconds: number; inputs: Flow[];
  outputs: Flow[]; env: number; event: boolean;
};
export type Item = { id: string; name: string; transport: Transport };
export const recipes = snapshot.recipes as Recipe[];
export const facilities = snapshot.facilities as Facility[];
export const items = snapshot.items as Item[];
export const blueprints = [...new Map(snapshot.blueprints.map(entry => [entry.code, entry])).values()];
export const systemBlueprints = snapshot.systemBlueprints;
export const fuels = snapshot.fuels;
export const version = snapshot.version;
export const revision = snapshot.revision;
export const rules = intelligence.limits;
export const laneRate = (pipe:boolean)=>pipe ? rules.pipe : rules.belt;
export const isPipe = (id:string)=>itemById.get(id)?.transport === 'pipe';
export const itemById = new Map(items.map(item => [item.id, item]));
export const facilityById = new Map(facilities.map(facility => [facility.id, facility]));
export const recipeById = new Map(recipes.map(recipe => [recipe.id, recipe]));
export const isArrayRecord = (recipe: Recipe) => recipe.id.startsWith('formation_');
export const itemName = (id: string) => itemById.get(id)?.name ?? itemLabel(id);
export const facilityName = (id: string) => facilityById.get(id)?.name ?? id;
export const defaultTarget = 'item_proc_battery_2';
export function transportCapacity(id: string) {
  return laneRate(isPipe(id));
}
export type ZoneSpec = {
  name: string;
  region: Region;
  kind: 'core' | 'outpost';
  location: string;
  scene: string;
  expansions: [number,number][];
  gridWidth: number;
  gridHeight: number;
  waterAccess: 'direct' | 'none';
  gasVents: boolean;
  acidPools: boolean;
  catalyticEnv: boolean;
  note: string;
};

// Area envelopes from the AIC Steward upgrade tables. Utility profiles are
// planning scenarios, not guarantees of local supply or activated environments.
const valley: [number,number][] = [[24,27],[32,32],[40,40]];
const wuling: [number,number][] = [[30,30],[40,40],[50,50]];
const dry = { waterAccess:'none',gasVents:false,acidPools:false,catalyticEnv:false } as const;
const wet = { ...dry,waterAccess:'direct' } as const;
function site(scene:keyof typeof intelligence.sites, name:string, expansions:[number,number][], note:string,
  supply:Pick<ZoneSpec,'waterAccess'|'gasVents'|'acidPools'|'catalyticEnv'>=dry):ZoneSpec {
  const row=intelligence.sites[scene];
  const [gridWidth,gridHeight]=expansions[expansions.length-1];
  return {scene,name,location:[row.area,row.outpost].filter(Boolean).join(' / '),
    region:scene.startsWith('map01')?'Valley IV':'Wuling',kind:row.hub==='sp_hub_1'?'core':'outpost',
    gridWidth,gridHeight,expansions,note,...supply};
}
export const zoneList:ZoneSpec[]=[
  site('map01_lv001','The Hub',[[32,32],[52,52],[70,70]],'Reserve the PAC and access to depot lanes.'),
  site('map01_lv005','Originium Science Park',valley,'Infra-Station. Check your depot supply before adding a line.'),
  site('map01_lv002','Refugee Camp',valley,'Valley Pass. Reserve Sub-PAC and belt lanes.'),
  site('map01_lv007','Power Plateau',valley,'Reconstruction HQ. Check ore feed before scaling.'),
  site('map02_lv002','Wuling City',[[40,40],[60,60],[80,80]],'Allow for canal water and activation ports.',wet),
  site('map02_lv001','Sky King Flats',wuling,'Conservative dry scenario. Add a measured water feed or supply Bottled Water.'),
  site('map02_lv004','Cardiac Remediation Station',wuling,'Check water and acid access before using the chemical preset.',{...wet,acidPools:true}),
  site('map02_lv007','Xiranflow Cloudseeder Station',wuling,'Confirm gas inlet and Gas Dispersing Unit coverage for environment recipes.',{...wet,gasVents:true,catalyticEnv:true}),
  site('map02_lv011','Old Dam',[[45,45],[55,55],[65,65]],'Confirm gas and acid feeds during rebuilding.',{...wet,gasVents:true,acidPools:true}),
];
const legacySites=new Map([['Tianwang Plateau','Sky King Flats'],['Yinglung Pass','Xiranflow Cloudseeder Station'],['Origin Lodespring','Power Plateau']]);
export const canonicalSite=(name:string)=>legacySites.get(name)??name;
export function zoneSpec(name?:string,region?:Region):ZoneSpec{
  const hit=zoneList.find(z=>z.name===canonicalSite(name??''));
  return hit??zoneList.find(z=>z.region===(region??'Valley IV')&&z.kind==='core')!;
}

export type ZoneNeeds = { water?: boolean; gas?: boolean; acid?: boolean; catalytic?: boolean };

export function zoneMeetsNeeds(zone: ZoneSpec, needs: ZoneNeeds) {
  return (!needs.water || zone.waterAccess === 'direct') && (!needs.gas || zone.gasVents)
    && (!needs.acid || zone.acidPools) && (!needs.catalytic || zone.catalyticEnv);
}

export function recommendedZoneFor(needs: ZoneNeeds): ZoneSpec {
  const preferred = ['Wuling City', 'Xiranflow Cloudseeder Station', 'Cardiac Remediation Station', 'Old Dam'];
  return preferred.map(name => zoneSpec(name)).find(zone => zoneMeetsNeeds(zone, needs))
    ?? zoneSpec('Xiranflow Cloudseeder Station');
}

export const zoneUtilities = [
  { item: 'item_liquid_water', machine: 'pump_1', capacity: 60, need: 'water', label: 'shoreline Clean Water' },
  { item: 'item_liquid_acid', machine: 'pump_2', capacity: 60, need: 'acid', label: 'Precipitation Acid pools' },
  { item: 'item_gas_xiranite', machine: 'gas_pump_1', capacity: 20, need: 'gas', label: 'gas vents' },
  { item: 'item_gas_inert', machine: 'gas_pump_1', capacity: 20, need: 'gas', label: 'gas vents' },
] as const;
export const rate = (value: number) => value.toLocaleString('en-US',
  Math.abs(value) > 0 && Math.abs(value) < 0.01 ? { maximumSignificantDigits: 2 } : { maximumFractionDigits: 2 });
export const facilityGroup: Record<string, string> = {
  basic_machine: 'Processing', assemble_machine: 'Assembly', source_machine: 'Extraction',
  electric_machine: 'Power', storage: 'Storage', soil: 'Farming',
  extra_machine: 'Utility', battle_machine: 'Defense', other: 'Logistics / other',
};

export function siteAllows(id:string,zone:ZoneSpec){
  const levels=(intelligence.levelsOnly as Record<string,string[]>)[id];
  return !levels||levels.includes(zone.scene);
}
export function canBuild(facility: Facility, region: Region) {
  return !facility.region || facility.region === region;
}
