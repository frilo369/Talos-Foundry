import {Inventory} from './Inventory';
import { useRef, useState } from 'react';
import { ArrowDownToLine, CircuitBoard, FileUp, Lock, RotateCcw, Search, SlidersHorizontal } from 'lucide-react';
import { facilityName, itemName, type Region } from './catalog';
import { facilityGates, layers, removeResearch, removeResearchSet, researchSet, techs, techName, type Profile } from './systems';
import { PanelTitle } from './Planner';

const techUnlocks = (() => {
  const map = new Map<string, string[]>();
  for (const [facId, gates] of Object.entries(facilityGates)) {
    for (const techId of gates) {
      const list = map.get(techId) ?? [];
      list.push(facilityName(facId));
      map.set(techId, list);
    }
  }
  return map;
})();

export function Progression({ profile, update, exportBackup, importBackup }: {
  profile: Profile; update: (value: Profile) => void;
  exportBackup: () => void; importBackup: (file: File) => Promise<void>;
}) {
  const [region,setRegion] = useState<Region>('Valley IV');
  const [query,setQuery] = useState('');
  const [importing,setImporting] = useState(false);
  const backupInput = useRef<HTMLInputElement>(null);
  const unlocked = researchSet(profile);
  const allRegionTechs = techs.filter(tech => tech.region === region);
  const nodes = allRegionTechs.filter(tech => (tech.name+' '+tech.category+' '+(techUnlocks.get(tech.id)??[]).join(' ')).toLowerCase().includes(query.toLowerCase().trim()));
  const regionLayers = layers.filter(layer=>layer.region===region).sort((a,b)=>a.order-b.order);
  const hasLimits = profile.power !== null || profile.tiles !== null || profile.cappedInputs;

  return <>
    <div className="page-intro"><div><div className="eyebrow"><Lock size={14}/> ACCOUNT PROGRESSION</div><h1>Player Profile</h1>
      <p>Use the research and resources available on your save when solving a factory.</p></div></div>
    <div className="planner-grid profile-grid">
      <section className="panel">
        <PanelTitle icon={<CircuitBoard size={17}/>} extra={<small className="mono muted">{unlocked.size} / {techs.length} unlocked</small>}>AIC research</PanelTitle>
        <div className="desk-controls"><div className="segmented">{(['Valley IV','Wuling'] as const).map(value=><button key={value} className={value===region?'active':''} onClick={()=>setRegion(value)}>{value}</button>)}</div>
          <div className="search"><Search size={16}/><input aria-label="Search research" placeholder="Search research or facility" value={query} onChange={event=>setQuery(event.target.value)}/></div>
          {profile.tracked && <div className="tools embedded">
            <button type="button" className="button outline small" onClick={()=>update({ ...profile, researched: [...new Set([...profile.researched, ...allRegionTechs.map(t=>t.id)])] })}>Unlock all {region}</button>
            <button type="button" className="button outline small" onClick={()=>{
              update({ ...profile, researched: removeResearchSet(profile, allRegionTechs.map(t=>t.id)) });
            }}>Clear {region}</button>
          </div>}
        </div>
        {!profile.tracked && <div className="notice"><Lock size={15}/> Sandbox assumes all research is available. Enable tracked research to match your save.</div>}
        {regionLayers.map(layer=>{
          const visible = nodes.filter(node=>node.layer===layer.id);
          if (!visible.length) return null;
          const checked = layer.techs.filter(id=>unlocked.has(id)).length;
          return <section key={layer.id} className="research-layer"><div className="research-heading"><h2>{layer.name}</h2><span>{checked} / {layer.techs.length} researched</span>
            {profile.tracked && <div className="tools embedded">
              <button className="button outline small" onClick={()=>update({ ...profile, researched: [...new Set([...profile.researched,...layer.techs])] })}>Mark full tier</button>
              <button className="button outline small" onClick={()=>{
                update({ ...profile, researched: removeResearchSet(profile, layer.techs) });
              }}>Clear tier</button>
            </div>}</div>
            {layer.cost.length > 0 && <p className="muted compact">Tier cost {layer.cost.map(([id,count])=>count+' '+itemName(String(id))).join(' · ')}</p>}
            <div className="research-list">{visible.map(node=>{
              const unlocks = techUnlocks.get(node.id);
              return <label key={node.id} className="research-node">
                <input type="checkbox" checked={unlocked.has(node.id)} disabled={!profile.tracked || node.default} onChange={event=>
                  update({ ...profile, researched: event.target.checked ? [...new Set([...profile.researched,node.id])] : removeResearch(profile,node.id) })}/>
                <div><strong>{node.name}</strong><small>{node.category}{node.points > 0 ? ' · '+node.points+' AIC Index' : ''}</small>
                  {unlocks && <small>Unlocks {unlocks.join(', ')}</small>}
                  {!!node.needs.length&&<small>Requires {node.needs.map(techName).join(', ')}</small>}
                  {node.conditions.map(cond=><small key={cond}>{cond}</small>)}
                </div></label>;
            })}</div></section>;
        })}
        {!nodes.length&&<div className="empty">No matching research.</div>}
      </section>
      <section className="panel settings"><PanelTitle icon={<SlidersHorizontal size={17}/>}>Planning limits</PanelTitle>
        <div className="settings-inner">
          <p className="compact muted">{profile.tracked ? `Tracked research: ${unlocked.size} / ${techs.length} nodes active` : 'Sandbox mode: all research available'}</p>
          <label className="check"><input type="checkbox" checked={profile.tracked} onChange={event=>update({...profile,tracked:event.target.checked})}/> Use tracked research</label>
          <p className="muted compact">Mark technologies you have unlocked. Prerequisites are included automatically. Check mission and regional conditions in the game before researching.</p>
          <label className="field-label">AVAILABLE POWER<input aria-label="Available power" type="number" min="0" value={profile.power??''} placeholder="No cap" onChange={event=>update({...profile,power:readLimit(event.target.value)})}/></label>
          <label className="field-label">AVAILABLE FACILITY TILES<input aria-label="Available facility tiles" type="number" min="0" value={profile.tiles??''} placeholder="No cap" onChange={event=>update({...profile,tiles:readLimit(event.target.value)})}/></label>
          <p className="muted compact">Leave room for your depot, extraction and logistics. The tile cap is the combined footprint of the modeled facilities.</p>
          <label className="check"><input type="checkbox" checked={profile.cappedInputs} onChange={event=>update({...profile,cappedInputs:event.target.checked})}/> Use only measured external supply</label>
          <p className="muted compact">Add a rate for each available raw material in the Production Planner or from the Extraction desk.</p>
          {hasLimits && <button type="button" className="button outline small" onClick={()=>update({ ...profile, power: null, tiles: null, cappedInputs: false })}><RotateCcw size={14}/> Reset limits</button>}
          <Inventory/><section className="workspace-backup" aria-labelledby="workspace-backup-title">
            <h2 className="field-label" id="workspace-backup-title">Workspace backup</h2>
            <p className="compact muted">Includes My builds and placement progress on both servers. Preview a backup before restoring or merging builds.</p>
            <div className="card-actions">
              <button type="button" className="button outline small" onClick={exportBackup}><ArrowDownToLine size={14}/> Export workspace backup</button>
              <button type="button" className="button outline small" disabled={importing}
                onClick={()=>backupInput.current?.click()}><FileUp size={14}/> Import workspace backup</button>
            </div>
            <input type="file" ref={backupInput} accept=".json,application/json" hidden onChange={event=>{
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = '';
              if (!file) return;
              setImporting(true);
              void importBackup(file).finally(()=>setImporting(false));
            }}/>
          </section>
        </div>
      </section>
    </div>
  </>;
}
function readLimit(value: string) {
  return value === '' ? null : Math.max(0,Math.min(100000,Math.trunc(Number(value)||0)));
}
