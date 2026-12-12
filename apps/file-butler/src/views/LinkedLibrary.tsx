import { useState } from 'react';
import type { ProfileSummary } from '@shull/shared-types';
import { api, isTauri, pickFolder, type SyncInfo } from '../api';
import { AsyncButton } from '../components/AsyncButton';
import { Link, RefreshCw } from '../lib/icons';

export function LinkedLibrary({active,sync,onSync}:{active: ProfileSummary; sync: SyncInfo | null; onSync:(s:SyncInfo)=>void}) {
  const [choice,setChoice]=useState<{path:string; create:boolean} | null>(null);
  const [requested,setRequested]=useState<string>();
  const select = async (create:boolean) => {
    const path = isTauri ? await pickFolder() : window.prompt('Drive for Desktop folder');
    if (path) setChoice({path,create});
  };
  const r=sync?.report;
  return <section className="card" aria-label="Home and school">
    <div className="settings-heading">
      <h2 className="section"><Link size={22}/>Home and school</h2>
      <span className="library-tag">{active.name}</span>
    </div>
    {!sync ? <p>Checking connection…</p> : sync.folder ? <>
      <div className="mono">{sync.folder}</div>
      <p role="status">{!r || requested === r.checked ? 'Checking linked folder…' : 'Last folder check · ' + new Date(r.checked).toLocaleString()}</p>
      {r && <p className="route-note">{r.received} received · {r.sent} sent. Drive for Desktop handles cloud uploads.</p>}
      {r && r.issues.length>0 && <div className="notice"><div><strong>{r.issues.length} need attention</strong>
        {r.issues.slice(0,5).map((msg,i)=><div key={i}>{msg}</div>)}</div></div>}
      <div className="pactions">
        <AsyncButton onRun={async()=>{await api.syncNow(active.id); setRequested(r?.checked);}}><RefreshCw size={16}/> Sync now</AsyncButton>
        <AsyncButton onRun={async()=>{onSync(await api.syncConnect(active.id,null,false));setChoice(null);}}>Disconnect this PC</AsyncButton>
      </div>
    </> : choice ? <>
      <p>{choice.create ? 'Create a link in this empty folder' : 'Connect this PC to the existing library'} and sync all tracked files in <strong>{active.name}</strong> both ways?</p>
      <p className="mono">{choice.path}</p>
      <p className="route-note">Use only your own private Drive folder. Anyone with access can read these documents or add files to your library. Disconnecting leaves both copies in place.</p>
      <div className="pactions">
        <AsyncButton className="btn primary" onRun={async()=>{onSync(await api.syncConnect(active.id,choice.path,choice.create));setChoice(null);}}>Start syncing</AsyncButton>
        <button className="btn" onClick={()=>setChoice(null)}>Cancel</button>
      </div>
    </> : <>
      <p className="route-note">On your first PC, choose an empty folder in My Drive. On your second PC, connect to that same folder through Drive for Desktop.</p>
      <div className="pactions"><button className="btn primary" onClick={()=>select(true)}>Set up first PC</button>
        <button className="btn" onClick={()=>select(false)}>Connect to existing library</button></div>
    </>}
  </section>;
}
