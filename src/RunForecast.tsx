import {useEffect,useMemo,useState} from 'react';
import {itemName,rate} from './catalog';
import {alternatives,forecast,initialRun,outlets,readScenario,type Model,type Scenario} from './forecast';
import {useInventory} from './Inventory';
import {download} from './download';

type Run=ReturnType<typeof forecast>;
type Props={model:Model;settings?:Scenario;save:(s:Scenario)=>void;focus:(id:string)=>void};
const minutes=(n:number)=>rate(n)+' min';

function report(s:Scenario,r:Run){
  return ['TALOS FOUNDRY · TIMED FORECAST',minutes(s.minutes)+' · '+(s.inventory?'Shared starting inventory':'Continuous external supply'),
    'Queue per route · '+(s.buffer??'Unlimited')+' · Collection · '+(s.collect?minutes(s.collect):'None'),
    'Continuous estimate with fixed route shares and immediate transfer. Unrouted products go to output storage.',
    'Assumes primed loops, active environments and powered pylons. Manual logistics excluded.',
    '', 'OUTPUTS',...[...r.made].map(([id,n])=>itemName(id)+' · made '+rate(n)+' · remaining '+rate(r.held.get(id)??0)+' · free space at start '+(s.space[id]??'Unlimited')),
    '', 'INPUTS',...[...r.used].map(([id,n])=>itemName(id)+' · '+rate(n)),
    '', 'ROUTES',...r.lanes.map(l=>'#'+l.number+' · '+itemName(l.id)+' · delivered '+rate(l.delivered)+' · peak '+rate(l.peak)+' · queued '+rate(l.stored)),
    '', 'MACHINES',...r.machines.map(m=>m.label+' · '+rate(m.cycles)+' cycles · '+rate(m.minutes/s.minutes*100)+'% of design'),
    '', 'TIMELINE',...r.events.map(e=>minutes(e.minute)+' · '+e.message)].join('\n');
}

