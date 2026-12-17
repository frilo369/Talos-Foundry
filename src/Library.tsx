import {SiteGuide} from './SiteGuide';
import {parseShare,shareLayout} from './share';
import {changes,baseline,current} from './catalogChanges';
import {Network} from './PlanComparison';
import {SavedView,Bookmarks,Revision} from './References';
import {signature} from './editor';
import {plausible} from './player';
import {revision,version,limits} from '../data/intelligence.json';
import {useInventory} from './Inventory';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownToLine, ArrowUpRight, BatteryCharging, BookOpen, Boxes, ChevronDown, Copy, Database, ExternalLink, Factory, FileUp, Layers3, MapPin, Pencil, Search, Trash2, TriangleAlert, Zap } from 'lucide-react';
import { autoArchitectRegion, REGIONAL_ORE_CAPS, regionalConstructionBill, regionalMasterGuide, type ArchitectFocus, type RegionalAutoPlan, type RegionalConstructionBill, type ZoneBlueprintPlan } from './architect';
import { baseRollup, type SavedLine } from './base';
import { blueprints, facilities, facilityById, facilityGroup, facilityName, fuels, isArrayRecord, itemById, itemName, rate, recipes, systemBlueprints, transportCapacity, zoneList, type Flow, type Region } from './catalog';
import { copyText, download } from './LayoutStudio';
import { readBoard, type Board } from './layout';
import { PanelTitle } from './Planner';
import { strategyForZone, type ZoneStrategy } from './strategy';
import type { Profile } from './systems';
import { FacilityArt, MaterialArt, ZoneBadges } from './ui';

export type Saved = { id: string; name: string; board: Board; code?: string; server?: string; revision?:string };

export function externalLink(event: React.MouseEvent<HTMLAnchorElement>) {
  if ('__TAURI_INTERNALS__' in window) {
    event.preventDefault();
    const href = event.currentTarget.href;
    void import('@tauri-apps/plugin-opener').then(({ openUrl }) => openUrl(href)).catch(() => window.open(href, '_blank', 'noopener,noreferrer'));
  }
}

