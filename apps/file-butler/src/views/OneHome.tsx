/* SHULL Science: the one place teaching documents are kept (ADR-0029). It's the same folder in Google
   Drive on every PC, so there is nothing to keep matched. Once the library is that folder, this screen
   says whether Google Drive is open, whether every new document has reached Google and whether every
   unit has its folders. Before that, it lists what only this PC has and moves over once. Nothing on
   this PC is ever moved or deleted from here. */
import { useCallback, useEffect, useState } from 'react';
import type { DriveStatus, HomeMoved, MoveItem, MovePlan, ProfileSummary } from '@shull/shared-types';
import { api } from '../api';
import { AsyncButton } from '../components/AsyncButton';
import { FileIcon } from '../components/FileIcon';
import { invalidate } from '../lib/cache';
import { when } from '../lib/format';
import { Check, CircleAlert, Cloud, FolderPlus, Info, RefreshCw } from '../lib/icons';
import { kind } from '../lib/kind';

const s = (n: number) => (n === 1 ? '' : 's');
const nameOf = (p: string) => p.split('/').pop()!;

function Line({ state, title, children }: { state: 'ok' | 'bad' | 'info'; title: string; children?: React.ReactNode }) {
  return (
    <div className="storage-step" data-state={state}>
      <span className={`step-icon${state === 'ok' ? ' ok' : ''}`}>{state === 'ok' ? <Check size={17} /> : state === 'bad' ? <CircleAlert size={17} /> : <Info size={17} />}</span>
      <div><strong>{title}</strong>{children}</div>
    </div>
  );
}
const Names = ({ of }: { of: string[] }) => (
  <ul className="home-names">{of.slice(0, 6).map((p) => <li key={p}>{p}</li>)}{of.length > 6 && <li>and {of.length - 6} more</li>}</ul>
);

function Status({ profile, notify }: { profile: ProfileSummary; notify: (m: string) => void }) {
  const [st, setSt] = useState<DriveStatus | null>(null);
  const [err, setErr] = useState('');
  const load = useCallback(() => api.homeStatus().then((x) => { setSt(x); setErr(''); }).catch((e) => setErr(String(e))), []);
  useEffect(() => { load(); const t = window.setInterval(load, 15_000); return () => clearInterval(t); }, [load]);
  return (
    <section className="card connection" aria-label="SHULL Science">
      <div className="settings-heading">
        <div className="mono">{st?.folder ?? profile.rootPath}</div>
        <AsyncButton onRun={load}><RefreshCw size={16} /> Check again</AsyncButton>
      </div>
      {err && <div className="notice" role="alert"><CircleAlert size={16} aria-hidden /><span>{err}</span></div>}
      {!st ? !err && <p role="status" className="route-note">Checking Google Drive…</p> : <div role="status">
        {st.open
          ? <Line state="ok" title="Google Drive is open"><div className="route-note">{st.documents.toLocaleString()} document{s(st.documents)} here. Your other PC opens this same folder.</div></Line>
          : <Line state="bad" title="Google Drive isn't open on this PC"><div className="route-note">Open Google Drive. Anything you save until then is kept and goes in by itself.</div></Line>}
        {st.waiting.length > 0 && <Line state="bad" title={`${st.waiting.length} document${s(st.waiting.length)} waiting to be saved`}><Names of={st.waiting.map(nameOf)} /></Line>}
        {st.uploading.length > 0 && <Line state="info" title={`${st.uploading.length} new document${s(st.uploading.length)} still going up to Google`}><Names of={st.uploading.map(nameOf)} /></Line>}
        {st.open && st.uploading.length === 0 && st.uploaded > 0 && <Line state="ok" title="Every new document has reached Google"><div className="route-note">{st.uploaded} from the last two weeks.</div></Line>}
        {st.open && (st.missingFolders.length === 0
          ? <Line state="ok" title="Every unit and section has its folder" />
          : <Line state="info" title={`${st.missingFolders.length} unit or section folder${s(st.missingFolders.length)} not made yet`}>
              <Names of={st.missingFolders} />
              <div className="pactions"><AsyncButton className="btn primary" onRun={async () => {
                const made = await api.homeMakeFolders(); invalidate(); await load(); notify(`${made.length} folder${s(made.length)} made in SHULL Science`);
              }}><FolderPlus size={16} /> Make them</AsyncButton></div>
            </Line>)}
      </div>}
    </section>
  );
}

function Pick({ i, on, set }: { i: MoveItem; on: boolean; set: (on: boolean) => void }) {
  const note = i.kind === 'differs'
    ? `Two versions. This PC: ${when(i.pcModified)}. SHULL Science: ${when(i.driveModified)}.${i.why ? ` ${i.why}` : ' This PC’s is newer.'}`
    : i.why ?? `Goes in ${i.to.split('/').slice(1, -1).join(' › ') || i.course}`;
  return (
    <li>
      <label className={`dup-opt${on ? ' on' : ''}`} title={`${i.path} → SHULL Science/${i.to}`}>
        <input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} />
        <FileIcon kind={kind(i.name)} size={24} />
        <span className="dup-main"><b className="lbl">{i.name}</b><span className="muted">{note}</span></span>
      </label>
    </li>
  );
}

