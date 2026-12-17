import {useState} from 'react';
import type {Board} from './layout';
import {itemName,rate,type Region} from './catalog';
import type {Profile} from './systems';
import {simulate} from './simulation';
import {forecast,initialRun,type Scenario} from './forecast';
import {useInventory} from './Inventory';
import type {Saved} from './Library';

export type RunContext={profile:Profile;region:Region;limits:Record<string,number>};

function evaluate(board:Board,settings:Scenario,stock:Record<string,number>,context:RunContext){
  const model=simulate(board,context.profile,context.region===board.region?context.limits:{});
  const result=forecast(model,settings,stock);
  const outputs=new Map(model.summary.finalOutputs.map(([id])=>[id,result.made.get(id)??0]));
  return {outputs,issues:model.issues,missing:model.summary.unroutedInternal.length,used:result.used,power:model.power.totalPower,tiles:model.tiles};
}
function compare(first:Saved,second:Saved,settings:Scenario,stock:Record<string,number>,context:RunContext){
  return [evaluate(first.board,settings,stock,context),evaluate(second.board,settings,stock,context)] as const;
}
export function CompareRuns({first,second,context}:{first:Saved;second:Saved;context:RunContext}){
  const {owned}=useInventory();
  const [source,setSource]=useState('');
  const [minutes,setMinutes]=useState(60);
  const [inventory,setInventory]=useState(false);
  const [state,setState]=useState<{data:ReturnType<typeof compare>;stock:typeof owned;profile:Profile;limits:Record<string,number>;region:Region}>();
  const [error,setError]=useState('');
  const settings={...initialRun,...(source==='a'?first.board.scenario:source==='b'?second.board.scenario:initialRun),minutes,inventory};
  const data=state&&state.profile===context.profile&&state.region===context.region&&state.limits===context.limits&&
    (!inventory||state.stock===owned)?state.data:undefined;
  function reset(){setState(undefined);setError('')}
  const rows=(key:'outputs'|'used')=>data&&[...new Set([...data[0][key].keys(),...data[1][key].keys()])].map(id=>{
    const a=data[0][key].get(id)??0,b=data[1][key].get(id)??0;
    return <tr key={id}><td>{itemName(id)}</td><td>{rate(a)}</td><td>{rate(b)}</td><td>{b>a?'+':''}{rate(b-a)}</td></tr>;
  });
  return <section className="compare-runs"><h3>Run both layouts under the same conditions</h3>
    <p>Each starts independently with the same profile. Saved supply ceilings still apply. Current planner limits apply to {context.region}. Other regions use their saved limits and your profile rules.</p>
    <form className="dev-controls" onSubmit={e=>{
      e.preventDefault();reset();
      try{setState({data:compare(first,second,settings,owned,context),stock:owned,...context})}
      catch(e){setError((e as Error).message)}
    }}>
      <label>Minutes<input type="number" required min={1} max={10080} value={minutes||''} onChange={e=>{setMinutes(+e.target.value);reset()}}/></label>
      <select value={source} aria-label="Shared storage rules" onChange={e=>{setSource(e.target.value);reset()}}>
        <option value="">Unlimited space</option>
        {first.board.scenario&&<option value="a">Use A storage & collection</option>}
        {second.board.scenario&&<option value="b">Use B storage & collection</option>}
      </select>
      <label><input type="checkbox" checked={inventory} onChange={e=>{setInventory(e.target.checked);reset()}}/>Use profile stock</label>
      <button className="button primary small">Compare runs</button>
    </form>
    {error&&<p role="alert">{error}</p>}
    {data&&<>
      <p role="status">A · {first.name} vs B · {second.name} over {minutes} min</p>
      <p>Continuous, fixed route shares. Assumes primed loops and powered pylons. Excludes travel time and manual logistics. Review any incomplete links before relying on these totals.</p>
      <table><thead><tr><th>Measure</th><th>A</th><th>B</th><th>B − A</th></tr></thead>
      <tbody>{(['power','tiles','missing'] as const).map((key,i)=><tr key={key}><td>{['Draw (W)','Facility tiles','Unrouted materials'][i]}</td><td>{data[0][key]}</td><td>{data[1][key]}</td><td>{data[1][key]-data[0][key]}</td></tr>)}
      <tr><th colSpan={4}>Final output · units</th></tr>{rows('outputs')}
      <tr><th colSpan={4}>External input used · units</th></tr>{rows('used')}</tbody></table>
      {data.map((d,i)=>d.issues.length>0&&<details key={i}><summary>{i?'B':'A'} · {d.issues.length} flow warnings</summary>
        <ul>{d.issues.map((issue,n)=><li key={n}>{issue}</li>)}</ul></details>)}
    </>}
  </section>;
}
