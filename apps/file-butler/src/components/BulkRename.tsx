/* Bulk rename with preview (Phase 5): WorkWork names for messy downloads, or find and replace.
   Every new name is shown before anything changes; taken names and names Windows can't store are
   refused per file; the toast offers Undo. */
import { useEffect, useState } from 'react';
import { Dialog, Heading, Modal, ModalOverlay } from 'react-aria-components';
import type { RenameMode, RenameRow } from '@shull/shared-types';
import { api } from '../api';
import { AsyncButton } from './AsyncButton';
import { ArrowRight } from '../lib/icons';

const STATUS: Record<string, string> = { rename: 'Will rename', same: 'No change', conflict: 'Name taken', invalid: 'Not allowed', unknown: 'Can’t tell' };

export function BulkRename({ paths, teaching, onClose, onDone }: {
  paths: string[]; teaching: boolean; onClose: () => void; onDone: (msg: string, undo?: () => void) => void;
}) {
  const [kind, setKind] = useState<'workwork' | 'replace'>(teaching ? 'workwork' : 'replace');
  const [find, setFind] = useState('');
  const [rep, setRep] = useState('');
  const [matchCase, setMatchCase] = useState(false);
  const [rows, setRows] = useState<RenameRow[]>([]);
  const mode: RenameMode = kind === 'workwork' ? { kind: 'workwork' } : { kind: 'replace', find, replace: rep, matchCase };
  const key = JSON.stringify(mode);
  useEffect(() => {
    const t = setTimeout(() => { api.renamePlan(paths, mode).then(setRows).catch(() => setRows([])); }, 120);
    return () => clearTimeout(t);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const ready = rows.filter((r) => r.status === 'rename');

  return (
    <ModalOverlay isOpen isDismissable onOpenChange={(o) => !o && onClose()} className="overlay">
      <Modal className="dialog wide rename-dialog">
        <Dialog aria-label="Rename files">
          <Heading slot="title">Rename {paths.length} file{paths.length === 1 ? '' : 's'}</Heading>
          <div className="seg-tabs" role="tablist" aria-label="How to rename">
            {teaching && <button role="tab" aria-selected={kind === 'workwork'} className="press" onClick={() => setKind('workwork')}>WorkWork names</button>}
            <button role="tab" aria-selected={kind === 'replace'} className="press" onClick={() => setKind('replace')}>Find and replace</button>
          </div>
          {kind === 'workwork' ? (
            <p className="route-note">Each file gets the name WorkWork's rules give it, worked out from its current name. Files File Butler can't identify are left alone.</p>
          ) : (
            <div className="form-grid">
              <label>Find<input type="text" autoFocus value={find} onChange={(e) => setFind(e.target.value)} placeholder="Copy of " /></label>
              <label>Replace with<input type="text" value={rep} onChange={(e) => setRep(e.target.value)} placeholder="(nothing)" /></label>
              <label className="check-inline"><input type="checkbox" checked={matchCase} onChange={(e) => setMatchCase(e.target.checked)} /> Match capitals</label>
            </div>
          )}
          <ul className="rn-list" aria-label="Preview">
            {rows.map((r) => (
              <li key={r.path} className={`rn-${r.status}`} data-testid="rename-row">
                <span className="mono rn-from">{r.from}</span>
                <ArrowRight size={14} aria-hidden />
                <span className="mono rn-to">{r.to}</span>
                <span className="rn-status" title={r.reason ?? undefined}>{STATUS[r.status] ?? r.status}</span>
              </li>
            ))}
          </ul>
          <p className="route-note">Extensions never change. Names already taken in the folder, or that Windows can't store, are skipped. Renamed files keep their version history and backup.</p>
          <div className="row">
            <button type="button" className="btn press" onClick={onClose}>Cancel</button>
            <AsyncButton className="btn primary" disabled={ready.length === 0} onRun={async () => {
              const res = await api.renameApply(ready.map((r) => ({ path: r.path, to: r.to })));
              const undo = res.undo.length ? () => { api.renameApply(res.undo).then(() => onDone('Rename undone')).catch((e) => onDone(String(e))); } : undefined;
              onDone(`Renamed ${res.renamed} file${res.renamed === 1 ? '' : 's'}${res.failed.length ? ` · ${res.failed.length} skipped` : ''}`, undo);
            }}>Rename {ready.length || ''}</AsyncButton>
          </div>
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}
