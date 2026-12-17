import {itemById,itemName} from './catalog';
import type {simulate} from './simulation';

export type Model=ReturnType<typeof simulate>;
export type Scenario={
  minutes:number;
  inventory:boolean;
  buffer?:number;
  collect?:number;
  space:Record<string,number>;
};
export const initialRun:Scenario={minutes:60,inventory:false,space:{}};
const eps=1e-8;

export function readScenario(value:unknown):Scenario{
  const s=value as Scenario;
  const amount=(n:number)=>Number.isFinite(n)&&n>=0&&n<=Number.MAX_SAFE_INTEGER;
  if(!s||!Number.isInteger(s.minutes)||s.minutes<1||s.minutes>10080||typeof s.inventory!=='boolean'||
    (s.buffer!==undefined&&!amount(s.buffer))||
    (s.collect!==undefined&&(!Number.isInteger(s.collect)||s.collect<1||s.collect>10080))||
    !s.space||typeof s.space!=='object'||Array.isArray(s.space)||
    Object.entries(s.space).some(([id,n])=>!itemById.has(id)||!amount(n)))
    throw Error('Use 1–10,080 whole minutes and nonnegative storage amounts.');
  return {minutes:s.minutes,inventory:s.inventory,buffer:s.buffer,collect:s.collect,space:{...s.space}};
}

export function outlets(model:Model){
  return model.jobs.flatMap((job,index)=>{
    const made=new Map<string,number>();
    for(const [id,n] of job.r.outputs)made.set(id,(made.get(id)??0)+n*job.design);
    return [...made].map(([id,n])=>({index,id,rate:n-(job.sent.get(id)??0)})).filter(o=>o.rate>eps);
  });
}

type Notice={minute:number;message:string;piece?:string};
type Segment={start:number;end:number;rates:Map<string,number>};

// Rates are fractions of each machine's design speed. Each allocated lane
// keeps its share. An empty queue constrains its consumer, a full queue
// constrains its producer. All rates are constant between boundary events.
export function forecast(model:Model,scenario:Scenario,stock:Record<string,number>={}){
  const s=readScenario(scenario);
  if(model.over)throw Error('Resolve the power deficit before projecting output.');
  if(!model.jobs.length)throw Error('Assign at least one recipe first.');
  const jobs=model.jobs;
  const indexes=new Map(jobs.map((j,i)=>[j,i]));
  const lanes=model.allocations.filter(a=>a.amount>eps).map(a=>({
    from:indexes.get(a.a)!,to:indexes.get(a.b)!,id:a.id,number:a.route+1,rate:a.amount,stored:0,peak:0,delivered:0,
  }));
  const sources=jobs.flatMap((job,index)=>[...job.inputs].map(([id,input])=>({
    index,id,rate:Math.max(0,input.amount*job.design-input.planned),supply:input.supply
  })).filter(row=>row.rate>eps));
  const exits=outlets(model);
  const ids=[...new Set(exits.map(o=>o.id))];
  const room=(id:string)=>s.space[id]??Infinity;
  const stockLeft=new Map(model.external.map(([id])=>[id,s.inventory?stock[id]??0:Infinity]));
  const used=new Map<string,number>(),made=new Map<string,number>(),held=new Map<string,number>();
  const events:Notice[]=[],segments:Segment[]=[];
  const record=(minute:number,message:string,piece?:string)=>events.push({minute,message,piece});
  const limit=s.buffer??Infinity;
  const running=jobs.map(()=>0);
  let time=0,work=0;
  const delta=lanes.map(()=>0);
  for(const [id,n] of stockLeft)if(n===0)record(0,itemName(id)+' has no starting stock.');
  for(const id of ids)if(room(id)===0)record(0,itemName(id)+' has no free output space.');
  while(time<s.minutes-eps){
    if(segments.length>=12000||events.length>50000||work>8_000_000)throw Error('Too many changes for one forecast. Shorten the run or increase collection intervals.');
    const fraction=jobs.map(j=>j.design>0?j.capacity/j.design:0);
    for(const {index,id,rate,supply} of sources){
      const available=(stockLeft.get(id)??0)>eps?supply:0;
      fraction[index]=Math.min(fraction[index],available/rate);
    }
    for(const {index,id} of exits)if((held.get(id)??0)>=room(id)-eps)fraction[index]=0;
    // Propagate minimum speeds along constrained edges. Each distinct
    // bound comes from a machine or a supply ceiling.
    const edges:number[][]=jobs.map(()=>[]);
    for(const l of lanes){
      if(l.stored<=eps)edges[l.from].push(l.to);
      if(l.stored>=limit-eps)edges[l.to].push(l.from);
    }
    const order=jobs.map((_,i)=>i).sort((a,b)=>fraction[a]-fraction[b]);
    const seen=new Set<number>();
    for(const start of order){
      if(seen.has(start))continue;
      const queue=[start];seen.add(start);
      for(let i=0;i<queue.length;i++)for(const dst of edges[queue[i]]){
        if(seen.has(dst))continue;
        seen.add(dst);fraction[dst]=fraction[start];queue.push(dst);
      }
    }
    work+=jobs.length+lanes.length+sources.length+exits.length;
    const intake=new Map<string,number>(),rates=new Map<string,number>();
    for(const o of sources)intake.set(o.id,(intake.get(o.id)??0)+fraction[o.index]*o.rate);
    for(const o of exits)rates.set(o.id,(rates.get(o.id)??0)+fraction[o.index]*o.rate);
    const pickup=s.collect?(Math.floor((time+eps)/s.collect)+1)*s.collect:Infinity;
    let dt=Math.min(s.minutes,pickup)-time;
    for(const [id,n] of intake)if(n>0)dt=Math.min(dt,(stockLeft.get(id)??0)/n);
    for(const [id,n] of rates)if(n>0)dt=Math.min(dt,(room(id)-(held.get(id)??0))/n);
    lanes.forEach((l,i)=>{
      const slope=delta[i]=l.rate*(fraction[l.from]-fraction[l.to]);
      if(slope>0)dt=Math.min(dt,(limit-l.stored)/slope);
      if(slope<0)dt=Math.min(dt,-l.stored/slope);
    });
    if(!(dt>0)||time+dt===time)throw Error('Cannot resolve this combination of rates and limits. Check the supplied amounts.');
    const end=time+dt;
    segments.push({start:time,end,rates});
    fraction.forEach((f,i)=>running[i]+=f*dt);
    for(const [id,n] of intake){
      used.set(id,(used.get(id)??0)+n*dt);
      const left=(stockLeft.get(id)??0)-n*dt;
      stockLeft.set(id,Math.max(0,left));
      if(n>0&&left<=eps)record(end,itemName(id)+' ran out. Refill the input depot.',jobs[sources.find(o=>o.id===id&&fraction[o.index]>0)!.index].p.id);
    }
    for(const [id,n] of rates){
      made.set(id,(made.get(id)??0)+n*dt);
      const count=(held.get(id)??0)+n*dt;
      held.set(id,count);
      if(n>0&&count>=room(id)-eps)record(end,itemName(id)+' storage filled. Collect sooner or add space.',jobs[exits.find(o=>o.id===id&&fraction[o.index]>0)!.index].p.id);
    }
    lanes.forEach((l,i)=>{
      l.stored=Math.max(0,Math.min(limit,l.stored+delta[i]*dt));
      l.peak=Math.max(l.peak,l.stored);
      l.delivered+=fraction[l.to]*l.rate*dt;
      if(delta[i]>0&&l.stored>=limit-eps)record(end,'Route '+l.number+' filled with '+itemName(l.id)+'. Check the receiving machine.',jobs[l.to].p.id);
      if(delta[i]<0&&l.stored<=eps)record(end,'Route '+l.number+' drained. Check '+itemName(l.id)+' production.',jobs[l.from].p.id);
    });
    if(end>=pickup-eps){
      if([...held.values()].some(n=>n>eps))record(end,'Collected stored outputs.');
      held.clear();
    }
    time=end;
  }
  const machines=jobs.map((j,i)=>({id:j.p.id,label:j.label,minutes:running[i],cycles:running[i]*j.design}));
  return {made,used,held,lanes,events,segments,machines};
}