export function Library({ saved, setSaved, open, notify, context }: { context:import('./CompareRuns').RunContext; saved: Saved[]; setSaved: (entries: Saved[]) => boolean; open: (board: Board) => void; notify: (message: string) => void }) {
  const [mode,setMode] = useState<'community' | 'system' | 'saved'>('community');
  const [region,setRegion] = useState('Americas/Europe');
  const [tier,setTier] = useState('All tiers');
  const [sysRegion,setSysRegion] = useState('All regions');
  const [search,setSearch] = useState('');
  const [confirmDelete,setConfirmDelete] = useState('');
  const [renaming,setRenaming] = useState('');
  const [renameText,setRenameText] = useState('');
  const [link,setLink]=useState('');
  const file = useRef<HTMLInputElement>(null);

  const tiers = ['All tiers', ...new Set(blueprints.map(b => b.tier))];
  const matches = blueprints.filter(entry => (region === 'All servers' || entry.server === region)
    && (tier === 'All tiers' || entry.tier === tier)
    && [entry.name,entry.topic,entry.code].some(text => text.toLowerCase().includes(search.trim().toLowerCase())));
  const systemMatches = systemBlueprints.filter(entry => (sysRegion === 'All regions' || (entry.region || 'Valley IV') === sysRegion)
    && entry.name.toLowerCase().includes(search.trim().toLowerCase()))
    .sort((a,b)=>a.name.localeCompare(b.name));

  async function importFile(input?: File) {
    if (!input) return;
    try {
      if (input.size > 2_000_000) throw new Error('This layout file exceeds 2 MB.');
      const data = JSON.parse(await input.text());
      if (data.format !== 'talos-foundry/1') throw new Error('Choose a Talos Foundry JSON blueprint.');
      const board = readBoard(data.board,true);
      const key=signature(board);
      if(saved.some(s=>signature(s.board)===key))throw Error('This layout already exists in your library.');
      const name = typeof data.name === 'string' && data.name.trim() ? data.name.trim().slice(0,80) : 'Imported blueprint';
      const code = typeof data.code === 'string' ? data.code.trim() : undefined;
      if(code&&!plausible(code))throw Error('Invalid attached game code. Check the original file.');
      const server = ['Asia','Americas/Europe'].includes(data.server) ? data.server : undefined;
      if(!setSaved([{ id: crypto.randomUUID(),name,board,code,server,revision:typeof data.revision==='string'?data.revision:undefined },...saved]))return;
      setMode('saved');
      notify('Imported ' + name + '.');
    } catch (error) {
      notify((error as Error).message);
    }
  }
  async function copy(code: string) {
    try {
      await navigator.clipboard.writeText(code);
      notify('Copied game blueprint code.');
    } catch {
      notify('Select the visible code and copy it with Ctrl+C.');
    }
  }
  return <>
    <div className="page-intro"><div><div className="eyebrow"><Layers3 size={14}/> AIC LAYOUTS</div><h1>Blueprint Library</h1>
      <p>Find a game share code for your server, or keep your own reusable layouts.</p></div>
      <button className="button outline" onClick={() => file.current?.click()}><FileUp size={16}/> Import layout</button>
      <input type="file" ref={file} accept=".json,application/json" hidden onChange={event => {void importFile(event.target.files?.[0]);event.target.value='';}}/>
    </div>
    <details className="panel development"><summary>Paste a Talos layout link</summary>
      <p>Offline Talos links contain layout data. Paste them here to import. Only game-issued codes work in Endfield.</p>
      <div className="dev-controls"><input style={{flex:1}} placeholder="talos://layout/1/…" aria-label="Talos link" value={link} maxLength={120030} onChange={e=>setLink(e.target.value)}/>
      <button disabled={!link.trim()} className="button outline" onClick={async()=>{
        try{const text=await parseShare(link.trim());await importFile(new File([text],'layout.json'))}
        catch(e){notify('Cannot read Talos link. '+(e as Error).message)}
      }}>Import link</button></div>
    </details>
    <div className="filter-bar"><div className="segmented"><button className={mode==='community'?'active':''} onClick={()=>setMode('community')}>Game codes <span>{blueprints.length}</span></button>
      <button className={mode==='system'?'active':''} onClick={()=>{setSearch('');setMode('system');}}>System <span>{systemBlueprints.length}</span></button>
      <button className={mode==='saved'?'active':''} onClick={()=>setMode('saved')}>My layouts <span>{saved.length}</span></button></div>
      {mode!=='saved' && <div className="search"><Search size={17}/><input aria-label="Search blueprints" placeholder="Search by name or material" value={search} onChange={event=>setSearch(event.target.value)}/></div>}
      {mode==='community' && <>
        <select aria-label="Game server" value={region} onChange={event=>setRegion(event.target.value)}><option>Americas/Europe</option><option>Asia</option><option>All servers</option></select>
        <select aria-label="Blueprint tier" value={tier} onChange={event=>setTier(event.target.value)}>{tiers.map(t=><option key={t}>{t}</option>)}</select>
      </>}
      {mode==='system' && <select aria-label="System region" value={sysRegion} onChange={event=>setSysRegion(event.target.value)}><option>All regions</option><option>Valley IV</option><option>Wuling</option></select>}
    </div>
    {mode==='community' && <><Bookmarks copy={copy} notify={notify}/><p className="compact">Community snapshot · Sep 2026 · unverified. The table lists {limits.expirySeconds/86400} days for expiry. Check server and validity in game. Bookmarks check characters only. Browse <a href="https://endfieldtools.dev/community-factories" target="_blank" rel="noreferrer" onClick={externalLink}>community factories</a>.</p><div className="notice"><ExternalLink size={16}/>
      In Endfield open Blueprints (F1 on PC), choose Import Blueprint, and paste a code from your server. Confirm space and facility unlocks before placing.
      <a href="https://enfieldbuild.com/blueprints" target="_blank" rel="noreferrer" onClick={externalLink}>Code sources <ArrowUpRight size={13}/></a></div>
      <div className="cards">{matches.map(entry=><article key={entry.code} className="panel library-card">
        <div className="card-tag"><Boxes size={17}/><span>{entry.tier}</span><small>{entry.server}</small></div>
        <h2>{entry.name}</h2><p>{entry.topic}</p><code>{entry.code}</code>
        <div className="card-actions"><button className="button primary small" onClick={()=>void copy(entry.code)}><Copy size={14}/> Copy code</button>
          <a className="button outline small" href={entry.source} target="_blank" rel="noreferrer" onClick={externalLink}>Source <ArrowUpRight size={14}/></a></div>
      </article>)}</div>
      {!matches.length && <div className="empty panel">No codes match those filters.</div>}
    </>}
    {mode==='system' && <section className="panel">
      <PanelTitle icon={<BookOpen size={17}/>} extra={<a href="https://wiki.nuts.fan/endfield/aic-systems" target="_blank" rel="noreferrer" className="button outline small" onClick={externalLink}>System reference <ArrowUpRight size={14}/></a>}>Endfield Industries blueprints</PanelTitle>
      <div className="notice">Unlock these through AIC progression and open the System Blueprints tab in the game.</div>
      <div className="table-scroll"><table><thead><tr><th>BLUEPRINT</th><th>REGION</th></tr></thead><tbody>
        {systemMatches.map(entry=><tr key={entry.id}><td><strong>{entry.name}</strong></td><td>{entry.region||'—'}</td></tr>)}
        {!systemMatches.length&&<tr><td colSpan={2}>No matching system blueprints.</td></tr>}</tbody></table></div>
    </section>}
    {mode==='saved' && <SavedView context={context} saved={saved} render={rows=><><div className="cards">{rows.map(entry=><article key={entry.id} className="panel library-card">
      <div className="card-tag"><Layers3 size={17}/><span>{entry.board.width} × {entry.board.height} tiles</span><small>{entry.board.region}</small></div>
      {renaming === entry.id ? <div className="inline-form">
        <input aria-label="Rename saved layout" value={renameText} maxLength={80} onChange={e=>setRenameText(e.target.value)}
          onKeyDown={e=>{
            if (e.key === 'Enter' && renameText.trim()) {
              setSaved(saved.map(item=>item.id===entry.id ? {...item, name: renameText.trim()} : item));
              setRenaming('');
            } else if (e.key === 'Escape') setRenaming('');
          }}/>
        <button className="button primary small" disabled={!renameText.trim()} onClick={()=>{
          setSaved(saved.map(item=>item.id===entry.id ? {...item, name: renameText.trim()} : item));
          setRenaming('');
        }}>Save</button>
      </div> : <div className="inline-form">
        <h2>{entry.name}</h2>
        <button className="bare-button" title="Rename layout" aria-label={'Rename '+entry.name} onClick={()=>{setRenaming(entry.id);setRenameText(entry.name);}}><Pencil size={14}/></button>
      </div>}
      <Revision entry={entry}/><p>{entry.board.zone} · {entry.board.pieces.length} facilities · {entry.board.routes.length} routes</p>
      <div className="inline-form"><input aria-label={'Game code for '+entry.name} placeholder="Link a game-issued EF01 or EFO01 code" defaultValue={entry.code ?? ''} onBlur={event=>{
        const code = event.target.value.trim();
        if (code && !plausible(code)) {
          event.currentTarget.value = entry.code ?? '';
          return notify('Enter a game-issued EF01 or EFO01 blueprint code.');
        }
        if (code !== (entry.code ?? '')) setSaved(saved.map(item=>item.id===entry.id ? {...item,code:code||undefined} : item));
      }}/>{entry.code && <button className="button outline small" title="Copy game code" onClick={()=>void copy(entry.code!)}><Copy size={14}/></button>}</div>
      {entry.code && <select aria-label={'Server for '+entry.name} value={entry.server ?? ''} onChange={event=>setSaved(saved.map(item=>item.id===entry.id ? {...item,server:event.target.value||undefined} : item))}><option value="">Set game server…</option><option>Americas/Europe</option><option>Asia</option></select>}
      <div className="card-actions"><button className="button primary small" onClick={()=>open(entry.board)}>Open layout</button>
        <button className="button outline small" onClick={async()=>{
          try{await copyText(await shareLayout(entry),'Talos link',notify)}catch(e){notify((e as Error).message)}
        }}>Copy Talos link</button>
        <button className="button outline small" onClick={()=>download('talos-blueprint.json','application/json',JSON.stringify({format:'talos-foundry/1',...entry},null,2),notify)}><ArrowDownToLine size={14}/> JSON</button>
        <button className={'button small ' + (confirmDelete === entry.id ? 'primary' : 'outline')} aria-label={'Delete '+entry.name} onClick={()=>{
          if (confirmDelete !== entry.id) { setConfirmDelete(entry.id); return; }
          setSaved(saved.filter(item=>item.id!==entry.id));
          setConfirmDelete('');
          notify('Removed ' + entry.name + '.');
        }}><Trash2 size={14}/>{confirmDelete === entry.id ? 'Confirm?' : ''}</button></div>
    </article>)}</div>{!saved.length && <div className="empty panel">Saved and imported layouts will appear here.</div>}</>}/>}
  </>;
}

