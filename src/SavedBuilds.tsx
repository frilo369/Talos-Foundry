import './savedBuilds.css';
import {useState} from 'react';
import {Copy} from 'lucide-react';
import {rate,itemName} from './catalog';
import {copyText} from './LayoutStudio';
import {old,type Listing} from './siteCodes';
import {alternatives,buildId,compareBuilds,readBuilds,steps,type Metric} from './buildComparison';

import {savedBuildKey as storage} from './siteBackup';
type Notify=(message:string)=>void;
export function useBuilds(notify:Notify){
  const [saved,setSaved]=useState<Listing[]>(()=>{
    try{return readBuilds(localStorage.getItem(storage)??'[]')}catch{return []}
  });
  const [selected,select]=useState('');
  const [,bump]=useState(0);
  const placed=(id:string)=>localStorage.getItem(id)==='1';
  function mark(id:string,value:boolean){
    try{
      if(value)localStorage.setItem(id,'1');else localStorage.removeItem(id);
      bump(n=>n+1);
    }catch{notify('Could not save placement progress.')}
  }
  function store(next:Listing[]){
    try{
      localStorage.setItem(storage,JSON.stringify(next));
      setSaved(next);
      return true;
    }catch{notify('Could not save builds. Check local storage space.');return false}
  }
  function save(p:Listing){
    const id=buildId(p);
    if(!saved.some(x=>buildId(x)===id)&&!store([p,...saved]))return;
    select(id);
    notify('Saved a copy in My builds.');
  }
  return {saved,save,select,selected,mark,placed,remove:(p:Listing)=>store(saved.filter(x=>x!==p))};
}
export type Builds=ReturnType<typeof useBuilds>;

function Metrics({rows}:{rows:Metric[]}){
  const fmt=(n:number|undefined,u:string)=>n===undefined?'—':rate(n)+u;
  return <div className="sb-table"><table><thead><tr><th>Metric</th><th>Saved</th><th>Candidate</th><th>Change</th></tr></thead>
    <tbody>{rows.map(({label,before,after,unit},i)=>{
      const delta=before===undefined||after===undefined?undefined:after-before;
      return <tr key={i}><th>{label}</th><td>{fmt(before,unit)}</td><td>{fmt(after,unit)}</td>
        <td>{delta!==undefined&&delta>0?'+':''}{fmt(delta,unit)}</td></tr>;
    })}</tbody></table></div>;
}

