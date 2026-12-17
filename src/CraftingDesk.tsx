import {useInventory} from './Inventory';
import { useEffect, useState } from 'react';
import { ArrowDownToLine, ArrowUpRight, Boxes, Copy, FlaskConical, Search } from 'lucide-react';
import { facilityName, isArrayRecord, itemName, rate, recipes, type Flow, type Region } from './catalog';
import { scaledBill } from './crafting';
import { copyText, download } from './LayoutStudio';
import { PanelTitle } from './Planner';
import { FacilityArt, MaterialArt } from './ui';
import { crafts, equipment, extraction, gather, itemIndex, missingRecipeTech, recipeMeta, researchSet, techName, type Profile } from './systems';

type PlanMaterials = (inputs: Flow[], hours: number, region?: Region) => void;
const methodOptions = ['Backpack','PAC','Gear','Growth Chamber','Manufacturing Cabin'];
const gameplayGroups = new Set([
  'Material', 'Seed', 'Fluid Storage', 'Basic Facility', 'Special Facility',
  'Logistics', 'Consumable', 'Gear', 'Operator Material', 'Weapon Material',
  'Rare Progression Material', 'Tactical', 'Gas Vent', 'Mining Spot',
]);
const itemGroups = [...new Set(itemIndex.map(item => item.group).filter(Boolean))].sort();

export type CraftingFocus = {
  tab: 'Crafting' | 'Material sources';
  method?: string;
  search?: string;
  picked?: string;
  forItem?: string;
  nonce: number;
};

