import { useCallback, useEffect, useMemo, useState } from 'react';
import { Dialog, Heading, Modal, ModalOverlay } from 'react-aria-components';
import { ArrowRight, Check, CircleAlert, EyeOff, FolderTree, History, Inbox as InboxIcon, ListChecks } from '../lib/icons';
import type { Catalog, FileTarget, InboxItem, ProfileSummary, Route, RuleSuggestion } from '@shull/shared-types';
import { AnimatePresence, motion } from 'motion/react';
import { api, onIngest, subscribe } from '../api';
import { InboxGroups } from './InboxGroups';
import { FolderChooser } from '../components/FolderChooser';
import { useDnd } from '../lib/dnd';
import { bytes, whenIso } from '../lib/format';
import type { View } from '../components/TitleBar';
import { AsyncButton } from '../components/AsyncButton';
import { Loading } from '../components/Loading';

const COURSE_NAME: Record<string, string> = { chemistry: 'Chemistry', physics: 'Physics', geology: 'Geology' };

function RouteLine({ route, name }: { route: Route | null | undefined; name?: string | null }) {
  if (!route) return null;
  if (route.outcome === 'stop') return <div className="notice"><CircleAlert size={16} aria-hidden /><span>{route.reason}</span></div>;
  return (
    <div className="route">
      <span className="mono">{route.folder}/</span><strong>{route.fileName ?? name}</strong>
      {route.create.length > 0 && <div className="route-note">Creates {route.create.map((c) => c.split('/').pop()).join(', ')}</div>}
      <div className="route-note">{route.rule}{route.layout ? ` · ${route.layout}-layout unit` : ''}</div>
    </div>
  );
}

