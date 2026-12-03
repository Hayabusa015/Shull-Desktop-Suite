/* The Duplicates view (Phase 3). Two kinds, both decided by exact content (SHA-256), never by name:
   copies File Butler set aside when they arrived (quarantine), and identical files sitting in more
   than one library folder. Every action is recoverable: put back, or the Recycle Bin.
   0.6.3: "Clean up all" decides every group at once by fixed rules (clean name, course folder,
   shortest path), shows the space it frees and the folders left empty, and lets any keeper change. */
import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { CleanupPlan, CleanupResult, CopyGroup, Duplicates } from '@shull/shared-types';
import { api, onCleanupProgress } from '../api';
import { AsyncButton } from '../components/AsyncButton';
import { FileIcon } from '../components/FileIcon';
import { invalidate } from '../lib/cache';
import { bytes, whenIso } from '../lib/format';
import { Broom, Check, Copy, FolderOpen, Trash2, Undo2 } from '../lib/icons';
import { kind } from '../lib/kind';
import { soft } from '../lib/motion';

function Group({ g, keep, setKeep, why, onDone, notify }: { g: CopyGroup; keep: string; setKeep: (p: string) => void; why?: string; onDone: () => void; notify: (m: string) => void }) {
  const name = g.paths[0].split('/').pop()!;
  return (
    <motion.li layout transition={soft} exit={{ opacity: 0, height: 0 }} className="card dup-group">
      <div className="dup-head"><FileIcon kind={kind(name)} size={30} /><b>{name}</b><span className="muted">{g.paths.length} identical copies · {bytes(g.size)} each</span></div>
      <fieldset className="dup-keep">
        <legend className="sr-only">Which copy to keep</legend>
        {g.paths.map((p) => (
          <label key={p} className={`dup-opt${keep === p ? ' on' : ''}`}>
            <input type="radio" name={g.sha256} checked={keep === p} onChange={() => setKeep(p)} />
            <span className="mono">{p}</span>
            {keep === p && <span className="vh-tag">Keep</span>}
          </label>
        ))}
      </fieldset>
      {why && <div className="route-note">Suggested because {why}.</div>}
      <div className="pactions">
        <AsyncButton className="btn primary" onRun={async () => {
          const n = await api.duplicatesKeepOne(g.sha256, keep);
          invalidate();
          notify(`Kept ${keep.split('/').pop()}; ${n} cop${n === 1 ? 'y' : 'ies'} moved to the Recycle Bin`);
          onDone();
        }}>Keep the selected copy</AsyncButton>
      </div>
    </motion.li>
  );
}

function CleanupCard({ plan, keeps, notify, onDone }: { plan: CleanupPlan; keeps: Record<string, string>; notify: (m: string) => void; onDone: () => void }) {
  const [busy, setBusy] = useState<{ done: number; total: number } | null>(null);
  const [done, setDone] = useState<CleanupResult | null>(null);
  const [showFolders, setShowFolders] = useState(false);
  const changed = plan.groups.filter((g) => keeps[g.sha256] && keeps[g.sha256] !== g.keep).length;
  const run = async () => {
    const choices = plan.groups.map((g) => ({ sha256: g.sha256, keep: keeps[g.sha256] ?? g.keep }));
    setBusy({ done: 0, total: choices.length });
    const stop = await onCleanupProgress((p) => setBusy(p));
    try {
      const r = await api.cleanup(choices);
      stop();
      setBusy(null);
      setDone(r);
      invalidate();
      if (r.keptBack.length) notify(`${r.keptBack.length} left in place (changed since the check, or in use): ${r.keptBack.slice(0, 2).join('; ')}${r.keptBack.length > 2 ? '…' : ''}`);
      setTimeout(onDone, 1800);
    } catch (e) {
      stop();
      setBusy(null);
      notify(String(e));
    }
  };
  if (done) {
    return (
      <motion.div className="card cleanup-card done" initial={{ scale: 0.98 }} animate={{ scale: 1 }} transition={soft} role="status">
        <span className="tick big"><Check size={26} strokeWidth={3} /></span>
        <div>
          <div className="cleanup-big">{bytes(done.bytes)} freed</div>
          <div className="route-note">{done.removed} cop{done.removed === 1 ? 'y' : 'ies'} and {done.folders} empty folder{done.folders === 1 ? '' : 's'} moved to the Recycle Bin. Nothing is gone for good.</div>
        </div>
      </motion.div>
    );
  }
  return (
    <motion.div className="card cleanup-card" layout transition={soft} aria-label="Clean up all duplicates">
      <Broom size={34} weight="duotone" aria-hidden />
      <div className="cleanup-body">
        <div className="cleanup-big">{bytes(plan.bytes)} to free</div>
        <div className="cleanup-stats">
          <span><b>{plan.files}</b> extra cop{plan.files === 1 ? 'y' : 'ies'}</span>
          <span><b>{plan.groups.length}</b> file{plan.groups.length === 1 ? '' : 's'} kept once</span>
          {plan.emptyFolders.length > 0 && (
            <button type="button" className="linkish" onClick={() => setShowFolders((x) => !x)} aria-expanded={showFolders}>
              <b>{plan.emptyFolders.length}</b> empty folder{plan.emptyFolders.length === 1 ? '' : 's'} removed
            </button>
          )}
        </div>
        {showFolders && (
          <ul className="cleanup-folders" aria-label="Folders that end up empty">
            {plan.emptyFolders.slice(0, 40).map((f) => <li key={f} className="mono"><FolderOpen size={14} aria-hidden /> {f}</li>)}
            {plan.emptyFolders.length > 40 && <li className="route-note">…and {plan.emptyFolders.length - 40} more</li>}
          </ul>
        )}
        <div className="route-note">
          Keeps the copy with a clean name (not “(2)” or “Copy of”), in a course folder rather than Downloads or Imported, with the shortest path.
          {changed > 0 && <> You changed {changed} keeper{changed === 1 ? '' : 's'} below.</>}
          {' '}Each copy is checked again just before it goes; a copy that changed stays. In a Google Drive folder, removed copies go to Drive's trash, and the space comes back once that's emptied (or after 30 days).
        </div>
        {busy && (
          <div role="status" aria-label="Cleanup progress">
            <div className="group-progress"><span style={{ width: `${Math.round((busy.done / Math.max(1, busy.total)) * 100)}%` }} /></div>
            <div className="route-note">Cleaning up {busy.done} of {busy.total}…</div>
          </div>
        )}
      </div>
      <button className="btn primary press" disabled={!!busy} onClick={run}><Broom size={16} /> Clean up all</button>
    </motion.div>
  );
}

