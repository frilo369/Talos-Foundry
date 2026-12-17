import raw from '../data/site-codes.json';
import {blueprints, itemName, rules} from './catalog';

export type Listing = {
  name:string; server:string; author:string; source:string; parts:Record<string,string[]>; note:string;
  date?:string; size?:number[]|null; power?:number;
  outputs?:Record<string,number>; inputs?:Record<string,number>;
};
export const listings:Listing[] = raw as unknown as Listing[];
export const archive:Listing[]=blueprints.map(x=>({
  name:x.name, server:x.server, author:'Endfield Build', source:x.source, parts:{module:[x.code]},
  note:x.tier+' · '+x.topic+' · September archive. Check the original for missing pieces.'
}));
export const count=(x:Listing)=>Object.values(x.parts).flat().length;
export const area=(x:Listing)=>x.size ? x.size[0]*x.size[1] : Infinity;
export const old=(x:Listing)=>!x.date || Date.now()-Date.parse(x.date)>rules.expirySeconds*1000;
export function rankBases(scene:string,server:string,priority:string,plans=listings){
  return plans.filter(x=>x.server===server && x.parts[scene]).sort((a,b)=>{
    const coverage=Object.keys(b.parts).length-Object.keys(a.parts).length;
    const power=(b.power??-Infinity)-(a.power??-Infinity);
    const steps=count(a)-count(b);
    const age=Number(old(a))-Number(old(b));
    if(priority==='Fewest pieces')return steps||coverage||power||age;
    if(priority==='Power margin')return power||coverage||steps||age;
    return coverage||age||power||steps;
  });
}
export function findModules(server:string,query:string,item:string,priority:string,plans=listings){
  const terms=query.toLowerCase().trim().split(/\s+/);
  const output=(x:Listing)=>x.outputs?.[item]??0;
  const density=(x:Listing)=>output(x)/area(x);
  return [...plans,...archive].filter(x=>{
    if(!x.parts.module||x.server!==server||(item&&!output(x)))return false;
    const search=[x.name,x.author,...x.parts.module,...Object.keys(x.outputs??{}).map(itemName)].join(' ').toLowerCase();
    return terms.every(t=>search.includes(t));
  }).sort((a,b)=>{
    const diff=priority==='Smallest grid'?area(a)-area(b):priority==='Output per tile'?density(b)-density(a):output(b)-output(a);
    return diff||Number(old(a))-Number(old(b))||area(a)-area(b)||a.name.localeCompare(b.name);
  });
}