export function RunForecast({model,settings,save,focus}:Props){
  const {owned}=useInventory();
  const [draft,setDraft]=useState(settings??initialRun);
  const [run,setRun]=useState<{model:Model;draft:Scenario;stock:typeof owned;result:Run}>();
  const [error,setError]=useState('');
  const [comparison,setComparison]=useState<{source:Run;choices:ReturnType<typeof alternatives>}>();
  useEffect(()=>{
    setDraft(settings??initialRun);setError('');
  },[settings]);
  const [page,setPage]=useState(0);
  const outputs=useMemo(()=>[...new Set(outlets(model).map(o=>o.id))],[model]);
  const result=run?.model===model&&run.draft===draft&&(!draft.inventory||owned===run.stock)?run.result:undefined;
  const patch=(values:Partial<Scenario>)=>{setDraft({...draft,...values});setError('')};

  const first=result?.events.find(e=>!e.message.startsWith('Collected'));
  const [product,setProduct]=useState('');
  const id=outputs.includes(product)?product:outputs[0];
  const maximum=result?result.segments.reduce((n,s)=>Math.max(n,s.rates.get(id)??0),0):0;
  return <details className="forecast">
    <summary>Timed forecast · stock & storage</summary>
    <p>Test a collection schedule without spending inventory. Routes start empty. Fixed shares move continuously with no travel delay. Loops assume starter material. Unrouted output goes to storage, including disconnected intermediates.</p>
    <p>Each route keeps its design share. A partially connected input can stall its receiver. See Flow check for missing connections.</p>
    <p>Blank limits mean unlimited space. Enter your own measurements. A zero route buffer stops upstream production immediately when a receiver stalls.</p>
    <form onSubmit={e=>{
      e.preventDefault();
      try{
        const result=forecast(model,draft,owned);
        setRun({model,draft,result,stock:owned});setError('');setPage(0);
      }catch(e){setRun(undefined);setError((e as Error).message)}
    }}>
      <div className="dev-controls">
        <label>Run minutes<input type="number" min="1" max="10080" required value={draft.minutes||''} onChange={e=>patch({minutes:+e.target.value})}/></label>
        <label>Collect every<input type="number" min="1" max="10080" placeholder="Never" value={draft.collect??''} onChange={e=>patch({collect:e.target.value?+e.target.value:undefined})}/>min</label>
        <label>Units per route<input type="number" min="0" step="any" placeholder="No cap" value={draft.buffer??''} onChange={e=>patch({buffer:e.target.value?+e.target.value:undefined})}/></label>
      </div>
      <label className="check"><input type="checkbox" checked={draft.inventory} onChange={e=>patch({inventory:e.target.checked})}/>Limit external feeds to current profile stock</label>
      {draft.inventory&&<p>{model.external.map(([key])=>itemName(key)+' × '+rate(owned[key]??0)).join(' · ')||'No external feed'}</p>}
      {outputs.length>0&&<div className="dev-controls">{outputs.map(key=><label key={key}>{itemName(key)} free space
        <input type="number" min="0" step="any" placeholder="No cap" value={draft.space[key]??''} onChange={e=>{
          const space={...draft.space};
          if(e.target.value)space[key]=+e.target.value;else delete space[key];
          patch({space});
        }}/></label>)}</div>}
      <div className="dev-controls">
        <button className="button primary small">Run forecast</button>
        <button type="button" className="button outline small" onClick={()=>{
          try{save(readScenario(draft));setError('')}catch(e){setError((e as Error).message)}
        }}>Keep settings on grid</button>
        <button type="button" className="button outline small" onClick={()=>{setDraft(initialRun);setError('')}}>Reset fields</button>
      </div>
    </form>
    <small>{JSON.stringify(settings)===JSON.stringify(draft)?'These settings are on the grid. Save a layout to keep them in the library.':'Select Keep settings on grid before saving a layout.'} Links include saved settings and exclude stock counts.</small>
    {error&&<p role="alert">{error}</p>}
    {result&&<>
      <p role="status">{first?'First limit at '+minutes(first.minute)+' · '+first.message:'No storage or stock limit reached during this run.'} Check existing flow warnings for other constraints.</p>
      <table><thead><tr><th>Output</th><th>Produced</th><th>Collected</th><th>In storage</th></tr></thead>
        <tbody>{[...result.made].map(([key,n])=><tr key={key}><td>{itemName(key)}</td><td>{rate(n)}</td><td>{rate(n-(result.held.get(key)??0))}</td><td>{rate(result.held.get(key)??0)}</td></tr>)}</tbody></table>
      {id&&<><div className="dev-controls"><select aria-label="Forecast chart product" value={id} onChange={e=>setProduct(e.target.value)}>{outputs.map(key=><option value={key} key={key}>{itemName(key)}</option>)}</select>
        <span>Peak {rate(maximum)}/min · Average {rate((result.made.get(id)??0)/draft.minutes)}/min</span></div>
        <svg role="img" aria-label={itemName(id)+' output over time'} viewBox="0 0 500 48" preserveAspectRatio="none">
          {result.segments.map(segment=>{
            const n=segment.rates.get(id)??0,height=maximum?48*n/maximum:0;
            return <rect key={segment.start} x={500*segment.start/draft.minutes} y={48-height} width={500*(segment.end-segment.start)/draft.minutes} height={height} fill="#78d5bf">
              <title>{minutes(segment.start)} – {minutes(segment.end)} · {rate(n)}/min</title></rect>
          })}
        </svg><div className="forecast-scale"><span>0 min</span><span>{minutes(draft.minutes/2)}</span><span>{minutes(draft.minutes)}</span></div></>}
      {(draft.inventory||Object.keys(draft.space).length>0)&&<>
        <button className="button outline small" onClick={()=>{
          try{setComparison({source:result,choices:alternatives(model,draft,owned,result)});setError('')}
          catch(e){setError((e as Error).message)}
        }}>Compare changes</button>
        {comparison?.source===result&&(!comparison.choices.length?<p>No output gain found by changing stock or storage independently.</p>:
          comparison.choices.map(choice=><div className="forecast-choice" key={choice.label}>
            <strong>{choice.label}</strong>
            <p>{choice.details.join(' · ')}</p>
            {[...choice.result.made].map(([key,n])=><p key={key}>{itemName(key)} · {rate(result.made.get(key)??0)} → {rate(n)} units</p>)}
            <button className="button outline small" onClick={()=>{
              setDraft(choice.scenario);setRun({model,draft:choice.scenario,stock:owned,result:choice.result});setPage(0);setError('');
            }}>Try this change</button>
          </div>))}
      </>}
      <p>External inputs used · {[...result.used].map(([key,n])=>rate(n)+' '+itemName(key)).join(' · ')||'None'}</p>
      {result.events.slice(page*6,page*6+6).map((e,i)=><div className="forecast-event" key={i}>
        <strong>{minutes(e.minute)}</strong><span>{e.message}</span>
        {e.piece&&<button className="button small outline" onClick={()=>focus(e.piece!)}>Locate</button>}</div>)}
      {result.events.length>6&&<div className="dev-controls"><button className="button outline small" disabled={!page} onClick={()=>setPage(page-1)}>Earlier</button>
        {page+1} / {Math.ceil(result.events.length/6)}
        <button className="button outline small" disabled={(page+1)*6>=result.events.length} onClick={()=>setPage(page+1)}>Later</button></div>}
      {result.lanes.length>0&&<details><summary>Route queues · {result.lanes.length} modeled links</summary>
        <table><thead><tr><th>Route</th><th>Delivered</th><th>Peak queue</th><th>Left</th></tr></thead>
        <tbody>{result.lanes.map(l=><tr key={l.number}><td>#{l.number} · {itemName(l.id)}</td><td>{rate(l.delivered)}</td><td>{rate(l.peak)}</td><td>{rate(l.stored)}</td></tr>)}</tbody></table>
      </details>}
      <details><summary>Machines · share of planned cycles</summary>{[...result.machines].sort((a,b)=>a.minutes-b.minutes).map(m=>
        <div key={m.id} className="forecast-event"><strong>{rate(100*m.minutes/draft.minutes)}%</strong>{m.label} · {rate(m.cycles)} cycles<button className="button small outline" onClick={()=>focus(m.id)}>Locate</button></div>)}</details>
      <button className="button outline small" onClick={()=>download('talos-forecast.txt','text/plain',report(draft,result))}>Export forecast</button>
    </>}
  </details>;
}
