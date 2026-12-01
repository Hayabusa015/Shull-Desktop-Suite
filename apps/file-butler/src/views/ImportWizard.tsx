/* Find & Import: bring existing documents in from Downloads, a flash drive, Google Drive or any folder.
 * Steps: where → scanning → review → importing → done. Nothing is written until "Import". */
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Check, CircleCheck, Cloud, Copy, Download, FolderOpen, FolderSearch, History, Inbox, Library, Usb, X } from '../lib/icons';
import type { ImportPlan, ImportReport, ImportSource, PlanItem, ProfileSummary, ScanRoot } from '@shull/shared-types';
import { api, isTauri, onImportProgress, subscribe, pickFolder } from '../api';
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
  const [merge, setMerge] = useState(false);
  const [cleanup, setCleanup] = useState(true);
  const [report, setReport] = useState<ImportReport | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  useSmoothScroll(listRef, [step, tab]);

  useEffect(() => { api.importSources().then((s) => { setSources(s); const dl = s.find((x) => x.kind === 'downloads'); if (dl) setChosen([{ path: dl.path, kind: dl.kind }]); }).catch(() => {}); }, []);
  useEffect(() => subscribe(onImportProgress((p) => setProgress({ done: p.done, total: p.total, current: p.current, phase: p.phase }))), []);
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
      const r = await api.importExecute({ ids: [...picked], mode, target: mode === 'as-is' ? target.trim() || null : null, cleanupDownloads: plan.hasDownloads && cleanup, mergeContents: mode === 'as-is' && merge });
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

  const stepIndex = step === 'where' ? 0 : step === 'scanning' || step === 'review' ? 1 : 2;
  const title = step === 'where' ? 'Where are your documents?' : step === 'scanning' ? 'Looking for documents…' : step === 'review' ? 'Here’s what I found' : step === 'importing' ? 'Importing…' : 'All done';
  const sub = step === 'where' ? 'Tick every place your files might be. Your flash drive and Google Drive are only read; nothing on them changes.'
    : step === 'scanning' ? 'Reading names and checking for copies. Nothing is copied yet.'
    : step === 'review' ? 'Untick anything you don’t want. Nothing has been copied yet.'
    : step === 'importing' ? 'Copying and checking each file against its original.'
    : 'Everything below has been copied in and checked against its original.';
  const ICON_FOR: Record<Tab, JSX.Element> = { ready: <Library size={20} />, needs: <Inbox size={20} />, duplicate: <Copy size={20} />, older: <History size={20} />, 'in-library': <CircleCheck size={20} /> };
  const kindFor = (n: string) => (/\.pdf$/i.test(n) ? 'pdf' : /\.(docx?|odt|rtf)$/i.test(n) ? 'document' : /\.(pptx?|odp)$/i.test(n) ? 'presentation' : /\.(xlsx?|ods|csv)$/i.test(n) ? 'spreadsheet' : /\.(png|jpe?g|gif|webp|svg|heic|bmp|tiff?)$/i.test(n) ? 'image' : 'other') as 'pdf';

  return (
    <div className="overlay wiz-overlay" role="dialog" aria-modal="true" aria-label="Find and import documents">
      <div className="wizard enter" data-lenis-prevent>
        <header className="wiz-head">
          <div className="wiz-tile" aria-hidden><FolderSearch size={30} /></div>
          <div className="wiz-titles">
            <div className="wiz-kicker">Find &amp; Import</div>
            <h2>{title}</h2>
            <p>{sub}</p>
          </div>
          <ol className="wiz-steps" aria-label="Steps">
            {['Choose', 'Review', 'Import'].map((label, i) => (
              <li key={label} className={i === stepIndex ? 'on' : i < stepIndex ? 'past' : ''} aria-current={i === stepIndex ? 'step' : undefined}>
                <span className="dot">{i < stepIndex ? <Check size={12} strokeWidth={3} /> : i + 1}</span>{label}
              </li>
            ))}
          </ol>
          {step !== 'scanning' && step !== 'importing' && <button className="btn icon press" aria-label="Close" onClick={onClose}><X size={18} /></button>}
        </header>

        {step === 'where' && (
          <div className="wiz-body">
            <div className="src-grid">
              {sources.map((s) => {
                const on = chosen.some((c) => c.path === s.path);
                return (
                  <button key={s.path} type="button" className={`src press${on ? ' on' : ''}`} aria-pressed={on} onClick={() => toggleSource({ path: s.path, kind: s.kind })}>
                    <span className={`src-icon k-${s.kind}`}>{KIND_ICON[s.kind] ?? <FolderOpen size={22} />}</span>
                    <span className="src-text"><b>{s.label}</b><span className="mono">{s.path}</span></span>
                    <span className={`check${on ? ' on' : ''}`}>{on ? <Check size={12} strokeWidth={3} /> : null}</span>
                  </button>
                );
              })}
              {chosen.filter((c) => c.kind === 'folder').map((c) => (
                <button key={c.path} type="button" className="src on press" aria-pressed onClick={() => toggleSource(c)}>
                  <span className="src-icon k-folder"><FolderOpen size={22} /></span>
                  <span className="src-text"><b>{c.path.split(/[\\/]/).filter(Boolean).pop()}</b><span className="mono">{c.path}</span></span>
                  <span className="check on"><Check size={12} strokeWidth={3} /></span>
                </button>
              ))}
              {isTauri ? (
                <button type="button" className="src add press" onClick={addFolder}>
                  <span className="src-icon k-folder"><FolderSearch size={22} /></span>
                  <span className="src-text"><b>Choose another folder…</b><span>Any folder on this computer</span></span>
                </button>
              ) : (
                <div className="src add">
                  <span className="src-icon k-folder"><FolderSearch size={22} /></span>
                  <span className="src-text" style={{ gap: 6 }}>
                    <input type="text" aria-label="Folder to search" placeholder="Folder to search" value={typed} onChange={(e) => setTyped(e.target.value)} />
                    <button className="btn press" onClick={addFolder} disabled={!typed.trim()} style={{ height: 30 }}>Add folder</button>
                  </span>
                </div>
              )}
            </div>
            {sources.every((s) => s.kind !== 'drive') && <div className="notice"><Usb size={17} aria-hidden /><span>No flash drive found. Plug it in, close this and open it again, or choose its folder.</span></div>}
            {err && <div className="err" role="alert">{err}</div>}
            <footer className="wiz-foot">
              <label className="switch"><input type="checkbox" checked={images} onChange={(e) => setImages(e.target.checked)} /><span className="track" aria-hidden /> Include images</label>
              <span className="route-note">{chosen.length} place{chosen.length === 1 ? '' : 's'} chosen</span>
              <button className="btn primary press" disabled={!chosen.length} onClick={scan}>Find documents <ArrowRight size={16} /></button>
            </footer>
          </div>
        )}

        {(step === 'scanning' || step === 'importing') && (
          <div className="wiz-body center">
            <div className="wiz-pulse" aria-hidden>{step === 'scanning' ? <FolderSearch size={40} /> : <Library size={40} />}</div>
            <div className="wiz-count" aria-live="polite">
              {step === 'scanning' ? (progress.phase === 'plan' ? `Found ${progress.done} documents` : `Found ${progress.done} document${progress.done === 1 ? '' : 's'} so far`) : `Imported ${progress.done} of ${progress.total}`}
            </div>
            <div className="route-note">{step === 'scanning' && progress.phase === 'plan' ? 'Checking names, copies and versions…' : progress.current || '\u00a0'}</div>
            <div className="meter wiz-meter" aria-hidden><span style={{ width: progress.total ? `${Math.round((progress.done / progress.total) * 100)}%` : undefined }} className={progress.total ? '' : 'indeterminate'} /></div>
          </div>
        )}

        {step === 'review' && plan && (
          <div className="wiz-body">
            <div className="buckets" role="tablist" aria-label="What was found">
              {TABS.map((t) => (
                <button key={t.id} role="tab" aria-selected={tab === t.id} className={`bucket press b-${t.id}`} onClick={() => setTab(t.id)} disabled={!counts[t.id]}>
                  <span className="b-icon">{ICON_FOR[t.id]}</span>
                  <span className="n">{counts[t.id] ?? 0}</span><span className="b-label">{t.label}</span>
                </button>
              ))}
            </div>
            <section className="panel wiz-table">
              <div className="wiz-hint">{TABS.find((t) => t.id === tab)?.hint} <span className="route-note">Looked at {plan.scanned.toLocaleString()} documents{plan.truncated ? ' (stopped at the limit; scan fewer places at a time)' : ''}.{plan.onlineOnly ? ` ${plan.onlineOnly.toLocaleString()} file${plan.onlineOnly === 1 ? ' is' : 's are'} online-only in Google Drive and weren’t downloaded; to include them, right-click the folder in Drive → Offline access → Available offline, then scan again.` : ''}</span></div>
              <div className="wthead" role="row"><span /><span>Name</span><span>{tab === 'ready' || tab === 'needs' ? (mode === 'as-is' ? 'Goes to' : tab === 'ready' ? 'Files into' : 'Why') : 'Why'}</span><span>Size</span><span>Modified</span></div>
              <div className="wiz-list" ref={listRef} data-autoscroll>
                <ul>
                  {rows.length === 0 && <li className="route-note" style={{ padding: 16 }}>Nothing here.</li>}
                  {rows.map((i) => (
                    <li key={i.id} className={`wrow${importable(i) && picked.has(i.id) ? ' on' : ''}`} data-course={i.course ?? undefined}>
                      {importable(i) ? (
                        <button type="button" className={`check${picked.has(i.id) ? ' on' : ''}`} aria-label={`${picked.has(i.id) ? 'Skip' : 'Import'} ${i.fileName}`}
                          onClick={() => setPicked((x) => { const n = new Set(x); n.has(i.id) ? n.delete(i.id) : n.add(i.id); return n; })}>{picked.has(i.id) ? <Check size={12} strokeWidth={3} /> : null}</button>
                      ) : <span className="cbar" aria-hidden />}
                      <div className="wmain">
                        <FileIcon kind={kindFor(i.fileName)} size={28} />
                        <div style={{ minWidth: 0 }}>
                          <div className="wname">{i.fileName}{i.destName && i.destName !== i.fileName && mode === 'organize' && <span className="renamed"> → {i.destName}</span>}</div>
                          {i.keptAs && <div className="route-note">kept: <span className="mono">{i.keptAs.split(/[\\/]/).pop()}</span></div>}
                        </div>
                      </div>
                      <div className="wwhere">
                        {mode === 'organize' && i.destFolder ? <span className="mono">{i.destFolder}</span> : (i.bucket === 'needs' || i.bucket === 'ready') && mode === 'as-is' ? <span className="mono">{(target.trim() || 'Library')}/{merge ? '' : '<folder>/'}…</span> : <span>{i.reason}</span>}
                        {mode === 'organize' && i.destFolder && <div className="route-note">{i.reason}</div>}
                        {mode === 'organize' && i.bucket === 'needs' && <div className="route-note">{i.reason}</div>}
                      </div>
                      <span className="cell-muted">{bytes(i.size)}</span>
                      <span className="cell-muted">{when(i.modified).split(',')[0]}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </section>
            <div className="wiz-options panel">
              <div className="seg" role="group" aria-label="How to import">
                <button type="button" aria-pressed={mode === 'organize'} disabled={profile.kind !== 'teaching'} onClick={() => setMode('organize')}><Library size={15} /> Organize with WorkWork names</button>
                <button type="button" aria-pressed={mode === 'as-is'} onClick={() => setMode('as-is')}><Copy size={15} /> Keep my folders as they are</button>
              </div>
              {mode === 'as-is' && (
                <label className="switch" title="For a folder that's already organized the way you want, like SHULL Science in Google Drive">
                  <input type="checkbox" checked={merge} onChange={(e) => { setMerge(e.target.checked); setTarget(e.target.checked ? '' : 'Imported'); }} /><span className="track" aria-hidden />
                  Merge its folders into my library (Chemistry › Unit 6 goes into my Chemistry › Unit 6)
                </label>
              )}
              {mode === 'as-is' && <label className="inline-label">Into library folder <input type="text" aria-label="Into library folder" placeholder="Top of the library" value={target} onChange={(e) => setTarget(e.target.value)} /></label>}
              {plan.hasDownloads && (
                <label className="switch"><input type="checkbox" checked={cleanup} onChange={(e) => setCleanup(e.target.checked)} /><span className="track" aria-hidden /> Then move the {downloadsLeftovers} leftover Downloads copies to the Recycle Bin (recoverable)</label>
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
            <div className="wiz-pulse ok" aria-hidden><CircleCheck size={44} /></div>
            <ul className="done-list">
              {report.filed > 0 && <li><span className="b-icon"><Library size={18} /></span><span className="n">{report.filed}</span><span>filed with WorkWork names</span></li>}
              {report.copiedAsIs > 0 && <li><span className="b-icon"><Copy size={18} /></span><span className="n">{report.copiedAsIs}</span><span>copied keeping their folders</span></li>}
              {report.toSort > 0 && <li><span className="b-icon"><Inbox size={18} /></span><span className="n">{report.toSort}</span><span>waiting in the Inbox to be identified</span></li>}
              <li><span className="b-icon"><History size={18} /></span><span className="n">{report.skipped}</span><span>skipped (copies, older versions, already in your library)</span></li>
              {report.cleaned > 0 && <li><span className="b-icon"><Download size={18} /></span><span className="n">{report.cleaned}</span><span>leftover Downloads copies moved to the Recycle Bin</span></li>}
            </ul>
            {report.errors.length > 0 && <div className="err" role="alert">{report.errors.length} problem{report.errors.length === 1 ? '' : 's'}: {report.errors.slice(0, 3).join('; ')}</div>}
            <footer className="wiz-foot" style={{ justifyContent: 'center', borderTop: 0 }}>
              {report.toSort > 0 && <button className="btn press" onClick={() => { onClose(); onView('inbox'); }}><Inbox size={16} /> Open Inbox</button>}
              <button className="btn primary press" onClick={() => { onClose(); go(''); }}>Show my library <ArrowRight size={16} /></button>
            </footer>
          </div>
        )}
      </div>
    </div>
  );
}
