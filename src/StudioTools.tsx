import {RunForecast} from './RunForecast';
import {useMemo,useState} from 'react';
import { Star } from 'lucide-react';
import data from '../data/intelligence.json';
import {siteAllows,type ZoneSpec,canBuild, facilities, facilityById, facilityGroup, itemName, rate, recipes, type Facility} from './catalog';
import {billForFacilities} from './crafting';
import {autoPlacePylons,autoRouteBoard,dimensions,type Board,type Piece} from './layout';
import {missingFacilityTech,researchSet,techName,type Profile} from './systems';
import {FacilityArt, facilityIcon} from './ui';
import {simulate} from './simulation';

const bounds:Record<string,number[]>=data.artBounds;
const context:Record<string,number>=data.context;
const storage:Record<string,number>=data.storage;

export function MachineImage({piece}:{piece:Piece}){
  const icon=facilityIcon(piece.facility), box=bounds[piece.facility];
  if(!box||!icon){
    if(!piece.facility.startsWith('log_'))return null;
    const path=piece.facility.endsWith('connector')?'M-.32 0H-.18Q0-.4 .18 0H.32M0-.32V-.25M0 .08V.32':
      piece.facility.endsWith('conditioner')?'M-.28 0L0-.26L.28 0L0 .26Z':'M0-.3V.3M-.28-.24L0 0L.28-.24';
    return <path pointerEvents="none" transform={'translate('+(piece.x+.5)+' '+(piece.y+.5)+') rotate('+(piece.rotation*90)+')'}
      d={path} fill="none" stroke={piece.facility.startsWith('log_pipe')?'#79d7ea':'#f5f226'} strokeWidth=".08"/>;
  }
  const [w,h,left,top,iw,ih]=box;
  const {width,height}=dimensions(piece);
  const rotated=piece.rotation%2;
  const scale=Math.min((width-.32)/(rotated?ih:iw),(height-(height>=3?.79:.32))/(rotated?iw:ih));
  return <g pointerEvents="none" transform={'translate('+(piece.x+width/2)+' '+(piece.y+height/2-(height>=3?.25:0))+') rotate('+(piece.rotation*90)+')'}>
    <svg x={-iw*scale/2} y={-ih*scale/2} width={iw*scale} height={ih*scale} viewBox={[left,top,iw,ih].join(' ')} overflow="hidden">
      <image href={icon} width={w} height={h}/>
    </svg>
  </g>;
}

