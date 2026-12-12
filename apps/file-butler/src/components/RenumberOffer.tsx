/* When WorkWork moves units to new numbers (SHULL-CHG-0172 swapped Chemistry U7 and U8), or a section to
   another unit (the Curriculum board), the library still has the old numbers and places. This offers the
   renames and moves: a banner says what moved, the dialog lists every file and folder with its new name
   (and new unit folder, for a move), and nothing changes until Matt applies it. Rows File Butler isn't
   sure of are shown and left alone. The toast offers Undo. */
import { useCallback, useEffect, useState } from 'react';
import { Dialog, Heading, Modal, ModalOverlay } from 'react-aria-components';
import type { RenumberPlan } from '@shull/shared-types';
import { api } from '../api';
import { AsyncButton } from './AsyncButton';
import { ArrowRight } from '../lib/icons';

const STATUS: Record<string, string> = { rename: 'Will rename', move: 'Will move', conflict: 'Name taken', check: 'Left as is' };
/** "Unit 04 - Work, Energy & Power/Section 04.2 - Friction": the new place, without the course folder. */
const place = (dest: string | undefined, to: string) => dest ? `${dest.split('/').slice(1).join('/')}/${to}` : to;

export function RenumberOffer({ profileId, rulesCommit, notify, onChanged }: {
  profileId: string; rulesCommit: string | undefined; notify: (msg: string, undo?: () => void) => void; onChanged: () => void;
}) {
  const [plan, setPlan] = useState<RenumberPlan | null>(null);
  const [open, setOpen] = useState(false);
  const refresh = useCallback(() => { api.renumberCheck().then(setPlan).catch((e) => notify(String(e))); }, [notify]);
  useEffect(refresh, [refresh, profileId, rulesCommit]);
  if (!plan) return null;

  const ready = plan.rows.filter((r) => r.status === 'rename' || r.status === 'move');
  const moving = ready.some((r) => r.status === 'move');
  const left = plan.rows.length - ready.length;
  const recovering = plan.moves.length === 0 && plan.sections.length === 0;
  const moved = [
    ...plan.moves.map((m) => `${m.courseName} Unit ${m.to} is now ${m.title}`),
    ...plan.sections.map((m) => `${m.courseName} ${m.title} is now ${m.to}`),
  ].join(' · ');
  const what = plan.moves.length ? 'units' : 'sections';

  return (
    <>
      <div className="renumber-banner" role="status" data-testid="renumber-banner">
        <span>{recovering
          ? <><strong>Renaming was interrupted.</strong> Review and finish the remaining changes from your saved batch.</>
          : <><strong>WorkWork renumbered {what}.</strong> {moved}. Your library still has the old numbers.</>}</span>
        <button type="button" className="btn primary press" onClick={() => setOpen(true)}>Review {plan.rows.length} change{plan.rows.length === 1 ? '' : 's'}</button>
      </div>
      {open && (
        <ModalOverlay isOpen isDismissable onOpenChange={(o) => !o && setOpen(false)} className="overlay">
          <Modal className="dialog wide rename-dialog">
            <Dialog aria-label={`Follow WorkWork's new ${what === 'units' ? 'unit' : 'section'} numbers`}>
              <Heading slot="title">{recovering ? 'Finish pending renames' : `Follow WorkWork's new ${what === 'units' ? 'unit' : 'section'} numbers`}</Heading>
              <ul className="route-note">
                {plan.moves.map((m) => <li key={`${m.course}${m.from}`}>{m.courseName}: {m.title} moves from Unit {m.from} to Unit {m.to}</li>)}
                {plan.sections.map((m) => <li key={`${m.course}s${m.from}`}>{m.courseName}: {m.title} moves from {m.from} to {m.to}</li>)}
              </ul>
              <ul className="rn-list" aria-label="Preview">
                {plan.rows.map((r) => (
                  <li key={r.path} className={`rn-${r.status === 'check' ? 'unknown' : r.status}`} data-testid="renumber-row">
                    <span className="mono rn-from">{r.from}</span>
                    <ArrowRight size={14} aria-hidden />
                    <span className="mono rn-to">{place(r.dest, r.to)}</span>
                    <span className="rn-status" title={r.reason ?? undefined}>{STATUS[r.status] ?? r.status}</span>
                  </li>
                ))}
              </ul>
              <p className="route-note">
                Only the number changes in a file's name. Folders get WorkWork's title for their new number. {moving && 'A section that moved to another unit goes into that unit\'s folder with everything in it, and its other documents go to the same subfolder there. '}Nothing is overwritten, and renamed files keep their version history and backup.
                {left > 0 && ` ${left} item${left === 1 ? '' : 's'} File Butler isn't sure about stay as they are (hover for why).`}
              </p>
              <div className="row">
                <button type="button" className="btn press" disabled={recovering} onClick={() => {
                  api.renumberDismiss().then(() => { setPlan(null); setOpen(false); notify('Library numbers left as they are'); }).catch((e) => notify(String(e)));
                }}>Leave as is</button>
                <button type="button" className="btn press" onClick={() => setOpen(false)}>Not now</button>
                <AsyncButton className="btn primary" disabled={ready.length === 0} onRun={async () => {
                  const res = await api.renumberApply(ready.map((r) => ({ path: r.path, to: r.to, dest: r.dest })), true);
                  setOpen(false); setPlan(null); onChanged();
                  const undo = res.undo.length ? () => {
                    api.renumberApply(res.undo, false).then((back) => {
                      onChanged(); refresh();
                      notify(back.failed.length
                        ? `Undo stopped · ${back.failed[0]} Review the remaining changes to finish undoing.`
                        : 'Renumbering undone');
                    }).catch((e) => { notify(String(e)); refresh(); });
                  } : undefined;
                  notify(`${recovering ? 'Finished' : 'Renamed'} ${res.renamed} item${res.renamed === 1 ? '' : 's'}${res.failed.length ? ` · Stopped: ${res.failed[0]}` : ''}`, undo);
                  if (res.failed.length || recovering) refresh();
                }}>{moving ? 'Move and rename' : 'Rename'} {ready.length || ''}</AsyncButton>
              </div>
            </Dialog>
          </Modal>
        </ModalOverlay>
      )}
    </>
  );
}
