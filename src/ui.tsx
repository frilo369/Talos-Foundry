import { useEffect, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { Copy, Droplet, Factory, Minus, Package, Square, X } from 'lucide-react';
import type { Item, ZoneSpec } from './catalog';
import itemArt from '../data/item-art.json';

const materialIcons: Record<string,string> = itemArt.items;
const facilityIcons: Record<string,string> = itemArt.facilities;
const bundledIcon = (path?: string) => path ? '/game-icons/' + path : undefined;

export const materialIcon = (id: string) => bundledIcon(materialIcons[id]);
export const facilityIcon = (id: string) => bundledIcon(facilityIcons[id]);

function ItemArt({ url, fallback }: { url?: string; fallback: React.ReactNode }) {
  const [failed,setFailed] = useState<string>();
  return <span className="material-art" aria-hidden="true">
    {url && failed!==url ? <img src={url} alt="" draggable={false} onError={()=>setFailed(url)}/> : fallback}
  </span>;
}

export function MaterialArt({ id, transport }: { id: string; transport?: Item['transport'] }) {
  return <ItemArt url={materialIcon(id)} fallback={transport==='pipe'?<Droplet/>:<Package/>}/>;
}

export function FacilityArt({ id }: { id: string }) {
  return <ItemArt url={facilityIcon(id)} fallback={<Factory/>}/>;
}

export function ZoneBadges({ area, compact = false }: { area: ZoneSpec; compact?: boolean }) {
  const kind = area.kind === 'outpost' ? 'Outpost' : compact ? 'Core' : 'Core AIC';
  const dry = area.region === 'Wuling' && area.waterAccess === 'none';
  const transport = area.region === 'Valley IV' ? 'Belts only'
    : dry ? (compact ? 'Dry (pipe/bottle water)' : 'Dry site (pipe/bottle water)') : 'Water assumed';

  return <div className="zone-badges">
    <span className="zone-badge">{kind} {area.gridWidth}×{area.gridHeight}</span>
    <span className={'zone-badge' + (dry ? ' warn' : '')}>{transport}</span>
    {area.gasVents && <span className="zone-badge">Gas feed assumed</span>}
    {area.acidPools && <span className="zone-badge">Acid assumed</span>}
    {area.catalyticEnv && <span className="zone-badge">ENV assumed</span>}
  </div>;
}

export function FoundryMark() {
  return <span className="foundry-mark" aria-hidden="true"><i/><b/></span>;
}

const isDesktop = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

export function TitleBar() {
  const [maximized,setMaximized] = useState(false);

  useEffect(()=>{
    if (!isDesktop) return;
    const instance = getCurrentWindow();
    const update = () => void instance.isMaximized().then(setMaximized).catch(()=>{});
    update();
    const listener = instance.onResized(update);
    return () => { void listener.then(unlisten=>unlisten()).catch(()=>{}); };
  },[]);

  function run(action: 'minimize' | 'toggleMaximize' | 'close') {
    if (!isDesktop) return;
    void getCurrentWindow()[action]().catch(error=>console.error('Window command failed',error));
  }

  return <div className="titlebar" data-tauri-drag-region>
    <div className="titlebar-label" data-tauri-drag-region>
      <FoundryMark/><span data-tauri-drag-region>Talos Foundry</span>
    </div>
    <div className="titlebar-controls" aria-label="Window controls">
      <button type="button" aria-label="Minimize window" title="Minimize" onClick={()=>run('minimize')}><Minus/></button>
      <button type="button" aria-label={maximized?'Restore window':'Maximize window'} title={maximized?'Restore':'Maximize'} onClick={()=>run('toggleMaximize')}>
        {maximized?<Copy/>:<Square/>}</button>
      <button type="button" className="window-close" aria-label="Close window" title="Close" onClick={()=>run('close')}><X/></button>
    </div>
  </div>;
}