function Move({ onProfiles, onDone }: { onProfiles: () => Promise<unknown> | void; onDone: (m: HomeMoved) => void }) {
  const [plan, setPlan] = useState<MovePlan | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [err, setErr] = useState('');
  const [at, setAt] = useState<[number, number] | null>(null);
  const [failed, setFailed] = useState<HomeMoved['failed']>([]);
  const load = useCallback(async () => {
    try {
      const p = await api.homePlan();
      setPlan(p); setErr('');
      setPicked(new Set(p.items.filter((i) => i.suggested).map((i) => i.path)));
    } catch (e) { setErr(String(e)); }
  }, []);
  useEffect(() => { load(); }, [load]);
  if (err) return <div className="notice" role="alert"><CircleAlert size={16} aria-hidden /><span>{err}</span><AsyncButton onRun={load}>Try again</AsyncButton></div>;
  if (!plan) return <p role="status" className="route-note">Comparing this PC with SHULL Science. The first time takes a few minutes, because documents are compared by what’s in them. Nothing is changed.</p>;
  if (plan.problem) return <div className="notice" role="alert"><CircleAlert size={16} aria-hidden /><span>{plan.problem}</span><AsyncButton onRun={load}>Check again</AsyncButton></div>;

  const chosen = plan.items.filter((i) => picked.has(i.path));
  const left = plan.items.length - chosen.length;
  const groups = new Map<string, MoveItem[]>();
  for (const i of plan.items) {
    const key = [i.course, i.unit].filter(Boolean).join(' · ');
    groups.set(key, [...(groups.get(key) ?? []), i]);
  }
  const run = async () => {
    setFailed([]); setAt([0, chosen.length]);
    try {
      const m = await api.homeMove(chosen.map((i) => ({ path: i.path, to: i.to, over: i.over })), setAt);
      invalidate();
      if (!m.done) { setFailed(m.failed); await load(); return; }
      onDone(m);
      await onProfiles();
    } finally { setAt(null); }
  };
  return <>
    <section className="card connection" aria-label="Move to SHULL Science">
      <p>Right now your documents are in two places: <span className="mono">{plan.from}</span> on this PC, and SHULL Science. After this, there is only SHULL Science, and your other PC opens the same one.</p>
      <Line state="ok" title={`${plan.same} document${s(plan.same)} already the same in both`} />
      <Line state="ok" title={`${plan.onlyInDrive} more in SHULL Science`}><div className="route-note">You’ll see these in File Butler too.</div></Line>
      <Line state={plan.items.length ? 'info' : 'ok'} title={plan.items.length ? `${plan.items.length} only on this PC, or different` : 'Nothing is only on this PC'}>
        {plan.items.length > 0 && <div className="route-note">The ticked ones go into SHULL Science. Look through them below.</div>}
      </Line>
      <p className="route-note">Nothing on this PC is moved or deleted. The old folder stays where it is{left || plan.leftBehind ? `, with ${[left && `${left} you didn’t tick`, plan.leftBehind && `${plan.leftBehind} older import${s(plan.leftBehind)}`].filter(Boolean).join(' and ')} in it` : ''}. A version replaced in SHULL Science can be brought back in Google Drive for 30 days.</p>
      {failed.length > 0 && <div className="notice" role="alert"><CircleAlert size={16} aria-hidden /><span><strong>{failed.length} couldn’t be copied, so nothing was switched over yet.</strong> {failed[0].message}</span></div>}
      <div className="pactions">
        <AsyncButton className="btn primary" onRun={run}><Cloud size={16} /> {chosen.length ? `Copy ${chosen.length} and use SHULL Science` : 'Use SHULL Science'}</AsyncButton>
        {at && <span role="status" className="route-note">{at[0]} of {at[1]} copied</span>}
      </div>
    </section>
    {[...groups].map(([title, items]) => (
      <section key={title} className="home-group" aria-label={title}>
        <h2 className="section">{title}</h2>
        <ul className="home-list">{items.map((i) => <Pick key={i.path} i={i} on={picked.has(i.path)} set={(on) => setPicked((x) => { const n = new Set(x); if (on) n.add(i.path); else n.delete(i.path); return n; })} />)}</ul>
      </section>
    ))}
  </>;
}

export function OneHome({ profile, onProfiles, notify }: { profile: ProfileSummary; onProfiles: () => Promise<unknown> | void; notify: (m: string) => void }) {
  const [moved, setMoved] = useState<HomeMoved | null>(null);
  return (
    <div>
      <h1 className="page-title">SHULL Science</h1>
      <p className="page-sub">One place for every finished document, in Google Drive. Every PC opens the same folder.</p>
      {moved && <div className="notice" role="status" data-testid="home-moved"><Check size={16} aria-hidden /><span>
        <strong>Done. SHULL Science is your library now.</strong> {moved.copied > 0 && `${moved.copied} document${s(moved.copied)} copied in. `}The old folder is still at <span className="mono">{moved.oldFolder}</span> and isn’t used any more.
        {moved.removed.length > 0 && ` Taken off the list, because it was the same folder: ${moved.removed.join(', ')}.`} Do this once on your other PC too.</span></div>}
      {profile.inDrive ? <Status profile={profile} notify={notify} /> : <Move onProfiles={onProfiles} onDone={setMoved} />}
    </div>
  );
}