const fuelsByPower = [...fuels].sort((a,b) => b.power - a.power);
const valleyFuelIds = new Set(['item_originium_ore', 'item_proc_battery_1', 'item_proc_battery_2', 'item_proc_battery_3']);

type ArchitectActions = {
  openModularBoard: (board: Board, note?: string) => void;
  openAutoZoneInPlanner: (zonePlan: ZoneBlueprintPlan) => void;
  applyRegionalLines: (autoPlan: RegionalAutoPlan) => void;
  saveMany: (entries: { name: string; board: Board }[]) => void;
  planMaterials: (inputs: Flow[], hours: number, region?: Region) => void;
  notify: (message: string, error?: boolean) => void;
};

type ArchitectSettings = {
  profile: Profile;
  unlockedZones: Record<Region, string[]>;
  setUnlockedZones: (zones: Record<Region, string[]>) => void;
  requestedRegion?: { region: Region; nonce: number };
};

const architectRegions: Region[] = ['Valley IV', 'Wuling'];
const pillarLabels = { power: 'Power', gear: 'Gear', trade: 'Trade', mixed: 'Mixed' };

function RegionalShoppingList({ bill, region, planMaterials, notify }: Pick<ArchitectActions, 'planMaterials' | 'notify'> & {
  bill: RegionalConstructionBill; region: Region;
}) {
  const {owned,setOwned}=useInventory();
  const materials = bill.materials.map(([id, need]) => ({ id, need, missing: Math.max(0, need - (Number(owned[id]) || 0)) }));
  const missingRegionalMats: Flow[] = materials.filter(({ missing }) => missing > 0).map(({ id, missing }) => [id, missing]);
  const canPlanMissing = missingRegionalMats.some(([id]) => recipes.some(recipe =>
    !isArrayRecord(recipe) && recipe.outputs.some(([output]) => output === id)));
  const bridges = bill.beltBridges + bill.pipeBridges;
  const totals = `${bill.totalFacilities} facilities · ${bill.totalPylons} pylons${bridges > 0 ? ` · ${bridges} bridges` : ''}`;
  const unknown = bill.unknown.map(([id, count]) => `${count}× ${facilityName(id)}`);

  function copyShoppingList() {
    const list = [
      `TALOS FOUNDRY · REGIONAL CONSTRUCTION SHOPPING LIST (${region})`,
      totals,
      '', 'Facilities',
      ...bill.facilities.map(([id, count]) => `${count}× ${facilityName(id)}`),
      ...(bill.pipeBridges > 0 ? [`${bill.pipeBridges}× Pipe Bridge`] : []),
      '', 'Building materials',
      ...materials.map(({ id, need, missing }) => `${itemName(id)} · Need ${rate(need)} · Owned ${rate(Number(owned[id]) || 0)} · Missing ${rate(missing)}`),
      ...(unknown.length > 0 ? ['', `No crafting formula in this snapshot for ${unknown.join(', ')}.`] : []),
    ].join('\n');
    void copyText(list, 'regional shopping list', notify);
  }

  return <details className="constraints architect-bill">
    <summary><span>Regional construction shopping list · {totals}</span><ChevronDown size={15}/></summary>
    <div className="architect-detail-body">
      <div className="facility-pills">
        {bill.facilities.map(([id, count]) => <div key={id} className="facility-pill">
          <FacilityArt id={id}/><span><strong>{count}×</strong> {facilityName(id)}</span>
        </div>)}
        {bill.pipeBridges > 0 && <div className="facility-pill"><span><strong>{bill.pipeBridges}×</strong> Pipe Bridge</span></div>}
      </div>
      {materials.length > 0 && <ul className="stock-list">{materials.map(({ id, need, missing }) => <li key={id}>
        <div className="material-cell"><MaterialArt id={id}/><span>{itemName(id)}<small>Need {rate(need)} · Missing {rate(missing)}</small></span></div>
        <label className="field-label">Owned<input type="number" min={0} step={1} aria-label={'Regional owned ' + itemName(id)}
          value={owned[id] ?? ''} placeholder="0" onChange={event => {
            const { valueAsNumber } = event.currentTarget;
            setOwned({...owned,[id]:valueAsNumber});
          }}/></label>
      </li>)}</ul>}
      {unknown.length > 0 && <p className="muted compact">No crafting formula in this snapshot for {unknown.join(', ')}.</p>}
      <div className="card-actions">
        <button type="button" className="button outline small" onClick={copyShoppingList}><Copy size={13}/> Copy shopping list</button>
        {canPlanMissing && <button type="button" className="button primary small" onClick={() => planMaterials(missingRegionalMats, 1, region)}>
          Plan missing materials (1h batch) <ArrowUpRight size={14}/></button>}
      </div>
    </div>
  </details>;
}

