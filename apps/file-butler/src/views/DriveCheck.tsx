/* The PC and Drive check. Compares the course folders in the library on this PC with SHULL Science in
   Google Drive (through the Drive for Desktop folder) and lists what's only on one side, grouped by
   course and unit. The check only reads. A copy across happens only when Matt presses Copy; it never
   replaces a file already there, and nothing is deleted or moved on either side. */
import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { DriveCheck as Report, DriveCheckGroup, DriveCheckItem, DriveCheckStatus, DriveCopyRequest } from '@shull/shared-types';
import { api } from '../api';
import { AsyncButton } from '../components/AsyncButton';
import { ConfirmDialog } from '../components/Dialogs';
import { FileIcon } from '../components/FileIcon';
import { invalidate } from '../lib/cache';
import { bytes, when, whenIso } from '../lib/format';
import { CircleAlert, CircleCheck, Cloud, CloudUpload, Download, ExternalLink, FolderOpen, RefreshCw } from '../lib/icons';
import { kind } from '../lib/kind';
import { soft } from '../lib/motion';

type Filter = 'all' | DriveCheckStatus;
const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'pc-only', label: 'Only on this PC' },
  { id: 'drive-only', label: 'Only in SHULL Science' },
  { id: 'differs', label: 'Different versions' },
  { id: 'elsewhere', label: 'In another folder' },
  { id: 'google', label: 'Google files' },
];

const copyable = (i: DriveCheckItem) => (i.status === 'pc-only' || i.status === 'drive-only') && !!i.copyTo;
const request = (i: DriveCheckItem): DriveCopyRequest => i.status === 'pc-only'
  ? { direction: 'to-drive', from: i.pcPath!, to: i.copyTo! }
  : { direction: 'to-pc', from: i.drivePath!, to: i.copyTo! };
const keyOf = (i: DriveCheckItem) => `${i.status}|${i.pcPath ?? ''}|${i.drivePath ?? ''}`;

function describe(i: DriveCheckItem): string {
  switch (i.status) {
    case 'pc-only': return `Only on this PC · ${i.pcPath}`;
    case 'drive-only': return `Only in SHULL Science · ${i.drivePath}${i.onlineOnly ? ' · online only, so copying downloads it first' : ''}`;
    case 'differs': return `Different on each side · this PC ${bytes(i.pcSize ?? 0)}, ${when(i.pcModified)} · SHULL Science ${bytes(i.driveSize ?? 0)}, ${when(i.driveModified)}`;
    case 'elsewhere': return `This PC: ${i.pcPath} · SHULL Science: ${i.drivePath}`;
    case 'google': return `A Google file: it lives only in Drive · ${i.drivePath}`;
  }
}

function Row({ i, onCopy, notify }: { i: DriveCheckItem; onCopy: (items: DriveCheckItem[]) => Promise<void>; notify: (m: string) => void }) {
  return (
    <motion.li layout transition={soft} exit={{ opacity: 0, height: 0 }} className="dup-row dc-row" data-status={i.status}>
      <FileIcon kind={kind(i.name)} size={30} />
      <span className="dup-main"><b className="lbl">{i.name}</b><span className="muted" title={describe(i)}>{describe(i)}</span></span>
      <span className="dc-actions">
        {i.pcPath && i.status !== 'pc-only' && (
          <button type="button" className="btn press" aria-label={`Open ${i.name} on this PC`} onClick={() => api.open(i.pcPath!).catch((e) => notify(String(e)))}><ExternalLink size={15} /> Open</button>
        )}
        {i.drivePath && i.status !== 'drive-only' && (
          <button type="button" className="btn press" aria-label={`Show ${i.name} in SHULL Science`} onClick={() => api.driveCheckReveal(i.drivePath!).catch((e) => notify(String(e)))}><FolderOpen size={15} /> Show in Drive</button>
        )}
        {i.status === 'pc-only' && i.copyTo && (
          <AsyncButton className="btn primary" aria-label={`Copy ${i.name} to SHULL Science`} title={`Copies to SHULL Science/${i.copyTo}`} onRun={() => onCopy([i])}>
            <CloudUpload size={15} /> Copy to SHULL Science
          </AsyncButton>
        )}
        {i.status === 'drive-only' && i.copyTo && (
          <AsyncButton className="btn primary" aria-label={`Copy ${i.name} to this PC`} title={`Copies to ${i.copyTo} on this PC`} onRun={() => onCopy([i])}>
            <Download size={15} /> Copy to this PC
          </AsyncButton>
        )}
      </span>
    </motion.li>
  );
}

