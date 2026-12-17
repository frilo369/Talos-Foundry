import aliases from '../data/site-aliases.json';
import {itemById,zoneList} from './catalog';
import {listings,type Listing} from './siteCodes';

const root='https://gameheads.gg/en/g/endfield/blueprints/';
const sites:Record<string,string>={
  valley_iv_core:'map01_lv001',valley_iv_research:'map01_lv005',valley_iv_pass:'map01_lv002',valley_iv_energy:'map01_lv007',
  wuling_city:'map02_lv002',wuling_jingyu:'map02_lv001',wuling_shouchu:'map02_lv004',wuling_yinglung:'map02_lv007',wuling_old_dam:'map02_lv011'
};
const servers={asia:'Asia',americas_europe:'Americas/Europe'};
const codePattern=/^EFO01[A-Za-z0-9]{14,18}$/;
const idPattern=/^[A-Za-z0-9_-]{10}$/;
const number=(n:unknown):n is number=>typeof n==='number'&&Number.isFinite(n)&&Math.abs(n)<1e8;
const label=(v:unknown):v is string=>typeof v==='string'&&v.trim().length>0&&v.length<=240;
export const key=(p:Listing)=>p.server+' '+p.source;
export type Entry=Listing & {published:string};
export function valid(p:Entry){
  if(!p||!label(p.name)||!label(p.author)||!label(p.note)||!Object.values(servers).includes(p.server)||
    typeof p.source!=='string'||!p.source.startsWith(root)||!idPattern.test(p.source.slice(root.length))||
    typeof p.published!=='string'||!Number.isFinite(Date.parse(p.published))||p.date!==p.published.slice(0,10)||
    !number(p.power)||!p.parts||!Object.keys(p.parts).length)return false;
  const codes=Object.values(p.parts).flat();
  if(codes.length>100||new Set(codes).size!==codes.length)return false;
  if(p.parts.module&&(Object.keys(p.parts).length!==1||!Array.isArray(p.size)||p.size.length!==2||
    !p.size.every(n=>Number.isInteger(n)&&n>0&&n<=80)))return false;
  if(!p.parts.module&&p.size!=null)return false;
  return Object.entries(p.parts).every(([scene,group])=>(scene==='module'||zoneList.some(z=>z.scene===scene))&&
    Array.isArray(group)&&group.length&&group.every(c=>typeof c==='string'&&codePattern.test(c)))&&
    [p.inputs,p.outputs].every(set=>set&&typeof set==='object'&&Object.entries(set).every(([id,n])=>itemById.has(id)&&number(n)&&n>0));
}