function ArchitectResults({ autoPlan, regionalBill, openModularBoard, openAutoZoneInPlanner, applyRegionalLines, saveMany, planMaterials, notify }:
  ArchitectActions & { autoPlan: RegionalAutoPlan; regionalBill: RegionalConstructionBill }) {
  const { battery, pillars } = autoPlan;
  const signed = (amount: number) => `${amount >= 0 ? '+' : '−'}${rate(Math.abs(amount))}`;
  function saveModules() {
    saveMany(autoPlan.zones.flatMap(({ zone, pack }) => pack ? pack.modules.map(module => ({
      name: `${zone.name} · M${module.index}/${pack.modules.length} ${module.name.replace(/^Module \d+ · /, '')} @ ${module.origin.x + 1},${module.origin.y + 1}`,
      board: module.board,
    })) : []));
  }

  return <div className="architect-results">
    <section className="architect-summary" aria-labelledby="architect-power-heading">
      <div className="architect-summary-title"><h3 id="architect-power-heading"><BatteryCharging size={20}/> Regional power &amp; battery balance</h3>
        <span className={'architect-power-status' + (battery.selfPowered ? '' : ' deficit')}>{battery.selfPowered ? 'Self-powered' : 'Fuel deficit'}</span></div>
      <dl className="architect-power-grid">
        <div><dt>Factory draw</dt><dd>{rate(battery.factoryPower)}W</dd></div>
        <div><dt>Mining reserve</dt><dd>{rate(battery.miningHeadroom)}W</dd></div>
        <div><dt>Total power</dt><dd>{rate(battery.totalPowerNeeded)}W</dd></div>
      </dl>
      <div className="architect-battery-balance">
        <p><strong>{battery.banksNeeded}× Thermal Bank</strong> ({rate(battery.powerGenerated)}W · {signed(battery.powerSurplus)}W headroom)</p>
        <p><strong>{itemName(battery.fuelId)}</strong>: {rate(battery.batteryProduced)}/min produced − {rate(battery.batteryBurned)}/min burned = <strong>{signed(battery.netBatterySurplus)}/min net</strong></p>
      </div>
      {!!autoPlan.metastorageTransfer?.length && <p className="architect-metastorage-import">
        <strong>Metastorage import:</strong> {autoPlan.metastorageTransfer.map(([id, amount]) => `${rate(amount)}/min ${itemName(id)}`).join(' · ')} from Valley IV
      </p>}
    </section>

    <div className="pillar-grid">
      {([
        ['Net Surplus Batteries', pillars.batteries, 'power'],
        ['Endgame Gear', pillars.gear, 'gear'],
        ['Outpost Trade Goods', pillars.trade, 'trade'],
      ] as const).map(([label, flows, pillar]) => <section className={`architect-pillar pillar-${pillar}`} key={label}>
        <h3>{label}</h3>
        {flows.length ? <ul>{flows.map(([id, amount]) => <li key={id}>
          <span className="material-cell"><MaterialArt id={id}/><span>{itemName(id)}</span></span><strong>{rate(amount)}/min</strong>
        </li>)}</ul> : <p className="compact muted">No surplus</p>}
      </section>)}
    </div>

    <section className="ore-bars" aria-labelledby="architect-ore-heading">
      <h3 id="architect-ore-heading">Regional Ore Budget</h3>
      {autoPlan.oreUsage.map(({ item, used, cap, ratio }) => <div className="ore-bar" key={item}>
        <div className="ore-bar-label"><span className="material-cell"><MaterialArt id={item}/><span>{itemName(item)}</span></span>
          <span className="mono">{rate(used)} / {rate(cap)}/min ({Math.round(ratio * 100)}%)</span></div>
        <div className="ore-bar-track" aria-hidden="true"><div className="ore-bar-fill" style={{ width: `${Math.min(100, ratio * 100)}%` }}/></div>
      </div>)}
    </section>

    <RegionalShoppingList bill={regionalBill} region={autoPlan.region} planMaterials={planMaterials} notify={notify}/>

    <div className="architect-actions">
      <button type="button" className="button primary small" onClick={() => applyRegionalLines(autoPlan)}><Factory size={14}/> Apply all {autoPlan.zones.length} zones to Base Roster</button>
      <button type="button" className="button outline small" disabled={!autoPlan.totalModules} onClick={saveModules}><Layers3 size={14}/> Save all {autoPlan.totalModules} modules to Library</button>
      <button type="button" className="button outline small" onClick={() => void copyText(regionalMasterGuide(autoPlan), 'regional master playbook', notify)}><Copy size={14}/> Copy master playbook</button>
      <button type="button" className="button outline small" onClick={() => download('talos-' + autoPlan.region.toLowerCase().replace(/\s+/g, '-') + '-master-playbook.txt', 'text/plain', regionalMasterGuide(autoPlan), notify)}>
        <ArrowDownToLine size={14}/> Master playbook</button>
    </div>

    <div className="architect-zone-cards">{autoPlan.zones.map(zonePlan => {
      const { zone, pillar, role, goals, plan, board, pack, pylonsAdded, skippedFacilities } = zonePlan;
      const free = board && Math.max(0, 1 - (board.width * board.height) / (zone.gridWidth * zone.gridHeight));
      const modules = pack?.modules.length ?? 0;
      return <article className={`architect-zone-card pillar-${pillar}`} key={zone.name}>
        <div className="architect-zone-title"><h3>{zone.name}</h3><span className="architect-pillar-pill">{pillarLabels[pillar]}</span></div>
        <p className="architect-zone-role">{role}</p>
        <ZoneBadges area={zone} compact/>
        <p className="architect-zone-goals">{goals.map(goal => `${rate(goal.amount)}/min ${itemName(goal.item)}`).join(' + ') || 'No production targets'}</p>
        <p className="architect-zone-metrics">{rate(plan.machines)} facilities · {rate(pylonsAdded)} pylons · {rate(plan.power)}W</p>
        {board && free !== undefined && <p className="architect-zone-metrics">{board.width}×{board.height} footprint · {Math.round(free * 100)}% free</p>}
        {skippedFacilities > 0 && <p className="compact muted">{skippedFacilities} facilities still to place</p>}
        <p className="architect-module-count">{modules} {modules === 1 ? 'module' : 'modules'}</p>
        <div className="card-actions">
          {board && <button type="button" className="button outline small" onClick={() => openModularBoard(board)}>Open modular blueprint</button>}
          <button type="button" className="button outline small" onClick={() => openAutoZoneInPlanner(zonePlan)}>Open in planner</button>
        </div>
      </article>;
    })}</div>
    {autoPlan.notes.length > 0 && <ul className="architect-notes">{autoPlan.notes.map(note => <li key={note}>{note}</li>)}</ul>}
  </div>;
}