const all=[...facilities].sort((a,b)=>a.name.localeCompare(b.name));
const categories=['Production','Favorites','Recent','Processing','Assembly','Logistics','Extraction','Power','Storage','Utility','Farming','Defense','All records'];
function readIds(key:string):string[]{
  try{const ids=JSON.parse(localStorage.getItem('talos.v1.'+key)??'[]');return Array.isArray(ids)?ids.filter(id=>facilityById.has(id)):[]}
  catch{return []}
}
export function remembered(key:string,ids?:string[]){
  if(ids)try{localStorage.setItem('talos.v1.'+key,JSON.stringify(ids))}catch{return false}
  return true;
}
export function usePalette(site:ZoneSpec,profile:Profile,chosen:Facility,pick:(id:string)=>void,notify:(msg:string)=>void){
  const region=site.region;
  const [search,setSearch]=useState(''), [category,setCategory]=useState('Production');
  const [favorites,setFavorites]=useState(()=>readIds('favorites')), [recent,setRecent]=useState(()=>readIds('recent'));
  const [unlockedOnly,setUnlocked]=useState(false);
  const tech=useMemo(()=>researchSet(profile),[profile]);
  const entries=useMemo(()=>all.filter(f=>{
    if(!siteAllows(f.id,site)||!canBuild(f,region)||!((f.name+' '+f.id).toLowerCase().includes(search.trim().toLowerCase())))return false;
    if(unlockedOnly&&missingFacilityTech(f.id,tech).length)return false;
    const group=f.id.startsWith('log_')?'Logistics':facilityGroup[f.kind];
    if(category==='Favorites')return favorites.includes(f.id);
    if(category==='Recent')return recent.includes(f.id);
    if(category==='All records')return true;
    if(category==='Production')return ['Processing','Assembly','Storage','Logistics','Power'].includes(group)||['sp_hub_1','sp_sub_hub_1','pump_1','pump_2','gas_pump_1'].includes(f.id);
    return group===category;
  }).sort((a,b)=>category==='Recent'?recent.indexOf(a.id)-recent.indexOf(b.id):0),[site,region,search,category,tech,unlockedOnly,favorites,recent]);
  const costs=useMemo(()=>billForFacilities(new Map([[chosen.id,1]]),region),[chosen,region]);
  const missing=missingFacilityTech(chosen.id,tech);
  const formula=recipes.filter(r=>r.machine===chosen.id);
  const star=favorites.includes(chosen.id);
  const save=(key:string,ids:string[])=>{if(!remembered(key,ids))notify('Could not save facility preferences.')};
  function used(id:string){const ids=[id,...recent.filter(x=>x!==id)].slice(0,12);setRecent(ids);save('recent',ids)}
  const panel=<>
    <input aria-label="Search facilities" type="search" placeholder="Find facility or ID" value={search} onChange={e=>setSearch(e.target.value)}/>
    <select aria-label="Facility category" value={category} onChange={e=>setCategory(e.target.value)}>{categories.map(c=><option key={c}>{c}</option>)}</select>
    {profile.tracked&&<label className="check"><input type="checkbox" checked={unlockedOnly} onChange={e=>setUnlocked(e.target.checked)}/>Unlocked only</label>}
    <div className="pick-list">{entries.map(f=><button key={f.id} draggable onDragStart={e=>e.dataTransfer.setData('application/x-talos',f.id)} type="button" aria-pressed={chosen.id===f.id} onClick={()=>pick(f.id)} title={f.name+' · '+f.id}>
      <FacilityArt id={f.id}/><span>{f.name}{missingFacilityTech(f.id,tech).length?' · locked':''}</span><small>{f.width}×{f.height}</small>
    </button>)}{!entries.length&&<p className="muted compact">No matches. Try All records or a different search.</p>}</div>
    <div className="inline-form"><strong>{chosen.name}</strong><button className="bare-button" aria-label="Favorite facility" aria-pressed={star} onClick={()=>{
      const ids=star?favorites.filter(x=>x!==chosen.id):[chosen.id,...favorites];setFavorites(ids);save('favorites',ids);
    }}><Star size={16} fill={star?'currentColor':'none'}/></button></div>
    <div className="compact">{chosen.width}×{chosen.height} · {chosen.power} W · {chosen.ports.filter(p=>!p.out).length} in / {chosen.ports.filter(p=>p.out).length} out
      {storage[chosen.id]?' · Capacity '+storage[chosen.id]:''}
      {formula.length>0&&<div>{formula.length} formulas · {Math.min(...formula.map(f=>f.seconds))}–{Math.max(...formula.map(f=>f.seconds))} s/cycle</div>}
      <div>{costs.materials.map(([id,n])=>n+' × '+itemName(id)).join(', ')||'No construction bill in this snapshot'}</div>
      {missing.length>0&&<div className="danger">Research required · {missing.map(techName).join(' / ')}</div>}
      {context[chosen.id]!==undefined&&!(context[chosen.id]&2)&&<div className="danger">Outside the standard production quick bar. Verify placement in game.</div>}
    </div>
  </>;
  return {panel,used};
}