// Read only the serialized page data. Never mount external HTML or evaluate scripts.
type Row=Record<string,any>;
function props(page:string):Row{
  const value=Array.from(page.matchAll(/ props="([^"]+)"/g)).find(m=>m[1].includes('inGameBlueprintCodes'))?.[1];
  if(!value)throw Error('Missing catalog');
  function unpack(v:any):any{
    if(Array.isArray(v))return v.map(t=>unpack(t[1]));
    if(v&&typeof v==='object')return Object.fromEntries(Object.entries(v).map(([k,t])=>[k,unpack((t as unknown[])[1])]));
    return v;
  }
  return unpack(JSON.parse(value.replaceAll('&quot;','"').replaceAll('&#39;',"'").replaceAll('&lt;','<').replaceAll('&gt;','>').replaceAll('&amp;','&')));
}
async function locations(blob:string){
  if(!blob.startsWith('efp5.'))throw Error('Unknown workbook');
  const bytes=Uint8Array.from(atob(blob.slice(5).replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0));
  const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  let size=0;
  const chunks:Uint8Array<ArrayBuffer>[]=[];
  for(;;){
    const {done,value}=await stream.read();
    if(done)break;
    if((size+=value.length)>3_000_000){await stream.cancel();throw Error('Oversized workbook')}
    chunks.push(value);
  }
  const map=new Map<string,string>();
  for(const t of JSON.parse(await new Blob(chunks).text()).sheets){
    const scene=sites[t.gp?.[0]];
    const zone=zoneList.find(z=>z.scene===scene);
    if(zone&&t.w<=zone.gridWidth&&t.h<=zone.gridHeight)map.set(t.i,scene);
  }
  return map;
}
function rates(rows:Row[]=[]){
  const result:Record<string,number>={};
  for(const {itemId,ratePerMin} of rows){
    const alias=(aliases as Record<string,string>)[itemId.slice(5)];
    const id=alias?'item_'+alias:itemId;
    if(!itemById.has(id)||!number(ratePerMin))throw Error('Unsupported material');
    if(ratePerMin>0)result[id]=ratePerMin;
  }
  return result;
}
export function combined(entries:Entry[]){
  const replacements=new Map(entries.map(p=>[key(p),p]));
  const all=[...listings.filter(p=>!replacements.has(key(p))),...entries];
  // Some authors repost single areas from a regional set. Keep the linked instructions.
  return all.filter(plan=>{
    const [scene]=Object.keys(plan.parts);
    if(scene==='module'||Object.keys(plan.parts).length>1)return true;
    const codes=plan.parts[scene];
    return !all.some(other=>other.server===plan.server&&Object.keys(other.parts).length>1&&
      other.parts[scene]?.length===codes.length&&codes.every(c=>other.parts[scene].includes(c)));
  });
}
export async function download(fetchPage:(id:string)=>Promise<string>,previous:Entry[]){
  const index=props(await fetchPage(''));
  const rows=new Map<string,Row>();
  for(const list of [index.items,index.sizeComparisonCurated,index.curated]){
    if(Array.isArray(list))for(const x of list)if(idPattern.test(x?.shortId))rows.set(x.shortId,x);
  }
  const next=new Map(previous.map(p=>[key(p),p]));
  const touched=new Set<string>();
  let failed=0,accepted=0;
  for(const [id,x] of rows){
    const source=root+id;
    const regions=Object.entries(servers).filter(([region])=>x.inGameBlueprintCodeCounts?.[region]>0);
    if(!regions.length||!Array.isArray(x.inGameBlueprintCodes)||!x.inGameBlueprintCodes.some((c:Row)=>codePattern.test(c.code)))continue;
    const current=regions.map(([,server])=>server+' '+source);
    if(current.every(k=>next.has(k)&&next.get(k)?.published===x.publishedAt)){
      current.forEach(k=>touched.add(k));accepted++;continue;
    }
    try{
      let codes:Row[]=x.inGameBlueprintCodes;
      const workbook=x.sheetCount>1||Math.max(x.gridWidth,x.gridHeight)>=65||regions.some(([r])=>x.inGameBlueprintCodeCounts[r]>1);
      let map:Map<string,string>|undefined;
      if(workbook){
        const detail=props(await fetchPage(id)).blueprint;
        if(detail.shortId!==id||detail.publishedAt!==x.publishedAt)throw Error('Revision mismatch');
        map=await locations(detail.layoutBlob);
        codes=detail.publishedMetadata.inGameBlueprintCodes;
        if(id==='7y07A3Q2G-')codes.sort((a,b)=>detail.description.indexOf(a.code)-detail.description.indexOf(b.code));
      }
      for(const [region,server] of regions){
        const selected=codes.filter(c=>c.region===region);
        if(selected.length!==x.inGameBlueprintCodeCounts[region]||selected.some(c=>!codePattern.test(c.code)))continue;
        const parts:Listing['parts']={};
        for(const c of selected){
          const scene=map?.get(c.sheetId)??(x.sheetCount===1&&Math.max(x.gridWidth,x.gridHeight)<65?'module':null);
          if(!scene)throw Error('Unmapped sheet');
          (parts[scene]??=[]).push(c.code);
        }
        const k=server+' '+source;
        const base=listings.find(p=>key(p)===k);
        const reviewed=base&&JSON.stringify(base.parts)===JSON.stringify(parts)?base:undefined;
        const entry:Entry={server,source,parts,author:x.authorName,name:reviewed?.name??x.titleTranslation?.title??x.title,
          note:reviewed?.note??'Community submission · check placement and connections in game.',
          date:x.publishedAt.slice(0,10),published:x.publishedAt,power:x.powerProducedW-x.powerConsumedW,
          size:parts.module?[x.gridWidth,x.gridHeight]:null,outputs:rates(x.allProducts?.length?x.allProducts:x.products),inputs:rates(x.resources)};
        if(!valid(entry))throw Error('Invalid listing');
        const prior=next.get(k);
        if(prior&&prior.published>entry.published)continue;
        touched.add(k);next.set(k,entry);accepted++;
      }
    }catch{failed++}
  }
  if(!accepted)throw Error('No compatible listings');
  const entries=[...next.values()].sort((a,b)=>Number(touched.has(key(b)))-Number(touched.has(key(a)))||b.published.localeCompare(a.published)).slice(0,500);
  const before=new Map(combined(previous).map(p=>[key(p),p]));
  const updates=combined(entries).filter(p=>{
    if(!p.source.startsWith(root))return false;
    const prior=before.get(key(p));
    return !prior||JSON.stringify([p.parts,p.date,p.outputs,p.inputs,p.power,p.size])!==
      JSON.stringify([prior.parts,prior.date,prior.outputs,prior.inputs,prior.power,prior.size]);
  }).map(key);
  return {entries,changed:updates.length,updates,failed};
}
