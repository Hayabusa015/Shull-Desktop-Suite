/* Sort the Inbox in groups (0.6.1): hundreds of waiting files become a few dozen decisions.
   Files are clustered by where they came from, a shared name, or type (deterministic; no AI). Each
   group can be filed into one folder, filed by each file's own suggestion, or left. Files can be
   unticked first. Every file still goes through the same checks as filing it on its own. */
import { useCallback, useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { GroupBy, InboxGroup, ManyResult } from '@shull/shared-types';
import { api, onInboxMany } from '../api';
import { FolderChooser } from '../components/FolderChooser';
import { Loading } from '../components/Loading';
import { ArrowRight, Check, CircleAlert, EyeOff, FileStack, FolderOpen, ListChecks } from '../lib/icons';
import { soft } from '../lib/motion';

const BY: { id: GroupBy; label: string }[] = [
  { id: 'folder', label: 'Where they came from' },
  { id: 'name', label: 'Similar names' },
  { id: 'type', label: 'File type' },
];

function GroupCard({ g, onFiled, notify }: { g: InboxGroup; onFiled: (key: string, r: ManyResult, msg: string) => void; notify: (m: string) => void }) {
  const [open, setOpen] = useState(false);
  const [off, setOff] = useState<Set<string>>(new Set());
  const [dest, setDest] = useState(g.suggestedFolder ?? '');
  const [busy, setBusy] = useState<{ done: number; total: number } | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const chosen = g.items.filter((i) => i.present && !off.has(i.id));
  const ids = chosen.map((i) => i.id);
  const withSugg = chosen.filter((i) => i.suggestedFolder).length;

  const run = async (fn: () => Promise<ManyResult>, verb: (n: number) => string) => {
    if (!ids.length) return;
    setBusy({ done: 0, total: ids.length });
    const stop = await onInboxMany((p) => setBusy(p));
    try {
      const r = await fn();
      stop();
      setBusy(null);
      if (r.failed.length) notify(`${verb(r.filed)}. ${r.failed.length} couldn't be filed and are still waiting: ${r.failed.slice(0, 3).join('; ')}${r.failed.length > 3 ? '…' : ''}`);
      setDone(verb(r.filed));
      // Show the checkmark, then let the card leave.
      setTimeout(() => onFiled(g.key, r, verb(r.filed)), 900);
    } catch (e) {
      stop();
      setBusy(null);
      notify(String(e));
    }
  };

  return (
    <motion.li layout className="card group-card" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, x: 60, height: 0, paddingTop: 0, paddingBottom: 0, marginTop: 0 }} transition={soft} aria-label={`${g.label}, ${g.count} files`}>
      <div className="group-head">
        {g.key.startsWith('Folder:') ? <FolderOpen size={24} weight="duotone" aria-hidden /> : <FileStack size={24} weight="duotone" aria-hidden />}
        <div style={{ minWidth: 0 }}>
          <div className="group-title">{g.label}</div>
          {g.detail && <div className="route-note mono" title={g.detail} style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{g.detail}</div>}
          {g.types.length > 0 && <div className="route-note">{g.types.slice(0, 5).map((t) => `.${t}`).join(' · ')}</div>}
        </div>
        <div className="group-count">{g.count}<small>file{g.count === 1 ? '' : 's'}</small></div>
      </div>

      {done ? (
        <div className="group-done" role="status"><span className="tick"><Check size={16} strokeWidth={3} /></span>{done}</div>
      ) : (
        <>
          <div className="group-samples">
            {g.items.slice(0, open ? 0 : 5).map((i) => <span key={i.id} title={i.fileName}>{i.fileName}</span>)}
            <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
              {open ? 'Hide the list' : g.count > 5 ? `+${g.count - 5} more · choose files` : 'Choose files'}
            </button>
          </div>
          {open && (
            <div className="group-files" role="group" aria-label={`Files in ${g.label}`}>
              {g.items.map((i) => (
                <label key={i.id} title={i.fileName}>
                  <input type="checkbox" disabled={!i.present} checked={i.present && !off.has(i.id)}
                    onChange={(e) => setOff((s) => { const n = new Set(s); if (e.target.checked) n.delete(i.id); else n.add(i.id); return n; })} />
                  <span>{i.fileName}</span>
                </label>
              ))}
            </div>
          )}
          <div className="group-dest">
            <div>
              <div className="route-note" style={{ marginBottom: 4 }}>File these into{g.suggestedFolder ? ' (most of them would go here)' : ''}:</div>
              <FolderChooser value={dest} onChange={setDest} />
            </div>
            <div className="group-actions">
              <button className="btn primary press" disabled={!!busy || !ids.length || !dest}
                onClick={() => run(() => api.inboxFileMany(ids, { kind: 'folder', folder: dest }), (n) => `Filed ${n} file${n === 1 ? '' : 's'} into ${dest.split('/').pop()}`)}>
                <ArrowRight size={16} /> File {ids.length} here
              </button>
              {withSugg > 0 && (
                <button className="btn press" disabled={!!busy}
                  onClick={() => run(() => api.inboxFileMany(ids, { kind: 'suggested' }), (n) => `Filed ${n} by their own suggestions`)}>
                  <ListChecks size={16} /> Use each file's suggestion ({withSugg})
                </button>
              )}
              <button className="btn ghost press" disabled={!!busy}
                onClick={() => run(() => api.inboxIgnoreMany(ids), (n) => `Left ${n} where they are`)}>
                <EyeOff size={16} /> Leave these
              </button>
            </div>
          </div>
          {busy && (
            <div role="status" aria-label="Filing progress">
              <div className="group-progress"><span style={{ width: `${Math.round((busy.done / Math.max(1, busy.total)) * 100)}%` }} /></div>
              <div className="route-note">Filing {busy.done} of {busy.total}…</div>
            </div>
          )}
        </>
      )}
    </motion.li>
  );
}

