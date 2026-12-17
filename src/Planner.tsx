import {Objectives} from './PlanComparison';
import {useInventory} from './Inventory';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ArrowDownToLine, ArrowRight, ArrowUpRight, BookmarkPlus, Boxes, CheckSquare, ChevronDown, CircuitBoard, Copy, Factory, Gauge, Layers3, MapPin, PackageOpen, Plus, RotateCcw, SlidersHorizontal, Target, Trash2, TriangleAlert, Zap } from 'lucide-react';
import { blueprints, canBuild, defaultTarget, facilities, facilityById, facilityName, fuels, isArrayRecord, itemById, itemName, items, rate, recipeById, recipes, transportCapacity, zoneList, zoneSpec, type Flow, type Region } from './catalog';
import { deliveredTargets, maximizeProduction, planProduction, planUtilization, scaleToFullCapacity, type Options, type Plan } from './engine';
import { planConstructionBill } from './crafting';
import { copyText } from './LayoutStudio';
import { arrays, extraction, recipeMeta } from './systems';
import { FacilityArt, MaterialArt, ZoneBadges } from './ui';
import { ProductionFlow } from './ProductionFlow';
import { recommendZoneForGoals } from './strategy';

export const defaults: Options = {
  goals: [{ item: defaultTarget, amount: 6 }], region: 'Valley IV', priority: 'power',
  limits: {}, supply: [], exclusions: [], includeEvents: false, wholeMachines: true,
};
export const products = items.filter(item => recipes.some(recipe => !isArrayRecord(recipe) && recipe.outputs.some(([id]) => id === item.id)))
  .sort((a,b) => a.name.localeCompare(b.name));
const nonEventProducts = new Set(items.filter(item => recipes.some(recipe => !isArrayRecord(recipe) && !recipe.event && recipe.outputs.some(([id]) => id === item.id))).map(i => i.id));
const valleyReachable = (() => {
  const arraySet = new Set(arrays.map(a => a.output));
  const producedAny = new Set(recipes.flatMap(r => r.outputs.map(([id]) => id)));
  const valleyExtract = new Set(extraction.filter(s => s.kind === 'Mineral' && s.item !== 'item_copper_ore').map(s => s.item));
  const ok = new Set<string>();
  for (const it of items) {
    if (valleyExtract.has(it.id) || (!producedAny.has(it.id) && !arraySet.has(it.id))) ok.add(it.id);
  }
  const v4Recipes = recipes.filter(r => !isArrayRecord(r) && !r.event && canBuild(facilityById.get(r.machine)!, 'Valley IV'));
  let changed = true;
  while (changed) {
    changed = false;
    for (const r of v4Recipes) {
      if (r.inputs.every(([id]) => ok.has(id) || (!producedAny.has(id) && !arraySet.has(id)))) {
        for (const [id] of r.outputs) {
          if (!ok.has(id)) { ok.add(id); changed = true; }
        }
      }
    }
  }
  return ok;
})();
const sortedItems = [...items].sort((a,b) => a.name.localeCompare(b.name));
const producingFacilities = facilities.filter(facility => recipes.some(recipe => recipe.machine === facility.id))
  .sort((a,b)=>a.name.localeCompare(b.name));
const sortedFuels = [...fuels].sort((a, b) => a.power - b.power);

const starterPresets: { label: string; item: string; amount: number; zone: string; region: Region }[] = [
  { label: 'SC Battery', item: 'item_proc_battery_2', amount: 6, zone: 'The Hub', region: 'Valley IV' },
  { label: 'HC Battery', item: 'item_proc_battery_3', amount: 6, zone: 'The Hub', region: 'Valley IV' },
  { label: 'Buck Cap [A]', item: 'item_bottled_rec_hp_3', amount: 6, zone: 'Originium Science Park', region: 'Valley IV' },
  { label: 'LC Wuling', item: 'item_proc_battery_4', amount: 6, zone: 'Wuling City', region: 'Wuling' },
  { label: 'Xiranite', item: 'item_xiranite_powder', amount: 30, zone: 'Wuling City', region: 'Wuling' },
  { label: 'Jincao', item: 'item_plant_grass_1', amount: 30, zone: 'Wuling City', region: 'Wuling' },
];

export function PanelTitle({ icon, children, extra }: { icon: ReactNode; children: ReactNode; extra?: ReactNode }) {
  return <div className="panel-title"><span>{icon}{children}</span>{extra}</div>;
}

export function ItemSelect({ value, onChange, all = false, label, region, includeEvents }: {
  value: string; onChange: (item: string) => void; all?: boolean; label: string; region?: Region; includeEvents?: boolean;
}) {
  if (all) {
    return <select aria-label={label} value={value} onChange={event=>onChange(event.target.value)}>
      {!value && <option value="">Select material…</option>}
      {value && !sortedItems.some(item=>item.id===value) && <option value={value}>{itemName(value)}</option>}
      {sortedItems.map(item=><option key={item.id} value={item.id}>{item.name}{item.transport==='pipe'?' (fluid / gas)':''}</option>)}
    </select>;
  }
  const choices = products.filter(item => includeEvents || nonEventProducts.has(item.id) || item.id === value);
  const valleyChoices = region === 'Valley IV' ? choices.filter(item => valleyReachable.has(item.id)) : choices;
  const wulingChoices = region === 'Valley IV' ? choices.filter(item => !valleyReachable.has(item.id)) : [];
  return <select aria-label={label} value={value} onChange={event=>onChange(event.target.value)}>
    {!value && <option value="">Select material…</option>}
    {value && !choices.some(item=>item.id===value) && <option value={value}>{itemName(value)}</option>}
    {region === 'Valley IV' ? <>
      <optgroup label="Valley IV chains">{valleyChoices.map(item=><option key={item.id} value={item.id}>{item.name}{item.transport==='pipe'?' (fluid / gas)':''}</option>)}</optgroup>
      {wulingChoices.length > 0 && <optgroup label="Wuling chains (requires Wuling)">{wulingChoices.map(item=><option key={item.id} value={item.id}>{item.name}{item.transport==='pipe'?' (fluid / gas)':''}</option>)}</optgroup>}
    </> : choices.map(item=><option key={item.id} value={item.id}>{item.name}{item.transport==='pipe'?' (fluid / gas)':''}</option>)}
  </select>;
}

