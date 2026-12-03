/* A file's version history (Phase 3): the current file plus up to five earlier versions kept in the
   version store, newest first. Restoring keeps the current content in history first, so a restore
   can itself be undone. Pinned versions are kept regardless of the five-version limit. */
import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { Entry, FileHistory, RevisionInfo } from '@shull/shared-types';
import { api } from '../api';
import { AsyncButton } from '../components/AsyncButton';
import { invalidate, onInvalidate } from '../lib/cache';
import { bytes, whenIso } from '../lib/format';
import { Pin, RotateCcw } from '../lib/icons';
import { glide } from '../lib/motion';

const HOW: Record<string, string> = {
  ingest: 'New version filed',
  'in-place': 'Saved in place',
  restore: 'Restored',
  manual: 'Already in the library',
  refresh: 'Refreshed from backup',
};

export function useHistory(entry: Entry | null): [FileHistory | null, () => void] {
  const [h, setH] = useState<FileHistory | null>(null);
  const [v, setV] = useState(0);
  useEffect(() => onInvalidate(() => setV((x) => x + 1)), []);
  useEffect(() => {
    setH(null);
    if (!entry || entry.kind === 'folder') return;
    let live = true;
    api.history(entry.path).then((x) => live && setH(x)).catch(() => live && setH(null));
    return () => { live = false; };
  }, [entry?.path, entry?.modified, v]);
  return [h, () => setV((x) => x + 1)];
}

export function versionCount(h: FileHistory | null): number {
  return h ? h.revisions.filter((r) => r.state === 'current' || r.state === 'archived').length : 0;
}

export function VersionHistory({ entry, history, reload, notify }: {
  entry: Entry; history: FileHistory | null; reload: () => void; notify: (m: string, undo?: () => void) => void;
}) {
  if (entry.kind === 'folder') return <div className="route-note">Folders don't have versions. Select a file to see its history.</div>;
  if (!history) return <div className="route-note">Checking this file's history…</div>;
  const kept = history.revisions.filter((r) => r.state !== 'pruned');
  const pruned = history.revisions.length - kept.length;
  const current = kept.find((r) => r.state === 'current');

  const restore = async (r: RevisionInfo) => {
    const prev = current?.id;
    await api.restoreRevision(r.id);
    invalidate();
    reload();
    notify(`Restored the version from ${whenIso(r.observedAt)}`, prev ? () => { api.restoreRevision(prev).then(() => { invalidate(); reload(); }).catch((e) => notify(String(e))); } : undefined);
  };
  const pin = async (r: RevisionInfo) => { await api.pinRevision(r.id, !r.pinned); reload(); };

  return (
    <div className="vh">
      <ul className="vh-list" aria-label="Versions">
        <AnimatePresence initial={false}>
          {kept.map((r, i) => (
            <motion.li key={r.id} layout transition={glide} initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
              className={`vh-item${r.state === 'current' ? ' current' : ''}`} data-testid="version">
              <span className="vh-dot" aria-hidden />
              <div className="vh-main">
                <div className="vh-top">
                  <strong>{r.state === 'current' ? 'Current' : whenIso(r.observedAt)}</strong>
                  {r.pinned && <span className="vh-tag" title="Kept even beyond the five-version limit"><Pin size={11} weight="fill" /> Pinned</span>}
                </div>
                <div className="vh-sub">
                  {r.origin ?? HOW[r.provenance] ?? r.provenance}{r.state === 'current' ? ` · ${whenIso(r.observedAt)}` : ''} · {bytes(r.size)}
                  {r.fileName && r.fileName !== entry.name ? <> · from <span className="mono">{r.fileName}</span></> : null}
                </div>
              </div>
              {r.state !== 'current' && (
                <div className="vh-actions">
                  <button type="button" className={`btn icon press vh-pin${r.pinned ? ' on' : ''}`} aria-pressed={r.pinned} aria-label={r.pinned ? 'Unpin this version' : 'Pin this version'}
                    data-tip={r.pinned ? 'Unpin' : 'Pin: keep it beyond the five-version limit'} data-tip-always onClick={() => pin(r)}>
                    <Pin size={15} weight={r.pinned ? 'fill' : 'regular'} />
                  </button>
                  <AsyncButton className="btn press" disabled={!r.restorable} onRun={() => restore(r)} aria-label={`Restore the version from ${whenIso(r.observedAt)}`}
                    title={r.restorable ? undefined : 'The stored copy of this version is missing'}>
                    <RotateCcw size={15} /> Restore
                  </AsyncButton>
                </div>
              )}
              {i === 0 && kept.length === 1 && <span className="sr-only">Only one version so far</span>}
            </motion.li>
          ))}
        </AnimatePresence>
      </ul>
      <p className="vh-note">
        {kept.length === 1
          ? 'Only one version so far. When a newer copy arrives, or you save over this file, the earlier one is kept here.'
          : `Current + up to ${history.keep} earlier versions are kept. Pinned versions don't count toward the ${history.keep}.`}
        {pruned > 0 && ` ${pruned} older version${pruned === 1 ? ' is' : 's are'} in the Recycle Bin.`}
      </p>
    </div>
  );
}
