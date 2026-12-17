import {zoneList} from './catalog';
import {buildId,readBuilds} from './buildComparison';
import type {Listing} from './siteCodes';

export const savedBuildKey='talos.savedBuilds.v1';
export const serverKey='talos.siteServer';
const prefix='talos.placed.';
const scenes=['module',...zoneList.map(s=>s.scene)];
export type SiteBackup={server:string;builds:Listing[];placed:string[]};

function isPlacement(key:unknown):key is string{
  if(typeof key!=='string'||!key.startsWith(prefix))return false;
  const match=/^(Asia|Americas\/Europe)(module|map\d\d_lv\d{3})EFO01[A-Za-z0-9]{14,18}$/.exec(key.slice(prefix.length));
  return !!match&&scenes.includes(match[2]);
}

export function readSiteBackup(raw:unknown):SiteBackup{
  const data=raw as SiteBackup;
  if(!data||!['Asia','Americas/Europe'].includes(data.server)||!Array.isArray(data.builds)||
    !Array.isArray(data.placed)||!data.placed.every(isPlacement)||new Set(data.placed).size!==data.placed.length){
    throw Error('Invalid Production Sites data. Restore cancelled.');
  }
  const builds=readBuilds(JSON.stringify(data.builds));
  if(builds.length!==data.builds.length||new Set(builds.map(buildId)).size!==builds.length){
    throw Error('Invalid or duplicate saved build. Check the original backup.');
  }
  return {server:data.server,builds,placed:data.placed};
}

export function captureSites(storage:Storage):SiteBackup{
  const placed:string[]=[];
  for(let i=0;i<storage.length;i++){
    const k=storage.key(i);
    if(isPlacement(k)&&storage.getItem(k)==='1')placed.push(k);
  }
  return readSiteBackup({server:storage.getItem(serverKey)??'Americas/Europe',
    builds:JSON.parse(storage.getItem(savedBuildKey)??'[]'),placed});
}

export function mergeSites(current:SiteBackup,incoming:SiteBackup):SiteBackup{
  const ids=new Set(current.builds.map(buildId));
  return {server:current.server,builds:[...incoming.builds.filter(p=>!ids.has(buildId(p))),...current.builds],
    placed:[...new Set([...current.placed,...incoming.placed])]};
}

export function siteWrites(storage:Storage,sites:SiteBackup){
  const writes=new Map<string,string|null>();
  for(let i=0;i<storage.length;i++){
    const key=storage.key(i);
    if(isPlacement(key))writes.set(key,null);
  }
  for(const key of sites.placed){
    if(!isPlacement(key))throw Error('Unknown placement');
    writes.set(key,'1');
  }
  writes.set(savedBuildKey,JSON.stringify(sites.builds));
  writes.set(serverKey,sites.server);
  return writes;
}

// Apply plain strings and JSON in the same transaction. Clear changed keys first
// so space occupied by the old backup is available to its replacement.
export function commitStorage(storage:Storage,writes:Map<string,string|null>){
  const previous=new Map<string,string|null>();
  for(const [key,value] of writes){
    const prior=storage.getItem(key);
    if(prior!==value)previous.set(key,prior);
  }
  try{
    for(const key of previous.keys())storage.removeItem(key);
    for(const key of previous.keys()){
      const value=writes.get(key);
      if(value!=null)storage.setItem(key,value);
    }
  }catch(error){
    for(const key of previous.keys())storage.removeItem(key);
    for(const [key,value] of previous)if(value!==null)storage.setItem(key,value);
    throw error;
  }
}
