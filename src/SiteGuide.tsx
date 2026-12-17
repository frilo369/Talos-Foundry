import './siteGuide.css';
import {SavedBuilds,useBuilds,type Builds} from './SavedBuilds';
import {buildId,placementKey} from './buildComparison';
import {serverKey} from './siteBackup';
import {useEffect,useRef,useState} from 'react';
import {ArrowUpRight, Copy, Layers3} from 'lucide-react';
import {zoneList,itemName,rate,rules} from './catalog';
import {MaterialArt} from './ui';
import {copyText} from './LayoutStudio';
import {area,count,findModules,old,rankBases,type Listing} from './siteCodes';
import {useCatalog,refresh,setAutomatic} from './catalogSync';
import {key as listingKey} from './community';

function Flows({values}:{values:Record<string,number>}) {
  return <div className="sg-flows">{Object.entries(values).map(([id,n])=>
    <span key={id}><MaterialArt id={id}/>{itemName(id)} <b>{rate(n)}/min</b></span>)}</div>;
}

function Result({plan,scene,notify,link,target,top,builds,onView}:{
  plan:Listing; scene:string; notify:(s:string)=>void; link:React.MouseEventHandler<HTMLAnchorElement>;target:string;top:boolean; builds:Builds; onView:()=>void
}){
  const keys=Object.keys(plan.parts);
  const updated=useCatalog().updates.includes(listingKey(plan));
  const highlights=[target,'item_copper_bright_cube','item_copper_xiranite_hui','item_copper_xiranite_ming','item_proc_battery_6','item_proc_battery_3','item_bottled_rec_hp_3'];
  const priority=(id:string)=>highlights.includes(id)?highlights.indexOf(id):id==='item_liquid_sewage'?100:50;
  const values=Object.entries(plan.outputs??{}).sort(([a],[b])=>priority(a)-priority(b));
  const codes=plan.parts[scene];
  const module=scene==='module';
  const power=plan.power;
  const order=zoneList.filter(z=>keys.includes(z.scene));
  const [open,setOpen]=useState(false);
  const placed=codes.filter(c=>builds.placed(placementKey(plan,scene,c)));
  const saved=builds.saved.some(p=>buildId(p)===buildId(plan));
  return <article className="panel sg-plan">
    <div className="sg-line">
      <small>{updated?'UPDATED  /  ':''}{top?'TOP PICK  /  ':''}{plan.author} · {plan.date??'Archive'} {old(plan)&&' · May have expired'}</small>
      <a href={plan.source} target="_blank" rel="noreferrer" onClick={link}>Source <ArrowUpRight size={14}/></a>
    </div>
    <div className="sg-line"><h2>{plan.name}</h2>
      <button className="button small outline" onClick={()=>{if(saved){builds.select(buildId(plan));onView()}else builds.save(plan)}}>{saved?'View saved build':'Save build'}</button>
    </div>
    <div className="sg-line sg-metrics">
      {!module&&<span>{keys.length} AIC · {count(plan)} placements</span>}
      {plan.size&&<span>{plan.size.join(' × ')} · {area(plan)} tiles</span>}
      {target&&plan.size&&plan.outputs&&<span>{rate(100*plan.outputs[target]/area(plan))}/min per 100 tiles</span>}
      {power!==undefined&&<strong style={{color:power<0?'#ffbf86':'#90ebbf'}}>{power>=0?'+':''}{rate(power)} W net</strong>}
    </div>
    {values.length>0&&<><small>{module?'Reported outputs':'Whole plan · reported outputs'}</small>
      <Flows values={Object.fromEntries(values.slice(0,3))}/></>}
    {(values.length>3||!!Object.keys(plan.inputs??{}).length)&&<details><summary>All outputs &amp; required supplies</summary>
      <Flows values={plan.outputs??{}}/><small>Inputs</small><Flows values={plan.inputs??{}}/></details>}
    {!module&&<p>{order.map(z=>z.name).join('  /  ')}</p>}
    <p>{plan.note}</p>
    {!module&&<b>{zoneList.find(z=>z.scene===scene)?.name} · {placed.length}/{codes.length} placed</b>}
    {codes.map((code,i)=><div key={code} className="sg-code">
      {!module&&<input type="checkbox" aria-label={'Placed '+code} checked={placed.includes(code)} onChange={e=>builds.mark(placementKey(plan,scene,code),e.target.checked)}/>}
      <small>{String(i+1).padStart(2,'0')}</small><code>{code}</code>
      <button className="button small outline" onClick={()=>void copyText(code,'blueprint code',notify)}><Copy size={13}/> Copy</button></div>)}
    {!module&&keys.length>1&&<>
      <button className="button small outline" onClick={()=>setOpen(!open)}>{open?'Hide other sites':'Show full set'}</button>{' '}
      <button className="button small outline" onClick={()=>void copyText([plan.name,plan.server,plan.source,plan.note,...order.map(z=>[z.name,...plan.parts[z.scene]].join('\n'))].join('\n\n'),'set with instructions',notify)}>Copy set as notes</button>
      {open&&order.filter(z=>z.scene!==scene).map(z=><section key={z.scene}><h3>{z.name}</h3>{plan.parts[z.scene].map(code=>
        <div key={code} className="sg-code"><input type="checkbox" aria-label={'Placed '+z.name+' '+code}
          checked={builds.placed(placementKey(plan,z.scene,code))} onChange={e=>builds.mark(placementKey(plan,z.scene,code),e.target.checked)}/><code>{code}</code><button className="button small outline" onClick={()=>void copyText(code,'blueprint code',notify)}>Copy</button></div>)}</section>)}
    </>}
  </article>;
}

