import {Development,useInventory} from './Inventory';import {cropStock} from './player';import {limits} from '../data/intelligence.json';
import { useEffect, useState } from 'react';
import { ArrowDownToLine, ArrowUpRight, Copy, Factory, Flower2, Leaf, Pickaxe, Plus, Sprout, Trash2, Zap } from 'lucide-react';
import { facilityName, itemName, rate, recipes, zoneList, zoneMeetsNeeds, zoneUtilities, type Flow, type Region } from './catalog';
import { allocatePlots, arrayOutput, arrayPasses, plotPlan, rigOptions } from './agriculture';
import { copyText, download } from './LayoutStudio';
import { externalLink } from './Library';
import { PanelTitle } from './Planner';
import { FacilityArt, MaterialArt } from './ui';
import { animals, arrays, buildingItems, crafts, effects, extraction, fertilizer, plots, ranchFeeds, researchSet, techName, type Profile } from './systems';

type ProductionShortcut = (item: string, amount: number, region?: Region) => void;
const farmGuide = 'https://enfieldbuild.com/news/endfield-yuanyuan-inn-auto-farm-layout';
const cropRecipes = recipes.filter(recipe=>recipe.machine==='planter_1');
const plotNames = new Map(plots.map(plot=>[plot.id, plot]));
const farmSites = [
  {id:'map02_lv010',name:'Si’s Painting'},
  {id:'map02_lv002',name:'Wuling City · Agricultural Test Site'},
];
const plotsAt = (site: string) => plots.filter(plot=>plot.playerPlot && (!plot.levels.length || plot.levels.includes(site)))
  .sort((a,b)=>a.name.localeCompare(b.name));
const extractedItems = [...new Set(extraction.map(row=>row.item))].sort((a,b)=>itemName(a).localeCompare(itemName(b)));
const bounded = (value: string, maximum: number) => Math.max(0,Math.min(maximum,Number(value)||0));

export function FarmDesk({ profile, sendGoal, useSupply, planMaterials, notify, requestedTab }: {
  profile: Profile; sendGoal: ProductionShortcut; useSupply: (id: string, amount: number, region: Region) => void;
  planMaterials: (inputs: Flow[], hours: number, region?: Region) => void; notify: (text: string) => void;
  requestedTab?: { tab: string; nonce: number };
}) {
  const [tab,setTab] = useState('Auto-Farmer');
  useEffect(() => {
    if (requestedTab?.tab) setTab(requestedTab.tab);
  }, [requestedTab]);
  return <>
    <div className="page-intro"><div><div className="eyebrow"><Sprout size={14}/> MATERIAL SUPPLY</div><h1>Farm Planner</h1>
      <p>Compare farm output, size extraction and prepare the supply for your production lines.</p></div>
      <a className="button outline" href={farmGuide} target="_blank" rel="noreferrer" onClick={externalLink}>Farm reference <ArrowUpRight size={14}/></a></div>
    <div className="filter-bar"><div className="segmented">{['Development','Auto-Farmer','Mixed crops','AIC planting','Extraction','Ranch','Arrays & gas'].map(value=>
      <button key={value} className={tab===value?'active':''} onClick={()=>setTab(value)}>{value}</button>)}</div></div>
    {tab==='Development'&&<Development planMaterials={planMaterials}/>}
    {tab==='Auto-Farmer' && <CropPlanner planMaterials={planMaterials} notify={notify}/>}
    {tab==='Mixed crops' && <MixedCrops notify={notify}/>}
    {tab==='AIC planting' && <section className="panel"><PanelTitle icon={<Leaf size={17}/>}>Continuous crop lines</PanelTitle>
      <div className="notice">Choose a crop to solve its Planting Unit and Seed-Picking Unit loop. The build plan shows the required starter stock.</div>
      <div className="cards desk-cards">{cropRecipes.map(recipe=><article className="panel library-card" key={recipe.id}>
        <h2 className="material-heading"><MaterialArt id={recipe.outputs[0][0]}/>{recipe.outputs.map(([id])=>itemName(id)).join(', ')}</h2>
        <p>{recipe.inputs.map(([id,quantity])=>quantity+' '+itemName(id)).join(' + ')} each {recipe.seconds}s</p>
        <p>{recipe.outputs.map(([,quantity])=>rate(quantity*60/recipe.seconds)).join(' / ')} gross / min per Planting Unit</p>
        <button className="button outline" onClick={()=>sendGoal(recipe.outputs[0][0],30,recipe.inputs.some(([id])=>id==='item_liquid_water')?'Wuling':undefined)}>Plan 30 / min <ArrowUpRight size={14}/></button>
      </article>)}</div></section>}
    {tab==='Extraction' && <ExtractionDesk profile={profile} useSupply={useSupply}/>}
    {tab==='Ranch' && <RanchDesk sendGoal={sendGoal}/>}
    {tab==='Arrays & gas' && <ArrayDesk profile={profile} useSupply={useSupply}/>}
  </>;
}

