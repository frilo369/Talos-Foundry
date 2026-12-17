import {CompareRuns,type RunContext} from './CompareRuns';
import {useMemo,useState} from 'react';
import {useInventory} from './Inventory';
import {plausible} from './player';
import type {Saved} from './Library';
import {facilityName,itemName,rate,type Flow} from './catalog';
import {boardLinkSummary,dimensions,powerCoverage} from './layout';
import {signature} from './editor';
import {affectedRecords,baseline,current} from './catalogChanges';
import {revision,version} from '../data/intelligence.json';

export function Bookmarks({copy,notify}:{copy:(code:string)=>void;notify:(text:string)=>void}){
 const {player,update}=useInventory();
 const [name,setName]=useState(''),[code,setCode]=useState(''),[server,setServer]=useState('Americas/Europe');
 const bookmarks=player.bookmarks;
 return <details className="panel development"><summary>Saved game codes · {bookmarks.length}</summary>
 <form className="dev-controls" onSubmit={e=>{
   e.preventDefault();
   if(!name.trim()||!plausible(code.trim()))return notify('Enter a title and a code with an EF01 or EFO01 prefix and valid suffix characters.');
   if(bookmarks.some(b=>b.code===code.trim()))return notify('This code is already bookmarked.');
   update({...player,bookmarks:[{code:code.trim(),name:name.trim(),server},...bookmarks]});setCode('');setName('');
 }}>
 <input required maxLength={80} placeholder="Title" value={name} onChange={e=>setName(e.target.value)}/>
 <input required style={{width:245}} maxLength={64} placeholder="Game-issued code" value={code} onChange={e=>setCode(e.target.value)}/>
 <select aria-label="Bookmark server" value={server} onChange={e=>setServer(e.target.value)}><option>Americas/Europe</option><option>Asia</option><option>China</option></select>
 <button className="button primary">Bookmark</button></form>
 {bookmarks.map(b=><div className="dev-controls" key={b.code}>{b.name} · {b.server}<code>{b.code}</code>
 <button className="button outline" onClick={()=>copy(b.code)}>Copy</button>
 <button className="button outline" onClick={()=>update({...player,bookmarks:bookmarks.filter(x=>x!==b)})}>Remove</button></div>)}</details>;
}
const flows=(f:Flow[])=>f.map(([id,n])=>rate(n)+' '+itemName(id)).join(', ')||'—';
export function describe(entry:Saved){
 const board=entry.board,s=boardLinkSummary(board),power=powerCoverage(board);
 const area=board.pieces.reduce((n,p)=>{const d=dimensions(p);return n+d.width*d.height},0);
 const input=flows(s.externalInputs),output=flows(s.finalOutputs);
 return {entry,input,output,area,power:power.totalPower,search:[entry.name,entry.code,board.region,board.zone,input,output,...board.pieces.map(p=>facilityName(p.facility))].join(' ').toLowerCase()};
}
export function SavedView({saved,render,context}:{saved:Saved[];context:RunContext;render:(rows:Saved[])=>React.ReactNode}){
 const [search,setSearch]=useState(''),[sort,setSort]=useState('Library order'),[ids,setIds]=useState<string[]>([]),[tiles,setTiles]=useState(''),[watts,setWatts]=useState('');
 const all=useMemo(()=>saved.map(describe),[saved]);
 const [first,second]=ids.map(id=>saved.find(entry=>entry.id===id));
 const rows=all.filter(r=>r.search.includes(search.trim().toLowerCase())&&(!tiles||r.area<=+tiles)&&(!watts||r.power<=+watts));
 if(sort!=='Library order')rows.sort((a,b)=>sort==='Name'?a.entry.name.localeCompare(b.entry.name):sort==='Power'?a.power-b.power:a.area-b.area);
 return <><div className="dev-controls">
 <input placeholder="Site, product or facility" aria-label="Search layouts" value={search} onChange={e=>setSearch(e.target.value)}/>
 <select aria-label="Layout order" value={sort} onChange={e=>setSort(e.target.value)}>{['Library order','Name','Power','Footprint'].map(s=><option key={s}>{s}</option>)}</select>
 <input type="number" min="0" placeholder="Max tiles" value={tiles} onChange={e=>setTiles(e.target.value)}/>
 <input type="number" min="0" placeholder="Max W" value={watts} onChange={e=>setWatts(e.target.value)}/></div>
 {saved.length>0&&<details className="panel development"><summary>Compare two layouts · plans and timed runs</summary><div className="layout-pair">{[0,1].map(i=>{
   const row=all.find(r=>r.entry.id===ids[i]);
   return <div key={i}><select aria-label={'Reference '+(i+1)} value={ids[i]??''} onChange={e=>{const next=ids.slice();next[i]=e.target.value;setIds(next)}}>
     <option value="">Choose layout {i?'B':'A'}…</option>{saved.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select>
   {row&&<><p>{row.entry.board.zone} · {row.power} W · {row.area} facility tiles</p><p>Feed/min · {row.input}</p><p>Output/min · {row.output}</p>
   <svg width="100%" height="190" viewBox={'0 0 '+row.entry.board.width+' '+row.entry.board.height}>
     <rect width="100%" height="100%" fill="#0d1821"/>{row.entry.board.blocked?.map(c=><rect key={c.x+','+c.y} x={c.x} y={c.y} width={1} height={1} fill="#b67060"/>)}{row.entry.board.pieces.map(p=><rect key={p.id} x={p.x} y={p.y} {...dimensions(p)} fill="#82caba" stroke="#172f30" strokeWidth=".14"><title>{facilityName(p.facility)}</title></rect>)}
     {row.entry.board.routes.map((r,j)=><polyline key={j} points={r.cells.map(c=>(c.x+.5)+','+(c.y+.5)).join(' ')} stroke={r.pipe?'#76dbff':'#ffed7a'} fill="none" strokeWidth=".54"/>)}</svg></>}</div>;
 })}</div>{first&&second&&<>
    {signature(first.board)===signature(second.board)&&<p>Same layout, routing and run settings.</p>}
    <CompareRuns key={JSON.stringify(ids)} first={first} second={second} context={context}/>
  </>}</details>}
 {render(rows.map(r=>r.entry))}{saved.length>0&&!rows.length&&<p>No layouts match these limits.</p>}</>;
}
export function Revision({entry}:{entry:Saved}){
 if(entry.revision===revision)return <small>v{version} · table snapshot {revision.slice(0,7)}</small>;
 if(!current||entry.revision!==baseline)return <small>Older or unknown data · review in Studio</small>;
 const hits=affectedRecords(entry.board);
 return <small>Earlier snapshot · {hits.length?'Review changes to '+hits.map(c=>c.name).join(', '):'No matching catalog changes. Recheck site conditions.'}</small>;
}
