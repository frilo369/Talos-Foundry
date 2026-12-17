import { siteAllows,zoneSpec,facilityById, facilityName, itemName, isPipe, laneRate, rate, recipeById, rules, type Flow } from './catalog';
import { cyclesPerFacility } from './engine';
import { boardLinkSummary, dimensions, powerCoverage, type Board } from './layout';
import { defaultProfile, facilityLimit, missingFacilityTech, missingRecipeTech, researchSet, techName, type Profile } from './systems';

const epsilon=1e-6;
const total=(rows:Flow[],id:string)=>rows.reduce((s,[i,n])=>s+(id===i?n:0),0);

// Steady state with fixed route allocations. Start at design rates and reduce
// downstream loads until all inputs balance. Cycles assume primed buffers.
export function simulate(board:Board,profile:Profile=defaultProfile,limits:Record<string,number>={}){
  const summary=boardLinkSummary(board), power=powerCoverage(board), unlocked=researchSet(profile);
  const issues:string[]=[], counts=new Map<string,number>(), external=new Map(summary.externalInputs);
  const fed=new Map<string,number>(), output=new Map<string,number>();
  let tiles=0,unused=0;
  const jobs=board.pieces.flatMap(p=>{
    const d=dimensions(p), f=facilityById.get(p.facility)!;
    tiles+=d.width*d.height;
    counts.set(f.id,(counts.get(f.id)??0)+1);
    if(!siteAllows(f.id,zoneSpec(board.zone,board.region)))issues.push(f.name+' is restricted to a separate farm map. Remove it from this AIC layout.');
    const r=recipeById.get(p.recipe??'');
    const missing=r?missingRecipeTech(r,unlocked):missingFacilityTech(f.id,unlocked);
    const label=f.name+' ('+(p.x+1)+', '+(p.y+1)+')';
    if(missing.length) issues.push(label+' needs research. Unlock '+missing.map(techName).join(' / ')+' before building.');
    if(!r) return [];
    const design=p.cyclesPerMinute??60/r.seconds;
    const capacity=Math.min(design,cyclesPerFacility(r));
    const stalled=missing.length>0 || (f.power>0 && power.uncoveredIds.has(p.id));
    if(capacity+epsilon<design)issues.push(label+' exceeds its lanes. Reduce to '+rate(capacity)+' cycles/min or split across machines.');
    if(r.env>0) issues.push(label+' assumes environment '+r.env+'. Verify the active gas effect or use a standard recipe.');
    return [{p,r,label,design,capacity:stalled?0:capacity,cycles:stalled?0:capacity,
      inputs:new Map(r.inputs.map(([id])=>[id,{amount:total(r.inputs,id),supply:0,received:0,planned:0}])),
      sent:new Map<string,number>()}];
  });
  const byId=new Map(jobs.map(j=>[j.p.id,j]));
  const links=board.routes.flatMap((r,i)=>{
    const id=r.material, a=byId.get(r.from.piece), b=byId.get(r.to.piece);
    if(r.cells.length>(r.pipe?rules.pipeLength:rules.beltLength))issues.push('Route '+(i+1)+' exceeds one segment. Split it before construction.');
    if(!id||!r.perMinute||!a||!b){unused++;return []}
    const into=b.inputs.get(id),made=total(a.r.outputs,id);
    if(!into||!made||r.pipe!==isPipe(id)){
      issues.push('Route '+(i+1)+' cannot supply this formula. Reconnect matching ports to enable flow.');return [];
    }
    const sent=a.sent.get(id)??0;
    const amount=Math.max(0,Math.min(r.perMinute,laneRate(r.pipe),made*a.design-sent,into.amount*b.design-into.planned));
    if(amount+epsilon<r.perMinute) issues.push('Route '+(i+1)+' can use '+rate(amount)+' of '+rate(r.perMinute)+'/min. Reassign excess capacity.');
    a.sent.set(id,sent+amount); into.planned+=amount;
    return [{a,b,into,amount,id,route:i}];
  });
  for(const j of jobs)for(const [id,input] of j.inputs) fed.set(id,(fed.get(id)??0)+Math.max(0,input.amount*j.design-input.planned));
  for(const [id,need] of external){
    const supply=Math.min(need,board.feedCaps?(board.feedCaps[id]??0):need,limits[id]??(profile.cappedInputs?0:need));
    external.set(id,supply);
    if(supply+epsilon<need)issues.push(itemName(id)+' lacks '+rate(need-supply)+'/min. Increase the measured feed to '+rate(need)+'/min to restore design capacity.');
  }
  for(const j of jobs)for(const [id,input] of j.inputs){
    const open=Math.max(0,input.amount*j.design-input.planned);
    input.supply=open*(external.get(id)??0)/(fed.get(id)||1);
  }
  let stable=false;
  for(let iteration=0;iteration<Math.min(jobs.length+128,512);iteration++){
    for(const j of jobs) for(const input of j.inputs.values())input.received=input.supply;
    for(const {a,into,amount} of links)into.received+=a.design?amount*a.cycles/a.design:0;
    stable=true;
    for(const j of jobs){
      let next=j.capacity;
      for(const input of j.inputs.values())next=Math.min(next,input.received/input.amount);
      if(next<j.cycles-epsilon)stable=false;
      j.cycles=next;
    }
    if(stable)break;
  }
  if(!stable)issues.push('Feedback loop has not settled. Check starter stock and routing before relying on output.');
  for(const j of jobs){
    for(const [id,n] of j.r.outputs)output.set(id,(output.get(id)??0)+n*j.cycles);
    for(const [id,n] of j.r.inputs)output.set(id,(output.get(id)??0)-n*j.cycles);
    if(j.cycles+epsilon<j.capacity){
      const limiting=[...j.inputs].sort((a,b)=>a[1].received/a[1].amount-b[1].received/b[1].amount)[0];
      if(limiting)issues.push(j.label+' at '+rate(j.cycles)+' / '+rate(j.design)+' cycles/min. Route '+rate(limiting[1].amount*j.design-limiting[1].received)+'/min more '+itemName(limiting[0])+' or repair upstream supply.');
    }
  }
  for(const [id,n] of counts){
    const max=facilityLimit(id,board.region,unlocked);
    if(max!==undefined&&n>max)issues.push(facilityName(id)+' exceeds the regional limit by '+(n-max)+'. Remove excess units or research the next tier.');
  }
  if(unused)issues.push(unused+' manual or unassigned routes excluded. Assign matching formulas and reconnect to model their rates.');
  const over=profile.power===null?0:Math.max(0,power.totalPower-profile.power);
  if(over)issues.unshift('Draw exceeds your budget by '+over+' W. Add power or remove load before relying on rates.');
  if(profile.tiles!==null&&tiles>profile.tiles)issues.unshift('Facilities exceed your tile budget by '+(tiles-profile.tiles)+'. Use the space objective.');
  if(power.uncoveredIds.size)issues.unshift(power.uncoveredIds.size+' powered facilities outside coverage. Auto-power can restore their cycles if connected to the grid.');
  const realized:Flow[]=[...output].filter(([,n])=>n>epsilon);
  return {jobs,issues,stable,over,tiles,power,realized,summary,external:[...external] as Flow[],links:links.length,allocations:links};
}
