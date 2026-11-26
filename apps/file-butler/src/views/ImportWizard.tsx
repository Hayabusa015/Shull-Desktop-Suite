/* Find & Import: bring existing documents in from Downloads, a flash drive, Google Drive or any folder.
 * Steps: where → scanning → review → importing → done. Nothing is written until "Import". */
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Check, CircleCheck, Cloud, Copy, Download, FolderOpen, FolderSearch, History, Inbox, Library, Usb, X } from 'lucide-react';
import type { ImportPlan, ImportReport, ImportSource, PlanItem, ProfileSummary, ScanRoot } from '@shull/shared-types';
import { api, isTauri, onImportProgress, pickFolder } from '../api';
import { invalidate } from '../lib/cache';
import { bytes, when } from '../lib/format';
import { useSmoothScroll } from '../lib/smooth';
import { FileIcon } from '../components/FileIcon';

type Step = 'where' | 'scanning' | 'review' | 'importing' | 'done';
type Tab = 'ready' | 'needs' | 'duplicate' | 'older' | 'in-library';
const KIND_ICON: Record<string, JSX.Element> = { downloads: <Download size={22} />, drive: <Usb size={22} />, 'google-drive': <Cloud size={22} />, folder: <FolderOpen size={22} /> };
const TABS: { id: Tab; label: string; hint: string }[] = [
  { id: 'ready', label: 'Ready to file', hint: 'Recognized: WorkWork name and folder are known.' },
  { id: 'needs', label: 'Needs you', hint: 'Copied to "Imported - To Sort" and listed in the Inbox for you to identify.' },
  { id: 'duplicate', label: 'Exact copies', hint: 'Same content as another file in this import: only one is brought in.' },
  { id: 'older', label: 'Older versions', hint: 'A newer copy in the same folder is imported instead.' },
  { id: 'in-library', label: 'Already in library', hint: 'You already have this exact file.' },
];

