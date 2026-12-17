import {useEffect,useRef} from 'react';
import type {WorkspaceBackup} from './base';
import {mergeSites,type SiteBackup} from './siteBackup';
import './restore.css';

export type Preview={name:string;backup:WorkspaceBackup;current:SiteBackup;layouts:number;lines:number};

export function RestorePreview({preview,close,apply,exportCurrent}:{preview:Preview;close:()=>void;apply:(merge:boolean)=>void;exportCurrent:()=>void}){
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    const el=dialog.current!;
    el.showModal();
    return ()=>el.close();
  },[]);
  const {name,backup,current,layouts,lines}=preview;
  const sites=backup.sites;
  const merged=sites&&mergeSites(current,sites);
  const added=merged?merged.builds.length-current.builds.length:0;
  const checked=merged?merged.placed.length-current.placed.length:0;
  const lost=merged&&sites?merged.builds.length-sites.builds.length:0;
  const unchecked=merged&&sites?merged.placed.length-sites.placed.length:0;
  const date=new Date(backup.exportedAt);
  return <dialog ref={dialog} className="restore-preview" aria-labelledby="restore-title" onCancel={close}>
    <div className="eyebrow">PLAYER PROFILE / BACKUP</div>
    <h2 id="restore-title">Review workspace backup</h2>
    <p>{name} · {isNaN(date.getTime())?'Date unknown':date.toLocaleString()}</p>
    <table><thead><tr><th>Workspace</th><th>Current</th><th>After restore</th></tr></thead>
      <tbody>{[
        ['Library layouts',layouts,backup.saved.length],['Production lines',lines,backup.savedLines.length],
        ['Saved builds',current.builds.length,sites?.builds.length],['Placed pieces',current.placed.length,sites?.placed.length],
        ['Game server',current.server,sites?.server]
      ].map(([label,before,after])=><tr key={label}><th>{label}</th><td>{before}</td><td>{after??'Keep current'}</td></tr>)}</tbody>
    </table>
    {sites?<details><summary>Builds in this backup · {sites.builds.length}</summary>
      {sites.builds.map((p,i)=><p key={i}>{p.name} · {p.server} · {p.date??'Archive'}</p>)}</details>:
      <p>Legacy backup. My builds, placement checks and your server selection will stay intact.</p>}
    <p><strong>Restore workspace</strong> replaces your profile, library, production lines and saved settings{sites?', including the builds and checks shown above':''}.</p>
    {(lost>0||unchecked>0)&&<p className="restore-loss">Full restore removes {lost} saved {lost===1?'build':'builds'} and clears {unchecked} placement {unchecked===1?'check':'checks'} missing from this backup.</p>}
    {sites&&<p><strong>Merge builds only</strong> adds {added} saved {added===1?'build':'builds'} and {checked} placement {checked===1?'check':'checks'}. Your current builds, server and planner stay intact.</p>}
    <button className="button outline small" onClick={exportCurrent}>Export current workspace</button>
    <div className="card-actions">
      <button className="button outline small" autoFocus onClick={close}>Cancel</button>
      {sites&&<button className="button outline small" disabled={!added&&!checked} onClick={()=>apply(true)}>Merge builds only</button>}
      <button className="button primary small" onClick={()=>apply(false)}>Restore workspace</button>
    </div>
  </dialog>;
}
