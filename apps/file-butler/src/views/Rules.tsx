/* The Rules view (Phase 5). Your rules run before the WorkWork rules, in order: the first rule that
   matches decides. A rule can be tested against real file names (what's in the Inbox and what
   arrived recently) before it's turned on, and every edit is a new version. */
import { useEffect, useMemo, useState } from 'react';
import { Dialog, Heading, Modal, ModalOverlay } from 'react-aria-components';
import { AnimatePresence, motion } from 'motion/react';
import type { AppInfo, ProfileSummary, RuleMatch, Sample, SampleResult, UserRule, WatchedFolder } from '@shull/shared-types';
import { api } from '../api';
import { AsyncButton } from '../components/AsyncButton';
import { ConfirmDialog } from '../components/Dialogs';
import { FolderChooser } from '../components/FolderChooser';
import { Loading } from '../components/Loading';
import { ArrowDown, ArrowUp, Check, CircleAlert, ListChecks, PenLine, Plus, Trash2, X } from '../lib/icons';
import { soft } from '../lib/motion';

const EMPTY: RuleMatch = { extension: null, nameContains: null, namePattern: null, nameExcludes: null, watchedFolderId: null };

export function describe(m: RuleMatch, watched: WatchedFolder[]): string {
  const parts: string[] = [];
  const exts = (m.extension ?? '').split(/[,;\s]+/).map((e) => e.replace(/^\./, '')).filter(Boolean);
  parts.push(exts.length ? exts.map((e) => `.${e}`).join(' or ') + ' files' : 'Files');
  if (m.namePattern?.trim()) parts.push(`named like “${m.namePattern.trim()}”`);
  if (m.nameContains?.trim()) parts.push(`containing “${m.nameContains.trim()}”`);
  if (m.nameExcludes?.trim()) parts.push(`but not “${m.nameExcludes.trim()}”`);
  if (m.watchedFolderId) parts.push(`from ${watched.find((w) => w.id === m.watchedFolderId)?.path.split(/[\\/]/).pop() ?? 'a watched folder'}`);
  return parts.join(' ');
}

