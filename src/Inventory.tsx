import {createContext,useContext,useState} from 'react';
import {development,targets,type Player} from './player';
import {itemIndex,gather} from './systems';
import {itemName,recipes,type Flow} from './catalog';

export const PlayerContext=createContext<{player:Player;update:(p:Player)=>void}>(null!);
export function useInventory(){
  const {player,update}=useContext(PlayerContext);
  function setOwned(values:Player['stock']){
    const stock=Object.fromEntries(Object.entries(values).filter(([,v])=>v>=1&&v<=Number.MAX_SAFE_INTEGER).map(([k,v])=>[k,Math.floor(v)]));
    update({...player,stock});
  }
  return {player,update,owned:player.stock,setOwned};
}
function Stock({id}:{id:string}){
  const {owned,setOwned}=useInventory();
  return <input aria-label={'Inventory '+itemName(id)} type="number" min="0" placeholder="0" value={owned[id]??''}
    onChange={e=>setOwned({...owned,[id]:e.target.valueAsNumber})}/>;
}
export function Inventory(){
  const [query,setQuery]=useState('');
  const {owned}=useInventory();
  const list=itemIndex.filter(i=>query.trim()?(i.name+' '+i.id).toLowerCase().includes(query.trim().toLowerCase()):owned[i.id]);
  return <details className="workspace-backup"><summary>Shared inventory · {Object.keys(owned).length} items</summary>
    <p className="compact">Each estimate uses the same stock. Plans never spend it automatically.</p>
    <input placeholder="Find an item or ID" aria-label="Find inventory item" value={query} onChange={e=>setQuery(e.target.value)}/>
    <ul className="stock-list">{list.slice(0,50).map(i=><li key={i.id}><span>{i.name}<small>{i.id}</small></span><Stock id={i.id}/></li>)}</ul>
    {list.length>50&&<small>Showing 50 of {list.length}. Narrow the search.</small>}</details>;
}
export function Development({planMaterials}:{planMaterials:(inputs:Flow[],hours:number)=>void}){
  const {player:p,update}=useInventory();
  const {rows,sanity,days}=development(p);
  const factory=rows.filter(r=>r.need&&recipes.some(f=>f.outputs.some(([id])=>id===r.id)));
  const [day,setDay]=useState(0);
  const current=Math.min(day,days.length-1);
  return <section className="panel development"><h2>Promotion & tuning</h2>
    <p>Choose the steps you still need. Costs exclude leveling, skills and optional upgrades.</p>
    <div className="dev-controls"><select aria-label="Add development goal" value="" onChange={e=>update({...p,goals:[...p.goals,{id:e.target.value,from:0,to:4}]})}>
      <option disabled value="">Add operator or weapon…</option>{targets.map(t=><option key={t.id} value={t.id} disabled={p.goals.some(g=>g.id===t.id)}>{t.name} · {t.kind} {t.name==='Endministrator'?t.id.slice(-1):''}</option>)}</select>
      <label>Available stages <select value={p.level} onChange={e=>update({...p,level:+e.target.value})}>{[0,20,40,60,80,85].map(l=><option key={l} value={l}>{l?'Through Lv. '+l:'None confirmed'}</option>)}</select></label>
      <label>Sanity / day <input type="number" min="0" placeholder="Optional" value={p.daily||''} onChange={e=>update({...p,daily:Math.max(0,Math.floor(+e.target.value))})}/></label></div>
    {p.goals.map(g=>{
      const t=targets.find(t=>t.id===g.id)!;
      const change=(from:number,to:number)=>update({...p,goals:p.goals.map(x=>g===x?{...g,from,to}:x)});
      return <div key={g.id} className="dev-controls"><strong>{t.name} · {t.kind}</strong>
        <label>First <select value={g.from} onChange={e=>change(+e.target.value,g.to)}>{t.steps.map((s,i)=><option key={i} disabled={i>=g.to} value={i}>Lv. {s.level}</option>)}</select></label>
        <label>Last <select value={g.to} onChange={e=>change(g.from,+e.target.value)}>{t.steps.map((s,i)=><option key={i} disabled={i<g.from} value={i+1}>Lv. {s.level}</option>)}</select></label>
        <button className="button outline" onClick={()=>update({...p,goals:p.goals.filter(x=>x!==g)})}>Remove</button></div>;
    })}
    {!!rows.length&&<><h3>{sanity} Sanity for listed runs · {rows.filter(r=>r.need&&!r.runs.length).length} materials need other sources</h3>
    <p>Assumes every stage through the selected level is available. Minimum cost per material using fixed single-item rewards within the daily limit. Choose the indicated reward. Random drops and bonuses excluded.</p>
    {days.length>0&&<div className="dev-controls"><select aria-label="Schedule day" value={current} onChange={e=>setDay(+e.target.value)}>{days.map((d,i)=><option key={i} value={i}>Day {i+1} of {days.length} · {d.spent} Sanity</option>)}</select>
      {[...days[current].tasks].map(([k,n])=><span key={k}>{n} × {k.split(' · ')[0]} for {itemName(k.split(' · ')[1])}</span>)}</div>}
    <table><thead><tr><th>Material</th><th>Need</th><th>Owned</th><th>Missing</th><th>Source / runs</th></tr></thead>
    <tbody>{rows.map(r=><tr key={r.id}><td>{itemName(r.id)}</td><td>{r.n}</td><td><Stock id={r.id}/></td><td>{r.need}</td>
    <td>{!r.need?'Covered':r.runs.length?r.runs.map(({stage,count,each})=><div key={stage.reward}>{count} × {stage.name} · Lv. {stage.level} · {each} per run · {count*stage.cost} Sanity</div>):gather[r.id]?.replace(/<[^>]*>/g,'')||'Check access, budget or another source'}</td></tr>)}</tbody></table>
    {!!factory.length&&<button className="button primary" onClick={()=>planMaterials(factory.map(r=>[r.id,r.need]),1)}>Plan factory materials over one hour</button>}</>}
  </section>;
}