// Compare independent changes so a storage improvement cannot be credited
// for extra feed. The interval uses the peak aggregate outlet rate.
export function alternatives(model:Model,s:Scenario,stock:Record<string,number>,current:ReturnType<typeof forecast>){
  const choices:{label:string;scenario:Scenario;result:ReturnType<typeof forecast>;details:string[]}[]=[];
  if(Object.keys(s.space).length){
    const unlimited={...s,space:{},collect:undefined};
    const free=forecast(model,unlimited,stock);
    let interval=Infinity;
    const details:string[]=[];
    const space={...s.space};
    for(const [id,n] of free.made){
      if(s.space[id]===undefined||n<=s.space[id]+eps)continue;
      const peak=free.segments.reduce((max,seg)=>Math.max(max,seg.rates.get(id)??0),0);
      interval=Math.min(interval,Math.floor((s.space[id]+eps)/peak));
      space[id]=Math.ceil(n-eps);
      details.push(itemName(id)+' · '+space[id]+' total free space');
    }
    if(details.length){
      choices.push({label:'Store the whole run',scenario:{...unlimited,space},result:free,details});
      if(interval>=1&&interval<s.minutes&&interval!==s.collect&&Math.ceil(s.minutes/interval)<2000){
        const scenario={...s,collect:interval};
        choices.push({label:'Collect every '+interval+' min',scenario,result:forecast(model,scenario,stock),
          details:['Based on peak output. Keep the current storage limits.']});
      }
    }
  }
  if(s.inventory){
    const scenario={...s,inventory:false};
    const result=forecast(model,scenario);
    const details=[...result.used].flatMap(([id,n])=>{
      const extra=Math.ceil(n-(stock[id]??0)-eps);
      return extra>0?[itemName(id)+' · add '+extra]:[];
    });
    if(details.length)choices.push({label:'Continuous external supply',scenario,result,details});
  }
  return choices.filter(c=>[...c.result.made].some(([id,n])=>Math.abs(n-(current.made.get(id)??0))>eps));
}
