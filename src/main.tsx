import {revision} from '../data/intelligence.json';
import {PlayerContext} from './Inventory';import {readPlayer,emptyPlayer,type Player} from './player';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {scheduleCatalog} from './catalogSync';
import {captureSites,commitStorage,mergeSites,siteWrites} from './siteBackup';
import {RestorePreview,type Preview} from './RestorePreview';
import { createRoot } from 'react-dom/client';
import { version as appVersion } from '../package.json';
import { ArrowUpRight, BookOpen, Boxes, Braces, Check, Database, Factory, Layers3, MapPin, Search, Sprout, TriangleAlert, UserRound, X } from 'lucide-react';
import type { RegionalAutoPlan, ZoneBlueprintPlan } from './architect';
import { createSavedLine, createWorkspaceBackup, readSavedLines, readWorkspaceBackup, type SavedLine } from './base';
import { canonicalSite, canBuild, facilityById, isArrayRecord, itemName, recipes, version, zoneList, zoneSpec, type Flow, type Region } from './catalog';
import { CommandPalette } from './CommandPalette';
import { CraftingDesk, type CraftingFocus } from './CraftingDesk';
import { planProduction, type Options, type Plan, type PlanHints } from './engine';
import { FarmDesk } from './FarmDesk';
import {proposeLayout} from './advisor';
import { createBoard, fitBoardBounds, packPlan, powerModularLayout, readBoard, splitBoardIntoModules, zoneBoardBounds, type Board } from './layout';
import { copyText, download, Layout, standardCutOptions } from './LayoutStudio';
import { Catalog, externalLink, Library, SitesScreen, type Saved } from './Library';
import { defaults, Planner, readChecklistState } from './Planner';
import { Progression } from './Profile';
import { combineSiteLines, type ZoneStrategy } from './strategy';
import { defaultProfile, readProfile, type Profile } from './systems';
import { FoundryMark, TitleBar } from './ui';
import '@fontsource/barlow-semi-condensed/latin-400.css';
import '@fontsource/barlow-semi-condensed/latin-500.css';
import '@fontsource/barlow-semi-condensed/latin-600.css';
import '@fontsource/barlow-condensed/latin-600.css';
import '@fontsource/barlow-condensed/latin-700.css';
import '@fontsource/oxanium/latin-700.css';
import '@fontsource/oxanium/latin-800.css';
import '@fontsource/ibm-plex-mono/latin-400.css';
import './style.css';

type Page = 'production' | 'layout' | 'blueprints' | 'catalog' | 'sites' | 'farming' | 'crafting' | 'profile';
const navigation = [
  { key: 'production', label: 'Production Planner', icon: Factory },
  { key: 'farming', label: 'Farm Planner', icon: Sprout },
  { key: 'crafting', label: 'Crafting Desk', icon: Boxes },
  { key: 'layout', label: 'Layout Studio', icon: Layers3 },
  { key: 'blueprints', label: 'Blueprint Library', icon: Braces },
  { key: 'catalog', label: 'Field Database', icon: Database },
  { key: 'sites', label: 'Production Sites', icon: MapPin },
  { key: 'profile', label: 'Player Profile', icon: UserRound },
] as const;

const storageKey = (key: string) => 'talos.v1.' + key;

function stored<T>(key: string, parse: (data: unknown) => T, fallback: T): T {
  try {
    const value = localStorage.getItem(storageKey(key));
    return value ? parse(JSON.parse(value)) : fallback;
  } catch {
    return fallback;
  }
}
function persist(key: string, value: unknown) {
  localStorage.setItem(storageKey(key), JSON.stringify(value));
}

function readUnlockedZones(raw: unknown): Record<Region, string[]> {
  const data = raw && typeof raw === 'object' ? raw as Partial<Record<Region, unknown>> : {};
  function readRegion(region: Region) {
    const available = zoneList.filter(zone => zone.region === region).map(zone => zone.name);
    const names = data[region];
    const selected = Array.isArray(names) ? available.filter(name => names.map(canonicalSite).includes(name)) : [];
    return selected.length ? selected : available;
  }
  return { 'Valley IV': readRegion('Valley IV'), Wuling: readRegion('Wuling') };
}