function Group({ g, filter, onCopy, notify }: { g: DriveCheckGroup; filter: Filter; onCopy: (items: DriveCheckItem[]) => Promise<void>; notify: (m: string) => void }) {
  const [confirm, setConfirm] = useState(false);
  const shown = g.items.filter((i) => filter === 'all' || i.status === filter);
  if (!shown.length) return null;
  const many = shown.filter(copyable);
  const title = `${g.course} · ${g.label}`;
  return (
    <section className="dc-group" aria-label={title}>
      <div className="dup-section">
        <h2 className="section">{title}</h2>
        {many.length > 1 && <button type="button" className="btn press" onClick={() => setConfirm(true)}>Copy all {many.length}…</button>}
      </div>
      <ul className="dup-list">
        <AnimatePresence initial={false}>
          {shown.map((i) => <Row key={keyOf(i)} i={i} onCopy={onCopy} notify={notify} />)}
        </AnimatePresence>
      </ul>
      {confirm && (
        <ConfirmDialog title={`Copy ${many.length} documents across?`} confirm={`Copy ${many.length}`} onClose={() => setConfirm(false)} onConfirm={() => onCopy(many)}
          body={<>
            {many.filter((i) => i.status === 'pc-only').length > 0 && <p>{many.filter((i) => i.status === 'pc-only').length} go from this PC into SHULL Science.</p>}
            {many.filter((i) => i.status === 'drive-only').length > 0 && <p>{many.filter((i) => i.status === 'drive-only').length} come from SHULL Science onto this PC.</p>}
            <p>Each goes into the matching folder on the other side. Nothing already there is replaced, and nothing is deleted or moved.</p>
          </>} />
      )}
    </section>
  );
}

