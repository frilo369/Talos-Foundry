import data from '../data/intelligence.json';
import type { Flow } from './catalog';
import { itemIndex,indexedItem } from './systems';

export const targets = [...data.goals].sort((a,b)=>a.name.localeCompare(b.name));
type Goal = {id:string;from:number;to:number};
export type Player = {stock:Record<string,number>;goals:Goal[];daily:number;level:number; bookmarks:{name:string;code:string;server:string}[]};
export const emptyPlayer:Player={stock:{},goals:[],daily:0,level:0,bookmarks:[]};
export function plausible(code:string){
  return data.limits.prefixes.some(p=>code.startsWith(p)&&code.length>p.length&&code.length<=64&&
    [...code.slice(p.length)].every(c=>data.limits.alphabet.includes(c)));
}
export function readPlayer(raw:unknown):Player{
  const p=raw as Player;
  const integer=(x:number)=>Number.isSafeInteger(x)&&x>=0;
  if(!p||!p.stock||typeof p.stock!=='object'||Array.isArray(p.stock)||
    !Object.entries(p.stock).every(([k,v])=>indexedItem.has(k)&&integer(v))||
    !integer(p.daily)||![0,20,40,60,80,85].includes(p.level)||!Array.isArray(p.goals)||
    !p.goals.every(g=>g&&targets.some(t=>t.id===g.id)&&integer(g.from)&&integer(g.to)&&g.from<g.to&&g.to<=4)||
    new Set(p.goals.map(g=>g.id)).size!==p.goals.length||!Array.isArray(p.bookmarks)||
    !p.bookmarks.every(b=>b&&typeof b.name==='string'&&typeof b.code==='string'&&plausible(b.code)&&typeof b.server==='string'))
    throw Error('Invalid inventory, development goals or code bookmarks.');
  return p;
}
export function cropStock(stock:Player['stock'],name:string){
  const matches=itemIndex.filter(i=>i.name===name);
  return matches.length===1?stock[matches[0].id]??0:0;
}
// Each eligible reward is a single, fixed drop. Scale by the GCD to bound the T-Cred table.
export function runsFor(id:string,need:number,level:number,daily:number){
  const options=data.stages.filter(s=>s.level<=level&&(!daily||s.cost<=daily)&&s.items.length===1&&s.items[0][0]===id);
  if(!options.length||need<=0)return [];
  const gcd=(a:number,b:number):number=>b?gcd(b,a%b):a;
  const unit=options.reduce((u,s)=>gcd(u,Number(s.items[0][1])),0);
  const n=Math.ceil(need/unit);
  const cost=new Float64Array(n+1), choice=new Uint16Array(n+1);
  for(let i=1;i<=n;i++){
    cost[i]=Infinity;
    options.forEach((s,j)=>{
      const candidate=s.cost+cost[Math.max(0,i-Number(s.items[0][1])/unit)];
      if(candidate<cost[i]){choice[i]=j;cost[i]=candidate;}
    });
  }
  const counts=new Map<number,number>();
  for(let i=n;i>0;){
    const j=choice[i];counts.set(j,(counts.get(j)??0)+1);i-=Number(options[j].items[0][1])/unit;
  }
  return [...counts].map(([j,count])=>({stage:options[j],count,each:Number(options[j].items[0][1])}));
}
export function development(p:Player){
  const totals=new Map<string,number>();
  for(const g of p.goals)for(const step of targets.find(t=>t.id===g.id)!.steps.slice(g.from,g.to))
    for(const [id,n] of step.items as Flow[])totals.set(id,(totals.get(id)??0)+n);
  const rows=[...totals].map(([id,n])=>{
    const need=Math.max(0,n-(p.stock[id]??0));
    return {id,n,need,runs:runsFor(id,need,p.level,p.daily)};
  });
  const days:{spent:number;tasks:Map<string,number>}[]=[];
  let sanity=0;
  for(const {id,runs} of rows)for(const {stage,count} of runs){
    sanity+=count*stage.cost;
    if(!p.daily)continue;
    for(let i=0;i<count;i++){
      let day=days.at(-1);
      if(!day||day.spent+stage.cost>p.daily){day={spent:0,tasks:new Map()};days.push(day);}
      day.spent+=stage.cost;
      const key=stage.name+' · '+id;
      day.tasks.set(key,(day.tasks.get(key)??0)+1);
    }
  }
  return {rows,sanity,days};
}