const PAGE = 40;

export function DuplicatesView({ notify, onCount }: { notify: (m: string) => void; onCount: (n: number) => void }) {
  const [d, setD] = useState<Duplicates | null>(null);
  const [plan, setPlan] = useState<CleanupPlan | null>(null);
  const [keeps, setKeeps] = useState<Record<string, string>>({});
  const [shown, setShown] = useState(PAGE);
  const load = async () => {
    try {
      const x = await api.duplicates();
      setD(x);
      onCount(x.quarantined.length + x.groups.length);
      const pl = x.groups.length ? await api.cleanupPlan() : null;
      setPlan(pl);
      setKeeps(Object.fromEntries((pl?.groups ?? []).map((g) => [g.sha256, g.keep])));
    } catch {
      setD({ quarantined: [], groups: [] });
    }
  };
  const why = Object.fromEntries((plan?.groups ?? []).map((g) => [g.sha256, g.why]));
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (!d) return <div className="route-note" role="status">Checking the library for identical files… The first check of a big or Google Drive folder reads every file and can take a few minutes.</div>;
  const empty = d.quarantined.length + d.groups.length === 0;
  return (
    <div>
      <h1 className="page-title">Duplicates</h1>
      <p className="page-sub">Only files with exactly the same content count as duplicates. Files that merely have similar names are never treated as copies.</p>
      {empty && (
        <div className="empty card"><Copy size={34} weight="duotone" /><div style={{ color: 'var(--text)', fontWeight: 650 }}>No duplicates</div>
          <div>Repeated downloads are set aside here automatically, and identical files in two folders show up too.</div></div>
      )}
      {d.quarantined.length > 0 && (
        <>
          <div className="dup-section">
            <h2 className="section">Set aside on arrival ({d.quarantined.length})</h2>
            <AsyncButton className="btn ghost" onRun={async () => {
              const n = await api.duplicatesRecycle(d.quarantined.map((q) => q.itemId));
              notify(`${n} cop${n === 1 ? 'y' : 'ies'} moved to the Recycle Bin`);
              await load();
            }}><Trash2 size={15} /> Recycle all</AsyncButton>
          </div>
          <ul className="dup-list">
            <AnimatePresence initial={false}>
              {d.quarantined.map((q) => (
                <motion.li key={q.itemId} layout transition={soft} exit={{ opacity: 0, x: 24 }} className="dup-row">
                  <FileIcon kind={kind(q.fileName)} size={30} />
                  <span className="dup-main">
                    <b className="lbl">{q.fileName}</b>
                    <span className="muted">{q.copyOf ? <>Same as <span className="mono">{q.copyOf}</span></> : 'Same content as a library file'} · {whenIso(q.at)}</span>
                  </span>
                  <AsyncButton className="btn" aria-label={`Put ${q.fileName} back`} onRun={async () => {
                    const where = await api.duplicatePutBack(q.itemId);
                    notify(`Put back: ${where}`);
                    await load();
                  }}><Undo2 size={15} /> Put back</AsyncButton>
                  <AsyncButton className="btn icon" aria-label={`Move ${q.fileName} to the Recycle Bin`} data-tip="Recycle Bin" data-tip-always onRun={async () => {
                    await api.duplicatesRecycle([q.itemId]);
                    await load();
                  }}><Trash2 size={15} /></AsyncButton>
                </motion.li>
              ))}
            </AnimatePresence>
          </ul>
        </>
      )}
      {d.groups.length > 0 && (
        <>
          <h2 className="section">Identical files in more than one place ({d.groups.length})</h2>
          {plan && plan.groups.length > 0 && <CleanupCard plan={plan} keeps={keeps} notify={notify} onDone={load} />}
          <ul className="dup-groups">
            <AnimatePresence initial={false}>
              {d.groups.slice(0, shown).map((g) => (
                <Group key={g.sha256} g={g} notify={notify} onDone={load} why={why[g.sha256]}
                  keep={keeps[g.sha256] ?? g.paths[0]} setKeep={(p) => setKeeps((k) => ({ ...k, [g.sha256]: p }))} />
              ))}
            </AnimatePresence>
          </ul>
          {d.groups.length > shown && <button className="btn ghost" style={{ marginTop: 10 }} onClick={() => setShown((n) => n + PAGE)}>Show {Math.min(PAGE, d.groups.length - shown)} more of {d.groups.length - shown}</button>}
        </>
      )}
    </div>
  );
}