function Stat({ n, label, on, onClick }: { n: number; label: string; on: boolean; onClick: () => void }) {
  return (
    <button type="button" className={`bstat dc-stat press${on ? ' on' : ''}`} aria-pressed={on} onClick={onClick}>
      <motion.b key={n} initial={{ y: 6, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={soft}>{n.toLocaleString()}</motion.b>
      <span>{label}</span>
    </button>
  );
}

export function DriveCheck({ notify }: { notify: (m: string) => void }) {
  const [r, setR] = useState<Report | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const load = async () => {
    try { setErr(null); setR(await api.driveCheck()); } catch (e) { setErr(String(e)); }
  };
  useEffect(() => { load(); }, []);

  const onCopy = async (items: DriveCheckItem[]) => {
    const out = await api.driveCheckCopy(items.map(request));
    const ok = new Set(out.filter((o) => o.ok).map((o) => `${o.from}|${o.to}`));
    const done = items.filter((i) => { const q = request(i); return ok.has(`${q.from}|${q.to}`); });
    if (done.some((i) => i.status === 'drive-only')) invalidate();
    const gone = new Set(done.map(keyOf));
    setR((x) => x && { ...x, groups: x.groups.map((g) => ({ ...g, items: g.items.filter((i) => !gone.has(keyOf(i))) })).filter((g) => g.items.length) });
    const bad = out.filter((o) => !o.ok);
    if (items.length === 1) {
      if (bad.length) throw new Error(bad[0].message); // shown as a toast by the button
      notify(out[0].message);
    } else notify(`${done.length} of ${items.length} copied${bad.length ? `. Not copied: ${bad[0].message}` : ''}`);
  };

  if (err) return (
    <div>
      <h1 className="page-title">PC and Drive check</h1>
      <div className="notice" role="alert"><CircleAlert size={16} aria-hidden /><span>{err}</span></div>
    </div>
  );
  if (!r) return <div className="route-note" role="status">Comparing your library with SHULL Science… A big Drive folder takes a minute to list. Nothing is opened or downloaded.</div>;

  const all = r.groups.flatMap((g) => g.items);
  const n = (s: DriveCheckStatus) => all.filter((i) => i.status === s).length;
  const toggle = (f: Filter) => setFilter((x) => (x === f ? 'all' : f));
  return (
    <div>
      <h1 className="page-title">PC and Drive check</h1>
      <p className="page-sub">Compares the course folders in your library with SHULL Science in Google Drive. Nothing is copied unless you press Copy, a copy never replaces a file that's already there, and nothing is deleted or moved.</p>

      <section className="card bk-head">
        <div className={`bk-icon${!r.problem && all.length === 0 ? ' ok' : r.problem ? ' warn' : ''}`}><Cloud size={26} weight="duotone" /></div>
        <div className="bk-where">
          <b>SHULL Science</b>
          <span className="mono">{r.shullScience ?? 'Not found on this computer'}</span>
          <span className="route-note">{r.problem ? 'Not compared.' : `${r.pcFiles.toLocaleString()} on this PC, ${r.driveFiles.toLocaleString()} in SHULL Science, ${r.same.toLocaleString()} match. Checked ${whenIso(r.checkedAt)}.`}</span>
        </div>
        <div className="bk-actions">
          <AsyncButton className="btn" onRun={load}><RefreshCw size={16} /> Check again</AsyncButton>
        </div>
      </section>

      {r.problem && <div className="notice" role="alert" style={{ marginTop: 12 }}><CircleAlert size={16} aria-hidden /><span>{r.problem}</span></div>}
      {r.truncated && <div className="notice" role="status" style={{ marginTop: 12 }}><CircleAlert size={16} aria-hidden /><span>There are more than 50,000 files on one side, so the check stopped early and this list is incomplete.</span></div>}

      {!r.problem && (
        <>
          <div className="bstats dc-stats" role="group" aria-label="Show only">
            <Stat n={n('pc-only')} label="Only on this PC" on={filter === 'pc-only'} onClick={() => toggle('pc-only')} />
            <Stat n={n('drive-only')} label="Only in SHULL Science" on={filter === 'drive-only'} onClick={() => toggle('drive-only')} />
            <Stat n={n('differs')} label="Different versions" on={filter === 'differs'} onClick={() => toggle('differs')} />
            <Stat n={n('elsewhere')} label="In another folder" on={filter === 'elsewhere'} onClick={() => toggle('elsewhere')} />
          </div>
          {n('google') > 0 && (
            <p className="route-note">{n('google')} Google Doc{n('google') === 1 ? '' : 's'}, Sheet{n('google') === 1 ? '' : 's'} or Slides {n('google') === 1 ? 'file lives' : 'files live'} only in Drive. <button type="button" className="linkish" onClick={() => toggle('google')}>{filter === 'google' ? 'Show all' : 'Show them'}</button></p>
          )}
          {filter !== 'all' && <p className="route-note">Showing {FILTERS.find((f) => f.id === filter)!.label.toLowerCase()}. <button type="button" className="linkish" onClick={() => setFilter('all')}>Show all</button></p>}

          {all.length === 0 ? (
            <div className="empty card"><CircleCheck size={34} weight="duotone" /><div style={{ color: 'var(--text)', fontWeight: 650 }}>Everything matches</div>
              <div>Every document in your course folders is on this PC and in SHULL Science.</div></div>
          ) : r.groups.map((g) => <Group key={`${g.course}|${g.unit ?? ''}`} g={g} filter={filter} onCopy={onCopy} notify={notify} />)}
        </>
      )}
    </div>
  );
}