function Metric({ icon, value, unit, label, state }: { icon: ReactNode; value: string; unit?: string; label?: string; state?: string }) {
  return <div className={'metric bevel'+(state?' metric-status '+state:'')} aria-label={label}>
    {icon}<div><strong>{value}</strong>{unit&&<span>{unit}</span>}</div>
  </div>;
}

function FeedList({ data }: { data: [string, number][] }) {
  return data.length ? <ul className="feed-grid">{data.map(([id, amount])=>{
    const kind = transportCapacity(id)===120?'pipe':'belt';
    const lanes = Math.ceil(amount/transportCapacity(id)-.00001);
    return <li className="feed-card" key={id} title={lanes+' '+kind+' lane'+(lanes===1?'':'s')}>
      <MaterialArt id={id} transport={itemById.get(id)?.transport}/>
      <span className="feed-card-label"><strong>{itemName(id)}</strong><small className="lane-pill">{lanes} {kind}{lanes===1?'':'s'}</small></span>
      <div><b>{rate(amount)}</b><small>/ min</small></div>
    </li>;
  })}</ul> : <p className="muted compact">No external feed at the modeled rate.</p>;
}

function Flows({ data }: { data: [string, number][] }) {
  return <ul className="flow-list">{data.map(([id,amount])=><li key={id}><span className="material-cell"><MaterialArt id={id} transport={itemById.get(id)?.transport}/><span>{itemName(id)}</span></span><strong>{rate(amount)}<small> / min</small></strong></li>)}</ul>;
}

function laneSummary(flows: Flow[], divisor: number) {
  let belts = 0, pipes = 0;
  for (const [id, n] of flows) {
    const cap = transportCapacity(id);
    const lanes = Math.ceil((n / divisor) / cap - 1e-6);
    if (cap === 120) pipes += lanes; else belts += lanes;
  }
  const parts: string[] = [];
  if (belts) parts.push(`${belts} belt${belts === 1 ? '' : 's'}`);
  if (pipes) parts.push(`${pipes} pipe${pipes === 1 ? '' : 's'}`);
  return parts.join(' + ');
}

const CHECKLIST_STORAGE_KEY = 'talos.v1.checklist';

export function readChecklistState(): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(CHECKLIST_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, boolean> = {};
    for (const [k, v] of Object.entries(parsed)) if (v === true) out[k] = true;
    return out;
  } catch {
    return {};
  }
}