export function ImportWizard({ profile, onClose, onView, go }: { profile: ProfileSummary; onClose: () => void; onView: (v: 'inbox') => void; go: (p: string) => void }) {
  const [step, setStep] = useState<Step>('where');
  const [sources, setSources] = useState<ImportSource[]>([]);
  const [chosen, setChosen] = useState<ScanRoot[]>([]);
  const [typed, setTyped] = useState('');
  const [images, setImages] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0, current: '', phase: '' });
  const [plan, setPlan] = useState<ImportPlan | null>(null);
  const [tab, setTab] = useState<Tab>('ready');
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [mode, setMode] = useState<'organize' | 'as-is'>(profile.kind === 'teaching' ? 'organize' : 'as-is');
  const [target, setTarget] = useState('Imported');
  const [cleanup, setCleanup] = useState(true);
  const [report, setReport] = useState<ImportReport | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  useSmoothScroll(listRef, [step, tab]);

  useEffect(() => { api.importSources().then((s) => { setSources(s); const dl = s.find((x) => x.kind === 'downloads'); if (dl) setChosen([{ path: dl.path, kind: dl.kind }]); }).catch(() => {}); }, []);
  useEffect(() => { let off = () => {}; onImportProgress((p) => setProgress({ done: p.done, total: p.total, current: p.current, phase: p.phase })).then((f) => (off = f)); return () => off(); }, []);
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && step !== 'scanning' && step !== 'importing') onClose(); }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [step, onClose]);

  const toggleSource = (s: ScanRoot) => setChosen((c) => (c.some((x) => x.path === s.path) ? c.filter((x) => x.path !== s.path) : [...c, s]));
  const addFolder = async () => {
    const p = isTauri ? await pickFolder() : typed.trim();
    if (p && !chosen.some((c) => c.path === p)) { setChosen((c) => [...c, { path: p, kind: 'folder' }]); setTyped(''); }
  };
  const scan = async () => {
    setErr(null); setStep('scanning'); setProgress({ done: 0, total: 0, current: '', phase: 'scan' });
    try {
      const p = await api.importScan(chosen, images);
      setPlan(p);
      setPicked(new Set(p.items.filter((i) => i.bucket === 'ready' || i.bucket === 'needs').map((i) => i.id)));
      setTab(p.items.some((i) => i.bucket === 'ready') ? 'ready' : 'needs');
      setStep('review');
    } catch (e) { setErr(String(e)); setStep('where'); }
  };
  const run = async () => {
    if (!plan) return;
    setErr(null); setStep('importing'); setProgress({ done: 0, total: picked.size, current: '', phase: 'import' });
    try {
      const r = await api.importExecute({ ids: [...picked], mode, target: mode === 'as-is' ? target.trim() || null : null, cleanupDownloads: plan.hasDownloads && cleanup });
      setReport(r); invalidate(); setStep('done');
    } catch (e) { setErr(String(e)); setStep('review'); }
  };

  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const i of plan?.items ?? []) c[i.bucket] = (c[i.bucket] ?? 0) + 1;
    return c;
  }, [plan]);
  const rows = (plan?.items ?? []).filter((i) => i.bucket === tab);
  const importable = (i: PlanItem) => i.bucket === 'ready' || i.bucket === 'needs';
  const chosenCount = picked.size;
  const downloadsLeftovers = plan ? plan.items.filter((i) => plan.roots.some((r) => r.kind === 'downloads' && i.source.startsWith(r.path))).length : 0;

  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label="Find and import documents">
      <div className="wizard enter" data-lenis-prevent>
        <header className="wiz-head">
          <div>
            <div className="wiz-kicker">Find &amp; Import</div>
            <h2>{step === 'where' ? 'Where are your documents?' : step === 'scanning' ? 'Looking for documents…' : step === 'review' ? 'Here’s what I found' : step === 'importing' ? 'Importing…' : 'Done'}</h2>
          </div>
          <ol className="wiz-steps" aria-label="Steps">
            {(['where', 'review', 'done'] as const).map((s, i) => (
              <li key={s} className={step === s || (s === 'review' && step === 'scanning') || (s === 'done' && step === 'importing') ? 'on' : ''}>{i + 1}. {s === 'where' ? 'Choose' : s === 'review' ? 'Review' : 'Import'}</li>
            ))}
          </ol>
          {step !== 'scanning' && step !== 'importing' && <button className="btn icon ghost press" aria-label="Close" onClick={onClose}><X size={18} /></button>}
        </header>

        {step === 'where' && (
          <div className="wiz-body">
            <p className="wiz-lead">Pick every place your files might be. File Butler only looks where you tick. Your flash drive and Google Drive are <b>only read</b>; nothing on them is changed.</p>
            <div className="src-grid">
              {sources.map((s) => {
                const on = chosen.some((c) => c.path === s.path);
                return (
                  <button key={s.path} type="button" className={`src press${on ? ' on' : ''}`} aria-pressed={on} onClick={() => toggleSource({ path: s.path, kind: s.kind })}>
                    <span className="src-icon">{KIND_ICON[s.kind] ?? <FolderOpen size={22} />}</span>
                    <span className="src-text"><b>{s.label}</b><span className="mono">{s.path}</span></span>
                    <span className={`check${on ? ' on' : ''}`}>{on ? <Check size={12} strokeWidth={3} /> : null}</span>
                  </button>
                );
              })}
              {chosen.filter((c) => c.kind === 'folder').map((c) => (
                <button key={c.path} type="button" className="src on press" aria-pressed onClick={() => toggleSource(c)}>
                  <span className="src-icon"><FolderOpen size={22} /></span>
                  <span className="src-text"><b>{c.path.split(/[\\/]/).filter(Boolean).pop()}</b><span className="mono">{c.path}</span></span>
                  <span className="check on"><Check size={12} strokeWidth={3} /></span>
                </button>
              ))}
            </div>
            <div className="inline-form">
              {isTauri ? <button className="btn press" onClick={addFolder}><FolderSearch size={16} /> Choose another folder…</button> : (
                <>
                  <input type="text" aria-label="Folder to search" placeholder="Folder to search" value={typed} onChange={(e) => setTyped(e.target.value)} style={{ minWidth: 280 }} />
                  <button className="btn press" onClick={addFolder} disabled={!typed.trim()}><FolderSearch size={16} /> Add folder</button>
                </>
              )}
              <label className="check"><input type="checkbox" checked={images} onChange={(e) => setImages(e.target.checked)} /> Include images</label>
            </div>
            {sources.length === 0 && <div className="route-note">No flash drive found. Plug it in and reopen, or choose a folder.</div>}
            {err && <div className="err" role="alert">{err}</div>}
            <footer className="wiz-foot">
              <span className="route-note">{chosen.length} place{chosen.length === 1 ? '' : 's'} chosen</span>
              <button className="btn primary press" disabled={!chosen.length} onClick={scan}>Find documents <ArrowRight size={16} /></button>
            </footer>
          </div>
        )}

        {(step === 'scanning' || step === 'importing') && (
          <div className="wiz-body center">
            <div className="wiz-progress"><span style={{ width: progress.total ? `${Math.round((progress.done / progress.total) * 100)}%` : undefined }} className={progress.total ? '' : 'indeterminate'} /></div>
            <div className="wiz-count" aria-live="polite">
              {step === 'scanning' ? (progress.phase === 'plan' ? `Found ${progress.done} documents. Checking names and duplicates…` : `Found ${progress.done} document${progress.done === 1 ? '' : 's'} so far`) : `Imported ${progress.done} of ${progress.total}`}
            </div>
            {progress.current && <div className="route-note mono">{progress.current}</div>}
          </div>
        )}

        {step === 'review' && plan && (
          <div className="wiz-body">
            <div className="buckets" role="tablist" aria-label="What was found">
              {TABS.map((t) => (
                <button key={t.id} role="tab" aria-selected={tab === t.id} className={`bucket press b-${t.id}`} onClick={() => setTab(t.id)} disabled={!counts[t.id]}>
                  <span className="n">{counts[t.id] ?? 0}</span><span>{t.label}</span>
                </button>
              ))}
            </div>
            <div className="route-note" style={{ margin: '6px 2px 10px' }}>{TABS.find((t) => t.id === tab)?.hint} Looked at {plan.scanned.toLocaleString()} documents{plan.truncated ? ' (stopped at the limit; scan fewer places at a time)' : ''}.</div>
            <div className="wiz-list" ref={listRef} data-autoscroll>
              <ul>
                {rows.length === 0 && <li className="route-note" style={{ padding: 16 }}>Nothing here.</li>}
                {rows.map((i) => (
                  <li key={i.id} className={`wrow${importable(i) && picked.has(i.id) ? ' on' : ''}`} data-course={i.course ?? undefined}>
                    {importable(i) ? (
                      <button type="button" className={`check${picked.has(i.id) ? ' on' : ''}`} aria-label={`${picked.has(i.id) ? 'Skip' : 'Import'} ${i.fileName}`}
                        onClick={() => setPicked((s) => { const n = new Set(s); n.has(i.id) ? n.delete(i.id) : n.add(i.id); return n; })}>{picked.has(i.id) ? <Check size={12} strokeWidth={3} /> : null}</button>
                    ) : <span style={{ width: 18 }} />}
                    <FileIcon kind={/\.pdf$/i.test(i.fileName) ? 'pdf' : /\.(docx?|odt|rtf)$/i.test(i.fileName) ? 'document' : /\.(pptx?|odp)$/i.test(i.fileName) ? 'presentation' : /\.(xlsx?|ods|csv)$/i.test(i.fileName) ? 'spreadsheet' : /\.(png|jpe?g|gif|webp|svg|heic|bmp|tiff?)$/i.test(i.fileName) ? 'image' : 'other'} size={26} />
                    <div className="wmain">
                      <div className="wname">{i.fileName}{i.destName && i.destName !== i.fileName && <span className="renamed"> → {i.destName}</span>}</div>
                      <div className="route-note">
                        {mode === 'organize' && i.destFolder ? <><span className="mono">{i.destFolder}</span> · </> : null}
                        {i.bucket === 'needs' || i.bucket === 'ready' ? (mode === 'as-is' ? 'copied keeping its folder' : i.reason) : i.reason}
                        {i.keptAs && <> · kept: <span className="mono">{i.keptAs.split(/[\\/]/).pop()}</span></>}
                      </div>
                    </div>
                    <div className="wmeta"><span>{bytes(i.size)}</span><span>{when(i.modified).split(',')[0]}</span></div>
                  </li>
                ))}
              </ul>
            </div>
            <div className="wiz-options">
              <div className="seg" role="group" aria-label="How to import">
                <button type="button" aria-pressed={mode === 'organize'} disabled={profile.kind !== 'teaching'} onClick={() => setMode('organize')} style={{ width: 'auto', padding: '0 12px' }}><Library size={15} /> Organize with WorkWork names</button>
                <button type="button" aria-pressed={mode === 'as-is'} onClick={() => setMode('as-is')} style={{ width: 'auto', padding: '0 12px' }}><Copy size={15} /> Keep my folders as they are</button>
              </div>
              {mode === 'as-is' && <label>Into library folder <input type="text" aria-label="Into library folder" value={target} onChange={(e) => setTarget(e.target.value)} style={{ width: 180 }} /></label>}
              {plan.hasDownloads && (
                <label className="check"><input type="checkbox" checked={cleanup} onChange={(e) => setCleanup(e.target.checked)} /> Then move the {downloadsLeftovers} leftover Downloads copies to the Recycle Bin (recoverable)</label>
              )}
            </div>
            {err && <div className="err" role="alert">{err}</div>}
            <footer className="wiz-foot">
              <button className="btn press" onClick={() => setStep('where')}>Back</button>
              <span className="route-note">{chosenCount} file{chosenCount === 1 ? '' : 's'} will be copied in. Nothing is overwritten.</span>
              <button className="btn primary press" disabled={!chosenCount && !(plan.hasDownloads && cleanup)} onClick={run}>Import {chosenCount ? chosenCount : ''} <ArrowRight size={16} /></button>
            </footer>
          </div>
        )}

        {step === 'done' && report && (
          <div className="wiz-body center">
            <CircleCheck size={54} className="done-icon" aria-hidden />
            <ul className="done-list">
              {report.filed > 0 && <li><Library size={16} /> <b>{report.filed}</b> filed with WorkWork names</li>}
              {report.copiedAsIs > 0 && <li><Copy size={16} /> <b>{report.copiedAsIs}</b> copied keeping their folders</li>}
              {report.toSort > 0 && <li><Inbox size={16} /> <b>{report.toSort}</b> waiting in the Inbox to be identified</li>}
              <li><History size={16} /> <b>{report.skipped}</b> skipped (copies, older versions, already in your library)</li>
              {report.cleaned > 0 && <li><Download size={16} /> <b>{report.cleaned}</b> leftover Downloads copies moved to the Recycle Bin</li>}
            </ul>
            {report.errors.length > 0 && <div className="err" role="alert">{report.errors.length} problem{report.errors.length === 1 ? '' : 's'}: {report.errors.slice(0, 3).join('; ')}</div>}
            <footer className="wiz-foot" style={{ justifyContent: 'center' }}>
              {report.toSort > 0 && <button className="btn press" onClick={() => { onClose(); onView('inbox'); }}><Inbox size={16} /> Open Inbox</button>}
              <button className="btn primary press" onClick={() => { onClose(); go(''); }}>Show my library</button>
            </footer>
          </div>
        )}
      </div>
    </div>
  );
}