export function CraftingDesk({ profile, planMaterials, notify, requestedFocus }: {
  profile: Profile; planMaterials: PlanMaterials; notify: (text: string) => void; requestedFocus?: CraftingFocus;
}) {
  const [tab,setTab] = useState('Crafting');
  const [method,setMethod] = useState('Backpack');
  const [category,setCategory] = useState('Factory & crafting');
  const [search,setSearch] = useState('');
  const [picked,setPicked] = useState('');
  const [forItem,setForItem] = useState('');
  const [countText,setCountText] = useState('1');
  const [hoursText,setHoursText] = useState('1');
  const count = Math.max(1, Math.min(100000, Math.floor(Number(countText) || 1)));
  const hours = Math.max(.1, Math.min(720, Number(hoursText) || 1));
  const {owned,setOwned}=useInventory();
  const [limit,setLimit] = useState(40);
  useEffect(() => {
    if (!requestedFocus) return;
    setTab(requestedFocus.tab);
    if (requestedFocus.method) setMethod(requestedFocus.method);
    if (requestedFocus.search !== undefined) setSearch(requestedFocus.search);
    if (requestedFocus.picked !== undefined) setPicked(requestedFocus.picked);
    if (requestedFocus.forItem !== undefined) {
      setCategory('All categories');
      setForItem(requestedFocus.forItem);
    }
    setLimit(40);
  }, [requestedFocus]);
  const find = (text: string) => text.toLowerCase().includes(search.toLowerCase().trim());
  const filteredCrafts = crafts.filter(c=>c.method===method && find(c.outputs.map(([id])=>itemName(id)).join(' ')))
    .sort((a,b)=>itemName(a.outputs[0][0]).localeCompare(itemName(b.outputs[0][0])));
  const formula = crafts.find(row=>row.id===picked) ?? filteredCrafts[0];
  const output = formula?.outputs[0]?.[0];
  const bill = formula && output ? scaledBill(formula,output,count,owned) : undefined;
  const matchedMaterials = itemIndex.filter(item => {
    if (!find(item.name + ' ' + item.group)) return false;
    if (category === 'All categories') return true;
    if (category === 'Factory & crafting') return gameplayGroups.has(item.group);
    return item.group === category;
  }).sort((a,b)=>a.name.localeCompare(b.name));
  const material = matchedMaterials.find(item => item.id === forItem) ?? matchedMaterials[0];
  const matchedGear = equipment.filter(entry=>find(itemName(entry.id)+' '+entry.tier)).sort((a,b)=>itemName(a.id).localeCompare(itemName(b.id)));
  const unlocked = researchSet(profile);
  const billText = formula && output && bill ? [
    itemName(output)+' · '+formula.method, bill.batches+' crafting operations', '',
    ...bill.total.map(([id,n])=>itemName(id)+': '+n+' required, '+Math.max(0,n-(owned[id]??0))+' missing'),
  ].join('\n') : '';

  return <>
    <div className="page-intro"><div><div className="eyebrow"><Boxes size={14}/> MATERIALS AND RECIPES</div><h1>Crafting Desk</h1>
      <p>Find where a material comes from and turn a batch or construction bill into factory targets.</p></div></div>
    <div className="filter-bar"><div className="segmented">{['Crafting','Material sources','Gear formulas'].map(value=><button key={value} className={value===tab?'active':''}
      onClick={()=>{setTab(value);setLimit(40);setSearch('');}}>{value}</button>)}</div>
      <div className="search"><Search size={17}/><input aria-label="Search crafting and materials" placeholder={tab==='Crafting'?'Search product':tab==='Gear formulas'?'Search gear':'Search item name'} value={search}
        onChange={event=>{setSearch(event.target.value);setLimit(40);if (tab==='Crafting') setPicked('');}}/></div>
      {tab==='Crafting'&&<select aria-label="Crafting method" value={method} onChange={event=>{setMethod(event.target.value);setPicked('');setLimit(40);}}>{methodOptions.map(value=><option key={value}>{value}</option>)}</select>}
      {tab==='Material sources'&&<select aria-label="Item category" value={category} onChange={event=>{setCategory(event.target.value);setLimit(40);}}>
        <option>Factory &amp; crafting</option><option>All categories</option>
        {itemGroups.map(group=><option key={group}>{group}</option>)}
      </select>}
    </div>
    {tab==='Crafting'&&<div className="planner-grid">
      <section className="panel"><PanelTitle icon={<FlaskConical size={17}/>}>{method} recipes <span className="muted">{filteredCrafts.length}</span></PanelTitle>
        <div className="table-scroll"><table><thead><tr><th>PRODUCT</th><th>PER CRAFT</th><th>REQUIREMENT</th></tr></thead><tbody>
          {filteredCrafts.slice(0,limit).map(c=><tr key={c.id} className={formula?.id===c.id?'selected-row':''}><td><button className="text-button" onClick={()=>{setPicked(c.id);}}>
            <MaterialArt id={c.outputs[0][0]}/><span><strong>{c.outputs.map(([id])=>itemName(id)).join(' + ')}</strong>
            <small>{c.inputs.map(([id, n]) => n + ' ' + itemName(id)).join(' + ') || 'Check station conditions'}</small></span></button></td><td>{c.outputs.map(([,n])=>n).join(' / ')}</td>
            <td>{c.unlock.length ? c.unlock.map(itemName).join(', ') : c.level>0 ? (c.method==='PAC'?'PAC requirement ':'Cabin level ')+c.level : c.default?'Default':'Check unlock in game'}</td></tr>)}
          {!filteredCrafts.length&&<tr><td colSpan={3}>No matching recipes.</td></tr>}
        </tbody></table></div>{filteredCrafts.length>limit&&<button className="button outline table-more" onClick={()=>setLimit(limit+40)}>Show more</button>}
      </section>
      <section className="panel settings"><PanelTitle icon={<Boxes size={17}/>}>Batch requirements</PanelTitle><div className="settings-inner">
        {formula && output && bill ? <>
          <h2 className="desk-subheading material-heading"><MaterialArt id={output}/>{itemName(output)}</h2><p className="compact muted">{formula.method}{formula.region?' · '+formula.region:''}{formula.unlock.length?' · '+formula.unlock.map(itemName).join(' + '):''}</p>
          <label className="field-label">UNITS TO CRAFT<input aria-label="Batch quantity" type="number" min="1" max="100000" value={countText} onChange={event=>setCountText(event.target.value)} onBlur={()=>setCountText(String(count))}/></label>
          <p className="compact">{bill.batches} crafting {bill.batches===1?'operation':'operations'}</p>
          {bill.total.length > 0 && <ul className="stock-list">{bill.total.map(([id,n])=><li key={id}><div className="material-cell"><MaterialArt id={id}/><span>{itemName(id)}<small>Need {rate(n)} · Missing {rate(Math.max(0,n-(owned[id]??0)))}</small></span></div>
            <input aria-label={'Owned '+itemName(id)} type="number" min="0" value={owned[id]??''} placeholder="Owned" onChange={event=>setOwned({...owned,[id]:Math.max(0,Number(event.target.value)||0)})}/></li>)}</ul>}
          {bill.total.length===0 && <p className="muted compact">This formula has no item ingredients in the snapshot. Check its cabin or facility conditions in game.</p>}
          <label className="field-label">PRODUCTION WINDOW (HOURS)<input aria-label="Batch production hours" type="number" min="0.1" step="any" value={hoursText} onChange={event=>setHoursText(event.target.value)} onBlur={()=>setHoursText(String(hours))}/></label>
          <button className="button primary full" disabled={!bill.missing.some(([id])=>recipes.some(recipe=>recipe.outputs.some(([output])=>output===id)))}
            onClick={()=>planMaterials(bill.missing,hours,formula.region==='Wuling'?'Wuling':undefined)}>Plan factory ingredients <ArrowUpRight size={15}/></button>
          <div className="card-actions">
            <button className="button outline" onClick={()=>download('talos-crafting-bill.txt','text/plain',billText,notify)}><ArrowDownToLine size={15}/> Export crafting bill</button>
            <button className="button outline" onClick={()=>void copyText(billText,'crafting bill',notify)}><Copy size={15}/> Copy bill</button>
          </div>
        </> : <p className="compact muted">Select a recipe to size a batch.</p>}
      </div></section>
    </div>}
    {tab==='Material sources'&&<div className="planner-grid">
      <section className="panel"><PanelTitle icon={<Boxes size={17}/>}>Item index <span className="muted">{matchedMaterials.length}</span></PanelTitle>
        <div className="table-scroll"><table><thead><tr><th>ITEM</th><th>TYPE</th><th>STACK</th></tr></thead><tbody>
          {matchedMaterials.slice(0,limit).map(item=><tr className={material?.id===item.id?'selected-row':''} key={item.id}>
            <td><button className="text-button" onClick={()=>setForItem(item.id)}><MaterialArt id={item.id}/>{item.name}</button></td><td>{item.group||'—'}</td><td>{item.stack||'—'}</td></tr>)}
          {!matchedMaterials.length&&<tr><td colSpan={3}>No matching items.</td></tr>}
        </tbody></table></div>{matchedMaterials.length>limit&&<button className="button outline table-more" onClick={()=>setLimit(limit+40)}>Show more</button>}
      </section>
      <section className="panel settings"><PanelTitle icon={<Search size={17}/>}>Source and use</PanelTitle><div className="settings-inner">
        {material ? <>
          <h2 className="desk-subheading material-heading"><MaterialArt id={material.id}/>{material.name}</h2>
          {gather[material.id]&&<p className="compact">{gather[material.id]}</p>}
          <ul className="source-list">
            {recipes.filter(r=>r.outputs.some(([id])=>id===material.id)).map(recipe=><li key={recipe.id} className="material-cell">
              {!isArrayRecord(recipe) && <FacilityArt id={recipe.machine}/>}
              <div><strong>{isArrayRecord(recipe)?'Array infusion':facilityName(recipe.machine)}</strong>
              <small>{recipe.inputs.map(([id,n])=>n+' '+itemName(id)).join(' + ')} · {isArrayRecord(recipe)?'See Farm Planner':recipe.seconds+'s'}</small>
              {recipeMeta[recipe.id]?.mode&&recipeMeta[recipe.id].mode!=='normal'&&<small>Mode: {recipeMeta[recipe.id].mode}</small>}
              {missingRecipeTech(recipe,unlocked).length>0&&<small>Research: {missingRecipeTech(recipe,unlocked).map(techName).join(', ')}</small>}</div>
            </li>)}
            {extraction.filter(row=>row.item===material.id).map(row=><li key={row.machine} className="material-cell"><FacilityArt id={row.machine}/><div><strong>{facilityName(row.machine)}</strong><small>{rate(row.batch*60/row.seconds)} / min base extraction</small></div></li>)}
            {crafts.filter(c=>c.outputs.some(([id])=>id===material.id)).map(craft=><li key={craft.id}><strong>{craft.method}</strong>
              <small>{craft.inputs.map(([id,n])=>n+' '+itemName(id)).join(' + ')||'Check station requirements'}</small></li>)}
          </ul>
          <small className="muted">Used in {recipes.filter(r=>r.inputs.some(([id])=>id===material.id)).length} factory formulas.</small>
          {recipes.some(r=>!isArrayRecord(r) && r.outputs.some(([id])=>id===material.id))&&<button className="button primary" onClick={()=>planMaterials([[material.id,1800]],1)}>Plan 30 / min <ArrowUpRight size={15}/></button>}
        </> : <p className="compact muted">Select a material to view its sources.</p>}
      </div></section>
    </div>}
    {tab==='Gear formulas'&&<section className="panel"><PanelTitle icon={<Boxes size={17}/>}>Equipment unlock index <span className="muted">{matchedGear.length}</span></PanelTitle>
      <div className="table-scroll"><table><thead><tr><th>EQUIPMENT</th><th>TIER</th><th>FORMULA</th><th>UNLOCK</th></tr></thead><tbody>
        {matchedGear.slice(0,limit).map(entry=><tr key={entry.formula}><td><button type="button" className="text-button" onClick={()=>{
          const gearCraft = crafts.find(c => c.method === 'Gear' && c.outputs.some(([id]) => id === entry.id));
          setTab('Crafting');
          setMethod('Gear');
          setSearch(itemName(entry.id));
          if (gearCraft) setPicked(gearCraft.id);

        }}><MaterialArt id={entry.id}/><strong>{itemName(entry.id)}</strong></button></td><td>{entry.tier}</td>
          <td>{itemName(entry.formula)}</td><td>{entry.unlockKey ? itemName(entry.unlockKey) : entry.unlockValue ? 'Recorded value '+entry.unlockValue : 'Check progression'}</td></tr>)}
        {!matchedGear.length&&<tr><td colSpan={4}>No matching gear.</td></tr>}
      </tbody></table></div>{matchedGear.length>limit&&<button className="button outline table-more" onClick={()=>setLimit(limit+40)}>Show more</button>}
    </section>}
  </>;
}
