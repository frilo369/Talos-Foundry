import {download} from './download';
export {download};
import {useInventory} from './Inventory';
import { MachineImage, LiveBalance, usePalette } from './StudioTools';
import { alignGroup, boxIds, placeGroup, selection, without, type Selection } from './editor';
import type { Profile } from './systems';
import { rules,siteAllows } from './catalog';
import { useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent } from 'react';
import { ArrowDownToLine, ArrowUpRight, Cable, CircleHelp, Copy, Crosshair, Factory, Layers3, MapPin, Maximize2, Move, Plus, RotateCw, Save, Scissors, Trash2, Undo2, Wand2, Zap } from 'lucide-react';
import { canBuild, facilities, facilityById, facilityName, isArrayRecord, itemName, rate, recipeById, recipes, zoneList, type Flow, type Region } from './catalog';
import { autoPlacePylons, autoRouteBoard, boardLinkSummary, boardZoneCheck, buildSheet, createBoard, dimensions, fitBoardBounds, inferRouteFlow, legalPlacement, masterAssemblyGuide, portPoint, powerCoverage, routeBridges, routePorts, splitBoardIntoModules, type BlueprintModule, type Board, type Endpoint, type ModuleStitch, type Point } from './layout';
import { PanelTitle } from './Planner';
import { FacilityArt, MaterialArt, facilityIcon } from './ui';
import { constructionBill } from './crafting';

async function exportGrid(source:SVGSVGElement,notify:(message:string)=>void){
  try{
    const svg=source.cloneNode(true) as SVGSVGElement;
    svg.removeAttribute('style');
    svg.setAttribute('width',String(source.viewBox.baseVal.width*64));
    svg.setAttribute('height',String(source.viewBox.baseVal.height*64));
    svg.style.background='#11232b';
    svg.querySelectorAll('[data-draft]').forEach(n=>n.remove());
    const css=document.createElementNS(svg.namespaceURI,'style');
    css.textContent='.bridge-badge{fill:#11232b;stroke:#fff;stroke-width:.05}.bridge-crossing{fill:none;stroke:#fff;stroke-width:.1}';
    svg.prepend(css);
    const images=new Map<string,Promise<string>>();
    async function embed(path:string){
      const result=await fetch(path);
      if(!result.ok)throw Error('Artwork unavailable');
      const blob=await result.blob();
      return new Promise<string>((resolve,reject)=>{
        const reader=new FileReader();
        reader.onload=()=>resolve(String(reader.result)); reader.onerror=reject; reader.readAsDataURL(blob);
      });
    }
    await Promise.all(Array.from(svg.querySelectorAll('image')).map(async image=>{
      const path=image.getAttribute('href')!;
      if(!images.has(path))images.set(path,embed(path));
      image.setAttribute('href',(await images.get(path))!);
    }));
    download('talos-layout.svg','image/svg+xml',new XMLSerializer().serializeToString(svg),notify);
  }catch{notify('Could not embed the local artwork. Use the text build sheet instead.')}
}

export async function copyText(text: string, label: string, notify: (text: string) => void) {
  try {
    await navigator.clipboard.writeText(text);
    notify(`Copied ${label}.`);
  } catch {
    notify(`Could not access clipboard. Export the file to copy ${label}.`);
  }
}

const facilityOptions = facilities.filter(facility => facility.width > 0 && facility.height > 0)
  .sort((a,b) => a.name.localeCompare(b.name));

export const standardCutOptions = { maxWidth: 35, maxHeight: 35, maxFacilities: 40 };
const stampPresets = {
  compact: { label: 'Compact 26×26', maxWidth: 26, maxHeight: 26, maxFacilities: 24 },
  standard: { label: 'Standard 35×35', ...standardCutOptions },
  game: { label: 'Large 50×50', maxWidth: rules.stampWidth, maxHeight: rules.stampHeight, maxFacilities: rules.nodes },
};
const moduleColors = ['#5ce5ef', '#f5f226', '#ff9e78', '#a4e777', '#ccacff', '#ff9fca'];

function occupiedSize(board: Board) {
  let left = Infinity, top = Infinity, right = 0, bottom = 0;
  function include(x: number, y: number, width: number, height: number) {
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x + width);
    bottom = Math.max(bottom, y + height);
  }
  for (const piece of board.pieces) {
    const { width, height } = dimensions(piece);
    include(piece.x, piece.y, width, height);
  }
  for (const route of board.routes) for (const { x, y } of route.cells) include(x, y, 1, 1);
  return { width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
}

function StitchEntry({ stitch, outgoing }: { stitch: ModuleStitch; outgoing: boolean }) {
  const other = outgoing ? stitch.toModule : stitch.fromModule;
  const material = stitch.material ? itemName(stitch.material) : stitch.pipe ? 'Pipe' : 'Belt';
  const amount = stitch.perMinute === undefined ? '' : `${rate(stitch.perMinute)}/min `;
  return <li><strong>{outgoing ? '→' : '←'} M{other}</strong>{' · '}{amount}{material}{' '}
    <small>({stitch.from.piece}:{stitch.from.port} → {stitch.to.piece}:{stitch.to.port})</small></li>;
}

type LayoutHistoryEntry = { board: Board; reopenCutter?: boolean };

function moduleBuildKey({ board, origin }: BlueprintModule) {
  // Use physical layout so progress survives regenerated facility IDs and module renumbering.
  const pieces = board.pieces.map(({ facility, x, y, rotation }) => `${facility}:${x},${y},${rotation}`).sort();
  const routes = board.routes.map(({ pipe, cells }) => `${Number(pipe)}:${cells.map(({ x, y }) => `${x},${y}`).join(';')}`).sort();
  return JSON.stringify([board.zone, origin, pieces, routes]);
}