function readPlannerState(profile: Profile): Options {
  const fallback = { ...defaults, profile };
  return stored('planner', (raw): Options => {
    if (!raw || typeof raw !== 'object') return fallback;
    const data = raw as { zone?: unknown; options?: Partial<Options> };
    const opt = data.options ?? {};
    const matchedZone = zoneList.find(site => site.name === canonicalSite(opt.zone??"")) ?? zoneList.find(site => site.name === canonicalSite(String(data.zone??"")));
    const goals = Array.isArray(opt.goals) && opt.goals.length
      ? opt.goals.filter(g => g && typeof g.item === 'string' && typeof g.amount === 'number' && Number.isFinite(g.amount) && g.amount > 0)
      : defaults.goals;
    if (!goals.length) return fallback;
    const region: Region = opt.region === 'Wuling' || opt.region === 'Valley IV' ? opt.region : (matchedZone?.region ?? 'Valley IV');
    const priority: Options['priority'] = opt.priority === 'space' || opt.priority === 'machines' || opt.priority === 'materials' ? opt.priority : 'power';
    const limits: Record<string, number> = {};
    if (opt.limits && typeof opt.limits === 'object') {
      for (const [k, v] of Object.entries(opt.limits)) {
        if (typeof v === 'number' && Number.isFinite(v) && v >= 0) limits[k] = v;
      }
    }
    const supply = Array.isArray(opt.supply) ? opt.supply.filter((s): s is string => typeof s === 'string') : [];
    const exclusions = Array.isArray(opt.exclusions) ? opt.exclusions.filter((s): s is string => typeof s === 'string') : [];
    const excludedRecipes = Array.isArray(opt.excludedRecipes)
      ? [...new Set(opt.excludedRecipes.filter((id): id is string => typeof id === 'string'))] : [];
    return {
      goals,
      region,
      zone: matchedZone?.region === region ? matchedZone.name : zoneSpec(undefined, region).name,
      priority,
      limits,
      supply,
      exclusions,
      excludedRecipes,
      includeEvents: opt.includeEvents === true,
      wholeMachines: opt.wholeMachines !== false,
      profile,
    };
  }, fallback);
}