export function InboxGroups({ notify, onChanged }: { notify: (m: string) => void; onChanged: () => void }) {
  const [by, setBy] = useState<GroupBy>('folder');
  const [groups, setGroups] = useState<InboxGroup[] | null>(null);
  const load = useCallback(() => { api.inboxGroups(by).then(setGroups).catch((e) => { setGroups([]); notify(String(e)); }); }, [by, notify]);
  useEffect(() => { load(); }, [load]);

  return (
    <div>
      <div className="inbox-mode">
        <span className="route-note">Group by</span>
        <div className="seg" role="group" aria-label="Group by">
          {BY.map((b) => <button key={b.id} type="button" className="press" aria-pressed={by === b.id} onClick={() => setBy(b.id)} style={{ width: 'auto', padding: '0 12px' }}>{b.label}</button>)}
        </div>
        {groups && <span className="route-note">{groups.length} group{groups.length === 1 ? '' : 's'} · {groups.reduce((n, g) => n + g.count, 0)} files</span>}
      </div>
      {!groups ? <Loading /> : groups.length === 0 ? (
        <div className="empty"><Check size={26} aria-hidden /><div>Nothing waiting.</div></div>
      ) : (
        <ul className="groups" aria-label="Groups of waiting files">
          <AnimatePresence initial={false}>
            {groups.map((g) => (
              <GroupCard key={`${by}:${g.key}`} g={g} notify={notify}
                onFiled={(key, _r, msg) => { notify(msg); setGroups((gs) => (gs ?? []).filter((x) => x.key !== key)); onChanged(); }} />
            ))}
          </AnimatePresence>
        </ul>
      )}
      <p className="route-note" style={{ marginTop: 14 }}><CircleAlert size={13} aria-hidden /> Every file is checked on its own, just like filing it from the list: nothing is overwritten, and a file that changed since it arrived stays waiting.</p>
    </div>
  );
}