export function SiteGuide({notify,link,children,request,planHere}:{notify:(s:string)=>void;link:React.MouseEventHandler<HTMLAnchorElement>;children:React.ReactNode;request?:number;planHere:(name:string)=>void}){
  const [tab,setTab]=useState('Mega bases');
  useEffect(()=>{if(request)setTab('Architect & roster')},[request]);
  const [server,setServer]=useState(()=>localStorage.getItem(serverKey)==='Asia'?'Asia':'Americas/Europe');
  const [zone,setZone]=useState(zoneList[0]);
  const [query,setQuery]=useState('');
  const [target,setTarget]=useState('');
  const [baseSort,setBaseSort]=useState('Full region');
  const [sort,setSort]=useState('Highest output');
  const mega=tab==='Mega bases';
  const sync=useCatalog();
  const builds=useBuilds(notify);
  const listings=sync.plans;
  const resultsTop=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    const el=resultsTop.current;
    if(el&&el.getBoundingClientRect().top<32)el.scrollIntoView({block:'start'});
  },[zone,target,query,tab]);
  const items=[...new Set(listings.filter(p=>p.parts.module&&p.server===server).flatMap(p=>Object.keys(p.outputs??{})))].sort((a,b)=>itemName(a).localeCompare(itemName(b)));
  const results=mega?rankBases(zone.scene,server,baseSort,listings):findModules(server,query,target,target?sort:'Recent',listings);
  return <>
    <div className="sg-line"><div className="segmented">{['Mega bases','Item blueprints','My builds','Architect & roster'].map(v=>
      <button key={v} className={tab===v?'active':''} onClick={()=>setTab(v)}>{v}</button>)}</div>
      {tab!=='Architect & roster'&&<select aria-label="Game server" value={server} onChange={e=>{setServer(e.target.value);setTarget('');localStorage.setItem(serverKey,e.target.value)}}>
        <option>Americas/Europe</option><option>Asia</option></select>}</div>
    <div hidden={tab!=='Architect & roster'}>{children}</div>
    {tab!=='Architect & roster'&&<>
      <div className="sg-line">
        <span role="status">GameHeads · {sync.checked?'Checked '+new Date(sync.checked).toLocaleString()+' · '+sync.changed+' new or revised'+(sync.failed?' · '+sync.failed+' skipped':''):'Bundled 15 Dec 2026'} {sync.error}</span>
        {sync.desktop&&<><label><input type="checkbox" checked={sync.auto} onChange={e=>setAutomatic(e.target.checked)}/> Check daily</label>
          <button className="button small outline" disabled={sync.busy} onClick={()=>void refresh()}>{sync.busy?'Checking…':'Check now'}</button></>}
      </div>
      <p className="compact">Editorial guides stay bundled. Unverified in game. Codes can expire after {rules.expirySeconds/86400} days. Dates refer to posts. Copy one code at a time into Import Blueprint.</p>
      {tab==='My builds'?<SavedBuilds builds={builds} plans={listings} server={server} notify={notify} link={link}/>:<div className="sg-layout"><aside className="panel">
      {mega?(['Valley IV','Wuling'] as const).map(region=><section key={region}><h3>{region}</h3>
        {zoneList.filter(z=>z.region===region).map(z=><button key={z.scene} aria-pressed={zone===z} onClick={()=>setZone(z)}>
          {z.name}<small>{z.location.split(' / ')[0]} · {z.gridWidth}×{z.gridHeight}</small></button>)}</section>):
        <><h3>Find a line</h3><input aria-label="Search blueprints" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Item, author or code"/>
        <p>Choose a measured output to compare rates. Search also includes the archive.</p>
        <button aria-pressed={!target} onClick={()=>setTarget('')}>All blueprints</button>
        {items.map(id=><button key={id} aria-pressed={target===id} onClick={()=>{setTarget(id);setQuery('')}}><MaterialArt id={id}/> {itemName(id)}</button>)}</>}
      </aside><div ref={resultsTop}>
        <div className="sg-line"><h2>{mega?zone.name:target?itemName(target):'Item blueprints'} · {results.length}</h2>
        {(mega||target)&&<select aria-label="Rank by" value={mega?baseSort:sort} onChange={e=>(mega?setBaseSort:setSort)(e.target.value)}>
          {(mega?['Full region','Power margin','Fewest pieces']:['Highest output','Output per tile','Smallest grid']).map(v=><option key={v}>{v}</option>)}</select>}</div>
        {mega&&<div className="sg-line"><p>{zone.note}</p><button className="button outline small" onClick={()=>planHere(zone.name)}><Layers3 size={14}/> Plan here</button></div>}
        <p className="compact">{mega?baseSort==='Full region'?'Ranked by sites covered, recent publication, net power, then fewer placements. Keep linked sets together.':baseSort==='Power margin'?'Highest reported net power first. Missing power comes last.':'Fewest placements across the entire set first.':target?'Compares published rates and bounding grids. Check supply and terrain before placing.':'Select an output for ranked picks. Grid sizes and input rates vary.'}</p>
        {!results.length&&<button className="button outline" onClick={()=>{setQuery('');setTarget('')}}>No matches · Clear filters</button>}
        {results.map((p,i)=><Result builds={builds} onView={()=>setTab('My builds')} key={p.server+p.source+p.name+(mega?zone.scene:'')+JSON.stringify(p.parts)} plan={p} scene={mega?zone.scene:'module'} notify={notify} link={link} target={mega?'':target} top={i===0&&results.length>1&&(mega||!!target)}/>)}
      </div></div>}
    </>}
  </>;
}