const noCaps:Record<string,number>={};
function App() {
  useEffect(scheduleCatalog,[]);
  const [initialPlanner] = useState(() => {
    const options = readPlannerState(stored('profile', readProfile, defaultProfile));
    try { return { options, solved: options, plan: planProduction(options), error: '' }; }
    catch (error) {
      return { options, solved: defaults, plan: planProduction(defaults), error: (error as Error).message };
    }
  });
  const [page,setPage] = useState<Page>('production');
  const [visited,setVisited] = useState<Set<Page>>(()=>new Set(['production']));
  const [boardRevision,setBoardRevision] = useState(0);
  const [openCutterNonce,setOpenCutterNonce] = useState<number>();
  const [workspaceVersion,setWorkspaceVersion] = useState(0);
  const [preview,setPreview]=useState<Preview>();
  const [sitesVersion,setSitesVersion]=useState(0);
  const [boardHistory,setBoardHistory] = useState<Board[]>([]);
  const [paletteOpen,setPaletteOpen] = useState(false);
  const [farmTab,setFarmTab] = useState<{ tab: string; nonce: number }>();
  const [craftingFocus,setCraftingFocus] = useState<CraftingFocus>();
  const [catalogQuery,setCatalogQuery] = useState<{ query: string; nonce: number }>();
  const workspace = useRef<HTMLDivElement>(null);
  const [options,setOptions] = useState<Options>(initialPlanner.options);
  const profile = options.profile ?? defaultProfile;
  const [solvedOptions,setSolvedOptions] = useState<Options>(initialPlanner.solved);
  const zone = zoneSpec(options.zone, options.region).name;
  const [player,setPlayer]=useState(()=>stored('player',readPlayer,emptyPlayer));
  function changePlayer(next:Player){
    try { readPlayer(next);persist('player',next);setPlayer(next); }
    catch(error){notify('Unable to save profile. '+(error as Error).message,true);}
  }
  const [board,setBoard] = useState(()=>stored('board',readBoard,{...createBoard(),width:32,height:32}));
  const [saved,setSaved] = useState<Saved[]>(()=>stored('saved',value=>{
    if (!Array.isArray(value)) return [];
    return value.flatMap(entry => {
      try {
        if (typeof entry?.name !== 'string' || typeof entry?.id !== 'string') return [];
        return [{...entry,board:readBoard(entry.board)}];
      } catch {
        return [];
      }
    });
  },[]));
  const [savedLines,setSavedLines] = useState<SavedLine[]>(()=>stored('lines',readSavedLines,[]));
  const [builtModules,setBuiltModules] = useState<Record<string, boolean>>(() => stored('builtModules', raw =>
    raw && typeof raw === 'object' && !Array.isArray(raw)
      ? Object.fromEntries(Object.entries(raw).filter(([, flag]) => flag === true)) : {}, {}));
  const [unlockedZones,setUnlockedZones] = useState(() => stored('unlockedZones', readUnlockedZones, readUnlockedZones(undefined)));
  const [requestedRegion,setRequestedRegion] = useState<{ region: Region; nonce: number }>();
  const [toast,setToast] = useState<{ text: string; error: boolean } | undefined>(
    initialPlanner.error ? { text: initialPlanner.error, error: true } : undefined);
  const notify = useCallback((text: string, error = false) => setToast({ text, error }), []);
  const [plan,setPlan] = useState(initialPlanner.plan);
  useEffect(()=>{
    if (!toast) return;
    const timer = window.setTimeout(()=>setToast(undefined),3600);
    return ()=>window.clearTimeout(timer);
  },[toast]);
  useEffect(()=>{workspace.current?.scrollTo(0,0);},[page]);
  useEffect(()=>{
    if (options !== solvedOptions) return;
    try {
      const { profile: _ignored, ...rest } = solvedOptions;
      persist('planner', { zone, options: rest });
    } catch { /* ignore quota failures on draft state */ }
  },[zone, options, solvedOptions]);
  useEffect(()=>{
    function onKey(event: KeyboardEvent) {
      if(document.querySelector('dialog[open]'))return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPaletteOpen(open => !open);
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  },[]);

  function navigate(next: Page) {
    setVisited(routes=>routes.has(next)?routes:new Set([...routes,next]));
    setPage(next);
  }
  function screen(key: Page, content: ReactNode) {
    return visited.has(key) ? <section className={'workspace-screen screen-'+key} hidden={page!==key}>{content}</section> : null;
  }

  function updateBoard(next: Board) {
    setBoard(next);
    try { persist('board',next); return true; }
    catch { notify('Could not save the working layout to disk. Export a build sheet before closing.'); return false; }
  }
  function updateLines(next: SavedLine[]) {
    try { persist('lines', next); setSavedLines(next); return true; }
    catch { notify('Could not save base line locally.', true); return false; }
  }
  function profileChanged(next: Profile) {
    setOptions({ ...options, profile: next });
    try { persist('profile',next); } catch { notify('Could not save the profile locally.'); }
  }
  function updateUnlockedZones(next: Record<Region, string[]>) {
    try { persist('unlockedZones', next); setUnlockedZones(next); }
    catch { notify('Could not save unlocked AIC areas locally.', true); }
  }
  function markModulesBuilt(keys: string[], built: boolean) {
    const next = { ...builtModules };
    for (const key of keys) {
      if (built) next[key] = true;
      else delete next[key];
    }
    try { persist('builtModules', next); setBuiltModules(next); }
    catch { notify('Could not save module build progress locally.', true); }
  }
  function exportBackup() {
    try {
      const { profile: _ignored, ...plannerOptions } = options;
      const backup = createWorkspaceBackup({
        sites:captureSites(localStorage),
        player, profile, planner: { zone, options: plannerOptions }, board, saved, savedLines, checklist: readChecklistState(), builtModules, unlockedZones,
      });
      download('talos-foundry-backup.json', 'application/json', JSON.stringify(backup, null, 2), notify);
    } catch (error) {
      notify('Could not export workspace backup. ' + (error as Error).message, true);
    }
  }
  async function importBackup(file: File) {
    try {
      const backup = readWorkspaceBackup(JSON.parse(await file.text()),true);
      setPreview({backup,name:file.name,layouts:saved.length,lines:savedLines.length,current:captureSites(localStorage)});
    }catch(error){
      notify('Could not open backup. '+(error as Error).message,true);
    }
  }
  function restoreBackup(merge:boolean){
    if(!preview)return;
    const {backup}=preview;
    setPreview(undefined);
    try{
      if(merge){
        if(!backup.sites)return;
        const next=mergeSites(captureSites(localStorage),backup.sites);
        commitStorage(localStorage,siteWrites(localStorage,next));
        setSitesVersion(v=>v+1);
        notify('Saved builds and placement checks merged.');
        return;
      }
      const { profile: _ignored, ...currentOptions } = options;
      const restored = backup.planner?.options ?? currentOptions;
      const nextZone = [restored.zone, backup.planner?.zone, zone].find(name =>
        zoneList.some(site => site.name === name && site.region === restored.region)) ?? zoneSpec(undefined, restored.region).name;
      const plannerOptions = { ...restored, zone: nextZone };
      const nextOptions = { ...plannerOptions, profile: backup.profile };
      const nextPlan = planProduction(nextOptions);
      const nextUnlockedZones = backup.unlockedZones ? readUnlockedZones(backup.unlockedZones) : unlockedZones;
      const nextBuiltModules = backup.builtModules ?? builtModules;
      const entries: [string, unknown][] = [
        ['player',backup.player??player],['profile', backup.profile],
        ['planner', { zone: nextZone, options: plannerOptions }],
        ['saved', backup.saved],
        ['lines', backup.savedLines],
        ['checklist', backup.checklist],
        ['builtModules', nextBuiltModules],
      ];
      if (backup.board) entries.push(['board', backup.board]);
      if (backup.unlockedZones) entries.push(['unlockedZones', nextUnlockedZones]);
      const writes=backup.sites?siteWrites(localStorage,backup.sites):new Map<string,string|null>();
      for(const [key,value] of entries)writes.set(storageKey(key),JSON.stringify(value));
      commitStorage(localStorage,writes);
      setSitesVersion(v=>v+1);

      setOptions(nextOptions);
      setSolvedOptions(nextOptions);
      setPlan(nextPlan);
      if(backup.player)setPlayer(backup.player);
      setSaved(backup.saved);
      setSavedLines(backup.savedLines);
      setUnlockedZones(nextUnlockedZones);
      setBuiltModules(nextBuiltModules);
      if (backup.board) {
        if (board.pieces.length || board.routes.length) setBoardHistory(prev => [...prev.slice(-19), board]);
        setBoard(backup.board);
        setBoardRevision(revision=>revision+1);
        setOpenCutterNonce(undefined);
      }
      setWorkspaceVersion(version=>version+1);
      notify('Workspace backup restored.');
    } catch (error) {
      notify('Could not import workspace backup. ' + (error as Error).message, true);
    }
  }
  function activate(next: Options) {
    navigate('production');
    setOptions(next);
    try { setPlan(planProduction(next));setSolvedOptions(next); }
    catch (error) { notify((error as Error).message); }
  }
  function withRegion(region: Region = options.region) {
    return region===options.region ? options : { ...options, region, zone: zoneSpec(undefined, region).name,
      limits: {}, supply: [], exclusions: [], excludedRecipes: [] };
  }
  function withRecommendedZone(next: Options, hints: PlanHints) {
    if (hints.needsWuling) {
      const city = { ...withRegion('Wuling'), zone: 'Wuling City', includeEvents: next.includeEvents, goals: next.goals };
      const { suggestedZone } = planProduction(city).hints;
      return { ...city, zone: suggestedZone ?? city.zone };
    }
    if (hints.suggestedZone && hints.suggestedZone !== zone) {
      const target = zoneSpec(hints.suggestedZone);
      return { ...withRegion(target.region), zone: target.name, includeEvents: next.includeEvents, goals: next.goals };
    }
    return next;
  }
  function sendGoal(item: string, amount: number, region?: Region) {
    activate({ ...withRegion(region), goals:[{item,amount}] });
  }
  function planMaterials(inputs: Flow[], hours: number, region?: Region) {
    const available = inputs.filter(([item])=>recipes.some(recipe=>!isArrayRecord(recipe) && recipe.outputs.some(([id])=>id===item)));
    const external = inputs.filter(input=>!available.includes(input));
    if (!available.length) return notify('These ingredients need to be gathered or obtained outside the AIC.');
    const goals = available.map(([item,number])=>({item,amount:number/(hours*60)}));
    let next = { ...withRegion(region), goals };
    if (!region) {
      try {
        next = withRecommendedZone(next, planProduction(next).hints);
      } catch { /* ignore */ }
    }
    activate(next);
    if (external.length) notify('Gather or obtain separately: '+external.map(([id,amount])=>amount+' '+itemName(id)).join(', ')+'.');
  }
  function useSupply(item: string, amount: number, region: Region) {
    const base = withRegion(region);
    activate({ ...base, limits: { ...base.limits, [item]: amount }, supply: [...new Set([...base.supply,item])] });
  }
  function updateSaved(next: Saved[]) {
    try { persist('saved',next);setSaved(next);return true; } catch { notify('There is not enough local storage for this blueprint.'); return false; }
  }
  function saveMany(entries: { name: string; board: Board }[]) {
    const modules = entries.map(entry => ({ ...entry, revision, id: crypto.randomUUID() }));
    if (modules.length && updateSaved([...modules, ...saved])) {
      notify(`Saved ${modules.length} ${modules.length === 1 ? 'module' : 'modules'} to Blueprint Library.`);
    }
  }
  function replaceLayout(next: Board, openCutter = false, note?: string) {
    const replaced = !!board.blocked?.length || board.pieces.length > 0 || board.routes.length > 0;
    if (replaced) setBoardHistory(prev => [...prev.slice(-19), board]);
    const persisted = updateBoard(next);
    setBoardRevision(revision=>revision+1);
    setOpenCutterNonce(nonce => openCutter ? (nonce ?? 0) + 1 : undefined);
    navigate('layout');
    if (persisted && note) notify(replaced ? `${note} Use Undo / Ctrl+Z to restore the previous layout.` : note);
    return replaced;
  }
  function openBoard(next: Board) {
    if (replaceLayout(next)) notify('Loaded layout into grid (Ctrl+Z or Undo to restore previous layout).');
  }
  function openModularBoard(next: Board, note = `Opened the modular blueprint for ${next.zone}.`) {
    replaceLayout(next, true, note);
  }
  function openAutoZoneInPlanner(zonePlan: ZoneBlueprintPlan) {
    setOptions(zonePlan.options);
    setSolvedOptions(zonePlan.options);
    setPlan(zonePlan.plan);
    navigate('production');
    notify(`Opened the regional plan for ${zonePlan.zone.name}.`);
  }
  function applyRegionalLines(autoPlan: RegionalAutoPlan) {
    const lines = autoPlan.zones.map(({ zone, options, plan }) => createSavedLine(`${zone.name} · Auto-Architect`, zone.name, options, plan));
    if (updateLines([...lines, ...savedLines.filter(line => line.region !== autoPlan.region)])) {
      notify(`Applied ${lines.length} ${lines.length === 1 ? 'zone' : 'zones'} in ${autoPlan.region} to Base Roster.`);
    }
  }
  function movePlanToBoard(targetPlan = plan,input=solvedOptions) {
    if(!targetPlan.machines)return notify('No facilities to place. Check the production targets.',true);
    const result=proposeLayout(targetPlan,input,board);
    if(!result.board.pieces.length)return notify('No facilities fit. Review the site and reserved terrain.',true);
    const replaced = replaceLayout(result.board);
    notify('Tested '+result.tested+' site size(s). Selected '+result.width+'×'+result.height+' · '+
      (result.skipped?result.skipped+' facilities could not fit.':result.links+' modeled routes · '+result.warnings+' flow warnings.')+
      (replaced?' Undo restores the previous layout.':''),Boolean(result.skipped));
  }
  function strategyOptions(strategy: ZoneStrategy): Options {
    return { ...withRegion(strategy.region), zone: strategy.zone, goals: strategy.goals, wholeMachines: true };
  }
  function buildModularLayout(targetPlan: Plan, target: Options, savings: string[] = []) {
    if (!targetPlan.machines || targetPlan.missing.length) {
      activate(target);
      return notify('Review unmet targets in Production Planner before building this base.', true);
    }
    const base = createBoard(target.region, target.zone);
    const bounds = zoneBoardBounds(base.zone, base.region);
    const { board: placed, skipped } = packPlan(targetPlan, { ...base, ...bounds });
    if (!placed.pieces.length) return notify(`No facilities fit on the grid at ${base.zone}.`, true);

    const { board: powered, added, remaining } = powerModularLayout(placed);
    let fitted = fitBoardBounds(powered);
    if (fitted.width > bounds.width || fitted.height > bounds.height) fitted = fitBoardBounds(powered, 0);
    const { modules } = splitBoardIntoModules(fitted, standardCutOptions);
    replaceLayout(fitted, true);
    const facilities = placed.pieces.length;
    notify([
      `Placed ${facilities} ${facilities === 1 ? 'facility' : 'facilities'} and ${added} ${added === 1 ? 'pylon' : 'pylons'} in ${modules.length} ${modules.length === 1 ? 'module' : 'modules'}.`,
      savings.length ? `Shared stages save ${savings.join(' and ')}.` : '',
      skipped ? `${skipped} ${skipped === 1 ? 'facility' : 'facilities'} could not fit on the zone grid.` : '',
      remaining ? `${remaining} ${remaining === 1 ? 'facility still needs' : 'facilities still need'} power coverage.` : '',
    ].filter(Boolean).join(' '), Boolean(skipped || remaining));
  }
  function buildStrategy(strategy: ZoneStrategy) {
    try {
      const target = strategyOptions(strategy);
      buildModularLayout(planProduction(target), target);
    } catch (error) { notify((error as Error).message, true); }
  }
  function buildCombinedBase(zoneName: string) {
    try {
      const result = combineSiteLines(savedLines, zoneName, profile);
      if (result.mergedCount < 2) return;
      const savings: string[] = [];
      if (result.savedMachines) savings.push(`${result.savedMachines} ${result.savedMachines === 1 ? 'facility' : 'facilities'}`);
      if (result.savedPower) savings.push(`${result.savedPower}W`);
      buildModularLayout(result.plan, result.options, savings);
    } catch (error) { notify((error as Error).message, true); }
  }
  function inspectItem(itemId: string) {
    setCraftingFocus({ tab: 'Material sources', search: '', forItem: itemId, nonce: Date.now() });
    navigate('crafting');
  }
  function jumpToTarget(itemId: string) {
    const goals = [{ item: itemId, amount: 6 }];
    let nextOpts = options;
    let { hints } = planProduction({ ...nextOpts, goals });
    if (hints.needsEvents && !nextOpts.includeEvents) {
      nextOpts = { ...nextOpts, includeEvents: true };
      ({ hints } = planProduction({ ...nextOpts, goals }));
    }
    const next = withRecommendedZone({ ...nextOpts, goals }, hints);
    activate(next);
    const targetZone = zoneSpec(next.zone, next.region).name;
    if (targetZone !== zone) notify(`Switched to ${targetZone} for ${itemName(itemId)}.`);
    else if (next.includeEvents && !options.includeEvents) notify(`Enabled event formulas for ${itemName(itemId)}.`);
  }

  return <PlayerContext.Provider value={{player,update:changePlayer}}><TitleBar/><div className="app">
    <aside className="sidebar">
      <button type="button" className="wordmark" onClick={()=>navigate('production')} aria-label="Talos Foundry home"><FoundryMark/>
        <span className="wordmark-divider"/><div><strong>Talos<br/>Foundry</strong><small>AIC Workbench</small></div></button>
      <div className="nav-label">Workspace <span aria-hidden="true">///</span></div>
      <button type="button" className="quick-jump-btn" onClick={()=>setPaletteOpen(true)} title="Quick jump (Ctrl+K)">
        <Search size={15}/><span>Quick jump</span><kbd>Ctrl+K</kbd>
      </button>
      <nav aria-label="Workspace">
        {navigation.map(({key,label,icon:Icon})=><button key={key} onClick={()=>navigate(key)} className={page===key?'active':''}
          title={label} aria-label={label} aria-current={page===key?'page':undefined}>
          <Icon size={24}/><span>{label}</span>
        </button>)}
      </nav>
      <div className="sidebar-bottom"><a href="https://endfieldtools.dev/guides/factory-basics/" target="_blank" rel="noreferrer" onClick={externalLink}><BookOpen size={16}/> AIC field guide <ArrowUpRight size={13}/></a>
        <div className="data-status"><span></span><div>Endfield data {version}<small>Offline workspace · v{appVersion}</small></div></div></div>
    </aside>
    <div className="workspace" ref={workspace}>
      <main className="content">
        {screen('production',<Planner key={workspaceVersion} options={options} change={setOptions} plan={plan} solvedOptions={solvedOptions}
          solve={(result,used=options)=>{setPlan(result);setSolvedOptions(used);}} zone={zone}
          onLayout={()=>movePlanToBoard()} openProfile={()=>navigate('profile')}
          openFarm={tab=>{if(tab)setFarmTab({tab,nonce:Date.now()});navigate('farming');}}
          openArchitect={region=>{
            setRequestedRegion(previous => ({ region, nonce: (previous?.nonce ?? 0) + 1 }));
            navigate('sites');
          }}
          onInspectItem={inspectItem}
          onSaveLine={name=>{
            const entry = createSavedLine(name, zone, solvedOptions, plan);
            if (updateLines([entry, ...savedLines])) notify(`Saved "${entry.name}" to Production Sites base roster.`);
          }}
          planMaterials={planMaterials} notify={notify}/>)}
        {screen('farming',<FarmDesk profile={options.profile??defaultProfile} sendGoal={sendGoal} useSupply={useSupply} planMaterials={planMaterials} notify={notify} requestedTab={farmTab}/>)}
        {screen('crafting',<CraftingDesk profile={options.profile??defaultProfile} planMaterials={planMaterials} notify={notify} requestedFocus={craftingFocus}/>)}
        {screen('profile',<Progression profile={profile} update={profileChanged} exportBackup={exportBackup} importBackup={importBackup}/>)}
        {screen('layout',<Layout profile={profile} caps={options.region===board.region?options.limits:noCaps} key={boardRevision} board={board} initialHistory={boardHistory} update={updateBoard} notify={notify}
          openCutterNonce={openCutterNonce} builtModules={builtModules} onToggleBuiltModule={markModulesBuilt}
          saveMany={saveMany} save={name=>{
          if (updateSaved([{ id: crypto.randomUUID(), revision, name, board },...saved])) notify('Saved ' + name + ' to Blueprint Library.');
        }} planMaterials={planMaterials}/>)}
        {screen('blueprints',<Library context={{profile,region:options.region,limits:options.limits}} key={workspaceVersion} saved={saved} setSaved={updateSaved} open={openBoard} notify={notify}/>)}
        {screen('catalog',<Catalog requestedQuery={catalogQuery}/>)}
        {screen('sites',<SitesScreen key={sitesVersion} profile={profile} saved={saved} savedLines={savedLines} setSavedLines={updateLines}
          planMaterials={planMaterials}
          unlockedZones={unlockedZones} setUnlockedZones={updateUnlockedZones} requestedRegion={requestedRegion}
          openModularBoard={openModularBoard} openAutoZoneInPlanner={openAutoZoneInPlanner}
          applyRegionalLines={applyRegionalLines} saveMany={saveMany}
          planStrategy={strategy => activate(strategyOptions(strategy))} buildStrategy={buildStrategy} buildCombinedBase={buildCombinedBase}
          loadLine={line=>{
            const site = zoneSpec(line.options.zone ?? line.zone, line.region);
            const restored: Options = { ...line.options, region: site.region, zone: site.name, profile: options.profile };
            activate(restored);
            notify(`Loaded "${line.name}" into Production Planner.`);
          }}
          layoutFromLine={line=>{
            const site = zoneSpec(line.options.zone ?? line.zone, line.region);
            const restored: Options = { ...line.options, region: site.region, zone: site.name, profile: options.profile };
            try {
              const linePlan = planProduction(restored);
              if (!linePlan.machines || linePlan.missing.length) {
                activate(restored);
                return notify('Review this saved line with your current profile before creating its layout.');
              }
              movePlanToBoard(linePlan, restored);
            } catch (error) { notify((error as Error).message, true); }
          }}
          planAtSite={(targetZone, targetRegion) => {
            activate({ ...withRegion(targetRegion), zone: targetZone });
            notify('Switched Production Planner to ' + targetZone + '.');
          }}
          layoutAtSite={(targetZone, targetRegion) => {
            if (!board.pieces.length || board.pieces.every(p => canBuild(facilityById.get(p.facility)!, targetRegion))) {
              const bounds=zoneBoardBounds(targetZone,targetRegion);
              if(board.pieces.length && (board.width>bounds.width||board.height>bounds.height)) return notify('Fit the current layout to the destination first.',true);
              replaceLayout({ ...board,...bounds, blocked:targetZone===board.zone?board.blocked:undefined, zone: targetZone, region: targetRegion });

            } else {
              openBoard(createBoard(targetRegion, targetZone));
            }
          }} notify={notify}/>)}
      </main>
    </div>
    {preview&&<RestorePreview preview={preview} close={()=>setPreview(undefined)} apply={restoreBackup} exportCurrent={exportBackup}/>}
    <CommandPalette open={paletteOpen} onClose={()=>setPaletteOpen(false)}
      onSelectTarget={jumpToTarget}
      onSelectCraft={(method, search, picked)=>{ setCraftingFocus({ tab: 'Crafting', method, search, picked, nonce: Date.now() }); navigate('crafting'); }}
      onSelectMaterial={inspectItem}
      onSelectFacility={name=>{ setCatalogQuery({ query: name, nonce: Date.now() }); navigate('catalog'); }}
      onSelectSite={(targetZone, targetRegion)=>{ activate({ ...withRegion(targetRegion), zone: targetZone }); }}
      onCopyCode={(name, code)=>void copyText(code, `${name} code`, notify)}/>
    {toast&&<div className={'toast' + (toast.error ? ' toast-error' : '')} role={toast.error ? 'alert' : 'status'}>
      {toast.error ? <TriangleAlert size={16}/> : <Check size={16}/>}<span>{toast.text}</span>
      <button className="bare-button" aria-label="Dismiss message" onClick={()=>setToast(undefined)}><X size={16}/></button></div>}
  </div></PlayerContext.Provider>;
}

createRoot(document.getElementById('root')!).render(<App/>);