function RegionalArchitect({ profile, unlockedZones, setUnlockedZones, requestedRegion, ...actions }: ArchitectSettings & ArchitectActions) {
  const [architectRegion, setArchitectRegion] = useState<Region>(requestedRegion?.region ?? 'Valley IV');
  const [focus, setFocus] = useState<ArchitectFocus>('balanced');
  const [reserveDraft, setReserveDraft] = useState<string>();
  const [capDrafts, setCapDrafts] = useState<Partial<Record<Region, Record<string, string>>>>({});
  const [metastorageBoost, setMetastorageBoost] = useState(false);
  const [result, setResult] = useState<{ autoPlan: RegionalAutoPlan; profile: Profile; metastorageBoost: boolean }>();

  useEffect(() => { if (requestedRegion) setArchitectRegion(requestedRegion.region); }, [requestedRegion]);

  const regionZones = zoneList.filter(zone => zone.region === architectRegion);
  const selectedUnlocked = unlockedZones[architectRegion];
  const defaultReserve = architectRegion === 'Valley IV' ? 400 : 600;
  const miningReserve = reserveDraft ? Number(reserveDraft) : defaultReserve;
  const validReserve = Number.isFinite(miningReserve) && miningReserve >= 0;
  const oreDefaults = REGIONAL_ORE_CAPS[architectRegion];
  const regionalDrafts = capDrafts[architectRegion];
  const oreCaps = Object.fromEntries(Object.entries(oreDefaults).map(([id, cap]) =>
    [id, regionalDrafts?.[id] ? Number(regionalDrafts[id]) : cap]));
  const customizedCaps = Object.entries(oreCaps).some(([id, cap]) => cap !== oreDefaults[id]);
  const validCaps = Object.values(oreCaps).every(cap => Number.isFinite(cap) && cap >= 0);
  const useMetastorage = architectRegion === 'Wuling' && metastorageBoost;
  const autoPlan = result?.autoPlan;
  const regionalBill = useMemo(() => autoPlan ? regionalConstructionBill(autoPlan) : undefined, [autoPlan]);
  const current = autoPlan && result.profile === profile && autoPlan.region === architectRegion && autoPlan.focus === focus &&
    autoPlan.oreUsage.every(({ item, cap }) => oreCaps[item] === cap) && result.metastorageBoost === useMetastorage &&
    autoPlan.battery.miningHeadroom === miningReserve && autoPlan.unlockedZones.length === selectedUnlocked.length &&
    autoPlan.unlockedZones.every(name => selectedUnlocked.includes(name));

  function changeUnlocked(names: string[]) {
    setUnlockedZones({ ...unlockedZones, [architectRegion]: regionZones.filter(zone => names.includes(zone.name)).map(zone => zone.name) });
  }
  function runArchitect() {
    try {
      const autoPlan = autoArchitectRegion({ region: architectRegion, unlockedZones: selectedUnlocked, focus,
        miningPowerHeadroom: miningReserve, profile, oreCaps, metastorageBoost: useMetastorage });
      setResult({ autoPlan, profile, metastorageBoost: useMetastorage });
      actions.notify(`Planned ${autoPlan.zones.length} ${autoPlan.zones.length === 1 ? 'zone' : 'zones'} with ${autoPlan.battery.banksNeeded} Thermal Banks and ${autoPlan.totalModules} modular blueprints.`);
    } catch (error) {
      setResult(undefined);
      actions.notify((error as Error).message, true);
    }
  }

  return <section className="panel architect-panel" aria-labelledby="architect-heading">
    <PanelTitle icon={<Layers3 size={20}/>} extra={<span className="mono architect-unlock-count">{selectedUnlocked.length} of {regionZones.length} AIC areas unlocked</span>}>
      <h2 id="architect-heading">Auto-Architect Region</h2>
    </PanelTitle>
    <div className="architect-setup">
      <div className="architect-controls">
        <fieldset className="architect-region"><legend className="field-label">Region</legend>
          <div className="segmented">{architectRegions.map(region => <label key={region}>
            <input type="radio" name="architect-region" checked={architectRegion === region} onChange={() => setArchitectRegion(region)}/><span>{region}</span>
          </label>)}</div>
        </fieldset>
        <label><span className="field-label">Optimization focus</span><select aria-label="Optimization focus" value={focus} onChange={event => setFocus(event.target.value as ArchitectFocus)}>
          <option value="balanced">Balanced Min-Max (Power + Gear + Trade)</option>
          <option value="profit">Max Outpost Stock Bills</option>
          <option value="gear">Max Endgame Gear</option>
        </select></label>
        <label><span className="field-label">Mining power reserve</span><span className="architect-reserve">
          <input type="number" min={0} step="any" aria-label="Mining power reserve" value={reserveDraft ?? defaultReserve}
            onChange={event => setReserveDraft(event.target.value)} onBlur={() => { if (reserveDraft === '') setReserveDraft(undefined); }}/><span>W</span>
        </span></label>
        <button type="button" className="button primary architect-run" disabled={!selectedUnlocked.length || !validReserve || !validCaps} onClick={runArchitect}>
          <Zap size={17}/> Auto-Architect Region
        </button>
      </div>
      <details className="constraints architect-caps">
        <summary><span>Customize regional ore caps{customizedCaps ? ' (customized)' : ''}</span><ChevronDown size={15}/></summary>
        <div className="architect-detail-body">
          <div className="ore-cap-grid">{Object.entries(oreDefaults).map(([id, cap]) => <label key={id}>
            <span className="field-label">{itemName(id)} <small>/min</small></span>
            <input type="number" min={0} step="any" aria-label={'Cap ' + itemName(id)} value={regionalDrafts?.[id] ?? cap}
              onChange={event => {
                const { value } = event.currentTarget;
                setCapDrafts(previous => ({ ...previous, [architectRegion]: { ...previous[architectRegion], [id]: value } }));
              }} onBlur={() => {
                if (regionalDrafts?.[id] === '') setCapDrafts(previous => ({ ...previous,
                  [architectRegion]: { ...previous[architectRegion], [id]: String(cap) },
                }));
              }}/>
          </label>)}</div>
          <button type="button" className="button outline small" onClick={() => setCapDrafts(previous => ({ ...previous, [architectRegion]: {} }))}>
            Reset ore caps</button>
        </div>
      </details>
      {architectRegion === 'Wuling' && <label className="check architect-metastorage-toggle">
        <input type="checkbox" aria-label="Metastorage from Valley IV" checked={metastorageBoost}
          onChange={event => setMetastorageBoost(event.target.checked)}/>
        <span>Metastorage from Valley IV (+60/min Dense Originium Powder)</span>
      </label>}
      <fieldset className="architect-unlocks"><legend className="field-label">Unlocked AIC areas</legend>
        <div className="unlock-grid">{regionZones.map(zone => {
          const checked = selectedUnlocked.includes(zone.name);
          return <label className="unlock-chip" key={zone.name}>
            <input type="checkbox" aria-label={zone.name} checked={checked} onChange={event => changeUnlocked(event.target.checked ? [...selectedUnlocked, zone.name] : selectedUnlocked.filter(name => name !== zone.name))}/>
            <span>{zone.name}</span><small>{zone.kind === 'core' ? 'Core' : 'Outpost'} {zone.gridWidth}×{zone.gridHeight}</small>
          </label>;
        })}</div>
        <div className="card-actions">
          <button type="button" className="button outline small" onClick={() => changeUnlocked(regionZones.map(zone => zone.name))}>Select all</button>
          <button type="button" className="button outline small" onClick={() => changeUnlocked(regionZones.filter(zone => zone.kind === 'core').map(zone => zone.name))}>Core only</button>
        </div>
      </fieldset>
      {autoPlan && !current && <p className="architect-stale" role="status">Settings changed. Run Auto-Architect Region to refresh the plan.</p>}
    </div>
    {current && regionalBill && <ArchitectResults autoPlan={autoPlan} regionalBill={regionalBill} {...actions}/>}
  </section>;
}