function ExecutionGuide({ plan, options, solvedOptions, zone, onAddFuelGoal, planMaterials, notify }: {
  plan: Plan; options: Options; solvedOptions: Options; zone: string;
  onAddFuelGoal: (fuelId: string, perMin: number) => void;
  planMaterials: (inputs: Flow[], hours: number, region?: Region) => void;
  notify: (text: string) => void;
}) {
  const [tab, setTab] = useState<'checklist' | 'shopping' | 'power' | 'run'>('checklist');
  const [runMinutes, setRunMinutes] = useState('60');
  const [checked, setChecked] = useState<Record<string, boolean>>(readChecklistState);
  const {owned,setOwned}=useInventory();
  const [headroom, setHeadroom] = useState(0);
  const [fuelId, setFuelId] = useState('item_proc_battery_2');

  const sig = solvedOptions.goals.map(g => `${g.item}:${g.amount}`).join('|') + '@' + zone;
  useEffect(() => {
    try { localStorage.setItem(CHECKLIST_STORAGE_KEY, JSON.stringify(checked)); } catch { /* ignore quota */ }
  }, [checked]);
  useEffect(() => {
    const producedFuel = sortedFuels.find(f => plan.stages.some(s => s.recipe.outputs.some(([id]) => id === f.id)));
    if (producedFuel) setFuelId(producedFuel.id);
  }, [plan]);
  const bill = planConstructionBill(plan, solvedOptions.region);
  const legacySig = solvedOptions.goals.map(g => `${g.item}:${g.amount}`).join('|') + '@' + solvedOptions.region;
  const steps: { key: string; legacyKey: string; title: string; detail: string; itemId?: string; machineId?: string }[] = [];
  if (plan.feed.length) {
    steps.push({
      key: `${sig}:feed:${JSON.stringify(plan.feed)}`,
      legacyKey: legacySig + ':feed',
      title: 'Connect raw depot / extractor feeds',
      detail: plan.feed.map(([id, amt]) => {
        const cap = transportCapacity(id);
        const lanes = Math.ceil(amt / cap - 1e-6);
        return `${rate(amt)}/min ${itemName(id)} (${lanes} ${cap === 120 ? 'pipe' : 'belt'}${lanes === 1 ? '' : 's'})`;
      }).join(' · '),
      itemId: plan.feed[0][0],
    });
  }
  plan.stages.forEach((stage, index) => {
    const mode = recipeMeta[stage.recipe.id]?.mode;
    const outText = stage.recipe.outputs.map(([id, n]) => `${rate(n * stage.cycles)}/min ${itemName(id)}`).join(' + ');
    const inLanes = laneSummary(stage.recipe.inputs.map(([id, n]) => [id, n * stage.cycles]), stage.machines);
    const outLanes = laneSummary(stage.recipe.outputs.map(([id, n]) => [id, n * stage.cycles]), stage.machines);
    steps.push({
      key: `${sig}:s${index}:${stage.recipe.id}:${stage.machines}:${stage.cycles}`,
      legacyKey: `${legacySig}:s${index}:${stage.recipe.id}`,
      title: `${stage.machines}× ${facilityName(stage.recipe.machine)} → ${outText}`,
      detail: [
        inLanes ? `In/unit: ${inLanes}` : 'No input',
        outLanes ? `Out/unit: ${outLanes}` : '',
        `${stage.power}W`,
        mode && mode !== 'normal' ? `${mode} mode` : '',
      ].filter(Boolean).join(' · '),
      itemId: stage.recipe.outputs[0]?.[0],
      machineId: stage.recipe.machine,
    });
  });

  useEffect(() => {
    if (options !== solvedOptions) return;
    setChecked(previous => {
      const legacy = steps.filter(step => previous[step.legacyKey]);
      if (!legacy.length) return previous;
      const next = { ...previous };
      for (const step of legacy) {
        next[step.key] = true;
        delete next[step.legacyKey];
      }
      return next;
    });
  }, [plan, sig, options, solvedOptions]);
  const doneCount = steps.filter(s => checked[s.key]).length;
  const fuel = sortedFuels.find(item => item.id === fuelId) ?? sortedFuels[0];
  const banks = Math.max(0, Math.ceil((plan.power - headroom) / fuel.power));
  const fuelBurnPerMin = banks * 60 / fuel.seconds;
  const producedFuelRate = plan.stages.reduce((sum, stage) => {
    const countFuel = (flows: Flow[]) => flows.reduce((n, [id, amount]) => n + (id === fuel.id ? amount : 0), 0);
    return sum + stage.cycles * (countFuel(stage.recipe.outputs) - countFuel(stage.recipe.inputs));
  }, 0);
  const netFuelOutput = producedFuelRate - fuelBurnPerMin;
  const checklistText = [
    `TALOS FOUNDRY · BUILD CHECKLIST (${zone})`,
    ...steps.map((s, i) => `[${checked[s.key] ? 'x' : ' '}] ${i + 1}. ${s.title} — ${s.detail}`),
    ...plan.notes,
  ].join('\n');
  const shoppingText = [
    `TALOS FOUNDRY · SHOPPING LIST (${zone})`,
    ...bill.facilities.map(([id, n]) => `${n}× ${facilityName(id)}`),
    '',
    ...bill.materials.map(([id, n]) => `${n} ${itemName(id)} (missing ${Math.max(0, n - (owned[id] ?? 0))})`),
    ...bill.unknown.map(([id, n]) => `Check construction cost for ${n} × ${facilityName(id)}`),
  ].join('\n');
  const missingBuildingMats = bill.materials
    .map(([id, n]) => [id, Math.max(0, n - (owned[id] ?? 0))] as Flow)
    .filter(([, n]) => n > 0);

  return <section className="panel execution-panel">
    <PanelTitle icon={<CheckSquare size={18}/>} extra={<div className="segmented compact-tabs">
      <button type="button" className={tab === 'checklist' ? 'active' : ''} onClick={()=>setTab('checklist')}>Build checklist <span>{doneCount}/{steps.length}</span></button>
      <button type="button" className={tab === 'shopping' ? 'active' : ''} onClick={()=>setTab('shopping')}>Shopping list <span>{bill.totalMachines}</span></button>
      <button type="button" className={tab === 'power' ? 'active' : ''} onClick={()=>setTab('power')}>Power &amp; Thermal Banks</button>
      <button type="button" className={tab === 'run' ? 'active' : ''} onClick={()=>setTab('run')}>Run totals</button>
    </div>}>Build guide &amp; execution</PanelTitle>

    {tab === 'checklist' && <div className="settings-inner">
      {steps.length ? <>
        <div className="checklist-toolbar">
          <span className="compact muted">{doneCount} of {steps.length} steps checked off for {zone}</span>
          <div className="tools embedded">
            <button type="button" className="button outline small" onClick={()=>void copyText(checklistText, 'build checklist', notify)}><Copy size={13}/> Copy checklist</button>
            {doneCount > 0 && <button type="button" className="button outline small" onClick={()=>{
              const next = { ...checked };
              steps.forEach(s => delete next[s.key]);
              setChecked(next);
            }}><RotateCcw size={13}/> Reset checks</button>}
          </div>
        </div>
        <ul className="checklist">{steps.map((step, index) => <li key={step.key} className={checked[step.key] ? 'done' : ''}>
          <label className="checklist-row">
            <input type="checkbox" checked={!!checked[step.key]} onChange={e=>setChecked({ ...checked, [step.key]: e.target.checked })}/>
            <span className="index">{String(index + 1).padStart(2, '0')}</span>
            {step.machineId ? <FacilityArt id={step.machineId}/> : step.itemId ? <MaterialArt id={step.itemId}/> : null}
            <div><strong>{step.title}</strong><small>{step.detail}</small></div>
          </label>
        </li>)}</ul>
      </> : <p className="muted compact">Calculate a feasible production chain to generate an interactive build checklist.</p>}
    </div>}

    {tab === 'shopping' && <div className="settings-inner">
      {bill.facilities.length ? <>
        <div className="facility-pills">
          {bill.facilities.map(([id, n]) => <div key={id} className="facility-pill">
            <FacilityArt id={id}/><span><strong>{n}×</strong> {facilityName(id)}</span>
          </div>)}
        </div>
        {bill.materials.length > 0 && <ul className="stock-list">
          {bill.materials.map(([id, n]) => <li key={id}>
            <div className="material-cell"><MaterialArt id={id}/><span>{itemName(id)}<small>Need {rate(n)} · Missing {rate(Math.max(0, n - (owned[id] ?? 0)))}</small></span></div>
            <input aria-label={'Owned building material ' + itemName(id)} type="number" min="0" value={owned[id] ?? ''} placeholder="Owned"
              onChange={e=>setOwned({ ...owned, [id]: Math.max(0, Number(e.target.value) || 0) })}/>
          </li>)}
        </ul>}
        {bill.unknown.length > 0 && <p className="muted compact">Check PAC/Backpack recipe for {bill.unknown.map(([id, n]) => `${n}× ${facilityName(id)}`).join(', ')}.</p>}
        <div className="card-actions">
          <button type="button" className="button outline small" onClick={()=>void copyText(shoppingText, 'shopping list', notify)}><Copy size={13}/> Copy list</button>
          {missingBuildingMats.some(([id]) => recipes.some(r => !isArrayRecord(r) && r.outputs.some(([out]) => out === id))) &&
            <button type="button" className="button primary small" onClick={()=>planMaterials(missingBuildingMats, 1, solvedOptions.region)}>Plan missing materials (1h batch) <ArrowUpRight size={14}/></button>}
        </div>
      </> : <p className="muted compact">No facilities in the current plan.</p>}
    </div>}

    {tab === 'run' && <div className="settings-inner">
      <label className="field-label">Run duration (minutes)
        <input type="number" min="0.01" step="any" value={runMinutes} onChange={e => setRunMinutes(e.target.value)}/>
      </label>
      {Number.isFinite(Number(runMinutes)) && Number(runMinutes) > 0 ? <>
        <p className="muted compact">Estimated totals once the line is running steadily. Delivered quantities include the modeled shortfall adjustment.</p>
        <div className="table-scroll"><table><thead><tr><th>Material</th><th>Flow</th><th>Per minute</th><th>Run total</th></tr></thead><tbody>
          {([['Target delivery', deliveredTargets(solvedOptions.goals, plan)], ['External feed', plan.feed], ['Surplus', plan.surplus]] as const)
            .flatMap(([label, flows]) => flows.map(([id, n]) => <tr key={label + id}>
              <td><div className="material-cell"><MaterialArt id={id}/>{itemName(id)}</div></td>
              <td>{label}</td><td>{rate(n)}</td><td>{rate(n * Number(runMinutes))}</td>
            </tr>))}
        </tbody></table></div>
      </> : <p className="muted compact">Enter a positive duration to see the quantities.</p>}
    </div>}
    {tab === 'power' && <div className="settings-inner">
      <div className="size-inputs">
        <label className="field-label">EXISTING GRID HEADROOM (W)
          <input aria-label="Power headroom" type="number" min="0" value={headroom} onChange={event=>setHeadroom(Math.max(0,Number(event.target.value)||0))}/>
        </label>
        <label className="field-label">THERMAL BANK FUEL
          <select aria-label="Bank fuel" value={fuel.id} onChange={event=>setFuelId(event.target.value)}>
            {sortedFuels.map(item=><option key={item.id} value={item.id}>{itemName(item.id)} ({item.power}W)</option>)}
          </select>
        </label>
      </div>
      {options.profile?.power !== null && options.profile?.power !== undefined && headroom !== options.profile.power &&
        <button type="button" className="button outline small" onClick={()=>setHeadroom(options.profile!.power!)}>Use profile power cap ({options.profile.power}W)</button>}
      <div className="notice">
        <span>{banks ? `${banks} Thermal Bank(s) add ${rate(banks * fuel.power)}W and burn ${rate(fuelBurnPerMin)} ${itemName(fuel.id)}/min.`
          : 'Existing headroom covers the modeled facility draw (' + rate(plan.power) + 'W).'}</span>
        {producedFuelRate > 0 && <strong>{netFuelOutput >= 0
          ? `After bank fuel, ${rate(netFuelOutput)} ${itemName(fuel.id)}/min available for delivery.`
          : `Plan produces ${rate(producedFuelRate)}/min; need ${rate(-netFuelOutput)}/min more ${itemName(fuel.id)}.`}</strong>}
      </div>
      <div className="table-scroll"><table><thead><tr><th>FUEL</th><th>POWER / BANK</th><th>BANKS NEEDED</th><th>BURN / MIN</th><th></th></tr></thead><tbody>
        {sortedFuels.map(f => {
          const b = Math.max(0, Math.ceil((plan.power - headroom) / f.power));
          const burn = b * 60 / f.seconds;
          const canPlanFuel = recipes.some(r => !isArrayRecord(r) && r.outputs.some(([out]) => out === f.id))
            && (solvedOptions.region === 'Wuling' || valleyReachable.has(f.id))
            && !solvedOptions.goals.some(g => g.item === f.id);
          return <tr key={f.id} className={f.id === fuel.id ? 'selected-row' : ''}>
            <td><div className="material-cell"><MaterialArt id={f.id}/><strong>{itemName(f.id)}</strong></div></td>
            <td className="mono">{f.power}W</td>
            <td className="mono">{b}</td>
            <td className="mono">{rate(burn)}/min</td>
            <td>{canPlanFuel && burn > 0 && <button type="button" className="button outline small" onClick={()=>onAddFuelGoal(f.id, Number(burn.toFixed(2)))}>Add to targets</button>}</td>
          </tr>;
        })}
      </tbody></table></div>
    </div>}
  </section>;
}