function Editor({ rule, watched, onClose, onSaved }: { rule: UserRule | null; watched: WatchedFolder[]; onClose: () => void; onSaved: (r: UserRule) => void }) {
  const [name, setName] = useState(rule?.name ?? '');
  const [m, setM] = useState<RuleMatch>(rule?.matcher ?? EMPTY);
  const [folder, setFolder] = useState(rule?.folder ?? '');
  const [mode, setMode] = useState(rule?.mode ?? 'suggest');
  const [enabled, setEnabled] = useState(rule?.enabled ?? false);
  const [samples, setSamples] = useState<Sample[]>([]);
  const [typed, setTyped] = useState('');
  const [results, setResults] = useState<SampleResult[]>([]);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { api.ruleSamples().then(setSamples).catch(() => setSamples([])); }, []);
  const key = JSON.stringify([m, samples]);
  useEffect(() => {
    const t = setTimeout(() => { api.ruleTest(m, rule?.id ?? null, samples).then(setResults).catch(() => setResults([])); }, 150);
    return () => clearTimeout(t);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k: keyof RuleMatch) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setM({ ...m, [k]: e.target.value || null });
  const hits = results.filter((r) => r.matches && !r.shadowedBy).length;
  const specific = !!(m.extension?.trim() || m.nameContains?.trim() || m.namePattern?.trim());
  const addTyped = () => { const n = typed.trim(); if (n) { setSamples((s) => [{ name: n, watchedFolderId: m.watchedFolderId, source: 'typed' }, ...s]); setTyped(''); } };

  return (
    <ModalOverlay isOpen isDismissable onOpenChange={(o) => !o && onClose()} className="overlay">
      <Modal className="dialog wide rule-dialog">
        <Dialog aria-label={rule ? `Edit rule ${rule.name}` : 'New rule'}>
          <Heading slot="title">{rule ? 'Edit rule' : 'New rule'}{rule ? <span className="vh-tag" style={{ marginLeft: 10 }}>v{rule.version}</span> : null}</Heading>
          <div className="rule-grid">
            <div className="rule-form">
              <label>Name<input type="text" autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Receipts" /></label>
              <h3 className="rule-h">When a file…</h3>
              <label>has the extension<input type="text" value={m.extension ?? ''} onChange={set('extension')} placeholder="pdf, docx" /></label>
              <label>has a name like<input type="text" value={m.namePattern ?? ''} onChange={set('namePattern')} placeholder="scan*.pdf  (* any text, ? one letter)" /></label>
              <label>has a name containing<input type="text" value={m.nameContains ?? ''} onChange={set('nameContains')} placeholder="receipt" /></label>
              <label>but not containing<input type="text" value={m.nameExcludes ?? ''} onChange={set('nameExcludes')} placeholder="draft" /></label>
              <label>arrives in
                <select value={m.watchedFolderId ?? ''} onChange={set('watchedFolderId')}>
                  <option value="">any watched folder</option>
                  {watched.map((w) => <option key={w.id} value={w.id}>{w.path}</option>)}
                </select>
              </label>
              <h3 className="rule-h">…then</h3>
              <div className="radio-row" role="radiogroup" aria-label="What the rule does">
                <label><input type="radio" checked={mode === 'suggest'} onChange={() => setMode('suggest')} /> Suggest it in the Inbox</label>
                <label><input type="radio" checked={mode === 'file'} onChange={() => setMode('file')} /> File it straight away</label>
              </div>
              <div className="rule-folder">
                <span>into <b className="mono">{folder || 'choose a folder'}</b></span>
                <FolderChooser value={folder} onChange={setFolder} />
              </div>
            </div>
            <div className="rule-test" aria-label="Test">
              <h3 className="rule-h">Test it <span className="route-note">{specific ? `${hits} of ${results.length} would be caught` : 'add a condition to test'}</span></h3>
              <div className="field with-btn">
                <input type="text" aria-label="Try a file name" value={typed} onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addTyped(); } }} placeholder="Type a file name to try" />
                <button type="button" className="btn press" onClick={addTyped}><Plus size={15} /> Try</button>
              </div>
              <ul className="rule-results" aria-label="Test results">
                <AnimatePresence initial={false}>
                  {results.map((r, i) => (
                    <motion.li key={`${r.source}-${r.name}-${i}`} layout transition={soft} initial={{ opacity: 0 }} animate={{ opacity: 1 }}
                      className={r.matches ? (r.shadowedBy ? 'shadow' : 'hit') : 'miss'} data-testid="sample">
                      <span className="rr-icon" aria-hidden>{r.matches ? (r.shadowedBy ? <CircleAlert size={14} /> : <Check size={14} weight="bold" />) : <X size={14} />}</span>
                      <span className="rr-main"><span className="mono">{r.name}</span>
                        <em>{r.matches ? (r.shadowedBy ? `“${r.shadowedBy}” catches it first` : mode === 'file' ? `would be filed into ${folder || '…'}` : `would be suggested: ${folder || '…'}`) : r.whyNot}</em></span>
                      <span className="rr-src">{r.source === 'inbox' ? 'Inbox' : r.source === 'recent' ? 'recent' : 'typed'}</span>
                    </motion.li>
                  ))}
                </AnimatePresence>
                {results.length === 0 && <li className="route-note">No file names to test with yet. Type one above.</li>}
              </ul>
            </div>
          </div>
          {err && <div className="err" role="alert">{err}</div>}
          <div className="row">
            <label className="switch" style={{ marginRight: 'auto' }}><input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} /><span className="track" aria-hidden /> Turn it on</label>
            <button type="button" className="btn press" onClick={onClose}>Cancel</button>
            <AsyncButton className="btn primary" reportErrors={false} onRun={async () => {
              setErr(null);
              try { onSaved(await api.ruleSave(rule?.id ?? null, name, m, folder, mode, enabled)); } catch (x) { setErr(String(x)); throw x; }
            }}>{rule ? 'Save as new version' : 'Save rule'}</AsyncButton>
          </div>
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}

