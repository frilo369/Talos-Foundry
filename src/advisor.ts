import type {SavedLine} from './base';
import {zoneSpec,type Region} from './catalog';
import {planProduction,type Options} from './engine';

export function comparePlans(input:Options){
  const zone=zoneSpec(input.zone,input.region);
  const tiles=zone.gridWidth*zone.gridHeight;
  return (['power','space','machines','materials'] as const).map(priority=>{
    const options={...input,priority,wholeMachines:true};
    const plan=planProduction(options);
    return {options,plan,remaining:tiles-plan.area};
  });
}

// Match only same-region materials. Net local production first, then match
// the largest available surplus to the largest remaining demand.
export function transfers(lines:SavedLine[]){
  const balances=new Map<string,Map<string,number>>();
  const result:{region:Region;item:string;from:string;to:string;amount:number}[]=[];
  for(const line of lines.filter(l=>l.active)){
    for(const [rows,sign] of [[line.summary.outputs,1],[line.summary.feed,-1]] as const)
      for(const [item,amount] of rows){
        const key=line.region+'|'+item;
        if(!balances.has(key))balances.set(key,new Map());
        const sites=balances.get(key)!;
        sites.set(line.zone,(sites.get(line.zone)??0)+sign*amount);
      }
  }
  for(const [key,sites] of balances){
    const [region,item]=key.split('|');
    const sources=[...sites].filter(([,n])=>n>0).sort((a,b)=>b[1]-a[1]);
    for(const [to,n] of [...sites].sort((a,b)=>a[1]-b[1])){
      if(n>=0)continue;
      let needed=-n;
      for(const source of sources){
        const amount=Math.min(source[1],needed);
        if(amount<1e-6)continue;
        result.push({region:region as Region,item,from:source[0],to,amount});
        source[1]-=amount;needed-=amount;
      }
    }
  }
  return result;
}

import {createBoard,fitBoardBounds,packPlan,type Board} from './layout';
import {simulate} from './simulation';
import {deliveredTargets,type Plan} from './engine';

export function proposeLayout(plan:Plan,input:Options,current?:Board){
  const site=zoneSpec(input.zone,input.region);
  const fixed=current?.zone===site.name&&current.blocked?.length?current:undefined;
  const sizes=fixed?[[fixed.width,fixed.height]]:site.expansions;
  const demand=deliveredTargets(input.goals,plan).filter(([,amount])=>amount>1e-6);
  const trials=[];
  for(const [width,height] of sizes){
    const base={...createBoard(site.region,site.name),width,height,blocked:fixed?.blocked};
    const packed=packPlan(plan,base,{reservePylonSpace:true});
    const board={...fitBoardBounds(packed.board),feedCaps:Object.fromEntries(plan.feed)};
    const report=simulate(board,input.profile,input.limits);
    const output=new Map(report.realized);
    const fulfillment=demand.map(([id,n])=>Math.min(1,(output.get(id)??0)/n));
    const fraction=report.stable&&!report.over&&!packed.skipped&&fulfillment.length?Math.min(...fulfillment):0;
    trials.push({board,skipped:packed.skipped,fraction,warnings:report.issues.length,links:report.links,width,height});
    if(fraction>=.999999&&!report.issues.length)break;
  }
  const ranked=trials.sort((a,b)=>b.fraction-a.fraction||a.skipped-b.skipped||a.warnings-b.warnings||b.links-a.links||a.width*a.height-b.width*b.height);
  return {...ranked[0],tested:trials.length};
}