export function Planner({ options, change, plan, solvedOptions, solve, zone, onLayout, openProfile, openFarm, openArchitect, onInspectItem, onSaveLine, planMaterials, notify }: {
  options: Options; change: (value: Options) => void; plan: Plan; solvedOptions: Options; solve: (result: Plan, used?: Options) => void;
  zone: string; onLayout: () => void; openProfile: () => void; openFarm?: (tab?: string) => void;
  openArchitect?: (region: Region) => void;
  onInspectItem: (itemId: string) => void; onSaveLine: (name: string) => void;
  planMaterials: (inputs: Flow[], hours: number, region?: Region) => void; notify: (text: string) => void;
}) {
  const [supplyId,setSupplyId] = useState('');
  const [supplyRate,setSupplyRate] = useState('');
  const [exclude,setExclude] = useState('');
  const [failure,setFailure] = useState('');
  const changed = options !== solvedOptions;
  const { goals } = options;
  const enough = !plan.missing.length;
  const area = zoneSpec(zone, options.region);
  const hints = plan.hints;
  const recoveryZone = hints.needsWuling ? hints.suggestedZone ?? 'Wuling City'
    : hints.suggestedZone !== zone ? hints.suggestedZone : undefined;
  const targetCapacity = transportCapacity(goals[0].item);
  const capacityStatus = useMemo(() => {
    if (changed || !enough || !plan.stages.length) return;
    return { utilization: planUtilization(plan), capacity: scaleToFullCapacity(solvedOptions, plan) };
  }, [changed, enough, plan, solvedOptions]);
  const zoneAdvice = useMemo(() => (!changed && enough && plan.stages.length ? recommendZoneForGoals(solvedOptions) : undefined),
    [changed, enough, plan, solvedOptions]);

  function updateGoal(index: number, patch: Partial<Options['goals'][number]>) {
    change({ ...options,goals:goals.map((goal,i)=>i===index?{...goal,...patch}:goal) });
  }
  function applyAndSolve(next: Options) {
    change(next);
    try {
      solve(planProduction(next), next);
      setFailure('');
      return true;
    } catch (error) {
      setFailure((error as Error).message);
      return false;
    }
  }
  function switchZone(target: string, preserveExclusions = false) {
    const next = zoneSpec(target);
    const regionalOptions = next.region === options.region ? {} : { limits: {}, supply: [] };
    const exclusions = next.region === options.region || preserveExclusions ? {} : { exclusions: [], excludedRecipes: [] };
    return applyAndSolve({ ...options, ...regionalOptions, ...exclusions, region: next.region, zone: next.name });
  }
  function assumeFeed(feeds: Flow[]) {
    applyAndSolve({ ...options, limits: { ...options.limits, ...Object.fromEntries(feeds) },
      supply: [...new Set([...options.supply, ...feeds.map(([id]) => id)])] });
  }
  function calculate() {
    try {
      if (goals.some(goal=>!Number.isFinite(goal.amount)||goal.amount<=0||goal.amount>100000)) {
        throw new Error('Enter a rate between 0 and 100,000 for each production target.');
      }
      solve(planProduction(options), options);
      setFailure('');
    } catch (error) {
      setFailure((error as Error).message);
    }
  }
  function maximize() {
    try {
      const result = maximizeProduction(options);
      const next = { ...options, goals: result.goals };
      change(next);
      solve(result.plan, next);
      setFailure('');
      notify(result.scale > 0
        ? `Maximized output within caps: ${result.goals.map(g => `${rate(g.amount)}/min ${itemName(g.item)}`).join(' + ')}.`
        : 'Current caps leave no output for this target mix.');
    } catch (error) {
      setFailure((error as Error).message);
    }
  }

  const goalNames = goals.map(g => itemName(g.item).toLowerCase());
  const codeStopwords = new Set(['valley', 'wuling', 'battery', 'factory', 'guide', 'industrial', 'clean', 'dense']);
  const matchingCodes = blueprints.map(entry => {
    const title = entry.name.toLowerCase();
    const topic = entry.topic.toLowerCase();
    let score = 0;
    for (const name of goalNames) {
      if (title.includes(name)) score += 120 + name.length;
      else if (topic.includes(name)) score += 40;
      const tokens = name.split(/[\s-]+/).filter(w => w.length >= 2 && !codeStopwords.has(w));
      for (const t of tokens) {
        if (t.length <= 4) {
          const re = new RegExp(`\\b${t}\\b`);
          if (re.test(title)) score += 60;
          else if (re.test(topic)) score += 15;
        } else {
          if (title.includes(t)) score += 35;
          else if (topic.includes(t)) score += 15;
        }
      }
    }
    return { entry, score };
  }).filter(item => item.score > 0).sort((a, b) => b.score - a.score).slice(0, 3).map(item => item.entry);

  return <div className="production-screen">
    <section className="hero production-hero">
      <div className="hero-content"><div className="eyebrow"><i/> Automated Industry Complex</div>
        <h1>Production<br/>Planner</h1><span className="hero-strike"/>
        <p>Set a material target. Balance its production chain, power draw and supply before you build.</p>
      </div>
      <div className="hero-coordinate bevel"><MapPin size={22}/>{area.region} / {zone}</div>
    </section>
    <div className="production-desk">
      <section className="panel settings plan-settings">
        <PanelTitle icon={<SlidersHorizontal size={24}/>}>Plan settings</PanelTitle>
        <form className="plan-form" onSubmit={event=>{event.preventDefault();calculate();}}>
          <div className="plan-field presets-field">
            <div className="field-label">Quick starters</div>
            <div className="preset-chips">{starterPresets.map(preset => <button type="button" key={preset.label}
              className={'preset-chip' + (goals.length === 1 && goals[0].item === preset.item && zone === preset.zone ? ' active' : '')}
              onClick={()=>{
                applyAndSolve({ ...options, region: preset.region, zone: preset.zone, goals: [{ item: preset.item, amount: preset.amount }],
                  ...(preset.region === options.region ? {} : { limits: {}, supply: [], exclusions: [], excludedRecipes: [] }) });
              }}>{preset.label}</button>)}</div>
          </div>
          <div className="plan-field">
            <label className="field-label" htmlFor="zone">Build location</label>
            <select id="zone" value={zone} title={area.note} onChange={event=>{
              const next=zoneList.find(entry=>entry.name===event.target.value)!;
              change({ ...options,region:next.region,zone:next.name,...(next.region===options.region?{}:{limits:{},supply:[],exclusions:[],excludedRecipes:[]}) });
            }}>{zoneList.map(entry=><option key={entry.name}>{entry.name}</option>)}</select>
            <ZoneBadges area={area}/>
          </div>
          <div className="plan-field">
            <div className="field-label title-line">Production {goals.length>1?'targets':'target'}
              <button type="button" className="bare-button add-goal" aria-label="Add target" title="Add another production target"
                onClick={()=>change({...options,goals:[...goals,{item:defaultTarget,amount:6}]})}><Plus size={16}/></button></div>
            {goals.map((goal,index)=><div key={index} className="goal">
              <ItemSelect value={goal.item} region={options.region} includeEvents={options.includeEvents} onChange={item=>updateGoal(index,{item})} label={'Production material '+(index+1)}/>
              <div className="goal-amount">
                <input aria-label={'Units per minute '+(index+1)} type="number" min="0.000001" step="any" value={goal.amount||''}
                  onChange={event=>updateGoal(index,{amount:Number(event.target.value)})}/>
                <span>units / min</span>
                {goals.length>1&&<button type="button" className="bare-button" aria-label={'Remove target '+(index+1)}
                  onClick={()=>change({...options,goals:goals.filter((_,i)=>i!==index)})}><Trash2 size={15}/></button>}
              </div>
            </div>)}
            <div className="preset-chips target-scale" role="group" aria-label="Quick target rate scaling">
              <button type="button" className="preset-chip" title="Halve all target rates" onClick={()=>applyAndSolve({
                ...options, goals: goals.map(goal => ({ ...goal, amount: Math.max(0.000001, goal.amount / 2) })),
              })}>½×</button>
              <button type="button" className="preset-chip" title="Double all target rates" onClick={()=>applyAndSolve({
                ...options, goals: goals.map(goal => ({ ...goal, amount: Math.min(100000, goal.amount * 2) })),
              })}>2×</button>
              <button type="button" className="preset-chip" title="Set the first target to one transport lane" onClick={()=>applyAndSolve({
                ...options, goals: goals.map((goal, index) => index === 0 ? { ...goal, amount: targetCapacity } : goal),
              })}>1 {targetCapacity === 120 ? 'pipe' : 'belt'} ({targetCapacity})</button>
            </div>
          </div>
          <div className="plan-field objective-field">
            <label className="field-label" htmlFor="objective">Optimize for</label>
            <select id="objective" value={options.priority} onChange={event=>change({...options,priority:event.target.value as Options['priority']})}>
              <option value="power">Lowest processing power</option><option value="machines">Fewest processing facilities</option><option value="materials">Least external material</option><option value="space">Minimize facility tiles</option>
            </select>
          </div>
          <button type="submit" className="button primary full calculate-button"><Zap size={25}/> Calculate production <ArrowRight size={19}/></button>
          <button type="button" className="button outline full max-supply-button" onClick={maximize}><Gauge size={16}/> Max from supply / power</button>
          {openArchitect && <button type="button" className="button outline full architect-shortcut" onClick={() => openArchitect(options.region)}>
            <MapPin size={16}/> Auto-Architect Region
          </button>}
          {failure&&<p role="alert" className="danger">{failure}</p>}
          <details className="constraints">
            <summary><SlidersHorizontal size={15}/> Supply &amp; unlock constraints <ChevronDown size={15}/></summary>
            <div className="advanced-fields">
              <button type="button" className="button outline small full" onClick={openProfile}>Player profile · {options.profile?.tracked?'Tracked research':'All research'}</button>
              <label className="field-label">External feed</label>
              <ItemSelect value={supplyId} onChange={setSupplyId} all label="External material"/>
              <div className="inline-form"><input aria-label="Supply cap per minute" type="number" min="0" step="any" value={supplyRate} placeholder="Cap / min (optional)" onChange={event=>setSupplyRate(event.target.value)}/>
                <button type="button" className="button outline small" disabled={!supplyId||(supplyRate!==''&&(!Number.isFinite(Number(supplyRate))||Number(supplyRate)<0))}
                  onClick={()=>{
                    const limits={...options.limits};
                    if (supplyRate!=='') limits[supplyId]=Number(supplyRate); else delete limits[supplyId];
                    change({...options,supply:[...new Set([...options.supply,supplyId])],limits});setSupplyId('');setSupplyRate('');
                  }}>Add</button></div>
              <div className="chips">{options.supply.map(id=><button type="button" key={id} onClick={()=>{
                const limits={...options.limits};delete limits[id];
                change({...options,limits,supply:options.supply.filter(item=>item!==id)});
              }}>{itemName(id)} · {options.limits[id]===undefined?'uncapped':rate(options.limits[id])+'/min'} ×</button>)}</div>
              <label className="field-label" htmlFor="exclude">Exclude facility</label>
              <div className="inline-form"><select id="exclude" value={exclude} onChange={event=>setExclude(event.target.value)}><option value="">Select facility…</option>
                {producingFacilities.map(facility=><option key={facility.id} value={facility.id}>{facility.name}</option>)}</select>
                <button type="button" className="button outline small" disabled={!exclude} onClick={()=>{
                  change({...options,exclusions:[...new Set([...options.exclusions,exclude])]});setExclude('');
                }}>Add</button></div>
              <div className="chips">{options.exclusions.map(id=><button type="button" key={id}
                onClick={()=>change({...options,exclusions:options.exclusions.filter(value=>value!==id)})}>{facilityName(id)} ×</button>)}</div>
              {!!options.excludedRecipes?.length && <>
                <div className="field-label">Excluded recipes</div>
                <div className="chips">{options.excludedRecipes.map(id=>{
                  const recipe = recipeById.get(id);
                  const label = recipe ? recipe.outputs.map(([item])=>itemName(item)).join(' + ') + ' · ' + facilityName(recipe.machine) : id;
                  return <button type="button" key={id} title="Restore recipe"
                    onClick={()=>applyAndSolve({ ...options, excludedRecipes: options.excludedRecipes?.filter(value=>value!==id) })}>{label} ×</button>;
                })}</div>
              </>}
              <label className="check"><input type="checkbox" checked={options.includeEvents} onChange={event=>change({...options,includeEvents:event.target.checked})}/> Include event formulas</label>
              <label className="check"><input type="checkbox" disabled={options.priority==='space'} checked={options.priority==='space'||!!options.wholeMachines} onChange={event=>change({...options,wholeMachines:event.target.checked})}/> Optimize whole facility counts</label>
              <p className="muted compact">{options.profile?.cappedInputs?'Set a measured rate for every external material.':'Raw inputs are uncapped until you enter measured rates.'}</p>
            </div>
          </details>
        </form>
        <div className="settings-registration" aria-hidden="true"/>
      </section>
      <div className="production-results">
        <p className="compact muted">Site feeds and environments are presets. Confirm access and enter measured limits for a constrained plan.</p>
        {changed && <p role="status" className="notice">Settings changed. Calculate production to update the build guide.</p>}
        <div hidden={changed} className="solved-results">
        <div className="metrics" aria-label="Production summary">
          <Metric icon={<Target/>} value={changed?'Draft':enough?'On target':'Shortfall'} label={changed?'Plan settings changed. Calculate to apply them.':enough?'Modeled demand is met':'Some production targets are short'} state={changed?'draft':enough?'success':'shortfall'}/>
          <Metric icon={<Factory/>} value={rate(plan.machines)} unit="Facilities" label={rate(plan.machines)+' facilities'}/>
          <Metric icon={<Zap/>} value={rate(plan.power)} unit="Power" label={rate(plan.power)+' processing power'}/>
          <Metric icon={<Layers3/>} value={rate(plan.area)} unit="Tiles" label={rate(plan.area)+' facility tiles, excluding logistics'}/>
        </div>
        <Objectives input={solvedOptions} apply={applyAndSolve}/>
        <section className="panel sequence-panel">
          <PanelTitle icon={<CircuitBoard size={25}/>} extra={<div className="card-actions">
            <button type="button" className="button outline" onClick={()=>onSaveLine(solvedOptions.goals.map(g=>`${rate(g.amount)}/min ${itemName(g.item)}`).join(' + '))} disabled={!plan.machines||changed}>
              <BookmarkPlus size={18}/> Save to base</button>
            <button className="button outline layout-action" onClick={onLayout} disabled={!plan.machines||changed}>
              <Layers3 size={21}/> Create layout <ArrowUpRight size={17}/></button>
          </div>}>Build sequence</PanelTitle>
          {capacityStatus && <div className="capacity-bar">
            <span><Gauge size={16}/> Avg machine load: <strong>{Math.round(capacityStatus.utilization.averageLoad * 100)}%</strong></span>
            {capacityStatus.capacity.scale > 1.005 && <button type="button" className="button outline small" onClick={()=>{
              const next = { ...options, goals: capacityStatus.capacity.goals };
              change(next);
              solve(capacityStatus.capacity.plan, next);
              setFailure('');
              notify('Targets increased to fill available machine capacity.');
            }}>Fill machine capacity (→ {capacityStatus.capacity.goals.map(goal=>rate(goal.amount) + '/min').join(' + ')})</button>}
          </div>}
          {zoneAdvice?.betterThanCurrent && zoneAdvice.best.name !== zone && <div className="zone-advice-bar">
            <p>Suggested site under preset assumptions · <strong>{zoneAdvice.best.name}</strong> · {zoneAdvice.reason}
              {zoneAdvice.savesResources && <span className="zone-advice-savings">{zoneAdvice.savesResources}</span>}</p>
            <button type="button" className="button outline small" onClick={() => {
              if (switchZone(zoneAdvice.best.name, true)) notify(`Switched Production Planner to ${zoneAdvice.best.name}.`);
            }}>Move to {zoneAdvice.best.name}</button>
          </div>}
          <ProductionFlow plan={plan} goals={solvedOptions.goals} onInspectItem={onInspectItem}
            region={solvedOptions.region} zone={solvedOptions.zone} includeEvents={options.includeEvents} excludedRecipes={options.excludedRecipes}
            excludedFacilities={options.exclusions} profile={options.profile} onExcludeRecipe={recipeId=>applyAndSolve({
              ...options, excludedRecipes: [...new Set([...(options.excludedRecipes ?? []), recipeId])],
            })}/>
        </section>
        <section className="panel feed-panel">
          <PanelTitle icon={<ArrowDownToLine size={24}/>}>Required feed</PanelTitle>
          <FeedList data={plan.feed}/>
        </section>
        {(!enough||plan.notes.length>0)&&<section className="panel advisory">
          <PanelTitle icon={<TriangleAlert size={17}/>}>{enough?'Production notes':'Unmet demand'}</PanelTitle>
          {!enough&&<Flows data={plan.missing}/>}
          {plan.notes.map(note=><p key={note}>{note}</p>)}
          {!enough && (hints.needsWuling || hints.suggestedZone || hints.needsWater || hints.needsAcidPools || hints.needsGasVents || hints.needsCatalyticEnv
            || hints.needsEvents || hints.missingArrayItems.length > 0 || hints.missingByproductItems.length > 0 || hints.missingTechIds.length > 0) && <div className="recovery-actions">
            {recoveryZone && <button type="button" className="button primary small" onClick={() => switchZone(recoveryZone)}>
              Switch to {recoveryZone} &amp; recalculate</button>}
            {hints.needsWater && !hints.needsWuling && <button type="button" className="button outline small"
              onClick={() => assumeFeed([['item_liquid_water', 120]])}>Pipe 120/min Clean Water here</button>}
            {hints.needsAcidPools && !hints.needsWuling && <button type="button" className="button outline small"
              onClick={() => assumeFeed([['item_liquid_acid', 60]])}>Assume 60/min Precipitation Acid feed</button>}
            {hints.needsGasVents && !hints.needsWuling && <button type="button" className="button outline small" onClick={() => {
              const gases: Flow[] = [['item_gas_inert', 20], ['item_gas_xiranite', 20]];
              assumeFeed(gases.filter(([id]) => options.limits[id] === undefined));
            }}>Assume 20/min gas feed</button>}
            {plan.hints.needsEvents && <button type="button" className="button primary small" onClick={()=>{
              applyAndSolve({ ...options, includeEvents: true });
            }}>Enable event formulas &amp; recalculate</button>}
            {!plan.hints.needsWuling && plan.hints.missingArrayItems.map(id=><button type="button" key={id} className="button primary small" onClick={()=>{
              applyAndSolve({ ...options, limits: { ...options.limits, [id]: 30 }, supply: [...new Set([...options.supply, id])] });
            }}>Assume 30/min {itemName(id)} feed</button>)}
            {!plan.hints.needsWuling && plan.hints.missingByproductItems.map(id=><button type="button" key={id} className="button primary small" onClick={()=>{
              applyAndSolve({ ...options, limits: { ...options.limits, [id]: 30 }, supply: [...new Set([...options.supply, id])] });
            }}>Assume 30/min {itemName(id)} feed</button>)}
            {plan.hints.missingArrayItems.length > 0 && openFarm && <button type="button" className="button outline small" onClick={()=>openFarm('Arrays & gas')}>Size in Farm Planner <ArrowUpRight size={14}/></button>}
            {plan.hints.missingTechIds.length > 0 && <button type="button" className="button outline small" onClick={openProfile}>Open Player Profile <ArrowUpRight size={14}/></button>}
          </div>}
        </section>}
        {plan.surplus.length>0&&<section className="panel"><PanelTitle icon={<PackageOpen size={17}/>}>Surplus / byproducts</PanelTitle><Flows data={plan.surplus}/></section>}
        {matchingCodes.length > 0 && <section className="panel">
          <PanelTitle icon={<Boxes size={17}/>}>Matching in-game blueprint codes</PanelTitle>
          <div className="matching-codes">{matchingCodes.map(entry => <div key={entry.code} className="matching-code-row">
            <div><strong>{entry.name}</strong><small>{entry.server} · {entry.tier} · {entry.topic}</small></div>
            <code>{entry.code}</code>
            <button type="button" className="button outline small" onClick={()=>void copyText(entry.code, `${entry.name} code`, notify)}><Copy size={13}/> Copy code</button>
          </div>)}</div>
        </section>}
        <ExecutionGuide plan={plan} options={options} solvedOptions={solvedOptions} zone={zone}
          onAddFuelGoal={(fuelId, perMin) => applyAndSolve({ ...options, goals: [...options.goals, { item: fuelId, amount: perMin }] })}
          planMaterials={planMaterials} notify={notify}/>
        </div>
      </div>
    </div>
  </div>;
}