export function SitesScreen({ profile, saved, savedLines, setSavedLines, loadLine, layoutFromLine, planAtSite, layoutAtSite,
  planStrategy, buildStrategy, buildCombinedBase, ...architect }: {
  saved: Saved[];
  savedLines: SavedLine[];
  setSavedLines: (lines: SavedLine[]) => boolean;
  loadLine: (line: SavedLine) => void;
  layoutFromLine: (line: SavedLine) => void;
  planAtSite: (zone: string, region: Region) => void;
  layoutAtSite: (zone: string, region: Region) => void;
  planStrategy: (strategy: ZoneStrategy) => void;
  buildStrategy: (strategy: ZoneStrategy) => void;
  buildCombinedBase: (zone: string) => void;
} & ArchitectSettings & ArchitectActions) {
  const { notify } = architect;
  const [regionFilter, setRegionFilter] = useState<'All' | Region>('All');
  const [confirmRemove, setConfirmRemove] = useState('');
  const [editingId, setEditingId] = useState('');
  const [editName, setEditName] = useState('');
  const visible = zoneList.filter(z => regionFilter === 'All' || z.region === regionFilter);
  const filteredLines = savedLines.filter(line => regionFilter === 'All' || line.region === regionFilter);
  const rollup = baseRollup(savedLines, regionFilter === 'All' ? undefined : regionFilter);
  const combinedSites = Object.entries(rollup.bySite).filter(([, site]) => site.lines >= 2);
  const regions: Region[] = regionFilter === 'All' ? ['Valley IV', 'Wuling'] : [regionFilter];
  const recommendations = rollup.totalPower > 0 ? regions.flatMap(region => {
    const power = filteredLines.reduce((total, line) => line.active && line.region === region ? total + line.summary.power : total, 0);
    const fuel = fuelsByPower.find(fuel => region === 'Wuling' || valleyFuelIds.has(fuel.id));
    if (!fuel || power <= 0) return [];
    const banks = Math.ceil(power / fuel.power);
    return [{ region, power, fuel, banks, burn: banks * 60 / fuel.seconds }];
  }) : [];
  const overPower = profile.power !== null && rollup.totalPower > profile.power;
  const overTiles = profile.tiles !== null && rollup.totalArea > profile.tiles;

  return <>
    <div className="page-intro"><div><div className="eyebrow"><MapPin size={14}/> AIC LOCATIONS &amp; BASE ROSTER</div><h1>Production Sites</h1>
      <p>Choose a regional blueprint, find an item line or design your own production network.</p></div>
      <a className="button outline" href="https://endfieldtools.dev/interactive-map/" target="_blank" rel="noreferrer" onClick={externalLink}>Community map <ArrowUpRight size={14}/></a>
    </div>
    <SiteGuide notify={notify} link={externalLink} request={architect.requestedRegion?.nonce} planHere={name=>planAtSite(name,zoneList.find(z=>z.name===name)!.region)}>
    <RegionalArchitect profile={profile} {...architect}/>
    <div className="filter-bar"><div className="segmented">{(['All','Valley IV','Wuling'] as const).map(value =>
      <button key={value} className={regionFilter===value?'active':''} onClick={()=>setRegionFilter(value)}>{value}</button>)}</div></div>

    <details className="notice"><summary>Planning assumptions · check supplies before building</summary>
      <p>Site sizes are expansion envelopes. Water, gas, acid, environment access, ore caps and the Metastorage bonus are scenarios. Confirm them in your save. Regional presets compare selected recipes and priorities. They do not guarantee maximum output.</p>
      <p>Legacy sites map Origin Lodespring to Power Plateau, Tianwang Plateau to Sky King Flats and Yinglung Pass to Xiranflow Cloudseeder Station. Review migrated layouts before use.</p></details>
    <Network lines={filteredLines}/><section className="panel base-rollup">
      <PanelTitle icon={<Zap size={17}/>} extra={<span className="mono muted">{rollup.activeCount} active {rollup.activeCount === 1 ? 'line' : 'lines'}</span>}>Base power &amp; supply rollup</PanelTitle>
      <div className="desk-metrics">
        <div><small>ACTIVE FACILITIES</small><strong>{rate(rollup.totalMachines)}</strong></div>
        <div><small>TOTAL POWER DRAW</small><strong>{rate(rollup.totalPower)} W</strong></div>
        <div><small>FACILITY FOOTPRINT</small><strong>{rate(rollup.totalArea)} tiles</strong></div>
      </div>
      {rollup.activeCount > 0 ? <div className="settings-inner">
        {(overPower || overTiles) && <div className="budget-warning" role="status">
          <TriangleAlert size={17} aria-hidden="true"/>
          <div>
            {overPower && <div>Active draw exceeds profile power cap ({rollup.totalPower}W / {profile.power}W).</div>}
            {overTiles && <div>Active footprint exceeds profile tile cap ({rollup.totalArea} / {profile.tiles} tiles).</div>}
          </div>
        </div>}
        {recommendations.map(({ region, power, fuel, banks, burn }) =>
          <p key={region} className="thermal-recommendation">
            {regionFilter === 'All' && <>{region} · </>}
            <strong>{banks} Thermal {banks === 1 ? 'Bank' : 'Banks'}</strong> cover{banks === 1 ? 's' : ''} {rate(power)}W and burn{banks === 1 ? 's' : ''} {rate(burn)} {itemName(fuel.id)}/min.
          </p>)}
        <div className="rollup-columns">
          <div>
            <strong className="field-label">NET EXTERNAL FEEDS NEEDED</strong>
            {rollup.netExternalFeed.length ? <ul className="flow-list">{rollup.netExternalFeed.map(([id, n]) => {
              const cap = transportCapacity(id);
              const lanes = Math.ceil(n / cap - 1e-6);
              return <li key={id}><span className="material-cell"><MaterialArt id={id} transport={itemById.get(id)?.transport}/><span>{itemName(id)}</span></span>
                <strong>{rate(n)}/min <small>({lanes} {cap === 120 ? 'pipe' : 'belt'}{lanes === 1 ? '' : 's'})</small></strong></li>;
            })}</ul> : <p className="compact muted">No net external feed required.</p>}
          </div>
          <div>
            <strong className="field-label">NET OUTPUTS PRODUCED</strong>
            {rollup.netSurplus.length ? <ul className="flow-list">{rollup.netSurplus.map(([id, n]) =>
              <li key={id}><span className="material-cell"><MaterialArt id={id} transport={itemById.get(id)?.transport}/><span>{itemName(id)}</span></span>
                <strong>{rate(n)}/min</strong></li>)}</ul> : <p className="compact muted">All produced items are consumed by other active lines.</p>}
          </div>
        </div>
      </div> : <div className="settings-inner"><p className="compact muted">Save lines from Production Planner with <strong>Save to base</strong> to track combined regional power, tiles, and net ore demand across your factory.</p></div>}
    </section>

    {filteredLines.length > 0 && <section className="panel" style={{ marginTop: 13 }}>
      <PanelTitle icon={<Factory size={17}/>} extra={<span className="mono muted">{filteredLines.length} saved</span>}>Saved production lines</PanelTitle>
      {combinedSites.length > 0 && <div className="site-combine-actions">
        {combinedSites.map(([zone, { lines }]) => <button key={zone} type="button" className="button primary small"
          onClick={() => buildCombinedBase(zone)}>Build full {zone} base (combine {lines} lines)</button>)}
      </div>}
      <div className="cards desk-cards">{filteredLines.map(line => <article key={line.id} className={'panel library-card' + (line.active ? '' : ' paused-line')}>
        <div className="card-tag"><MapPin size={15}/><span>{line.zone}</span><small>{line.summary.machines} mach · {line.summary.power}W · {line.summary.area} tiles</small></div>
        {editingId === line.id ? <form className="inline-form" onSubmit={e => {
          e.preventDefault();
          const trimmed = editName.trim();
          if (!trimmed) return;
          if (!setSavedLines(savedLines.map(item => item.id === line.id ? { ...item, name: trimmed } : item))) return;
          setEditingId('');
          notify(`Renamed line to "${trimmed}".`);
        }}>
          <input aria-label="Rename saved line" value={editName} onChange={e => setEditName(e.target.value)}
            onKeyDown={e => { if (e.key === 'Escape') setEditingId(''); }} autoFocus/>
          <button type="submit" className="button primary small">Save</button>
          <button type="button" className="button outline small" onClick={() => setEditingId('')}>Cancel</button>
        </form> : <label className="check"><input type="checkbox" checked={line.active} onChange={e => setSavedLines(savedLines.map(item => item.id === line.id ? { ...item, active: e.target.checked } : item))}/>
          <strong>{line.name}</strong></label>}
        <p>{line.summary.outputs.map(([id, n]) => `${rate(n)}/min ${itemName(id)}`).join(' · ') || 'No net output'}</p>
        <div className="card-actions">
          <button type="button" className="button primary small" onClick={() => loadLine(line)}>Load in planner</button>
          <button type="button" className="button outline small" onClick={() => layoutFromLine(line)}>Create layout</button>
          <button type="button" className="button outline small" aria-label={'Rename line ' + line.name} onClick={() => { setEditingId(line.id); setEditName(line.name); }}><Pencil size={13}/></button>
          <button type="button" className={'button small ' + (confirmRemove === line.id ? 'primary' : 'outline')} aria-label={'Delete line ' + line.name} onClick={() => {
            if (confirmRemove !== line.id) { setConfirmRemove(line.id); return; }
            if (!setSavedLines(savedLines.filter(item => item.id !== line.id))) return;
            setConfirmRemove('');
            notify('Removed saved line ' + line.name + '.');
          }}><Trash2 size={14}/>{confirmRemove === line.id ? 'Confirm?' : ''}</button>
        </div>
      </article>)}</div>
    </section>}

    <div className="cards" style={{ marginTop: 13 }}>{visible.map(zone => {
      const strategy = strategyForZone(zone.name);
      const savedCount = saved.filter(entry => entry.board.zone === zone.name).length;
      const siteRollup = rollup.bySite[zone.name];
      return <article key={zone.name} className="panel library-card">
        <div className="card-tag"><MapPin size={17}/><span>{zone.region}</span></div>
        <h2>{zone.name}</h2><small>Expansion · {zone.expansions.map(([w,h])=>w+'×'+h).join(' → ')}</small>
        <ZoneBadges area={zone} compact/>
        <p>{zone.note}</p>
        {(siteRollup || savedCount > 0) && <small className="muted">
          {siteRollup ? `${siteRollup.lines} active ${siteRollup.lines === 1 ? 'line' : 'lines'} · ${siteRollup.power}W · ${siteRollup.area} tiles` : ''}
          {siteRollup && savedCount > 0 ? ' · ' : ''}
          {savedCount > 0 ? `${savedCount} saved ${savedCount === 1 ? 'layout' : 'layouts'}` : ''}
        </small>}
        {strategy && <div className="strategy-box">
          <div className="strategy-label">Suggested starting point <span className="strategy-tier">{strategy.tier}</span></div>
          <h3>{strategy.title}</h3>
          <p className="strategy-targets">{strategy.goals.map(g => `${rate(g.amount)}/min ${itemName(g.item)}`).join(' + ')}</p>
          <p>Scenario · {strategy.whyThisZone}</p>
          {strategy.metastorageTip && <p>{strategy.metastorageTip}</p>}
        </div>}
        <div className="card-actions">
          <button className="button primary small" onClick={()=>planAtSite(zone.name, zone.region)}><Factory size={14}/> Plan here</button>
          <button className="button outline small" onClick={()=>layoutAtSite(zone.name, zone.region)}><Layers3 size={14}/> Open layout</button>
          <a className="button outline small" href="https://endfieldtools.dev/interactive-map/" target="_blank" rel="noreferrer" onClick={externalLink}>Map <ArrowUpRight size={14}/></a>
          {strategy && <>
            <button type="button" className="button outline small" onClick={() => planStrategy(strategy)}>Plan strategy</button>
            <button type="button" className="button outline small" onClick={() => buildStrategy(strategy)}>Build modular base</button>
          </>}
        </div>
      </article>;
    })}</div>
    </SiteGuide>
  </>;
}