/* ---------- choose a library folder ---------- */
/* ---------- file dialog ---------- */
function FileDialog({ item, teaching, catalog, onClose, onDone }: {
  item: InboxItem; teaching: boolean; catalog: Catalog | null; onClose: () => void; onDone: (msg: string, filedItemId?: string) => void;
}) {
  const c = item.proposal?.classification;
  const [mode, setMode] = useState<'teaching' | 'folder'>(teaching ? 'teaching' : 'folder');
  const [course, setCourse] = useState(c?.course ?? '');
  const [scope, setScope] = useState(c?.scope && c.scope !== 'image' ? c.scope : 'section');
  const [unit, setUnit] = useState<number | null>(c?.unit ?? null);
  const [section, setSection] = useState(c?.section ?? '');
  const [docType, setDocType] = useState(c?.docType && c.docType !== 'Image' ? c.docType : '');
  const [version, setVersion] = useState(c?.version ?? '');
  const [key, setKey] = useState(c?.key ?? false);
  const [descriptor, setDescriptor] = useState('');
  const [folder, setFolder] = useState('');
  const [newName, setNewName] = useState('');
  const [remember, setRemember] = useState(false);
  const [preview, setPreview] = useState<Route | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const cc = catalog?.courses.find((x) => x.slug === course);
  const sectionsForUnit = useMemo(() => cc?.units.find((u) => u.number === unit)?.sections ?? [], [cc, unit]);
  useEffect(() => {
    if (section && cc) { const u = cc.units.find((u) => u.sections.some((s) => s.code === section)); if (u) setUnit(u.number); }
  }, [cc]); // eslint-disable-line react-hooks/exhaustive-deps

  const target: FileTarget | null = mode === 'folder'
    ? { kind: 'folder', folder, newName: newName.trim() || null, rememberExtension: remember }
    : course && docType && (scope === 'course' || (scope === 'unit' && unit != null) || (scope === 'section' && section))
      ? { kind: 'teaching', course, scope, unit: scope === 'unit' ? unit : null, section: scope === 'section' ? section : null, docType, version: version || null, key, descriptor: descriptor.trim() || null }
      : null;
  const tkey = JSON.stringify(target);
  useEffect(() => {
    setErr(null);
    if (!target) { setPreview(null); return; }
    let live = true;
    api.inboxPreview(item.id, target).then((r) => live && setPreview(r)).catch((e) => live && (setPreview(null), setErr(String(e))));
    return () => { live = false; };
  }, [tkey, item.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const submit = async () => {
    if (!target) return;
    setBusy(true); setErr(null);
    try {
      const o = await api.inboxFile(item.id, target);
      onDone(o.outcome === 'filed' ? `Filed → ${o.dest}` : o.outcome === 'duplicate' ? `Exact copy of ${o.of}; quarantined` : o.outcome === 'review' ? o.reason : 'Done', o.outcome === 'filed' && target.kind === 'folder' && !target.rememberExtension ? item.id : undefined);
      onClose();
    } catch (e) { setErr(String(e)); } finally { setBusy(false); }
  };
  const ext = item.fileName.split('.').pop()?.toLowerCase();

  return (
    <ModalOverlay className="overlay" isOpen isDismissable onOpenChange={(o) => !o && onClose()}>
      <Modal>
        <Dialog className="dialog wide" data-lenis-prevent>
          <Heading slot="title">File {item.fileName}</Heading>
          {teaching && (
            <div className="seg" role="group" aria-label="How to file" style={{ marginBottom: 12 }}>
              <button type="button" aria-pressed={mode === 'teaching'} onClick={() => setMode('teaching')} style={{ width: 'auto', padding: '0 12px' }}>Teaching document</button>
              <button type="button" aria-pressed={mode === 'folder'} onClick={() => setMode('folder')} style={{ width: 'auto', padding: '0 12px' }}>A library folder</button>
            </div>
          )}
          {mode === 'teaching' && catalog ? (
            <div className="form-grid">
              <label>Course
                <select aria-label="Course" value={course} onChange={(e) => { setCourse(e.target.value); setUnit(null); setSection(''); }}>
                  <option value="">Choose…</option>
                  {catalog.courses.map((x) => <option key={x.slug} value={x.slug}>{x.name}</option>)}
                </select>
              </label>
              <label>Covers
                <select aria-label="Covers" value={scope} onChange={(e) => setScope(e.target.value)}>
                  <option value="section">One section</option><option value="unit">A whole unit</option><option value="course">The whole year (Reference)</option>
                </select>
              </label>
              {scope !== 'course' && (
                <label>Unit
                  <select aria-label="Unit" value={unit ?? ''} onChange={(e) => { setUnit(e.target.value ? Number(e.target.value) : null); setSection(''); }} disabled={!cc}>
                    <option value="">Choose…</option>
                    {cc?.units.map((u) => <option key={u.number} value={u.number}>U{u.number} · {u.title}</option>)}
                  </select>
                </label>
              )}
              {scope === 'section' && (
                <label>Section
                  <select aria-label="Section" value={section} onChange={(e) => setSection(e.target.value)} disabled={!sectionsForUnit.length}>
                    <option value="">Choose…</option>
                    {sectionsForUnit.map((s) => <option key={s.code} value={s.code}>{s.code} · {s.title}</option>)}
                  </select>
                </label>
              )}
              <label>Type
                <select aria-label="Type" value={docType} onChange={(e) => setDocType(e.target.value)}>
                  <option value="">Choose…</option>
                  {catalog.types.filter((t) => scope !== 'course' || t === 'Reference').map((t) => <option key={t} value={t}>{t.replace('_', ' ')}</option>)}
                </select>
              </label>
              {scope !== 'course' && (
                <label>Version
                  <select aria-label="Version" value={version} onChange={(e) => setVersion(e.target.value)}>
                    <option value="">None</option>{['A', 'B', 'C', 'D'].map((v) => <option key={v} value={v}>{v}</option>)}
                  </select>
                </label>
              )}
              {scope !== 'course' && <label className="check"><input type="checkbox" checked={key} onChange={(e) => setKey(e.target.checked)} /> Answer key</label>}
              <label className="span2">{scope === 'course' ? 'Reference topic' : 'Descriptor (optional)'}
                {scope === 'course' && cc ? (
                  <select aria-label="Reference topic" value={descriptor} onChange={(e) => setDescriptor(e.target.value)}>
                    <option value="">Choose…</option>{cc.referenceTitles.map((r) => <option key={r} value={r}>{r}</option>)}
                  </select>
                ) : <input type="text" aria-label="Descriptor" value={descriptor} onChange={(e) => setDescriptor(e.target.value)} placeholder="e.g. Longhand, Day 2, Modified" />}
              </label>
            </div>
          ) : mode === 'folder' ? (
            <>
              <FolderChooser value={folder} onChange={setFolder} />
              <label>New name (optional)<input type="text" aria-label="New name" value={newName} onChange={(e) => setNewName(e.target.value)} placeholder={item.fileName} /></label>
              {ext && <label className="check"><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /> Always file .{ext} files from this folder here</label>}
            </>
          ) : <p>Loading courses…</p>}

          <div className="preview-box" aria-live="polite">
            <div className="route-note" style={{ marginBottom: 4 }}>Will be filed as</div>
            {preview ? <RouteLine route={preview} /> : <div className="route-note">{target ? '…' : 'Choose where it goes.'}</div>}
          </div>
          {err && <div className="err" role="alert">{err}</div>}
          <div className="row">
            <button type="button" className="btn" onClick={onClose}>Cancel</button>
            <AsyncButton className="btn primary" disabled={busy || !target || preview?.outcome !== 'place'} onRun={submit}>File it</AsyncButton>
          </div>
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}

/* ---------- inbox ---------- */
export function Inbox({ profile, notify, onView, onCount }: { profile: ProfileSummary; notify: (m: string) => void; onView: (v: View) => void; onCount: (n: number) => void }) {
  const [items, setItems] = useState<InboxItem[] | null>(null);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [choosing, setChoosing] = useState<InboxItem | null>(null);
  const [suggestion, setSuggestion] = useState<RuleSuggestion | null>(null);
  const [watching, setWatching] = useState<number | null>(null);
  const [grouped, setGrouped] = useState<boolean | null>(null);
  const teaching = profile.kind === 'teaching';
  const dnd = useDnd();
  const load = useCallback(() => {
    api.inbox().then((i) => { setItems(i); onCount(i.length); setGrouped((g) => (g === null ? i.length > 20 : g)); }).catch(() => setItems([]));
    api.intake().then((s) => setWatching(s.watched)).catch(() => {});
  }, [profile.id, onCount]);
  useEffect(() => { load(); if (teaching) api.catalog().then(setCatalog).catch(() => {}); }, [load, teaching]);
  useEffect(() => subscribe(onIngest((e) => { if (e.profileId === profile.id) load(); })), [profile.id, load]);

  const act = async (fn: () => Promise<unknown>, msg: string) => { try { await fn(); notify(msg); load(); } catch (e) { notify(String(e)); } };
  const canAccept = (i: InboxItem) => i.present && i.proposal?.route?.outcome === 'place';

  return (
    <div>
      <h1 className="page-title">Inbox</h1>
      <p className="page-sub">Nest wasn't sure where these files go. They stay where they arrived until you decide. Drag a card onto a folder in the sidebar to file it there.</p>
      {watching === 0 && (
        <div className="notice" style={{ marginBottom: 16 }}>
          <InboxIcon size={18} aria-hidden />
          <span><strong>No folders are being watched.</strong> Add Downloads (or an AI output folder) in Settings and new files will be organized as they arrive. <button className="linkish" onClick={() => onView('settings')}>Open Settings</button></span>
        </div>
      )}
      <AnimatePresence>
        {suggestion && (
          <motion.div className="card rule-suggest" role="region" aria-label="Rule suggestion" initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }}>
            <ListChecks size={22} weight="duotone" aria-hidden />
            <div className="rs-main">
              <b>You've put {suggestion.count} files like this in {suggestion.folder.split('/').pop()}.</b>
              <span className="route-note">File them there automatically next time? ({suggestion.examples.join(', ')})</span>
            </div>
            <AsyncButton className="btn primary" onRun={async () => {
              await api.ruleSave(null, suggestion.name, suggestion.matcher, suggestion.folder, 'file', true);
              setSuggestion(null);
              notify(`New rule: ${suggestion.name}. Change it any time in Rules.`);
            }}>Make it a rule</AsyncButton>
            <button className="btn ghost press" onClick={() => setSuggestion(null)}>Not now</button>
          </motion.div>
        )}
      </AnimatePresence>
      {items && items.length > 0 && (
        <div className="inbox-mode">
          <div className="seg" role="group" aria-label="Inbox view">
            <button type="button" className="press" aria-pressed={!grouped} onClick={() => setGrouped(false)} style={{ width: 'auto', padding: '0 12px' }}>Each file</button>
            <button type="button" className="press" aria-pressed={!!grouped} onClick={() => setGrouped(true)} style={{ width: 'auto', padding: '0 12px' }}>Sort in groups</button>
          </div>
          <span className="route-note">{items.length} waiting{grouped ? ': decide a whole group at once' : ''}</span>
        </div>
      )}
      {items && items.length > 0 && grouped ? <InboxGroups notify={notify} onChanged={load} /> : !items ? <Loading /> : items.length === 0 ? (
        <div className="empty"><Check size={26} aria-hidden /><div>Nothing waiting.</div></div>
      ) : (
        <ul className="inbox-list" aria-label="Files waiting">
          {items.map((i) => {
            const c = i.proposal?.classification;
            return (
              <li key={i.id} className="card inbox-item" data-course={c?.course ?? undefined}
                onPointerDown={(e) => { if (!i.present || (e.target as HTMLElement).closest('button, select, input, a')) return; dnd.begin(e, () => ({ kind: 'inbox', id: i.id, label: i.fileName })); }}>
                <div className="inbox-head">
                  <div style={{ minWidth: 0 }}>
                    <div className="inbox-name" title={i.srcPath}>{i.fileName}</div>
                    <div className="route-note">{bytes(i.size)} · arrived {whenIso(i.arrivedAt)}{c?.course ? ` · ${COURSE_NAME[c.course]}` : ''}</div>
                  </div>
                  {c && <div className="confidence" title="How sure Nest is. It only decides whether to ask; it never proves what a file is."><span style={{ width: `${Math.round(c.confidence * 100)}%` }} /><em>{Math.round(c.confidence * 100)}%</em></div>}
                </div>
                {!i.present ? (
                  <div className="notice"><CircleAlert size={16} aria-hidden /><span>This file is no longer where it arrived (moved or deleted outside Nest).</span></div>
                ) : (
                  <>
                    <p className="inbox-reason">{i.proposal?.reason}</p>
                    {c && c.evidence.length > 0 && (
                      <ul className="chips" aria-label="Evidence">{c.evidence.map((e, n) => <li key={n} title={e.detail}><b>{e.signal}</b> {e.detail}</li>)}</ul>
                    )}
                    {i.proposal?.route && <div className="suggest"><ArrowRight size={15} aria-hidden /><RouteLine route={i.proposal.route} /></div>}
                  </>
                )}
                <div className="pactions">
                  {i.present && i.proposal?.revisionOf && (
                    <button className="btn primary" onClick={() => act(() => api.inboxFile(i.id, { kind: 'newVersion', path: i.proposal!.revisionOf! }), `Saved as a new version of ${i.proposal!.revisionOf!.split('/').pop()}; the previous version is kept`)}>
                      <History size={16} /> Save as new version
                    </button>
                  )}
                  {canAccept(i) && <button className={`btn${i.proposal?.revisionOf ? '' : ' primary'}`} onClick={() => act(() => api.inboxFile(i.id, { kind: 'suggested' }), `Filed ${i.fileName}`)}><Check size={16} /> File as suggested</button>}
                  {i.present && <button className="btn" onClick={() => setChoosing(i)}>{teaching ? <ListChecks size={16} /> : <FolderTree size={16} />} Choose…</button>}
                  <button className="btn" onClick={() => act(() => api.inboxIgnore(i.id), 'Left in place')}><EyeOff size={16} /> {i.present ? 'Leave it' : 'Dismiss'}</button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {choosing && <FileDialog item={choosing} teaching={teaching} catalog={catalog} onClose={() => setChoosing(null)}
        onDone={(m, filedId) => { notify(m); load(); if (filedId) api.ruleSuggestion(filedId).then(setSuggestion).catch(() => {}); }} />}
    </div>
  );
}