export function Rules({ profile, notify }: { profile: ProfileSummary; notify: (m: string) => void }) {
  const [rules, setRules] = useState<UserRule[] | null>(null);
  const [watched, setWatched] = useState<WatchedFolder[]>([]);
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [editing, setEditing] = useState<UserRule | 'new' | null>(null);
  const [removing, setRemoving] = useState<UserRule | null>(null);
  const load = () => api.rules().then(setRules).catch(() => setRules([]));
  useEffect(() => { load(); api.watched().then(setWatched).catch(() => {}); api.appInfo().then(setInfo).catch(() => {}); }, [profile.id]);
  const teaching = profile.kind === 'teaching';
  const pack = useMemo(() => info?.rulePack, [info]);

  return (
    <div>
      <div className="page-head">
        <h1 className="page-title">Rules</h1>
        <button className="btn primary press" onClick={() => setEditing('new')}><Plus size={16} /> New rule</button>
      </div>
      <p className="page-sub">Your rules run first, top to bottom: the first one that matches decides. Test a rule on real file names before you turn it on.{teaching ? ' Anything your rules don’t catch goes to the Ember rules.' : ''}</p>

      {rules === null ? <Loading /> : rules.length === 0 ? (
        <div className="empty card"><ListChecks size={34} weight="duotone" /><div style={{ color: 'var(--text)', fontWeight: 650 }}>No rules yet</div>
          <div>Make one here, or tick “Always file … here” when you file something from the Inbox.</div></div>
      ) : (
        <ul className="rule-list" aria-label="Your rules">
          <AnimatePresence initial={false}>
            {rules.map((r, i) => (
              <motion.li key={r.id} layout transition={soft} exit={{ opacity: 0, x: 20 }} className={`rule-row${r.enabled ? '' : ' off'}`}>
                <span className="rule-n" aria-hidden>{i + 1}</span>
                <label className="switch" data-tip={r.enabled ? 'On' : 'Off'} data-tip-always>
                  <input type="checkbox" aria-label={`${r.name} on`} checked={r.enabled} onChange={(e) => {
                    const on = e.target.checked;
                    setRules((rs) => rs && rs.map((x) => (x.id === r.id ? { ...x, enabled: on } : x)));
                    api.ruleSetEnabled(r.id, on).catch((x) => { notify(String(x)); load(); });
                  }} />
                  <span className="track" aria-hidden />
                </label>
                <span className="rule-main">
                  <b className="lbl">{r.name}</b>
                  <span className="muted">{describe(r.matcher, watched)} → <span className="mono">{r.folder}</span> · {r.mode === 'file' ? 'files it' : 'suggests it'}</span>
                </span>
                <span className="vh-tag">v{r.version}</span>
                <span className="rule-actions">
                  <button className="btn icon press" aria-label={`Move ${r.name} up`} disabled={i === 0} onClick={async () => { await api.ruleReorder(r.id, true); load(); }}><ArrowUp size={15} /></button>
                  <button className="btn icon press" aria-label={`Move ${r.name} down`} disabled={i === rules.length - 1} onClick={async () => { await api.ruleReorder(r.id, false); load(); }}><ArrowDown size={15} /></button>
                  <button className="btn icon press" aria-label={`Edit ${r.name}`} onClick={() => setEditing(r)}><PenLine size={15} /></button>
                  <button className="btn icon press" aria-label={`Delete ${r.name}`} onClick={() => setRemoving(r)}><Trash2 size={15} /></button>
                </span>
              </motion.li>
            ))}
          </AnimatePresence>
        </ul>
      )}

      {teaching && pack && (
        <>
          <h2 className="section">Ember rules</h2>
          <div className="card wk-card">
            <p className="route-note" style={{ marginTop: 0 }}>Read from Ember and kept in step with it. They're changed in Ember, not here.</p>
            <dl className="kv">
              <dt>Courses</dt><dd>{pack.courses.map((c) => `${c.name} (${c.units} units, ${c.sections} sections)`).join(' · ')}</dd>
              <dt>Document types</dt><dd>{pack.types.map((t) => t.replace('_', ' ')).join(', ')}</dd>
              <dt>Version</dt><dd className="mono">{pack.commit.slice(0, 7)} · {new Date(pack.committedAt).toLocaleDateString()}</dd>
            </dl>
          </div>
        </>
      )}

      {editing && <Editor rule={editing === 'new' ? null : editing} watched={watched} onClose={() => setEditing(null)}
        onSaved={(r) => { setEditing(null); load(); notify(`Saved “${r.name}”${r.enabled ? '' : ' (off until you turn it on)'}`); }} />}
      {removing && <ConfirmDialog title={`Delete “${removing.name}”?`} confirm="Delete rule" body="Files already filed by it stay where they are."
        onClose={() => setRemoving(null)} onConfirm={async () => { await api.ruleRemove(removing.id); load(); }} />}
    </div>
  );
}
