import {itemName, zoneList} from './catalog';
import {valid,type Entry} from './community';
import {area,archive,count,listings,type Listing} from './siteCodes';

export const buildId=(p:Listing)=>JSON.stringify([p.server,p.source,p.name,p.date,p.parts,p.power,p.size,p.outputs,p.inputs]);
export const placementKey=(p:Listing,scene:string,code:string)=>'talos.placed.'+p.server+scene+code;
export function steps(p:Listing){
  const sites=p.parts.module?[{scene:'module',name:'Item line'}]:zoneList;
  return sites.flatMap(({scene,name})=>(p.parts[scene]??[]).map((code,i)=>({
    scene,name,code,number:i+1,id:placementKey(p,scene,code)
  })));
}

export function readBuilds(json:string):Listing[]{
  const rows=JSON.parse(json);
  if(!Array.isArray(rows))throw Error('Invalid builds');
  const known=new Map([...listings,...archive].map(p=>[buildId(p),p]));
  return rows.flatMap(row=>{
    if(!row||typeof row!=='object')return [];
    const bundled=known.get(buildId(row));
    if(bundled)return [bundled];
    if(valid(row as Entry))return [row as Listing];
    return [];
  });
}

export function alternatives(base:Listing,plans:Listing[],target:string){
  const scenes=Object.keys(base.parts);
  const id=buildId(base);
  return plans.filter(p=>{
    if(p.server!==base.server||buildId(p)===id)return false;
    if(base.parts.module)return !!p.parts.module&&!!target&&!!p.outputs?.[target];
    return scenes.length===Object.keys(p.parts).length&&scenes.every(k=>p.parts[k]);
  }).sort((a,b)=>{
    const revision=base.source.startsWith('https://gameheads.gg/')?Number(b.source===base.source)-Number(a.source===base.source):0;
    const output=(b.outputs?.[target]??-1)-(a.outputs?.[target]??-1);
    return revision||output||((b.power??-Infinity)-(a.power??-Infinity))||count(a)-count(b);
  });
}

export type Metric={label:string;before?:number;after?:number;unit:string};
export function copiesNeeded(plan:Listing,target:string,goal:number){
  const output=plan.outputs?.[target];
  if(!plan.parts.module||!output||!Number.isFinite(goal)||goal<=0)return 1;
  const ratio=goal/output;
  return Math.max(1,Math.ceil(ratio-Number.EPSILON*ratio));
}
export function compareBuilds(a:Listing,b:Listing,target:string,goal=0){
  const left=copiesNeeded(a,target,goal),right=copiesNeeded(b,target,goal);
  const scaled=(n:number|undefined,factor:number)=>n===undefined?undefined:n*factor;
  const metrics:Metric[]=[];
  const flows=(field:'inputs'|'outputs')=>{
    const ids=new Set([...Object.keys(a[field]??{}),...Object.keys(b[field]??{})]);
    return [...ids].sort((x,y)=>Number(y===target)-Number(x===target)||itemName(x).localeCompare(itemName(y)))
      .map(id=>({label:itemName(id),before:scaled(a[field]?.[id],left),after:scaled(b[field]?.[id],right),unit:'/min'}));
  };
  const outputs=flows('outputs');
  if(target&&outputs.length)metrics.push(outputs.shift()!);
  if(goal>0&&a.parts.module)metrics.push({label:'Whole copies',before:left,after:right,unit:''});
  metrics.push({label:'Net power',before:scaled(a.power,left),after:scaled(b.power,right),unit:' W'},
    {label:'Placements',before:count(a)*left,after:count(b)*right,unit:''});
  if(a.parts.module){
    metrics.push({label:'Grid area',before:a.size?area(a)*left:undefined,after:b.size?area(b)*right:undefined,unit:' tiles'});
  }
  const previous=new Set(steps(a).map(s=>s.id));
  const added=steps(b).filter(s=>!previous.has(s.id));
  return {metrics,outputs,inputs:flows('inputs'),added,shared:count(b)-added.length};
}