function MixedCrops({ notify }: { notify: (text: string) => void }) {
  const [goals,setGoals] = useState<[string,number][]>([['Ballpea',180],['Cabbage',180]]);
  const [selected,setSelected] = useState<string[]>(['soil-corp-bean-1','soil-corp-cabbage-1']);
  const [slots,setSlots] = useState(12);
  const [site,setSite] = useState(farmSites[0].id);
  const [hours,setHours] = useState(24);
  const [gas,setGas] = useState(false);
  const [plan,setPlan] = useState<ReturnType<typeof allocatePlots>>();
  const {owned}=useInventory();
  useEffect(()=>setPlan(undefined),[owned]);
  const remaining=goals.map(([name,n]):[string,number]=>[name,Math.max(0,n-cropStock(owned,name))]).filter(([,n])=>n>0);
  const invalidate = () => setPlan(undefined);
  const choices = plotsAt(site);
  const siteProducts = [...new Set(choices.flatMap(plot=>[...plot.normal,...plot.mutation].map(([name])=>name)))].sort();
  const goalNames = new Set(goals.map(([name]) => name));
  const matchingIds = choices
    .filter(plot => plot.normal.some(([n]) => goalNames.has(n)) || (gas && plot.mutation.some(([n]) => goalNames.has(n))))
    .map(plot => plot.id);
  const allocationText = plan ? ['TALOS FOUNDRY · MIXED FARM',hours+' hour harvest window · '+plan.sprinklers+' sprinklers','',
    ...plan.plots.map(row=>row.count+' × '+row.plot.name+(row.gas?' beside a Gas Dispersing Unit':'')),
    '', 'Group ordinary plots in blocks of four per sprinkler and refined plots in groups of three. Check water, power and gas coverage before placement.',
    'Placement reference: '+farmGuide].join('\n') : '';

  return <div className="planner-grid">
    <div className="stack">
      <section className="panel"><PanelTitle icon={<Sprout size={17}/>}>Shared plot allocation</PanelTitle><div className="settings-inner">
        {plan===undefined && <p className="muted compact">Mark the plots you have unlocked, enter harvest goals, then calculate. A plot that produces two target materials can serve both goals.</p>}
        {plan===null && <p className="danger">The search did not find a whole-plot result. Try fewer plot variants.</p>}
        {plan && <>
          <p>{plan.plots.reduce((sum,row)=>sum+row.count,0)} plots · {plan.sprinklers} Sprinklers</p>
          <ul className="source-list">{plan.plots.map(row=><li key={row.name} className="material-cell"><FacilityArt id={row.plot.facility}/><div>
            <strong>{row.count} × {row.plot.name}{row.gas?' · Xiranite environment':''}</strong>
            <small>{row.crop.map(([name,quantity])=>rate(quantity*row.cycles*row.count)+' '+name).join(' · ')}</small></div></li>)}</ul>
          {plan.shortfall.length>0 && <p className="danger">Shortfall: {plan.shortfall.map(row=>rate(row.quantity)+' '+row.item).join(', ')}.</p>}
          {plan.stopped && <p className="muted compact">Search limit reached. Showing the best feasible allocation found.</p>}
          <div className="card-actions">
            <button className="button outline" disabled={!plan.plots.length} onClick={()=>download('talos-mixed-farm.txt','text/plain',allocationText,notify)}><ArrowDownToLine size={16}/> Export plot allocation</button>
            <button className="button outline" disabled={!plan.plots.length} onClick={()=>void copyText(allocationText,'plot allocation',notify)}><Copy size={16}/> Copy allocation</button>
          </div>
        </>}
      </div></section>
      <section className="panel"><PanelTitle icon={<Leaf size={17}/>} extra={<div className="tools embedded">
        <button type="button" className="button outline small" onClick={()=>{setSelected(matchingIds);invalidate();}}>Select matching</button>
        <button type="button" className="button outline small" onClick={()=>{setSelected(choices.map(c=>c.id));invalidate();}}>Select all</button>
        <button type="button" className="button outline small" onClick={()=>{setSelected([]);invalidate();}}>Clear</button>
      </div>}>Plot types you can build</PanelTitle>
        <div className="research-list desk-cards">{choices.map(plot=><label className="research-node" key={plot.id}>
          <input type="checkbox" checked={selected.includes(plot.id)} onChange={event=>{setSelected(event.target.checked?[...selected,plot.id]:selected.filter(id=>id!==plot.id));invalidate();}}/>
          <FacilityArt id={plot.facility}/>
          <div><strong>{plot.name}</strong><small>{rate(plot.seconds/60)} min · {plot.normal.map(([item])=>item).join(' + ')}</small></div>
        </label>)}</div>
      </section>
    </div>
    <section className="panel settings"><PanelTitle icon={<Flower2 size={17}/>} extra={<button className="bare-button" aria-label="Add harvest goal" onClick={()=>{const nextCrop=siteProducts.find(name=>!goals.some(([g])=>g===name))??siteProducts[0];if(nextCrop){setGoals([...goals,[nextCrop,30]]);invalidate();}}}><Plus size={16}/></button>}>Harvest goals</PanelTitle>
      <div className="settings-inner">
        <label className="field-label">FARM<select aria-label="Mixed crop site" value={site} onChange={event=>{
          const nextSite = event.target.value;
          const nextChoices = plotsAt(nextSite);
          const nextProducts = [...new Set(nextChoices.flatMap(p => [...p.normal, ...p.mutation].map(([n]) => n)))].sort();
          const mappedGoals: [string, number][] = goals.map(([g, qty]) => nextProducts.includes(g) ? [g, qty] : [nextProducts[0] ?? g, qty]);
          const nextGoalSet = new Set(mappedGoals.map(([n]) => n));
          const kept = selected.filter(id => nextChoices.some(plot => plot.id === id));
          const autoSelected = kept.length ? kept
            : nextChoices.filter(p => p.normal.some(([n]) => nextGoalSet.has(n)) || (gas && p.mutation.some(([n]) => nextGoalSet.has(n)))).map(p => p.id);
          setSite(nextSite);
          setGoals(mappedGoals);
          setSelected(autoSelected);
          invalidate();
        }}>
          {farmSites.map(farm=><option key={farm.id} value={farm.id}>{farm.name} · {plotsAt(farm.id).length} plots</option>)}</select></label>
        {goals.map(([item,quantity],index)=><div className="goal" key={index}>
        <select aria-label={'Harvest goal '+(index+1)} value={item} onChange={event=>{setGoals(goals.map((goal,i)=>i===index?[event.target.value,quantity]:goal));invalidate();}}>
          {siteProducts.map(name=><option key={name}>{name}</option>)}</select>
        <div className="goal-amount"><input aria-label={'Harvest units '+(index+1)} type="number" min="1" value={quantity}
          onChange={event=>{setGoals(goals.map((goal,i)=>i===index?[item,bounded(event.target.value,100000)]:goal));invalidate();}}/>
          {goals.length>1 && <button className="bare-button" aria-label={'Remove harvest goal '+(index+1)} onClick={()=>{setGoals(goals.filter((_,i)=>i!==index));invalidate();}}><Trash2 size={14}/></button>}</div>
      </div>)}
        <label className="field-label">HARVEST WINDOW (HOURS)<input aria-label="Mixed crop hours" type="number" min="1" value={hours} onChange={event=>{setHours(bounded(event.target.value,720));invalidate();}}/></label>
        <label className="field-label">FREE PLOT SLOTS<input aria-label="Mixed crop slots" type="number" min="1" max={limits.plots} value={slots} onChange={event=>{setSlots(Math.floor(bounded(event.target.value,limits.plots)));invalidate();}}/></label>
        <label className="check"><input type="checkbox" checked={gas} onChange={event=>{setGas(event.target.checked);invalidate();}}/> Xiranite environment available</label>
        <button className="button primary full" disabled={!selected.length || !remaining.length} onClick={()=>setPlan(allocatePlots(choices.filter(plot=>selected.includes(plot.id)),remaining,hours,slots,gas))}>{remaining.length?"Allocate after inventory":"Covered by inventory"}</button>
      </div>
    </section>
  </div>;
}

