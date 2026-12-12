import { useState } from 'react';
import type { ProfileSummary } from '@shull/shared-types';
import { api, isTauri, pickFolder, type SyncInfo, type SyncMove } from '../api';
import { AsyncButton } from '../components/AsyncButton';
import { ArrowRight, Link, RefreshCw } from '../lib/icons';

/* Documents moved or renamed on the other PC. Nothing moves until Matt chooses: Move here too
   (each one checked, never overwriting, with Undo), or Keep them here (the other PC is offered this
   PC's place instead). */
function OtherPcMoves({ id, moves, notify, done }: { id: string; moves: SyncMove[]; notify: (m: string, undo?: () => void) => void; done: () => void }) {
  const both = moves.filter((m) => m.both).length;
  const course = (p: string) => p.split('/').slice(1).join('/') || p;
  return <div className="notice" data-testid="sync-moves"><div>
    <strong>{moves.length} document{moves.length === 1 ? ' was' : 's were'} moved or renamed on your other PC</strong>
    <ul className="rn-list" aria-label="Moves from the other PC">
      {moves.slice(0, 8).map((m) => <li key={m.fileId} className="rn-rename" data-testid="sync-move">
        <span className="mono rn-from">{course(m.from)}</span><ArrowRight size={14} aria-hidden /><span className="mono rn-to">{course(m.to)}</span>
        {m.both && <span className="rn-status" title="Both PCs moved this document since they last matched.">Moved on both</span>}
      </li>)}
    </ul>
    {moves.length > 8 && <p className="route-note">And {moves.length - 8} more.</p>}
    <p className="route-note">Move here too puts each one in the same place on this PC. Nothing is overwritten, and version history stays with each document.{both > 0 && ` ${both} ${both === 1 ? 'was' : 'were'} moved on both PCs: pick which place to keep.`}</p>
    <div className="pactions">
      <AsyncButton className="btn primary" onRun={async () => {
        const res = await api.syncFollow(id, moves);
        done();
        const undo = res.undo.length ? () => {
          api.syncFollow(id, res.undo).then((back) => { done(); notify(back.failed.length ? `Undo stopped · ${back.failed[0]}` : 'Moves undone'); }).catch((e) => notify(String(e)));
        } : undefined;
        notify(`Moved ${res.moved} document${res.moved === 1 ? '' : 's'}${res.failed.length ? ` · Not moved: ${res.failed[0]}` : ''}`, undo);
      }}>Move here too</AsyncButton>
      <AsyncButton onRun={async () => {
        const n = await api.syncKeep(id, moves);
        done();
        notify(`Kept ${n} document${n === 1 ? '' : 's'} here. Your other PC will offer this place.`);
      }}>Keep them here</AsyncButton>
    </div>
  </div></div>;
}

export function LinkedLibrary({active,sync,onSync,notify}:{active: ProfileSummary; sync: SyncInfo | null; onSync:(s:SyncInfo)=>void; notify:(m: string, undo?: () => void)=>void}) {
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
      {r && (r.moves?.length ?? 0) > 0 && <OtherPcMoves id={active.id} moves={r.moves!} notify={notify} done={() => { api.syncStatus().then(onSync).catch(() => {}); }}/>}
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