type Props={builds:Builds;plans:Listing[];server:string;notify:Notify;link:React.MouseEventHandler<HTMLAnchorElement>};
function Review({base,builds,plans,notify,link}:Props&{base:Listing}){
  const [remove,setRemove]=useState(false);
  const [choice,setChoice]=useState('');
  const outputs=Object.keys(base.outputs??{}).sort((a,b)=>Number(a==='item_liquid_sewage')-Number(b==='item_liquid_sewage'));
  const [target,setTarget]=useState(outputs[0]??'');
  const [amount,setAmount]=useState('');
  const goal=base.parts.module&&Number(amount)>0&&Number(amount)<=100000?Number(amount):0;
  const candidates=alternatives(base,plans,target);
  const other=candidates.find(p=>buildId(p)===choice)??candidates[0];
  const diff=other&&compareBuilds(base,other,target,goal);
  const all=steps(base);
  const pending=all.filter(s=>!builds.placed(s.id));
  const next=pending[0];
  return <div className="sb-review">
    <section className="panel">
      <div className="sg-line"><h2>{base.name}</h2>
        <a href={base.source} target="_blank" rel="noreferrer" onClick={link}>Source ↗</a></div>
      <small>{base.author} · {base.date??'Archive'} {old(base)&&' · May have expired'}</small>
      <p>{base.note}</p>
      <progress aria-label="Build progress" value={all.length-pending.length} max={all.length}/>
      <div className="sg-line"><b>{all.length-pending.length} / {all.length} placed</b>
        {next?<button className="button primary small" onClick={()=>void copyText(next.code,'next code',notify)}>
          <Copy size={14}/> Copy next · {next.name} #{next.number}</button>:<b>Build complete</b>}</div>
      <details open={all.length===1}><summary>Placement checklist · {pending.length} remaining</summary>
        {all.map(s=><div key={s.id} className="sg-code">
          <label><input type="checkbox" checked={builds.placed(s.id)} onChange={e=>builds.mark(s.id,e.target.checked)}/> {s.name} #{s.number}</label>
          <code>{s.code}</code><button className="button small outline" onClick={()=>void copyText(s.code,'blueprint code',notify)}>Copy</button>
        </div>)}
      </details>
    </section>
    <section className="panel">
      <h2>Compare with the catalog</h2>
      <p>{base.parts.module?'Item lines reporting the selected output.':'Whole plans covering exactly the same sites.'} Revisions appear first. Saved codes stay unchanged.</p>
      {outputs.length>0&&<label>Focus output<select value={target} onChange={e=>{setTarget(e.target.value);setChoice('');setAmount('')}}>
        {outputs.map(id=><option key={id} value={id}>{itemName(id)}</option>)}</select></label>}
      {other&&diff?<>
        <label>Candidate<select value={buildId(other)} onChange={e=>setChoice(e.target.value)}>
          {candidates.map(p=><option key={buildId(p)} value={buildId(p)}>{p.name} · {p.author} · {p.date??'Archive'}</option>)}</select></label>
        {base.parts.module&&<><label>Target per minute<input type="number" min="0" max="100000" step="any" value={amount}
          placeholder="One copy each" onChange={e=>setAmount(e.target.value)}/></label>
          {amount&&!goal&&<p>Enter a rate above zero up to 100,000. Showing one copy each.</p>}
          {goal>0&&<p>Totals assume whole copies at full speed with independent inputs. Check space for connections and shared supply limits.</p>}</>}
        <div className="sg-line"><b>{diff.added.length} new codes · {diff.shared} matching codes per set</b>
          <a href={other.source} target="_blank" rel="noreferrer" onClick={link}>Candidate source ↗</a></div>
        {old(other)&&<p>Candidate codes may have expired.</p>}
        <Metrics rows={diff.metrics}/>
        <p>Changes are candidate minus saved. A dash means unreported. Negative net power requires an external supply.</p>
        {!!diff.outputs.length&&<details><summary>Other outputs</summary><Metrics rows={diff.outputs}/></details>}
        {!!diff.inputs.length&&<details><summary>Required inputs</summary><Metrics rows={diff.inputs}/></details>}
        <p>{other.note}</p>
        {!!diff.added.length&&<details><summary>New codes by site</summary>{diff.added.map(s=><div className="sg-code" key={s.id}>
          <span>{s.name} #{s.number}</span><code>{s.code}</code>
          <button className="button small outline" onClick={()=>void copyText(s.code,'blueprint code',notify)}>Copy</button></div>)}</details>}
        <div className="sg-line">{builds.saved.some(x=>buildId(x)===buildId(other))?
          <button className="button small outline" onClick={()=>builds.select(buildId(other))}>View saved candidate</button>:
          <button className="button small primary" onClick={()=>builds.save(other)}>Save candidate separately</button>}</div>
      </>:<p>No other matching plan in the current catalog.</p>}
    </section>
    {remove?<div className="sg-line">Remove this saved copy? Placement checks will remain.
      <button className="button small outline" onClick={()=>setRemove(false)}>Cancel</button>
      <button className="button small primary" onClick={()=>builds.remove(base)}>Confirm removal</button></div>:
      <button className="button small outline" onClick={()=>setRemove(true)}>Remove saved copy</button>}
  </div>;
}

export function SavedBuilds(props:Props){
  const {builds,server}=props;
  const saved=builds.saved.filter(p=>p.server===server);
  const active=saved.find(p=>buildId(p)===builds.selected)??saved[0];
  if(!active)return <p className="panel sb-empty">No saved builds for {server}. Choose Save build on a mega base or item line to keep its current codes and compare future changes.</p>;
  return <div className="sg-layout"><aside className="panel"><h3>My builds · {saved.length}</h3>
    {saved.map(p=>{
      const parts=steps(p);
      return <button key={buildId(p)} aria-pressed={active===p} onClick={()=>builds.select(buildId(p))}>{p.name}
        <small>{p.date??'Archive'} · {parts.filter(s=>builds.placed(s.id)).length}/{parts.length} placed</small></button>;
    })}</aside><Review key={buildId(active)} base={active} {...props}/></div>;
}