export function Catalog({ initial = 'facilities', requestedQuery }: { initial?: 'facilities' | 'recipes' | 'sites'; requestedQuery?: { query: string; nonce: number } }) {
  const [tab,setTab] = useState(initial);
  const [query,setQuery] = useState('');
  const [filter,setFilter] = useState('All groups');
  const [limit,setLimit] = useState(40);
  useEffect(() => {
    if (requestedQuery) {
      setTab('facilities');
      setQuery(requestedQuery.query);
      setFilter('All groups');
      setLimit(40);
    }
  }, [requestedQuery]);
  const find = (text: string) => text.toLowerCase().includes(query.toLowerCase().trim());
  const machines = facilities.filter(entry=>find(entry.name+' '+entry.id)
    && (filter==='All groups'||(facilityGroup[entry.kind]??'Logistics / other')===filter)).sort((a,b)=>a.name.localeCompare(b.name));
  const formulas = recipes.filter(recipe=>find(facilityName(recipe.machine)+' '+recipe.id+' '+[...recipe.inputs,...recipe.outputs].map(([id])=>itemName(id)).join(' ')))
    .sort((a,b)=>(itemName(a.outputs[0]?.[0] ?? '')).localeCompare(itemName(b.outputs[0]?.[0] ?? '')));
  return <>
    <div className="page-intro"><div><div className="eyebrow"><Database size={14}/> GAME DATA {version}</div><h1>Field Database</h1><p>Look up facilities, formulas and production sites.</p></div>
      <a className="button outline" href="https://yuanaruru.com/endfield-wiki/aic/" target="_blank" rel="noreferrer" onClick={externalLink}>AIC reference <ArrowUpRight size={14}/></a></div>
    <details className="panel development"><summary>Sources & limits · reviewed 14 Dec 2026 · {revision.slice(0,7)}</summary>
    <p><a href={'https://github.com/rmxlinux/EndfieldData/tree/'+revision+'/TableCfg'} target="_blank" rel="noreferrer" onClick={externalLink}>Dec 3 community table mirror</a> · {facilities.length} facility records · {recipes.length} formulas. Compared with revision {baseline.slice(0,7)}. Includes auxiliary and test records.</p>
    {current?<><p>Catalog differences include corrections to the extractor. They may differ from official patch changes.</p>
    <table><thead><tr><th>Record</th><th>Change</th><th>Values</th></tr></thead>
      <tbody>{changes.map(row=><tr key={row.group+row.id}>
        <td>{row.name}<small>{row.id}</small></td><td>{row.status} · {row.group}</td>
        <td>{row.fields.map(f=><div key={f.field}>{f.field} · {f.from} → {f.to}</div>)}
          {row.group==='facilities'&&facilityById.has(row.id)&&<button className="button outline small" onClick={()=>{setQuery(row.id);setTab('facilities');setFilter('All groups')}}>Find {row.name}</button>}</td>
      </tr>)}</tbody></table></>:<p role="alert">Change report is from a different revision.</p>}
    <p><a href="https://game8.jp/arknights-endfield/758211" target="_blank" rel="noreferrer" onClick={externalLink}>Expansion reference</a> · Validate terrain and progression in game. Throughput is modeled from the snapshot. Community codes have independent dates.</p></details>
    <div className="filter-bar"><div className="segmented">{(['facilities','recipes','sites'] as const).map(value=><button key={value} className={value===tab?'active':''}
      onClick={()=>{setTab(value);setQuery('');setLimit(40);}}>{value[0].toUpperCase()+value.slice(1)}</button>)}</div>
      {tab!=='sites' && <div className="search"><Search size={17}/><input aria-label="Search database" placeholder={'Search '+tab} value={query} onChange={event=>{setQuery(event.target.value);setLimit(40);}}/></div>}
      {tab==='facilities' && <select aria-label="Facility group" value={filter} onChange={e=>{setFilter(e.target.value);setLimit(40);}}><option>All groups</option>{[...new Set(Object.values(facilityGroup))].map(group=><option key={group}>{group}</option>)}</select>}
    </div>
    {tab==='facilities' && <section className="panel">
      <PanelTitle icon={<Boxes size={18}/>} extra={<small className="muted">{machines.length} records</small>}>Facility index</PanelTitle>
      <div className="table-scroll"><table><thead><tr><th>FACILITY</th><th>GROUP</th><th>FOOTPRINT</th><th>POWER</th><th>PORTS</th><th>REGION</th></tr></thead><tbody>
        {machines.slice(0,limit).map(machine=><tr key={machine.id}><td><div className="material-cell">
          <FacilityArt id={machine.id}/><div><strong>{machine.name}</strong><small>{machine.id}</small></div></div></td>
          <td>{facilityGroup[machine.kind] ?? 'Logistics / other'}</td><td>{machine.width} × {machine.height}</td><td>{machine.power}</td>
          <td>{machine.ports.filter(port=>!port.pipe).length} belt · {machine.ports.filter(port=>port.pipe).length} pipe</td><td>{machine.region||'—'}</td></tr>)}
        {!machines.length&&<tr><td colSpan={6}>No matching facilities.</td></tr>}</tbody></table></div>
      {machines.length>limit&&<button className="button outline table-more" onClick={()=>setLimit(limit+40)}>Show more</button>}
    </section>}
    {tab==='recipes' && <section className="panel">
      <PanelTitle icon={<BookOpen size={18}/>} extra={<small className="muted">{formulas.length} records</small>}>Recipe index</PanelTitle>
      <div className="table-scroll"><table><thead><tr><th>OUTPUT / CYCLE</th><th>INPUT / CYCLE</th><th>FACILITY</th><th>CYCLE</th><th>OUTPUT / MIN</th></tr></thead><tbody>
        {formulas.slice(0,limit).map(recipe=><tr key={recipe.id}><td><div className="material-cell">
          {recipe.outputs[0]&&<MaterialArt id={recipe.outputs[0][0]}/>}<div><strong>{recipe.outputs.map(([id,n])=>n+' '+itemName(id)).join(' + ')||'Waste treatment'}</strong>
          {(recipe.event||recipe.env>0)&&<small>{recipe.event?'Event formula':''}{recipe.event&&recipe.env?' · ':''}{recipe.env?'Gas environment required':''}</small>}</div></div></td><td>{recipe.inputs.map(([id,n])=>n+' '+itemName(id)).join(' + ')||'—'}</td>
          <td>{isArrayRecord(recipe)?'Array infusion':<div className="material-cell"><FacilityArt id={recipe.machine}/><span>{facilityById.get(recipe.machine)?.name??recipe.machine}</span></div>}</td>
          <td>{isArrayRecord(recipe)?'See Farm Planner':recipe.seconds+'s'}</td><td>{isArrayRecord(recipe)?'—':recipe.outputs.map(([,n])=>rate(60*n/recipe.seconds)).join(' / ')||'—'}</td></tr>)}
        {!formulas.length&&<tr><td colSpan={5}>No matching recipes.</td></tr>}</tbody></table></div>
      {formulas.length>limit&&<button className="button outline table-more" onClick={()=>setLimit(limit+40)}>Show more</button>}
    </section>}
    {tab==='sites' && <div className="cards">{zoneList.map(zone=><article key={zone.name} className="panel library-card">
      <div className="card-tag"><MapPin size={17}/><span>{zone.region}</span><Zap size={14}/></div><h2>{zone.name}</h2><small>Expansion · {zone.expansions.map(([w,h])=>w+'×'+h).join(' → ')}</small><p>{zone.note}</p>
      <a className="button outline small" href="https://endfieldtools.dev/interactive-map/" target="_blank" rel="noreferrer" onClick={externalLink}>Open community map <ArrowUpRight size={14}/></a></article>)}</div>}
  </>;
}