export function LiveBalance({board,profile,caps,apply,focus}:{apply:(next:Board)=>void;focus:(id:string)=>void;board:Board;profile:Profile;caps:Record<string,number>}){
  const result=useMemo(()=>simulate(board,profile,caps),[board,profile,caps]);
  const [preview,setPreview]=useState<{original:Board;next:Board}>();
  const [step,setStep]=useState(0);
  const next=preview?.original===board?preview.next:undefined;
  const estimate=useMemo(()=>next?simulate(next,profile,caps):undefined,[next,profile,caps]);
  if(!board.pieces.length)return null;
  const index=Math.min(step,board.pieces.length+board.routes.length-1);
  const piece=board.pieces[index],route=board.routes[index-board.pieces.length];
  const {summary,jobs,issues,realized,stable,over}=result;
  return <section className="panel balance">
    <h2>Flow check <small>{result.tiles} facility tiles · {result.links} modeled routes</small></h2>
    <details><summary>Build in game · step {index+1} of {board.pieces.length+board.routes.length}</summary>
      <p>Start at the top left (1, 1). Place facilities in order, then connect the numbered ports. Confirm terrain, power, research and feeds before starting.</p>
      {piece?<p>{facilityById.get(piece.facility)?.name} · column {piece.x+1}, row {piece.y+1} · {piece.rotation*90}° clockwise
        {piece.recipe&&' · '+recipes.find(r=>r.id===piece.recipe)?.outputs.map(([id])=>itemName(id)).join(' + ')}</p>:
        <p>{route.pipe?'Pipe':'Belt'} · output #{route.from.port} → input #{route.to.port} · {route.cells.map(c=>(c.x+1)+','+(c.y+1)).join(' → ')}</p>}
      <div className="dev-controls">
      <button className="button outline" disabled={!index} onClick={()=>setStep(index-1)}>Previous</button>
      <button className="button outline" onClick={()=>focus(piece?.id??route.from.piece)}>Locate on grid</button>
      <button className="button outline" disabled={index+1===board.pieces.length+board.routes.length} onClick={()=>setStep(index+1)}>Next</button></div>
    </details>
    <p className="compact muted">Steady state · assumes starter stock, proportional feed, active environments and connected pylons. External inputs use planner caps. Manual routes, travel time and storage transients are excluded.</p>
    {board.feedCaps&&<div className="compact"><p>Generated supply ceiling · {Object.entries(board.feedCaps).map(([id,n])=>rate(n)+' '+itemName(id)+'/min').join(', ')||'No external supply'}. Other feeds are capped at zero. Lower current planner limits still apply.</p>
      <button className="button outline small" onClick={()=>apply({...board,feedCaps:undefined})}>Use current planner limits only</button></div>}
    {jobs.length>0&&<><table><thead><tr><th>NET PRODUCT</th><th>DESIGN / MIN</th><th>ROUTED / MIN</th></tr></thead>
      <tbody>{summary.finalOutputs.map(([id,n])=><tr key={id}><td>{itemName(id)}</td><td>{rate(n)}</td><td>{stable&&!over?rate(realized.find(([i])=>i===id)?.[1]??0):'Unconfirmed'}</td></tr>)}</tbody></table>
      <details><summary>Facility utilization · {jobs.length} assigned</summary>
        {jobs.map(j=><p className="compact" key={j.p.id}>{j.label} · {rate(j.cycles)} / {rate(j.design)} cycles/min · {rate(j.cycles*j.r.seconds/0.6)}%</p>)}</details></>}
    {!!jobs.length&&<RunForecast model={result} settings={board.scenario} focus={focus}
      save={scenario=>apply({...board,scenario})}/>}
    {issues.length>0&&<details open><summary>{issues.length} checks need attention</summary><ul>{issues.map((x,i)=><li key={i}>{x}</li>)}</ul></details>}
    {!!jobs.length&&<button className="button outline" onClick={()=>setPreview({original:board,next:autoPlacePylons(autoRouteBoard(board).board).board})}>Preview routing & power fixes</button>}
    {next&&estimate&&<div><p>+{next.routes.length-board.routes.length} routes · +{next.pieces.length-board.pieces.length} pylons · {issues.length} → {estimate.issues.length} warnings</p>
      {summary.finalOutputs.map(([id])=><p key={id}>{itemName(id)} · {stable&&estimate.stable&&!over&&!estimate.over?
        rate(new Map(realized).get(id)??0)+' → '+rate(new Map(estimate.realized).get(id)??0)+'/min':'Unconfirmed'}</p>)}
      {next.pieces.length>board.pieces.length||next.routes.length>board.routes.length?
        <button className="button primary" onClick={()=>{apply(next);setPreview(undefined)}}>Apply to grid</button>:<p>No automatic changes found. Verify manual connections and supply.</p>}</div>}
    {!jobs.length&&<p>Select a processing facility and assign a recipe to trace its flow.</p>}
  </section>
}