function CropPlanner({ planMaterials, notify }: { planMaterials: (inputs: Flow[], hours: number, region?: Region) => void; notify: (text: string) => void }) {
  const [plotId,setPlot] = useState('soil-corp-bean-1');
  const [wanted,setWanted] = useState('');
  const [site,setSite] = useState(farmSites[0].id);
  const [units,setUnits] = useState(180);
  const [hours,setHours] = useState(24);
  const [available,setAvailable] = useState(12);
  const [boost,setBoost] = useState('');
  const [refine,setRefine] = useState(false);
  const plot = plotNames.get(plotId)!;
  const canRefine = refine && plot.mutation.length>0;
  const harvest = canRefine ? plot.mutation : plot.normal;
  const product = harvest.some(([id])=>id===wanted) ? wanted : harvest[0][0];
  const selected = fertilizer.find(item=>item.id===boost);
  const {owned}=useInventory();
  const stock=cropStock(owned,product);
  const result = plotPlan(plot,product,Math.max(0,units-stock),hours,available,selected,canRefine);
  const formula = crafts.find(entry=>entry.outputs.some(([id])=>buildingItems[plot.facility]===id));
  const line = formula?.inputs.map(([id,n])=>rate(n*result.placed)+' '+itemName(id)).join(' + ');
  const hoursLabel = plot.seconds>=3600 ? rate(plot.seconds/3600)+' h' : rate(plot.seconds/60)+' min';
  const setupText = [
    'TALOS FOUNDRY · AUTO-FARMER SETUP', farmSites.find(farm=>farm.id===site)!.name, '',
    'Target: '+units+' '+product+' over '+hours+' hours. Estimated '+rate(result.output)+' with '+result.placed+' plots.',
    '1. Confirm the Auto-Farmer and '+plot.name+' are unlocked. Site availability and spare area are counted from your save.',
    '2. Craft '+result.placed+' × '+plot.name+(line ? ' using '+line+'.' : '. Check its Backpack recipe.'),
    '3. '+(canRefine ? 'Group refined crops in three-plot sprinkler groups beside Gas Dispersing Units. Alternate refinable crops when sharing a module.' :
      'Place plots in two rows of two separated by a one-tile gap. Fit a Sprinkler so its preview covers all four plots.'),
    '4. Add '+result.sprinklers+' Sprinkler(s). Feed clean water with a pump or a conduit from your existing water line.',
    '5. Power the Sprinklers and verify the coverage preview. '+(canRefine ? 'Feed Xiragen to each Gas Dispersing Unit and verify the plot’s environment.' : ''),
    '6. Collect crops from Auto-Farmer Storage before it fills. '+(selected ? 'First harvest uses one '+selected.name+' application per plot.' : ''),
    'Layout reference: '+farmGuide,
  ].join('\n');

  return <div className="planner-grid">
    <div className="stack">
      <section className="panel"><PanelTitle icon={<Flower2 size={17}/>}>Harvest plan</PanelTitle>
        <div className="desk-metrics">
          <div><small>PLOTS TO BUILD</small><strong>{result.placed} / {available}</strong></div>
          <div><small>ESTIMATED HARVEST</small><strong>{rate(result.output)}</strong></div>
          <div><small>SPRINKLERS</small><strong>{result.sprinklers}</strong></div>
        </div>
        <div className="settings-inner">
          <div className="material-cell"><FacilityArt id={plot.facility}/><div><strong>{plot.name}</strong><small>{hoursLabel} per cycle · {harvest.map(([name,count])=>count+' '+name).join(' + ')}</small></div></div>
          {result.shortfall>0 && <div className="notice">{Number.isFinite(result.required) ? result.required+' plots needed. ' : 'No complete harvest in this window. '}{rate(result.shortfall)} {product} short.</div>}
          <p className="compact">The estimate allows for the Auto-Farmer’s harvest and reclaim steps. {plot.rare.length ? 'Random drops excluded: '+plot.rare.join(', ')+'.' : ''}</p>
          {line && <p className="compact">Plot crafting bill: {line}.</p>}
          {plot.unlockCount>0 && <p className="compact">{plot.unlock}: {plot.unlockCount} crops for the recorded unlock requirement.</p>}
          <p className="muted compact">Estimates assume continuous water and regular collection. Apply fertilizer manually when used. Check actual storage and farm clearance.</p>
          <div className="card-actions">
            <button className="button primary" disabled={!result.placed || !result.cycles} onClick={()=>download('talos-auto-farmer.txt','text/plain',setupText,notify)}><ArrowDownToLine size={16}/> Download farm setup</button>
            <button className="button outline" disabled={!result.placed || !result.cycles} onClick={()=>void copyText(setupText,'farm setup',notify)}><Copy size={16}/> Copy setup</button>
            {formula && result.placed > 0 && formula.inputs.some(([id]) => recipes.some(r => r.outputs.some(([out]) => out === id))) &&
              <button className="button outline" onClick={()=>planMaterials(formula.inputs.map(([id, n]) => [id, n * result.placed]), 1)}>Plan plot materials <ArrowUpRight size={14}/></button>}
          </div>
        </div>
      </section>
      <section className="panel"><PanelTitle icon={<Sprout size={17}/>}>Build order</PanelTitle><ol className="build-list">
        <li>Confirm the Auto-Farmer, the plot formula and spare space in the selected farm.</li>
        <li>Craft the plots. Group them under the Sprinkler placement preview.</li>
        <li>Bring in clean water and power. {canRefine?'Use Xiragen and verify the plot is inside the Xiranite environment.':'A four-plot block saves Sprinklers on ordinary crops.'}</li>
        <li>Move harvests from the Auto-Farmer into the Wuling Depot before storage fills.</li>
      </ol></section>
    </div>
    <section className="panel settings"><PanelTitle icon={<Leaf size={17}/>}>Crop and availability</PanelTitle><div className="settings-inner">
      <label className="field-label">FARM<select aria-label="Auto-Farmer site" value={site} onChange={event=>{
        const next=event.target.value;
        setSite(next);
        const available=plotsAt(next);
        if (!available.some(plot=>plot.id===plotId)) {setPlot(available[0].id);setWanted('');setRefine(false);}
      }}>{farmSites.map(farm=><option key={farm.id} value={farm.id}>{farm.name} · {plotsAt(farm.id).length} plots</option>)}</select></label>
      <label className="field-label">UNLOCKED CROP PLOT<select aria-label="Crop plot" value={plotId} onChange={event=>{setPlot(event.target.value);setWanted('');setRefine(false);}}>
        {plotsAt(site).map(plot=><option key={plot.id} value={plot.id}>{plot.name}</option>)}</select></label>
      {plot.mutation.length>0 && <label className="check"><input type="checkbox" checked={refine} onChange={event=>setRefine(event.target.checked)}/> Xiranite environment available</label>}
      <label className="field-label">OUTPUT<select aria-label="Harvest material" value={product} onChange={event=>setWanted(event.target.value)}>{harvest.map(([id])=><option key={id}>{id}</option>)}</select></label>
      <label className="field-label">TARGET UNITS · {stock} IN STOCK<input aria-label="Target harvest units" type="number" min="1" value={units} onChange={event=>setUnits(bounded(event.target.value,100000))}/></label>
      <div className="size-inputs">
        <label className="field-label">HOURS<input aria-label="Harvest window" type="number" min="1" value={hours} onChange={event=>setHours(bounded(event.target.value,720))}/></label>
        <label className="field-label">FREE PLOT SLOTS<input aria-label="Available plots" type="number" min="0" max={limits.plots} value={available} onChange={event=>setAvailable(Math.floor(bounded(event.target.value,limits.plots)))}/></label>
      </div>
      <label className="field-label">FIRST HARVEST FERTILIZER<select aria-label="First harvest fertilizer" value={boost} onChange={event=>setBoost(event.target.value)}>
        <option value="">None</option>{fertilizer.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
    </div></section>
  </div>;
}

function ExtractionDesk({ profile, useSupply }: { profile: Profile; useSupply: (id:string,amount:number,region:Region)=>void }) {
  const [item,setItem] = useState('item_iron_ore');
  const [region,setRegion] = useState<Region>('Valley IV');
  const [target,setTarget] = useState(60);
  const [slots,setSlots] = useState(3);
  const [observed,setObserved] = useState('');
  const rows = rigOptions(item,region,Number(observed)>0?Number(observed):null,target,slots,profile);
  const best = rows.find(row=>!row.disabled && row.count>0);
  const naturalUtility = zoneUtilities.find(utility => utility.item === item);
  const naturalSites = naturalUtility ? zoneList.filter(zone => zoneMeetsNeeds(zone, { [naturalUtility.need]: true })) : [];
  const manufacturedFluid = !naturalUtility && rows.some(row => row.kind === 'Liquid');
  const needsWulingRegion = region === 'Valley IV' && rows.length > 0 && rows.every(r => r.disabled)
    && rigOptions(item, 'Wuling', null, target, slots, profile).some(r => !r.disabled);

  return <div className="planner-grid">
    <section className="panel"><PanelTitle icon={<Pickaxe size={17}/>}>Compatible extraction setups</PanelTitle>
      <div className="table-scroll"><table><thead><tr><th>FACILITY</th><th>PER FACILITY</th><th>NEEDED / AVAILABLE</th><th>SUPPLY</th><th>POWER</th></tr></thead>
        <tbody>{rows.map(row=><tr key={row.machine}><td><div className="material-cell"><FacilityArt id={row.machine}/><div><strong>{facilityName(row.machine)}</strong><small>{row.disabled?'Outside your research or region':row.kind+(row.drone?' · depot transfer available':'')}</small></div></div></td>
          <td>{rate(row.each)} / min</td><td>{row.need} / {row.count}</td><td>{rate(row.perMinute)} / min</td><td>{row.power}</td></tr>)}</tbody></table></div>
      <div className="settings-inner">
        <div className="material-cell"><MaterialArt id={item}/><strong>{itemName(item)}</strong></div>
        {naturalSites.length > 0 && <p className="compact"><strong>Natural sources</strong> · {naturalSites.map(zone => zone.name).join(', ')}</p>}
        {manufacturedFluid && <p className="compact"><strong>Manufactured fluid</strong> · Make it in processing facilities such as Reactor Crucibles or Purification Units. Fluid Pump rates apply only when drawing from a filled tank.</p>}
        {best ? <><p className="compact">Best modeled option: {best.count} × {facilityName(best.machine)} at {rate(best.perMinute)}/min. {best.consumePerMinute.map(([id,amt])=>rate(amt)+' '+itemName(id)+'/min at nominal cycle speed. Verify consumption with boosts.').join(' ')}</p>
        {best.perMinute < target && <p className="danger">{rate(target-best.perMinute)} / min short of your target.</p>}
        <button className="button primary" onClick={()=>useSupply(item,Number(best.perMinute.toFixed(4)),region)}>Use as production supply <ArrowUpRight size={15}/></button></>
        : needsWulingRegion ? <div className="notice"><span>{itemName(item)} extraction requires Wuling.</span>
          <button type="button" className="button primary small" onClick={()=>{setRegion('Wuling');setObserved('');}}>Switch to Wuling</button></div>
        : <p className="compact muted">Choose a positive target and a site with an unlocked facility.</p>}
        <p className="compact muted">Nominal rates come from the facility tables. {manufacturedFluid
          ? 'Enter the rate you see at the tank outlet before applying the cap.'
          : 'Enter the rate you see at your deposit to account for purity and regional upgrades. Check grid power, water and depot transfer before applying the cap.'}</p>
      </div>
    </section>
    <section className="panel settings"><PanelTitle icon={<Factory size={17}/>}>Extraction conditions</PanelTitle><div className="settings-inner">
      <label className="field-label">MATERIAL<select aria-label="Extracted material" value={item} onChange={event=>{setItem(event.target.value);setObserved('');}}>
        {extractedItems.map(id=><option key={id} value={id}>{itemName(id)}</option>)}</select></label>
      <label className="field-label">REGION<select aria-label="Extraction region" value={region} onChange={event=>{setRegion(event.target.value as Region);setObserved('');}}><option>Valley IV</option><option>Wuling</option></select></label>
      <label className="field-label">TARGET PER MINUTE<input aria-label="Extraction target" type="number" min="1" value={target} onChange={event=>setTarget(bounded(event.target.value,100000))}/></label>
      <label className="field-label">AVAILABLE DEPOSITS / PUMP SITES<input aria-label="Available extraction sites" type="number" min="0" value={slots} onChange={event=>setSlots(Math.floor(bounded(event.target.value,250)))}/></label>
      <label className="field-label">OBSERVED OUTPUT PER FACILITY<input aria-label="Observed extraction output" type="number" min="0" value={observed} placeholder="Use game data baseline" onChange={event=>setObserved(event.target.value)}/></label>
    </div></section>
  </div>;
}

function RanchDesk({ sendGoal }: { sendGoal: ProductionShortcut }) {
  const [id,setId] = useState(animals[0].id);
  const [count,setCount] = useState(1);
  const [hours,setHours] = useState(24);
  const [quality,setQuality] = useState(false);
  const animal = animals.find(entry=>entry.id===id)!;
  const feed = ranchFeeds.find(entry=>quality?entry.qualityHours>0:entry.qualityHours===0)!;
  const yieldPerHour = quality ? animal.richYield : animal.basicYield;
  const cap = quality ? animal.richCap : animal.basicCap;
  const productId = quality ? animal.rich : animal.basic;
  const output = Math.min(cap,Math.floor(hours)*yieldPerHour)*count;
  const feeds = Math.ceil(hours/feed.hours)*count*(quality ? animal.richFeed : animal.basicFeed);
  return <div className="planner-grid">
    <section className="panel"><PanelTitle icon={<Sprout size={17}/>}>Ranch forecast</PanelTitle>
      <div className="desk-metrics"><div><small>{(itemName(productId)).toUpperCase()}</small><strong>{rate(output)}</strong></div>
        <div><small>FEED PORTIONS</small><strong>{feeds}</strong></div><div><small>STORAGE FILLS AFTER</small><strong>{cap/yieldPerHour} h</strong></div></div>
      <div className="settings-inner">
        <div className="material-cell"><MaterialArt id={productId}/><strong>{itemName(productId)}</strong></div>
        <div className="material-cell"><MaterialArt id={feed.id}/><span>{animal.name} produces {yieldPerHour}/hour per beast. Budget {feeds} × {itemName(feed.id)} over {hours} hours.</span></div>
        <p className="muted compact">The total applies to the selected product and assumes you start at zero stock, refill on time, and collect once at the end. Collect sooner to avoid the storage cap.</p>
        <button className="button outline" disabled={!feeds || hours <= 0} onClick={()=>sendGoal(feed.id,feeds/(hours*60),'Wuling')}>Plan its feed production <ArrowUpRight size={14}/></button>
      </div>
    </section>
    <section className="panel settings"><PanelTitle icon={<Leaf size={17}/>}>Beasts and feeding</PanelTitle><div className="settings-inner">
      <label className="field-label">BEAST<select value={id} onChange={event=>setId(event.target.value)}>{animals.map(entry=><option key={entry.id} value={entry.id}>{entry.name}</option>)}</select></label>
      <label className="field-label">OWNED BEASTS<input aria-label="Owned beasts" type="number" min="0" value={count} onChange={event=>setCount(Math.floor(bounded(event.target.value,100)))}/></label>
      <label className="field-label">COLLECTION INTERVAL (HOURS)<input aria-label="Ranch collection interval" type="number" min="1" value={hours} onChange={event=>setHours(bounded(event.target.value,168))}/></label>
      <label className="check"><input type="checkbox" checked={quality} onChange={event=>setQuality(event.target.checked)}/> Quality produce with Double-Yummy Feed</label>
    </div></section>
  </div>;
}

const arrayResearch = { magic_ming:'tech_jinlong_4_magic_spwaner_1_ming',magic_hui:'tech_jinlong_4_magic_spwaner_1_hui',magic_heng:'tech_jinlong_4_magic_spwaner_1_heng' };
function ArrayDesk({ profile, useSupply }: { profile: Profile; useSupply: (id:string,amount:number,region:Region)=>void }) {
  const [passes,setPasses] = useState(1);
  const [flow,setFlow] = useState(30);
  const [loop,setLoop] = useState(true);
  const unlock = researchSet(profile);
  return <div className="stack">
    <section className="panel"><PanelTitle icon={<Zap size={17}/>}>Array infusion</PanelTitle>
      <div className="settings-inner"><div className="size-inputs">
        <label className="field-label">FEED PER MINUTE<input aria-label="Array input rate" type="number" min="0" value={flow} onChange={e=>setFlow(bounded(e.target.value,30))}/></label>
        <label className="field-label">INFUSION ATTEMPTS<input aria-label="Array attempts" type="number" min="1" value={passes} onChange={e=>setPasses(Math.max(1,Math.floor(bounded(e.target.value,40))))}/></label>
      </div><label className="check"><input type="checkbox" checked={loop} onChange={event=>setLoop(event.target.checked)}/> Fresh feed and returns share one belt</label>
      <p className="muted compact">Estimates assume independent infusion attempts. A shared belt must carry both fresh feed and returns. Leave space for recirculation and activation gas.</p></div>
      <div className="table-scroll"><table><thead><tr><th>OUTPUT</th><th>ARRAY TIER</th><th>PER ATTEMPT</th><th>ATTEMPTS FOR 95%</th><th>EXPECTED / MIN</th><th></th></tr></thead><tbody>
        {arrays.map(row=>{
          const key = arrayResearch[row.kind as keyof typeof arrayResearch];
          const allowed = !key || unlock.has(key);
          const { freshFeed,output } = arrayOutput(row.chance,passes,flow,loop);
          return <tr key={row.output+row.level}><td><div className="material-cell"><MaterialArt id={row.output}/><div><strong>{itemName(row.output)}</strong><small>From {itemName(row.input)}</small></div></div></td>
            <td>{({magic_ming:'L',magic_hui:'T',magic_heng:'E'} as Record<string,string>)[row.kind]}{row.level}</td><td>{rate(row.chance*100)}%</td><td>{arrayPasses(row.chance,0.95)}</td><td>{rate(output)}<small>{rate(freshFeed)} fresh feed / min</small></td>
            <td>{allowed ? <button className="button outline small" disabled={!flow} onClick={()=>useSupply(row.output,Number(output.toFixed(4)),'Wuling')}>Use as supply</button> : <small>Requires {techName(key)}</small>}</td></tr>;
        })}</tbody></table></div>
    </section>
    <section className="panel"><PanelTitle icon={<Factory size={17}/>}>Gas Dispersing Unit</PanelTitle><div className="table-scroll">
      <table><thead><tr><th>ENVIRONMENT</th><th>GAS</th><th>MINIMUM / MIN</th><th>UPPER RATE / MIN</th></tr></thead><tbody>
        {effects.map(row=><tr key={row.env}><td>{['','Stable','Humidity','Acid','Xiranite'][row.env]}</td><td><div className="material-cell"><MaterialArt id={row.item} transport="pipe"/><span>{itemName(row.item)}</span></div></td><td>{row.minimum}</td><td>{row.maximum}</td></tr>)}</tbody></table>
      </div></section>
  </div>;
}
