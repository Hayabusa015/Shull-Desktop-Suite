/* The Duplicates view (Phase 3). Two kinds, both decided by exact content (SHA-256), never by name:
   copies File Butler set aside when they arrived (quarantine), and identical files sitting in more
   than one library folder. Every action is recoverable: put back, or the Recycle Bin. */
import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { CopyGroup, Duplicates } from '@shull/shared-types';
import { api } from '../api';
import { AsyncButton } from '../components/AsyncButton';
import { FileIcon } from '../components/FileIcon';
import { invalidate } from '../lib/cache';
import { bytes, whenIso } from '../lib/format';
import { Copy, Trash2, Undo2 } from '../lib/icons';
import { kind } from '../lib/kind';
import { soft } from '../lib/motion';

function Group({ g, onDone, notify }: { g: CopyGroup; onDone: () => void; notify: (m: string) => void }) {
  const [keep, setKeep] = useState(g.paths[0]);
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

export function DuplicatesView({ notify, onCount }: { notify: (m: string) => void; onCount: (n: number) => void }) {
  const [d, setD] = useState<Duplicates | null>(null);
  const load = () => api.duplicates().then((x) => { setD(x); onCount(x.quarantined.length + x.groups.length); }).catch(() => setD({ quarantined: [], groups: [] }));
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (!d) return <div className="route-note">Checking the library…</div>;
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
          <ul className="dup-groups">
            <AnimatePresence initial={false}>
              {d.groups.map((g) => <Group key={g.sha256} g={g} notify={notify} onDone={load} />)}
            </AnimatePresence>
          </ul>
        </>
      )}
    </div>
  );
}
