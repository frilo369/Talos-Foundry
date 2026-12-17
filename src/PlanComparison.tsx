import {useState} from 'react';
import {comparePlans,transfers} from './advisor';
import {itemName,rate} from './catalog';
import type {Options} from './engine';
import type {SavedLine} from './base';

export function Objectives({input,apply}:{input:Options;apply:(o:Options)=>void}){
 const [result,show]=useState<{base:Options;rows:ReturnType<typeof comparePlans>}>();
 const [error,setError]=useState('');
 return <details className="panel development"><summary>Compare power, footprint, facility count and inputs</summary>
 <p>Recalculate all four priorities using whole machines and the current targets. Footprints exclude transport, utilities and terrain. A smaller footprint may still require a larger grid for routing.</p>
 <button className="button outline" onClick={()=>{
   try{show({base:input,rows:comparePlans(input)});setError('')}catch(e){setError((e as Error).message)}
 }}>Compare plans</button>
 {error&&<p role="alert">{error}</p>}
 {result?.base===input&&<table><thead><tr><th>Priority</th><th>Units</th><th>W</th><th>Tiles</th><th>Feed / min</th><th>Result</th></tr></thead>
 <tbody>{result.rows.map(({plan:p,options:o,remaining})=><tr key={o.priority}>
 <td>{o.priority}</td><td>{p.machines}</td><td>{rate(p.power)}</td><td>{p.area}</td>
 <td>{p.feed.map(([id,n])=>rate(n)+' '+itemName(id)).join(', ')||'—'}</td>
 <td>{p.missing.length?p.missing.map(([id,n])=>rate(n)+' '+itemName(id)+' short').join(', '):remaining<0?'Over site cap':<button className="button outline small" onClick={()=>apply(o)}>Use {o.priority}</button>}</td>
 </tr>)}</tbody></table>}</details>;
}
export function Network({lines}:{lines:SavedLine[]}){
 const links=transfers(lines);
 if(!lines.some(l=>l.active))return null;
 return <details className="panel development"><summary>Regional supply matches · {links.length}</summary>
 <p>Uses saved active lines. Reserve output for each site's own inputs first. Confirm spare output, depot access and transfer capacity before diverting goods. Matches are suggestions only.</p>
 {links.map(l=><p key={[l.item,l.from,l.to].join('/')}>{l.from} → {l.to} · {rate(l.amount)} {itemName(l.item)}/min</p>)}
 {!links.length&&<p>No same-region outputs match another site's outstanding inputs.</p>}</details>;
}