export function Layout({ profile, caps, board, initialHistory, update, save, saveMany, openCutterNonce, notify, planMaterials,
  builtModules, onToggleBuiltModule }: {
  profile:Profile; caps:Record<string,number>; board: Board; initialHistory?: Board[]; update: (board: Board) => void; save: (name: string) => void; notify: (text: string) => void;
  saveMany?: (entries: { name: string; board: Board }[]) => void;
  openCutterNonce?: number;
  planMaterials: (inputs: Flow[], hours: number, region?: Region) => void;
  builtModules: Record<string, boolean>;
  onToggleBuiltModule: (keys: string[], built: boolean) => void;
}) {
  const [tool,setTool] = useState<'inspect' | 'place' | 'route' | 'move' | 'box' | 'paste' | 'terrain'>('inspect');
  const [facility,setFacility] = useState('furnance_1');
  const [rotation,setRotation] = useState(0);
  const [selected,selectOne]=useState('');
  const [extra,setExtra]=useState<string[]>([]);
  function setSelected(id:string){selectOne(id);setExtra([])}
  const ids=new Set([selected,...extra].filter(Boolean));
  const [clipboard,setClipboard]=useState<Selection>();
  const [anchor,setAnchor]=useState<Point>();
  const [redoStack,setRedoStack]=useState<Board[]>([]);
  const [zoom,setZoom]=useState(1);
  const pan=useRef<{x:number;y:number;left:number;top:number}|undefined>(undefined);
  const suppressClick=useRef(false);
  const grid=useRef<SVGSVGElement>(null);
  const [selectedRoute,setSelectedRoute] = useState<number | null>(null);
  const [source,setSource] = useState<Endpoint>();
  const [hover,setHover] = useState<Point>();
  const [name,setName] = useState(board.zone + ' layout');
  const [history,setHistory] = useState<LayoutHistoryEntry[]>(() => (initialHistory ?? []).map(board => ({ board })));
  const [confirmClear,setConfirmClear] = useState(false);
  const [showPower,setShowPower] = useState(false);
  const [showCutter,setShowCutter] = useState(Boolean(openCutterNonce));
  const [stampPreset,setStampPreset] = useState<keyof typeof stampPresets>('standard');
  const [targetModules,setTargetModules] = useState<number>();
  const [focusedModule,setFocusedModule] = useState<number>();
  const rootRef = useRef<HTMLDivElement>(null);
  const cutterToggle = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (openCutterNonce) {
      setShowCutter(true);
      setFocusedModule(undefined);
    }
  }, [openCutterNonce]);

  const cutOptions = useMemo(() => ({ ...stampPresets[stampPreset], targetModules }), [stampPreset, targetModules]);
  const pack = useMemo(() => showCutter ? splitBoardIntoModules(board, cutOptions) : undefined, [showCutter, board, cutOptions]);
  const moduleViews = useMemo(() => pack?.modules.map(mod => ({
    mod, buildKey: moduleBuildKey(mod), ...occupiedSize(mod.board), color: moduleColors[(mod.index - 1) % moduleColors.length],
  })) ?? [], [pack]);
  const builtCount = moduleViews.filter(({ buildKey }) => builtModules[buildKey] === true).length;
  const masterSize = useMemo(() => pack && occupiedSize(pack.master), [pack]);
  const stitchOutputs = useMemo(() => new Set(pack?.stitches.map(stitch => `${stitch.from.piece}:${stitch.from.port}`)), [pack]);

  const {owned}=useInventory();
  const bill = useMemo(()=>constructionBill(board),[board]);
  const bridges = useMemo(() => routeBridges(board), [board]);
  const pipeBridges = bridges.filter(bridge => bridge.pipe).length;
  const beltBridges = bridges.length - pipeBridges;
  const summary = useMemo(() => boardLinkSummary(board), [board]);
  const site = useMemo(() => boardZoneCheck(board, summary.externalInputs), [board, summary]);
  const coverage = useMemo(()=>powerCoverage(board),[board]);
  const piece = board.pieces.find(piece => piece.id === selected);
  const activeRoute = selectedRoute !== null ? board.routes[selectedRoute] : undefined;
  const available = facilityOptions.filter(facility => canBuild(facility, board.region)&&siteAllows(facility.id,site.spec));
  const chosen = available.find(entry => entry.id === facility) ?? available[0];
  const palette=usePalette(site.spec,profile,chosen,id=>{setFacility(id);setTool('place');setSource(undefined);setAnchor(undefined)},notify);
  const candidate = hover && tool==='place'?{id:'',facility:chosen.id,rotation,...hover}:undefined;
  const moving=tool==='move'&&piece?selection(board,ids):tool==='paste'?clipboard:undefined;
  const ghosts=moving?.pieces.length&&hover?moving.pieces.map(p=>({...p,
    x:p.x+hover.x-(tool==='move'?piece!.x:Math.min(...moving.pieces.map(m=>m.x))),
    y:p.y+hover.y-(tool==='move'?piece!.y:Math.min(...moving.pieces.map(m=>m.y)))})):[];
  const clear=ghosts.length&&tool==='move'?without(board,ids):board;

  function commit(next: Board, closeCutter = false) {
    setRedoStack([]);setAnchor(undefined);
    if(selected&&!next.pieces.some(p=>p.id===selected))setSelected('');
    const hideCutter = closeCutter || !next.pieces.length;
    setHistory(prev => [...prev.slice(-19), { board, reopenCutter: showCutter && hideCutter }]);
    if (hideCutter) setShowCutter(false);
    setFocusedModule(undefined);
    setConfirmClear(false);
    update(next);
  }

  function openModule(next: Board) {
    setTool('inspect');
    setSelected('');
    setSelectedRoute(null);
    setSource(undefined);
    setHover(undefined);
    commit(next, true);
    cutterToggle.current?.focus();
  }

  function undo() {
    if (!history.length) return;
    setRedoStack(list=>[...list,board]);setTool('inspect');setAnchor(undefined);
    const prev = history[history.length - 1];
    setHistory(list => list.slice(0, -1));
    setSelected('');
    setSelectedRoute(null);
    setSource(undefined);
    setFocusedModule(undefined);
    if (prev.reopenCutter) setShowCutter(true);
    else if (!prev.board.pieces.length) setShowCutter(false);
    update(prev.board);
    notify('Reverted last layout change.');
  }

  function redo(){
    const next=redoStack.at(-1);if(!next)return;
    setHistory(prev=>[...prev.slice(-19),{board}]);setRedoStack(list=>list.slice(0,-1));
    setTool('inspect');setAnchor(undefined);setSelected('');setSelectedRoute(null);setSource(undefined);update(next);
  }
  function selectMany(list:string[]){selectOne(list[0]??'');setExtra(list.slice(1));setSelectedRoute(null)}
  function removeGroup(){if(!ids.size)return;commit(without(board,ids));setSelected('');setTool('inspect');setSource(undefined)}
  function arrange(axis:'x'|'y'){
    try{const next=alignGroup(board,ids,axis);commit(next);if(next.routes.length<board.routes.length)notify('Reconnect affected routes after alignment.')}
    catch(e){notify((e as Error).message)}
  }
  function duplicate(paste:boolean){
    const group=paste?clipboard:selection(board,ids);
    if(!group?.pieces.length)return;
    setClipboard(group);setTool('paste');setSource(undefined);setAnchor(undefined);notify('Click the destination for the top-left corner.');
  }
  function dropGroup(group:Selection,offset:Point,copy:boolean){
    try{const result=placeGroup(board,group,offset,copy);commit(result.board);selectMany(result.ids);setTool('inspect');
      if(result.disconnected)notify('Reconnect '+result.disconnected+' links outside the group.');
    }catch(e){notify((e as Error).message)}
  }
  function terrain(a:Point,b:Point){
    const cells=new Map((board.blocked??[]).map(c=>[c.x+','+c.y,c]));
    const erase=cells.has(a.x+','+a.y);
    for(let y=Math.max(0,Math.min(a.y,b.y));y<=Math.min(board.height-1,Math.max(a.y,b.y));y++)
      for(let x=Math.max(0,Math.min(a.x,b.x));x<=Math.min(board.width-1,Math.max(a.x,b.x));x++){
        if(erase)cells.delete(x+','+y);
        else cells.set(x+','+y,{x,y});
      }
    if(!erase&&(board.routes.some(r=>r.cells.some(c=>cells.has(c.x+','+c.y)))||board.pieces.some(p=>{
      const d=dimensions(p);
      return [...cells.values()].some(c=>c.x>=p.x&&c.x<p.x+d.width&&c.y>=p.y&&c.y<p.y+d.height);
    })))return notify('Move facilities and routes out of the reserved area first.');
    commit({...board,blocked:[...cells.values()]});
  }
  function setSize(width:number,height:number,zone=site.spec){
    if(board.blocked?.length&&zone.name!==board.zone)return notify('Clear site terrain or open a new layout before changing location.');
    if(board.blocked?.some(c=>c.x>=width||c.y>=height))return notify('The new boundary cuts through reserved terrain.');
    if(board.pieces.some(p=>p.x+dimensions(p).width>width||p.y+dimensions(p).height>height)||board.routes.some(r=>r.cells.some(p=>p.x>=width||p.y>=height)))return notify('Fit or move the current layout inside those bounds first.');
    commit({...board,width,height,zone:zone.name,region:zone.region});
  }
  useEffect(() => {
    if (zoneList.some(z => name === z.name + ' layout')) setName(board.zone + ' layout');
  }, [board.zone]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (!rootRef.current || rootRef.current.offsetParent === null) return;
      const tag = (event.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      if (event.ctrlKey || event.metaKey){
        const k=event.key.toLowerCase();
        if(!['a','c','v','d','z','y'].includes(k))return;
        event.preventDefault();
        if(k==='a'){selectMany(board.pieces.map(p=>p.id));setTool('inspect')}
        if(k==='c'&&ids.size){setClipboard(selection(board,ids));notify('Copied '+ids.size+' facilities and their internal routes.')}
        if(k==='v'||k==='d')duplicate(k==='v');
        if(k==='z'&&!event.shiftKey)undo();
        if(k==='y'||k==='z'&&event.shiftKey)redo();
      } else if(ids.size && event.key.startsWith('Arrow') && tool==='inspect'){
        event.preventDefault();
        dropGroup(selection(board,ids),{x:Number(event.key==='ArrowRight')-Number(event.key==='ArrowLeft'),y:Number(event.key==='ArrowDown')-Number(event.key==='ArrowUp')},false);
      } else if (event.key.toLowerCase() === 'r') {
        event.preventDefault();
        if (tool === 'place') setRotation(r => (r + 1) % 4);
        else if (piece) rotatePiece();
      } else if (event.key === 'Escape') {
        setAnchor(undefined);
        setTool('inspect');
        setSource(undefined);
        setSelected('');
        setSelectedRoute(null);
        setConfirmClear(false);
      } else if (event.key === 'Delete' || event.key === 'Backspace') {
        if (piece) {
          event.preventDefault();
          removeGroup();
          setSelected('');
        } else if (selectedRoute !== null && board.routes[selectedRoute]) {
          event.preventDefault();
          commit({ ...board, routes: board.routes.filter((_, i) => i !== selectedRoute) });
          setSelectedRoute(null);
        }
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  function cellOf(event: MouseEvent<SVGSVGElement>) {
    const point=new DOMPoint(event.clientX,event.clientY).matrixTransform(event.currentTarget.getScreenCTM()!.inverse());
    return {x:Math.floor(point.x),y:Math.floor(point.y)};
  }

  function removeLinks(id: string) {
    return board.routes.filter(route => route.from.piece !== id && route.to.piece !== id);
  }

  function placeAt(id:string,cell:Point){
    const next = {id:crypto.randomUUID(),facility:id,rotation,...cell};
    if(!legalPlacement(board,next)||site.exceedsGrid)return notify('Choose clear tiles within the site boundary.');
    commit({...board,pieces:[...board.pieces,next]});palette.used(id);setSelected(next.id);setSelectedRoute(null);
  }
  function boardClick(event:MouseEvent<SVGSVGElement>){
    if(suppressClick.current){suppressClick.current=false;return}
    const cell=cellOf(event);
    if(tool==='place')placeAt(chosen.id,cell);
    else if(tool==='paste'&&clipboard){
      dropGroup(clipboard,{x:cell.x-Math.min(...clipboard.pieces.map(p=>p.x)),y:cell.y-Math.min(...clipboard.pieces.map(p=>p.y))},true);
    }else if(tool==='move'&&piece){
      dropGroup(selection(board,ids),{x:cell.x-piece.x,y:cell.y-piece.y},false);
    } else if (tool === 'inspect') {
      setSelected('');
      setSelectedRoute(null);
      setConfirmClear(false);
    }
  }

  function resize(key: 'width' | 'height', raw: string) {
    const value = Math.min(key==='width'?site.spec.gridWidth:site.spec.gridHeight, Math.max(8, Math.floor(Number(raw)) || 8));
    if (value === board[key]) return;
    const next = { ...board, [key]: value };
    if (board.blocked?.some(c=>c.x>=next.width||c.y>=next.height)||!board.pieces.every(piece => legalPlacement(next, piece))
      || board.routes.some(route => route.cells.some(cell => cell.x >= next.width || cell.y >= next.height))) {
      notify('Move facilities and lines inside the new bounds first.');
      return;
    }
    commit(next);
  }

  function rotatePiece() {
    if (!piece) return;
    if(ids.size>1)return notify('Select a single facility to rotate.');
    const next = { ...piece, rotation: (piece.rotation + 1) % 4 };
    const routes = removeLinks(piece.id);
    if (!legalPlacement({ ...board, routes }, next)) return notify('There is not enough clearance to rotate.');
    commit({ ...board, pieces: board.pieces.map(entry => entry.id === next.id ? next : entry), routes });
    if (routes.length !== board.routes.length) notify('Rotated facility. Reconnect the affected routes.');
  }

  function runAutoRoute() {
    const { board: routed, added } = autoRouteBoard(board);
    if (!added) return notify('No additional compatible inter-machine links could be routed.');
    setSelectedRoute(null);
    commit(routed);
    notify(`Added ${added} ${added === 1 ? 'route' : 'routes'}.`);
  }

  function runAutoPower() {
    const result = autoPlacePylons(board);
    if (!result.added) return notify('No clear tile available for an additional pylon. Move facilities or expand the grid.');
    const pylon = facilityName(result.board.pieces[board.pieces.length].facility);
    setShowPower(true);
    commit(result.board);
    notify(`Placed ${result.added} ${pylon}${result.added === 1 ? '' : 's'}. ${result.remaining === 0
      ? 'All powered facilities are covered.'
      : `${result.remaining} ${result.remaining === 1 ? 'facility remains' : 'facilities remain'} uncovered.`}`);
  }

  const usedOut = new Set(board.routes.map(r => `${r.from.piece}:${r.from.port}`));
  const usedIn = new Set(board.routes.map(r => `${r.to.piece}:${r.to.port}`));
  const sourcePort = source ? facilityById.get(board.pieces.find(p => p.id === source.piece)?.facility ?? '')?.ports.find(pt => pt.i === source.port && pt.out) : undefined;
  const badgeSize = Math.max(1, board.width / 25);

  return <div ref={rootRef}>
    <div className="page-intro"><div><div className="eyebrow"><MapPin size={14}/> {board.region} / {board.zone}</div>
      <h1>Layout Studio</h1><p>Place facilities, route their ports, and export a tile-by-tile build sheet.</p></div>
      <div className="card-actions">
        <button className="button outline" disabled={!board.pieces.length} onClick={() => void copyText(buildSheet(board), 'build sheet', notify)}><Copy size={16}/> Copy sheet</button>
        <button className="button outline" disabled={!board.pieces.length} onClick={()=>grid.current&&void exportGrid(grid.current,notify)}>Export SVG</button>
        <button className="button outline" onClick={() => download('talos-build-sheet.txt','text/plain',buildSheet(board),notify)}><ArrowDownToLine size={16}/> Build sheet</button>
      </div>
    </div>
    <div className="layout-grid">
      <div className="stack">
      <section className="panel board-panel">
        <PanelTitle icon={<Layers3 size={18}/>} extra={<span className="mono muted">{board.pieces.length} fac · {coverage.totalPower}W · {board.routes.length} routes · {board.width}×{board.height}</span>}>Placement grid</PanelTitle>
        <div className="tools">
          <button className={'button ' + (tool === 'inspect' ? 'tool-active' : 'outline')} onClick={() => {setTool('inspect');setSource(undefined);}}><Crosshair size={15}/> Select</button>
          <button className={'button ' + (tool === 'place' ? 'tool-active' : 'outline')} onClick={() => {setTool('place');setSource(undefined);}}><Plus size={15}/> Place</button>
          <button className={'button ' + (tool === 'route' ? 'tool-active' : 'outline')} onClick={() => {setTool('route');setSource(undefined);setSelectedRoute(null);}}><Cable size={15}/> Route</button>
          {tool === 'place' && <button className="button outline" onClick={() => setRotation((rotation + 1) % 4)}><RotateCw size={14}/> {rotation * 90}°</button>}
          <button className="button outline" disabled={!board.pieces.some(p => p.recipe)} onClick={runAutoRoute}><Wand2 size={14}/> Auto-route</button>
          <button className="button outline" disabled={!board.pieces.length && !board.routes.length} onClick={() => {
            if(board.blocked?.length)return notify('Grid coordinates are fixed by reserved terrain.');
            const fitted = fitBoardBounds(board, 2);
            if (fitted === board) return notify('Grid bounds are already tightly fitted.');
            commit(fitted);
            notify('Fitted grid bounds around placed facilities.');
          }}><Maximize2 size={14}/> Fit grid</button>
          <button className={'button ' + (showPower ? 'tool-active' : 'outline')} onClick={() => setShowPower(v => !v)}><Zap size={14}/> Power range</button>
          <button type="button" className="button outline" disabled={!board.pieces.length || coverage.uncoveredIds.size === 0}
            onClick={runAutoPower}><Zap size={14}/> Auto-power</button>
          <button type="button" ref={cutterToggle} className={'button ' + (showCutter ? 'tool-active' : 'outline')}
            disabled={!board.pieces.length} aria-expanded={showCutter} aria-controls={showCutter ? 'blueprint-cutter' : undefined}
            onClick={() => { setShowCutter(value => !value); setFocusedModule(undefined); }}><Scissors size={14}/> Split blueprints</button>
          <button className="button outline" disabled={!history.length} onClick={undo} title="Undo (Ctrl+Z)"><Undo2 size={14}/> Undo</button>
          <button className="button outline" disabled={!redoStack.length} onClick={redo}>Redo</button>
          <button className={'button ' + (confirmClear ? 'primary' : 'outline')} disabled={!board.pieces.length && !board.routes.length}
            onClick={() => {
              if (!confirmClear) { setConfirmClear(true); return; }
              commit({...createBoard(board.region,board.zone),width:board.width,height:board.height});
              setSelected('');
              setSelectedRoute(null);
              notify('Cleared the layout grid.');
            }}><Trash2 size={14}/> {confirmClear ? 'Confirm clear?' : 'Clear'}</button>
        </div>
        <div className="tools editor-tools">
          <button className={'button '+(tool==='box'?'tool-active':'outline')} onClick={()=>{setAnchor(undefined);setTool('box');setSource(undefined)}}>Box select</button>
          <button className={'button '+(tool==='terrain'?'tool-active':'outline')} onClick={()=>{setTool('terrain');setAnchor(undefined);setSource(undefined)}}>Terrain</button>
          {!!board.blocked?.length&&<button className="button outline" onClick={()=>commit({...board,blocked:undefined})}>Clear terrain ({board.blocked.length})</button>}
          <button className="button outline" disabled={!ids.size} onClick={()=>duplicate(false)}>Duplicate</button>
          {ids.size>1&&<>
            <button className="button outline" onClick={()=>setTool('move')}>Move {ids.size}</button>
            <button className="button outline" onClick={()=>arrange('x')} title="Disconnects affected links">Align left</button>
            <button className="button outline" onClick={()=>arrange('y')} title="Disconnects affected links">Align top</button>
            <button className="button outline" onClick={removeGroup}>Delete {ids.size}</button></>}
          <button className="button outline" aria-label="Zoom out" disabled={zoom<=1} onClick={()=>setZoom(z=>Math.max(1,z-.5))}>−</button>
          <button className="button outline" title="Reset view" onClick={()=>setZoom(1)}>{Math.round(zoom*100)}%</button>
          <button className="button outline" aria-label="Zoom in" disabled={zoom>=6} onClick={()=>setZoom(z=>Math.min(6,z+.5))}>+</button>
          <span className="mono">{hover?'X '+(hover.x+1)+' · Y '+(hover.y+1):'1 tile / cell'}{anchor&&hover?' · '+(1+Math.abs(anchor.x-hover.x))+'×'+(1+Math.abs(anchor.y-hover.y)):''}</span>
        </div>
        <div className="canvas" style={{'--board-ar':board.width/board.height} as CSSProperties}
          onPointerDown={e=>{if(e.button!==1&&!(e.button===0&&e.altKey))return;e.preventDefault();e.currentTarget.setPointerCapture(e.pointerId);
            pan.current={x:e.clientX,y:e.clientY,left:e.currentTarget.scrollLeft,top:e.currentTarget.scrollTop}}}
          onPointerMove={e=>{const p=pan.current;if(p){e.currentTarget.scrollLeft=p.left+p.x-e.clientX;e.currentTarget.scrollTop=p.top+p.y-e.clientY}}}
          onPointerUp={()=>{pan.current=undefined}} onPointerCancel={()=>{pan.current=undefined;setAnchor(undefined)}}>
          <svg ref={grid} role="img" aria-label="Interactive factory placement grid" viewBox={'0 0 '+board.width+' '+board.height}
            style={{width:'min('+zoom*100+'%, '+(610*zoom*board.width/board.height)+'px)'}}
            onMouseMove={e=>{if(!pan.current){const p=cellOf(e);setHover(prev=>prev?.x===p.x&&prev.y===p.y?prev:p)}}}
            onDragOver={e=>{if(e.dataTransfer.types.includes('application/x-talos')){e.preventDefault();setHover(cellOf(e))}}}
            onDrop={e=>{e.preventDefault();const id=e.dataTransfer.getData('application/x-talos');if(available.some(f=>f.id===id))placeAt(id,cellOf(e))}}
            onPointerDown={e=>{suppressClick.current=false;if((tool==='box'||tool==='terrain')&&e.button===0&&!e.altKey){e.currentTarget.setPointerCapture(e.pointerId);setAnchor(cellOf(e))}}}
            onPointerCancel={()=>setAnchor(undefined)} onPointerUp={e=>{if(anchor&&tool==='terrain'){terrain(anchor,cellOf(e));setAnchor(undefined);suppressClick.current=true}
              if(anchor&&tool==='box'){selectMany(boxIds(board,anchor,cellOf(e)));setAnchor(undefined);setTool('inspect');suppressClick.current=true}}}
            onMouseLeave={()=>setHover(undefined)} onClick={boardClick}>
            <defs><pattern id="tilegrid" width="1" height="1" patternUnits="userSpaceOnUse">
              <path d="M 1 0 L 0 0 0 1" fill="none" stroke="#4d6c70" strokeWidth=".046"/>
              <circle cx=".5" cy=".5" r=".043" fill="#4d6c70"/>
            </pattern></defs>
            <rect width={board.width} height={board.height} fill="url(#tilegrid)"/>
            {!!board.blocked?.length&&<path fill="#a86052" opacity=".8" d={board.blocked.map(c=>'M'+c.x+' '+c.y+'h1v1h-1z').join('')}/>}
            {showPower && coverage.providers.map(rect => <rect key={'cov-' + rect.piece.id} pointerEvents="none"
              x={rect.x} y={rect.y} width={rect.width} height={rect.height}
              fill="#79d7ea18" stroke="#79d7ea88" strokeWidth=".07" strokeDasharray=".24 .16"/>)}
            {board.routes.map((route,i) => {
              const isSelected = selectedRoute === i;
              const stroke = isSelected ? '#ffffff' : route.pipe ? '#79d7ea' : '#f5f226';
              const points = route.cells.map(cell => `${cell.x+.5},${cell.y+.5}`).join(' ');
              return <g key={i} className="route" onClick={event => {
                if (tool !== 'inspect') return;
                event.stopPropagation();
                setSelected('');
                setSelectedRoute(isSelected ? null : i);
              }}>
                <title>{route.pipe ? 'Pipe' : 'Belt'}{route.material && ' · ' + itemName(route.material) + ' · ' + route.perMinute?.toFixed(2) + '/min'}</title>
                <polyline points={points} fill="none" stroke="transparent" strokeWidth=".7" strokeLinejoin="round" pointerEvents="stroke"/>
                {stitchOutputs.has(`${route.from.piece}:${route.from.port}`) && <polyline points={points} className="stitch-highlight"
                  fill="none" strokeLinejoin="round" strokeLinecap="round" pointerEvents="none" vectorEffect="non-scaling-stroke"/>}
                <polyline points={points} fill="none" stroke={stroke} strokeWidth={isSelected ? '.29' : '.21'} strokeLinejoin="round"/>
                {route.cells.map(cell => <circle key={cell.x+','+cell.y} cx={cell.x+.5} cy={cell.y+.5} r={isSelected ? '.2' : '.15'} fill={stroke}/>)}
              </g>;
            })}
            {board.pieces.map(piece => {
              const entry = facilityById.get(piece.facility)!;
              const {width,height} = dimensions(piece);
              const icon = facilityIcon(piece.facility);
              const assigned = piece.recipe ? recipeById.get(piece.recipe) : undefined;
              const recipeLabel = assigned?.outputs[0] ? itemName(assigned.outputs[0][0]) : '';
              return <g key={piece.id} data-piece={piece.id} className="tile-machine" onClick={event => {
                if (tool !== 'inspect') return;
                event.stopPropagation();
                setSelectedRoute(null);
                if(event.shiftKey)selectMany(ids.has(piece.id)?[...ids].filter(id=>id!==piece.id):[...ids,piece.id]);
                else setSelected(piece.id);
              }}>
                <rect x={piece.x+.05} y={piece.y+.05} width={width-.1} height={height-.1} rx=".08"
                  fill={ids.has(piece.id) ? '#42472b' : (showPower && coverage.uncoveredIds.has(piece.id)) ? '#3b2422' : '#233c40'}
                  stroke={ids.has(piece.id) ? '#f5f226' : (showPower && coverage.uncoveredIds.has(piece.id)) ? '#ff8b72' : '#91aeaf'}
                  strokeWidth=".072"/>
                <MachineImage piece={piece}/>
                {width >= 2 && (height >= 3 || !icon) && <text x={piece.x+width/2} y={piece.y + (icon ? height - 0.56 : height/2)} textAnchor="middle" dominantBaseline="middle" fontSize=".38" fill="#ecf5f5">{(entry.name.split(' ')[0]).slice(0, width*4).toUpperCase()}</text>}
                {recipeLabel && width >= 3 && height >= 3 && <text x={piece.x+width/2} y={piece.y + height - 0.22} textAnchor="middle" dominantBaseline="middle" fontSize=".21" fill="#d7e4a5">{recipeLabel.length > width * 6 ? recipeLabel.slice(0, width * 6 - 1) + '…' : recipeLabel}</text>}
                <title>{entry.name}{recipeLabel ? ' · ' + recipeLabel : ''} · {piece.x+1},{piece.y+1}</title>
                {entry.ports.map((port,index) => {
                  const { cell, direction } = portPoint(piece,port);
                  const picked = source?.piece === piece.id && source.port === port.i && port.out;
                  const validTarget = tool === 'route' && !!source && !port.out && source.piece !== piece.id && !!sourcePort
                    && port.pipe === sourcePort.pipe && !usedIn.has(`${piece.id}:${port.i}`);
                  const validStart = tool === 'route' && !source && port.out && !usedOut.has(`${piece.id}:${port.i}`);
                  const linkEnd = { piece: piece.id, port: port.i };
                  const cx = cell.x + .5 + direction.x * .43;
                  const cy = cell.y + .5 + direction.y * .43;
                  return <g key={index}><circle className={tool === 'route' ? 'port' : undefined} cx={cx} cy={cy}
                    r={picked ? '.25' : (validTarget || validStart) ? '.2' : tool === 'route' ? '.16' : '.1'}
                    fill={port.pipe ? '#79d7ea' : port.out ? '#f5f226' : '#f2f3ea'}
                    stroke={validTarget ? '#f5f226' : undefined} strokeWidth={validTarget ? '.07' : undefined}
                    opacity={tool === 'route' ? 1 : .78}
                    onClick={tool === 'route' ? (event => {
                      event.stopPropagation();
                      if (port.out) {
                        if (usedOut.has(`${piece.id}:${port.i}`)) return notify('That output port is already routed.');
                        setSource(linkEnd);
                        return;
                      }
                      if (!source) return notify('Select an output port first.');
                      const route = routePorts(board,source,linkEnd);
                      if (!route) return notify('No clear route between these ports. Check type, clearance and existing links.');
                      const flow = inferRouteFlow(board, source, linkEnd);
                      if (!flow.material && board.pieces.find(entry => entry.id === source.piece)?.recipe && piece.recipe)
                        return notify('These formulas have no matching material with remaining flow on these ports.');
                      commit({ ...board, routes: [...board.routes, { ...route, ...flow }] });
                      setSource(undefined);
                    }) : undefined}><title>{port.pipe ? 'Pipe' : 'Belt'} {port.out ? 'out' : 'in'} #{port.i}</title></circle>
                    <path pointerEvents="none" fill="#17282a" transform={'translate('+cx+' '+cy+') rotate('+(Math.atan2(direction.y,direction.x)*180/Math.PI+(port.out?0:180))+')'} d="M-.062 -.075 L.085 0 L-.062 .075 Z"/></g>;
                })}
              </g>;
            })}
            {anchor&&hover&&<rect data-draft="" pointerEvents="none" x={Math.min(anchor.x,hover.x)} y={Math.min(anchor.y,hover.y)} width={1+Math.abs(anchor.x-hover.x)} height={1+Math.abs(anchor.y-hover.y)} fill="#79d7ea33" stroke="#79d7ea" strokeWidth=".08"/>}
            {ghosts.map(g=><rect key={g.id} data-draft="" pointerEvents="none" x={g.x} y={g.y} {...dimensions(g)}
              fill={legalPlacement(clear,{...g,id:''})?'#79d7ea55':'#ef776688'} stroke="#79d7ea" strokeWidth=".07"/>)}
            {candidate && <g data-draft="" pointerEvents="none">
              <rect x={candidate.x} y={candidate.y} width={dimensions(candidate).width} height={dimensions(candidate).height}
                fill={legalPlacement(board,candidate) ? '#f5f22642' : '#ef776655'} stroke="#f5f22688" strokeWidth=".07"/>
              {facilityById.get(candidate.facility)?.ports.map((port, idx) => {
                const { cell, direction } = portPoint(candidate, port);
                return <circle key={idx} cx={cell.x+.5+direction.x*.43} cy={cell.y+.5+direction.y*.43} r=".13"
                  fill={port.pipe ? '#79d7ea' : port.out ? '#f5f226' : '#f2f3ea'}/>;
              })}
            </g>}
            {moduleViews.length > 0 && <g aria-hidden="true" pointerEvents="none">
              {moduleViews.map(({ mod, buildKey, width, height, color }) => {
                const { x, y } = mod.origin;
                const state = focusedModule === mod.index ? ' focused' : focusedModule !== undefined ? ' dimmed' : '';
                const badgeWidth = badgeSize * (mod.index < 10 ? 1.8 : 2.5);
                const badgeHeight = badgeSize * 1.15;
                const badgeX = Math.min(x + .25, board.width - badgeWidth);
                const badgeY = Math.min(y + .22, board.height - badgeHeight);
                return <g key={mod.index} className={'module-overlay' + state + (builtModules[buildKey] === true ? ' module-built' : '')} style={{ color }}>
                  <rect className="module-outline" x={x + .08} y={y + .08} width={width - .16} height={height - .16}
                    vectorEffect="non-scaling-stroke"/>
                  <rect x={badgeX} y={badgeY} width={badgeWidth} height={badgeHeight} rx={badgeSize * .15} fill="currentColor"/>
                  <text x={badgeX + badgeWidth / 2} y={badgeY + badgeHeight / 2} textAnchor="middle"
                    dominantBaseline="central" fontSize={badgeSize} fill="#10191b">M{mod.index}</text>
                </g>;
              })}
            </g>}
            {bridges.map(({ x, y, pipe }) => <g key={`${x},${y},${pipe}`} className={'bridge-marker' + (pipe ? ' pipe' : '')}
              transform={`translate(${x + .5} ${y + .5})`} pointerEvents="none">
              <title>{pipe ? 'Pipe Bridge' : 'Belt Bridge'} @ {x + 1},{y + 1}</title>
              <rect className="bridge-badge" x="-.45" y="-.45" width=".9" height=".9" rx=".16"/>
              <path className="bridge-crossing" d="M0 -.29V-.19 M0 .07V.29 M-.29 0H-.15C-.15 -.24 .15 -.24 .15 0H.29"/>
            </g>)}
          </svg>
          {!board.pieces.length && !board.blocked?.length && tool === 'inspect' && <div className="board-empty"><Layers3 size={24}/>Place a facility to start</div>}
        </div>
        <div className="canvas-caption">{tool==='terrain'?'Drag to reserve unbuildable tiles. Start on reserved terrain to erase. These are your measurements.':tool==='paste'?'Click to paste · Esc cancels':tool==='box'?'Drag over facilities to select and measure':'Shift-click to add · Arrows move · Ctrl+C/V/D · Ctrl+Z/Y · R rotates · Alt-drag to pan'}</div>
        <div className="canvas-caption"><CircleHelp size={15}/>{showPower
          ? (coverage.providers.length === 0 ? 'No coverage yet. Place an Electric Pylon and verify its grid connection.'
            : coverage.uncoveredIds.size > 0 ? `${coverage.uncoveredIds.size} powered facilities sit outside pylon range (highlighted in coral).`
            : 'All powered facilities are inside pylon/core range.')
          : tool === 'route' ? source ? 'Select a highlighted input port. Blue ports carry pipes.' : 'Select a yellow/blue output port. White is belt input.' : tool === 'move' ? 'Click the new upper-left tile (Esc cancels). Links outside your selection will be removed.' : tool === 'place' ? 'Click a tile to place (R rotates, Esc cancels).' : 'Click a facility or route to inspect. Shortcuts: R rotate, Del remove, Ctrl+Z undo.'}</div>
      </section>
      <LiveBalance key={board.pieces[0]?.id} board={board} profile={profile} caps={caps} apply={commit} focus={id=>{
        setSelected(id);setSelectedRoute(null);setTool('inspect');
        grid.current?.querySelectorAll('[data-piece]').forEach(el=>{if(el.getAttribute('data-piece')===id)el.scrollIntoView({block:'center',inline:'center'})});
      }}/>
      {showCutter && pack && masterSize && <section className="panel cutter-panel" id="blueprint-cutter" aria-label="Smart Blueprint Cutter">
        <PanelTitle icon={<Scissors size={17}/>}>Smart Blueprint Cutter</PanelTitle>
        <div className="cutter-controls">
          <label className="field-label">Stamp cap<select value={stampPreset} onChange={e => {
            setStampPreset(e.target.value as keyof typeof stampPresets);
            setFocusedModule(undefined);
          }}>{Object.entries(stampPresets).map(([key, preset]) => <option value={key} key={key}>{preset.label}</option>)}</select></label>
          <label className="field-label">Target module count<select value={targetModules ?? ''} onChange={e => {
            setTargetModules(e.target.value ? Number(e.target.value) : undefined);
            setFocusedModule(undefined);
          }}><option value="">Auto</option>{[2, 3, 4, 5, 6].map(count => <option key={count}>{count}</option>)}</select></label>
        </div>
        <p className="compact muted">The table lists a {rules.stampWidth}×{rules.stampHeight} stamp and {rules.nodes} nodes. These estimates count facilities. Verify transport and node usage in game.</p>
        <div className="cutter-metrics">
          <div><small>Master footprint</small><strong>{masterSize.width}×{masterSize.height}</strong> · {pack.footprintTiles} tiles</div>
          <div><small>AIC space preserved</small><strong>{Math.max(0, Math.round((1 - pack.zoneAreaRatio) * 100))}% free</strong> of {site.spec.gridWidth}×{site.spec.gridHeight}</div>
          <div><strong>{pack.modules.length}</strong> {pack.modules.length === 1 ? 'blueprint module' : 'blueprint modules'}</div>
          <div><strong>{pack.stitches.length}</strong> stitch {pack.stitches.length === 1 ? 'link' : 'links'}
            {pack.detours.length > 0 && <small>{pack.detours.length} {pack.detours.length === 1 ? 'detour' : 'detours'} to reconnect</small>}</div>
          <div className="module-progress"><span role="status">{builtCount} / {pack.modules.length} built in-game</span>
            {builtCount > 0 && <button type="button" className="button outline small"
              onClick={() => onToggleBuiltModule(moduleViews.map(({ buildKey }) => buildKey), false)}>Reset built</button>}</div>
        </div>
        <div className="card-actions cutter-actions">
          {saveMany && <button type="button" className="button primary small" disabled={!pack.modules.length}
            onClick={() => saveMany(pack.modules.map(mod => ({
              name: `${board.zone} · M${mod.index}/${pack.modules.length} ${mod.name.replace(/^Module \d+ · /, '')} @ ${mod.origin.x + 1},${mod.origin.y + 1}`,
              board: mod.board,
            })))}><Save size={14}/> Save all {pack.modules.length} modules to Library</button>}
          <button type="button" className="button outline small" onClick={() => void copyText(masterAssemblyGuide(pack), 'assembly guide', notify)}><Copy size={14}/> Copy assembly guide</button>
          <button type="button" className="button outline small" onClick={() => download('talos-assembly-guide.txt', 'text/plain', masterAssemblyGuide(pack), notify)}><ArrowDownToLine size={14}/> Assembly guide</button>
        </div>
        <div className="module-cards">{moduleViews.map(({ mod, buildKey, width, height, color }) => {
          const focused = focusedModule === mod.index;
          const built = builtModules[buildKey] === true;
          return <article key={mod.index} className={'module-card' + (focused ? ' focused' : '') + (built ? ' module-built' : '')} tabIndex={0}
            style={{ '--module-color': color } as CSSProperties} aria-labelledby={`module-title-${mod.index}`}
            onFocus={event => { if (event.target === event.currentTarget) setFocusedModule(mod.index); }}
            onClick={event => { if (!(event.target as Element).closest('button, .module-built-check')) setFocusedModule(mod.index); }}>
            <h3 id={`module-title-${mod.index}`}><span className="module-swatch" aria-hidden="true"/>{mod.name}</h3>
            <p className="module-stamp"><strong>Stamp at ({mod.origin.x + 1}, {mod.origin.y + 1})</strong> · {width}×{height} · {mod.board.pieces.length} fac · {mod.power}W · {mod.board.routes.length} internal routes</p>
            <label className="check module-built-check"><input type="checkbox" checked={built}
              onChange={event => onToggleBuiltModule([buildKey], event.target.checked)}/> Built in-game</label>
            {(mod.incomingStitches.length > 0 || mod.outgoingStitches.length > 0) && <ul className="module-stitches" aria-label="Stitch links">
              {mod.outgoingStitches.map(stitch => <StitchEntry key={`${stitch.from.piece}:${stitch.from.port}`} stitch={stitch} outgoing/>)}
              {mod.incomingStitches.map(stitch => <StitchEntry key={`${stitch.from.piece}:${stitch.from.port}`} stitch={stitch} outgoing={false}/>)}
            </ul>}
            <div className="card-actions">
              <button type="button" className={'button small ' + (focused ? 'tool-active' : 'outline')} aria-pressed={focused}
                onClick={() => setFocusedModule(focused ? undefined : mod.index)}>Focus</button>
              <button type="button" className="button outline small" onClick={() => openModule(mod.board)}>Open module</button>
              <button type="button" className="button outline small" onClick={() => void copyText(buildSheet(mod.board), mod.name + ' build sheet', notify)}>Copy sheet</button>
            </div>
          </article>;
        })}</div>
      </section>}
      </div>
      <div className="stack">
        <section className="panel"><PanelTitle icon={<MapPin size={17}/>}>Site conditions</PanelTitle>
          <div className="settings-inner"><label className="field-label" htmlFor="layout-zone">LOCATION</label>
          <select id="layout-zone" value={board.zone} onChange={event => {
            const target = zoneList.find(zone => zone.name === event.target.value)!;
            if (board.pieces.some(piece => !canBuild(facilityById.get(piece.facility)!, target.region))) return notify('Some facilities require Wuling. Remove them before changing regions.');
            setSize(target.gridWidth,target.gridHeight,target);
          }}>{zoneList.map(zone => <option key={zone.name}>{zone.name}</option>)}</select>
          <div className="size-inputs">{(['width','height'] as const).map(key =>
            <label key={key} className="field-label">{key.toUpperCase()}<input key={board[key]} defaultValue={board[key]} type="number" min="8" max={key==='width'?site.spec.gridWidth:site.spec.gridHeight} onBlur={event => {resize(key,event.target.value);event.target.value = String(board[key]);}} onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }}/></label>)}</div>
          <div className="compact muted">{site.spec.location} · choose your expansion</div>
          <div className="inline-form">{site.spec.expansions.map(([w,h])=><button className={'button small '+(board.width===w&&board.height===h?'tool-active':'outline')} key={w} onClick={()=>setSize(w,h)}>{w}×{h}</button>)}</div>
          <p className="compact muted">Site cap: {site.spec.gridWidth}×{site.spec.gridHeight} ({site.spec.kind === 'core' ? 'Core AIC' : 'Outpost'})</p>
          {site.exceedsGrid && <p className="compact notice">Layout exceeds the {site.spec.gridWidth} × {site.spec.gridHeight} site grid.</p>}
          {site.utilities.filter(utility => !utility.availableInZone).map(utility =>
            <p className="compact notice" key={utility.item}>Bring in {rate(utility.rate)}/min {itemName(utility.item)} from another site.</p>)}
          {palette.panel}
          <button className="button primary full" onClick={() => setTool('place')}><Plus size={16}/> Place {chosen.name}</button></div>
        </section>
        {piece && ids.size===1 && <section className="panel"><PanelTitle icon={<FacilityArt id={piece.facility}/>}>{facilityName(piece.facility)}</PanelTitle>
          <div className="settings-inner">
            <p className="muted compact">Tile {piece.x+1}, {piece.y+1} · {piece.rotation*90}° · {facilityById.get(piece.facility)?.power} power</p>
            <select aria-label="Facility recipe" value={piece.recipe ?? ''} onChange={event => {
              const routes = removeLinks(piece.id);
              commit({ ...board, routes, pieces: board.pieces.map(entry => entry.id === piece.id
                ? { ...entry, recipe: event.target.value || undefined, cyclesPerMinute: undefined } : entry) });
              if (routes.length !== board.routes.length) notify('Formula changed. Reconnect the affected routes.');
            }}>
              <option value="">No assigned formula</option>{recipes.filter(recipe => recipe.machine === piece.facility && !isArrayRecord(recipe)).map(recipe => <option key={recipe.id} value={recipe.id}>{recipe.outputs.map(([id])=>itemName(id)).join(' + ')} · {recipe.inputs.map(([id])=>itemName(id)).join(' + ')}</option>)}</select>
            {piece.recipe && <p className="compact">{piece.cyclesPerMinute === undefined ? 'Full-speed estimate' : 'Planned rate'} · {rate(piece.cyclesPerMinute ?? 60 / recipeById.get(piece.recipe)!.seconds)} cycles/min</p>}
            <div className="tools embedded"><button className="button outline small" onClick={() => setTool('move')}><Move size={14}/> Move</button>
              <button className="button outline small" onClick={rotatePiece}><RotateCw size={14}/> Rotate</button>
              <button className="button outline small" aria-label="Delete selected facility" onClick={() => {commit({ ...board, routes: removeLinks(piece.id), pieces: board.pieces.filter(p => p.id !== piece.id) });setSelected('');}}><Trash2 size={14}/></button></div>
          </div>
        </section>}
        {activeRoute && <section className="panel"><PanelTitle icon={<Cable size={17}/>}>{activeRoute.pipe ? 'Pipe route' : 'Belt route'}</PanelTitle>
          <div className="settings-inner">
            <p className="compact">{activeRoute.from.piece}:{activeRoute.from.port} → {activeRoute.to.piece}:{activeRoute.to.port} · {activeRoute.cells.length} tiles</p>
            {activeRoute.material && <p className="muted compact">{itemName(activeRoute.material)} · {activeRoute.perMinute ? rate(activeRoute.perMinute) + ' / min' : 'manual link'}</p>}
            <button className="button outline small" onClick={() => { commit({ ...board, routes: board.routes.filter((_, idx) => idx !== selectedRoute) }); setSelectedRoute(null); }}><Trash2 size={14}/> Remove route</button>
          </div>
        </section>}
        {(board.pieces.length > 0 || summary.missingFacilities.length > 0) && <details className="panel power-tools" open={summary.unroutedInternal.length > 0 || summary.missingFacilities.length > 0}>
          <summary className="panel-title"><span><Cable size={17}/>Routing status</span><small className="mono">{summary.routedCount} links</small></summary>
          <div className="settings-inner">
            {bridges.length > 0 && <div className="routing-bridges">
              {beltBridges > 0 && <span>{beltBridges} Belt {beltBridges === 1 ? 'Bridge' : 'Bridges'}</span>}
              {pipeBridges > 0 && <span className="pipe">{pipeBridges} Pipe {pipeBridges === 1 ? 'Bridge' : 'Bridges'}</span>}
            </div>}
            {summary.missingFacilities.map(({recipe, count}) => <p key={recipe.id} className="danger compact">Still to place for original plan · {count} × {facilityName(recipe.machine)} for {recipe.outputs.map(([id])=>itemName(id)).join(' + ')}</p>)}
            {summary.unroutedInternal.length > 0 ? <>
              <p className="danger compact">Unrouted internal links:</p>
              <ul className="source-list">{summary.unroutedInternal.map(([id, n])=><li key={id} className="material-cell"><MaterialArt id={id}/><span>{itemName(id)} · {rate(n)}/min</span></li>)}</ul>
              <button className="button outline small" onClick={runAutoRoute}><Wand2 size={14}/> Auto-route remaining</button>
            </> : <p className="compact muted">{board.pieces.some(entry => entry.recipe) ? 'All modeled internal flow between assigned facilities is routed.' : 'Assign a facility formula to calculate material flow.'}</p>}
            {summary.externalInputs.length > 0 && <p className="muted compact">Depot feed: {summary.externalInputs.map(([id, n]) => `${rate(n)} ${itemName(id)}/min`).join(' · ')}</p>}
            {summary.finalOutputs.length > 0 && <p className="muted compact">Depot output: {summary.finalOutputs.map(([id, n]) => `${rate(n)} ${itemName(id)}/min`).join(' · ')}</p>}
            {site.utilities.length > 0 && <div className="routing-utilities">
              <h3>On-site utilities</h3>
              <ul>{site.utilities.map(utility => <li key={utility.item}>
                <span>{utility.count}× {facilityName(utility.machine)} · {rate(utility.rate)}/min {itemName(utility.item)}</span>
                <small className={utility.availableInZone ? '' : 'warn'}>{utility.availableInZone
                  ? 'Available on-site' : `Not native at ${site.spec.name} — pipe or bottle in`}</small>
              </li>)}</ul>
            </div>}
            {summary.openPorts.length > 0 && <details><summary>Connections by facility ({summary.openPorts.length})</summary>
              <ul className="source-list">{summary.openPorts.map(({piece: entry, inputs, outputs}) => <li key={entry.id}>
                <button className="button outline small" onClick={() => {
                  setSelected(entry.id); setSelectedRoute(null); setTool('inspect'); setSource(undefined);
                }}>{facilityName(entry.facility)} · {entry.x + 1},{entry.y + 1}</button>
                {inputs.map(flow => <div key={'in-' + flow.id} className="compact">Supply {rate(flow.remaining)}/min {itemName(flow.id)}</div>)}
                {outputs.map(flow => <div key={'out-' + flow.id} className="compact">Route or collect {rate(flow.remaining)}/min {itemName(flow.id)}</div>)}
              </li>)}</ul></details>}
          </div>
        </details>}
        <section className="panel"><PanelTitle icon={<Save size={17}/>}>Save a blueprint</PanelTitle>
          <div className="settings-inner"><input aria-label="Blueprint name" value={name} onChange={event => setName(event.target.value)} maxLength={80}/>
            <button className="button outline full" onClick={() => save(name.trim())} disabled={!name.trim() || !board.pieces.length}><Save size={15}/> Save to library</button>
            <p className="muted compact">The build sheet lists tiles, rotations and routes. Use the game’s Share Blueprint after building to publish its in-game code.</p>
          </div>
        </section>
        {board.pieces.length>0 && <details className="panel power-tools">
          <summary className="panel-title"><span><Factory size={17}/>Construction bill</span></summary>
          <div className="settings-inner">
            <p className="compact">{board.pieces.length} facilities · {bill.belts} belt tiles · {bill.pipes} pipe tiles</p>
            <ul className="source-list">{bill.materials.map(([id,count])=><li key={id} className="material-cell"><MaterialArt id={id}/><span>{count} × {itemName(id)} · missing {Math.max(0,count-(owned[id]??0))}</span></li>)}</ul>
            {bill.unknown.length>0&&<p className="muted compact">Check construction source for {bill.unknown.map(([id,count])=>count+' × '+facilityName(id)).join(', ')}.</p>}
            <button className="button outline" disabled={!bill.materials.some(([id,n])=>n>(owned[id]??0))} onClick={()=>planMaterials(bill.materials.map(([id,n]):Flow=>[id,n-(owned[id]??0)]).filter(([,n])=>n>0),1,board.region)}>Plan a one-hour materials batch <ArrowUpRight size={14}/></button>
          </div>
        </details>}
      </div>
    </div>
  </div>;
}
