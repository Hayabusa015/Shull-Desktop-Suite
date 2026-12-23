import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  ArrowDown, ArrowUp, BookOpen, Check, ChevronRight, ClipboardCopy, ExternalLink, Filter, FolderOpen, FolderPlus, Home, Info,
  LayoutGrid, List, ListChecks, MoreHorizontal, PenLine, Plus, RefreshCw, Search, Trash2, X,
} from '../lib/icons';
import type { Entry, FolderSummary, IntakeStatus, ProfileSummary } from '@shull/shared-types';
import { api, isLive, pickFiles } from '../api';
import { cached, count, invalidate, load, onInvalidate, prefetch } from '../lib/cache';
import { oneAtATime } from '../lib/turns';
import { useDnd } from '../lib/dnd';
import { useSmoothScroll } from '../lib/smooth';
import { previewFor } from '../lib/preview';
import { bytes, when, whenShort } from '../lib/format';
import { copyText } from '../lib/copy';
import { remember, toggleFavorite, isFavorite } from './QuickFiles';
import { readPref, writePref } from '../lib/prefs';
import { ContextMenu, type MenuItem } from '../components/ContextMenu';
import { ConfirmDialog, NameDialog } from '../components/Dialogs';
import { CourseIcon, FileIcon, typeLabel } from '../components/FileIcon';
import { Loading } from '../components/Loading';
import { DetailsPanel } from './DetailsPanel';
import type { View } from '../components/TitleBar';
import { BulkRename } from '../components/BulkRename';

type SortKey = 'name' | 'kind' | 'modified' | 'size';
type Dialog = { type: 'rename'; entry: Entry } | { type: 'bulkRename'; paths: string[] } | { type: 'newFolder' } | { type: 'recycle'; paths: string[] } | null;
const COURSE: Record<string, string> = { chemistry: 'Chemistry', physics: 'Physics', geology: 'Geology' };
const courseAttr = (c: string | null | undefined) => (c ? { 'data-course': c } : {});

function Thumb({ entry, root }: { entry: Entry; root: string }) {
  const [src, setSrc] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (entry.kind === 'folder') return;
    const el = ref.current;
    if (!el) return;
    let live = true;
    // Render previews only when the tile scrolls into view.
    const io = new IntersectionObserver((xs) => {
      if (xs.some((x) => x.isIntersecting)) {
        io.disconnect();
        // Only show the shimmer if the preview is slow; cached previews appear without one.
        const t = setTimeout(() => live && setPending(true), 90);
        previewFor(entry, root, 200).then((u) => { clearTimeout(t); if (live) { setPending(false); setSrc(u); } }).catch(() => { clearTimeout(t); if (live) setPending(false); });
      }
    }, { rootMargin: '200px' });
    io.observe(el);
    return () => { live = false; io.disconnect(); };
  }, [entry.path, entry.modified, root]);
  const paper = src && (entry.kind === 'pdf' || entry.kind === 'document');
  return (
    <div ref={ref} className={`thumb${paper ? ' paper' : ''}${pending ? ' shimmer' : ''}${entry.kind === 'folder' ? ' folder-thumb' : ''}`}>
      {src ? <img src={src} alt="" loading="lazy" draggable={false} className={loaded ? 'in' : 'blurup'} onLoad={() => setLoaded(true)} />
        : entry.kind === 'folder' ? <span className="folder-stack" aria-hidden><span className="sheet s1" /><span className="sheet s2" /><FileIcon kind="folder" size={58} /></span>
        : <FileIcon kind={entry.kind} size={44} />}
    </div>
  );
}

const BK_LABEL: Record<string, string> = { verified: 'Backed up and verified in Google Drive', written: 'In your Google Drive folder (Drive for Desktop uploads it)', queued: 'Waiting to back up', failed: 'Couldn’t be backed up (see Backup)' };
function BackupDot({ state }: { state?: string }) {
  const label = state ? BK_LABEL[state] ?? state : 'Not backed up';
  return (
    <span className={`bk ${state ?? 'off'}`} aria-label={label} data-tip={label} data-tip-always>
      {state === 'verified' || state === 'written' ? <Check size={11} strokeWidth={3.5} /> : null}
    </span>
  );
}

export function Files({ profile, cwd, go, notify, onView, filterText, onImport }: {
  profile: ProfileSummary; cwd: string; go: (p: string) => void; notify: (m: string, undo?: () => void) => void; onView: (v: View) => void; filterText: string; onImport: () => void;
}) {
  const dnd = useDnd();
  const [entries, setEntries] = useState<Entry[]>(() => cached(cwd) ?? []);
  const [loading, setLoading] = useState(!cached(cwd));
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<FolderSummary | null>(null);
  const [intake, setIntake] = useState<IntakeStatus | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const selRef = useRef(selected); selRef.current = selected;
  const anchor = useRef<string | null>(null);
  // Kept versions per file in this folder (the Rev column).
  const [revs, setRevs] = useState<Record<string, number>>({});
  useEffect(() => { let live = true; api.revisionCounts(cwd).then((r) => live && setRevs(r)).catch(() => live && setRevs({})); return () => { live = false; }; }, [cwd, entries]);
  // Backup state per file (the Backup column).
  const [bks, setBks] = useState<Record<string, string>>({});
  useEffect(() => { if (profile.inDrive) return; let live = true; api.backupFileStates(cwd).then((r) => live && setBks(r)).catch(() => live && setBks({})); return () => { live = false; }; }, [cwd, entries, profile.inDrive]);
  // Rows and tiles enter in a short stagger when a folder opens, then never again while scrolling.
  const [fresh, setFresh] = useState(true);
  useEffect(() => { setFresh(true); const t = setTimeout(() => setFresh(false), 700); return () => clearTimeout(t); }, [cwd]);
  const pendingCollapse = useRef<string | null>(null);
  const [mode, setMode] = useState<'list' | 'grid'>(() => readPref('libraryMode', 'list'));
  const [sort, setSort] = useState<{ key: SortKey; asc: boolean }>(() => readPref('librarySort', { key: 'name' as SortKey, asc: true }));
  const [filter, setFilter] = useState('');
  const [showFilter, setShowFilter] = useState(false);
  const [tab, setTab] = useState<'resources' | 'overview'>('resources');
  const [showDetails, setShowDetails] = useState(() => readPref('libraryPreview', true));
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [version, setVersion] = useState(0);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => writePref('libraryMode', mode), [mode]);
  useEffect(() => writePref('librarySort', sort), [sort]);
  useEffect(() => writePref('libraryPreview', showDetails), [showDetails]);
  useEffect(() => onInvalidate(() => setVersion((v) => v + 1)), []);
  useSmoothScroll(scrollRef, [cwd, mode, tab]);

  const place = `${profile.id}|${cwd}`;
  const placeNow = useRef(place); placeNow.current = place;
  const summarize = useMemo(() => oneAtATime(() => count(profile.id, cwd)
    .then((s) => { if (placeNow.current === place) setSummary(s); }, () => { if (placeNow.current === place) setSummary(null); })), [place]); // eslint-disable-line react-hooks/exhaustive-deps
  const listed = useRef(place); // the place whose files are on screen
  useEffect(() => {
    let live = true;
    const show = (e: Entry[]) => { listed.current = place; setEntries(e); };
    const c = cached(cwd);
    if (c) { show(c); setLoading(false); } else setLoading(true);
    // The last folder's files stay a moment, so a quick answer doesn't flash. A slow one doesn't leave them under this folder's name.
    const late = c || listed.current === place ? undefined : setTimeout(() => show([]), 400);
    setError(null);
    load(cwd).then((e) => { if (!live) return; clearTimeout(late); show(e); setLoading(false); setSelected((s) => new Set([...s].filter((p) => e.some((x) => x.path === p)))); })
      .catch((e) => { if (live) { clearTimeout(late); setError(String(e)); show([]); setLoading(false); } });
    summarize();
    if (!cwd) api.intake().then((s) => live && setIntake(s)).catch(() => {});
    return () => { live = false; clearTimeout(late); };
  }, [place, version]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setSelected(new Set()); anchor.current = null; setTab('resources'); setFilter(''); }, [cwd]);
  useEffect(() => { scrollRef.current?.scrollTo({ top: 0 }); }, [cwd]);

  const q = (filterText || filter).trim().toLowerCase();
  const shown = useMemo(() => {
    const dir = sort.asc ? 1 : -1;
    return entries.filter((e) => !q || e.name.toLowerCase().includes(q)).sort((a, b) => {
      const fa = a.kind === 'folder', fb = b.kind === 'folder';
      if (fa !== fb) return fa ? -1 : 1;
      let c = 0;
      if (sort.key === 'name') c = a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
      if (sort.key === 'kind') c = a.kind.localeCompare(b.kind) || a.extension.localeCompare(b.extension);
      if (sort.key === 'modified') c = (a.modified ?? 0) - (b.modified ?? 0);
      if (sort.key === 'size') c = a.size - b.size;
      return c * dir || a.name.localeCompare(b.name);
    });
  }, [entries, q, sort]);
  const selectedEntries = shown.filter((e) => selected.has(e.path));
  const one = selectedEntries.length === 1 ? selectedEntries[0] : null;
  // The details come once a double-click would be over: earlier, they'd be under its second click.
  const chosen = selected.size > 0;
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    if (!chosen) { setSettled(false); return; }
    const t = setTimeout(() => setSettled(true), 350);
    return () => clearTimeout(t);
  }, [chosen]);
  useEffect(() => { if (settled) scrollRef.current?.querySelector('[data-entry][aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }); }, [settled]);

  // ---- selection: immediate on pointer down, like Explorer ----
  const pointerDown = (e: React.PointerEvent, entry: Entry) => {
    if (e.button !== 0) return;
    const paths = shown.map((x) => x.path);
    pendingCollapse.current = null;
    if (e.shiftKey && anchor.current) {
      const [a, b] = [paths.indexOf(anchor.current), paths.indexOf(entry.path)].sort((x, y) => x - y);
      setSelected(new Set(paths.slice(a, b + 1)));
    } else if (e.ctrlKey || e.metaKey) {
      setSelected((s) => { const n = new Set(s); n.has(entry.path) ? n.delete(entry.path) : n.add(entry.path); return n; });
      anchor.current = entry.path;
    } else if (!selRef.current.has(entry.path)) {
      setSelected(new Set([entry.path]));
      anchor.current = entry.path;
    } else {
      pendingCollapse.current = entry.path; // keep a multi-selection for dragging; collapse on click
    }
    dnd.begin(e, () => {
      const cur = selRef.current.has(entry.path) ? [...selRef.current] : [entry.path];
      const label = cur.length === 1 ? entry.name : `${cur.length} items`;
      return { kind: 'entries', paths: cur, label };
    });
  };
  const click = (e: React.MouseEvent, entry: Entry) => {
    if (dnd.suppressClick()) return;
    if (pendingCollapse.current === entry.path && !e.shiftKey && !e.ctrlKey && !e.metaKey) { setSelected(new Set([entry.path])); anchor.current = entry.path; }
    pendingCollapse.current = null;
  };

  const act = async (fn: () => Promise<unknown>, ok?: string) => { try { await fn(); if (ok) notify(ok); } catch (e) { notify(String(e)); } };
  const open = (e: Entry) => act(async () => {
    if (e.kind === 'folder') go(e.path); else await api.open(e.path);
    remember(profile.id,e.path,e.kind === 'folder');
  });
  const reveal = (e: Entry) => act(() => api.reveal(e.path));
  const copyPath = (e: Entry) => act(async () => copyText(await api.absolutePath(e.path)), 'Path copied');
  const addFiles = async () => {
    const files = await pickFiles();
    if (!files.length) return;
    const r = await api.importPaths(files, cwd);
    invalidate();
    const ok = r.filter((x) => x.dest).length, bad = r.filter((x) => x.error);
    notify(`${ok} item${ok === 1 ? '' : 's'} added${bad.length ? ` · ${bad.length} skipped: ${bad[0].error}` : ''}`);
  };

  const itemMenuItems = (e: Entry): MenuItem[] => {
    const many = selected.has(e.path) && selected.size > 1;
    const paths = many ? [...selected] : [e.path];
    return [
      { label: e.kind === 'folder' ? 'Open folder' : 'Open', icon: <ExternalLink size={16} />, onSelect: () => open(e), disabled: many },
      { label: isFavorite(profile.id,e.path) ? 'Remove from Favorites' : 'Add to Favorites', onSelect: () => toggleFavorite(profile.id,e.path,e.kind === 'folder'), disabled: many },
      { label: 'Show in Explorer', icon: <FolderOpen size={16} />, onSelect: () => reveal(e), disabled: many },
      'separator',
      many
        ? { label: `Rename ${paths.length} files…`, icon: <PenLine size={16} />, onSelect: () => setDialog({ type: 'bulkRename', paths }) }
        : { label: 'Rename…', icon: <PenLine size={16} />, onSelect: () => setDialog({ type: 'rename', entry: e }) },
      ...(profile.kind === 'teaching' && e.kind !== 'folder' ? [{ label: many ? 'Give Ember names…' : 'Give it its Ember name…', icon: <ListChecks size={16} />, onSelect: () => setDialog({ type: 'bulkRename', paths }) } as MenuItem] : []),
      { label: 'Copy path', icon: <ClipboardCopy size={16} />, onSelect: () => copyPath(e), disabled: many },
      { label: 'Details', icon: <Info size={16} />, onSelect: () => setShowDetails(true), disabled: many },
      'separator',
      { label: many ? `Move ${paths.length} items to Recycle Bin…` : 'Move to Recycle Bin…', icon: <Trash2 size={16} />, onSelect: () => setDialog({ type: 'recycle', paths }) },
    ];
  };
  const itemMenu = (e: Entry, ev: React.MouseEvent) => {
    ev.preventDefault();
    if (!selected.has(e.path)) { setSelected(new Set([e.path])); anchor.current = e.path; }
    setMenu({ x: ev.clientX, y: ev.clientY, items: itemMenuItems(e) });
  };
  const folderMenu = (x: number, y: number) => setMenu({ x, y, items: [
    { label: 'New folder…', icon: <FolderPlus size={16} />, onSelect: () => setDialog({ type: 'newFolder' }) },
    { label: 'Add files…', icon: <Plus size={16} />, onSelect: addFiles, disabled: !isLive },
    { label: 'Find & import files…', icon: <Search size={16} />, onSelect: onImport },
    { label: 'Show in Explorer', icon: <FolderOpen size={16} />, onSelect: () => act(() => api.reveal(cwd)), disabled: !cwd },
    { label: 'Copy path', icon: <ClipboardCopy size={16} />, onSelect: () => act(async () => copyText(await api.absolutePath(cwd)), 'Path copied') },
    'separator',
    { label: 'Refresh', icon: <RefreshCw size={16} />, onSelect: () => invalidate() },
  ] });

  const onKey = (ev: React.KeyboardEvent) => {
    if ((ev.target as HTMLElement).tagName === 'INPUT') return;
    const paths = shown.map((e) => e.path);
    const cur = anchor.current ? paths.indexOf(anchor.current) : -1;
    const cols = mode === 'grid' ? Math.max(1, Math.floor(((scrollRef.current?.clientWidth ?? 600) - 24) / 182)) : 1;
    const move = (d: number) => {
      const i = Math.max(0, Math.min(paths.length - 1, cur < 0 ? 0 : cur + d));
      const e = shown[i];
      if (!e) return;
      if (ev.shiftKey && anchor.current) { /* extend */ const a = Math.min(cur, i), b = Math.max(cur, i); setSelected(new Set(paths.slice(a, b + 1))); }
      else setSelected(new Set([e.path]));
      anchor.current = e.path;
      if (mode === 'list') rowVirtual.scrollToIndex(i, { align: 'auto' });
      else document.querySelector<HTMLElement>(`[data-entry="${CSS.escape(e.path)}"]`)?.scrollIntoView({ block: 'nearest' });
    };
    if (ev.key === 'ArrowDown') { ev.preventDefault(); move(cols); }
    else if (ev.key === 'ArrowUp') { ev.preventDefault(); move(-cols); }
    else if (ev.key === 'ArrowRight' && mode === 'grid') { ev.preventDefault(); move(1); }
    else if (ev.key === 'ArrowLeft' && mode === 'grid') { ev.preventDefault(); move(-1); }
    else if (ev.key === 'Enter' && one) { ev.preventDefault(); open(one); }
    else if (ev.key === 'Delete' && selected.size) { ev.preventDefault(); setDialog({ type: 'recycle', paths: [...selected] }); }
    else if (ev.key === 'F2' && one) { ev.preventDefault(); setDialog({ type: 'rename', entry: one }); }
    else if (ev.key === 'Backspace' && cwd) { ev.preventDefault(); go(cwd.split('/').slice(0, -1).join('/')); }
    else if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'a') { ev.preventDefault(); setSelected(new Set(paths)); }
    else if (ev.key === 'Escape') setSelected(new Set());
  };

  const rowVirtual = useVirtualizer({ count: mode === 'list' && tab === 'resources' ? shown.length : 0, getScrollElement: () => scrollRef.current, estimateSize: () => 50, overscan: 14 });
  const crumbs = cwd.split('/').filter(Boolean).map((n, i, a) => ({ name: n, path: a.slice(0, i + 1).join('/') }));
  const sortBtn = (key: SortKey, label: string) => (
    <button type="button" onClick={() => setSort((s) => ({ key, asc: s.key === key ? !s.asc : true }))} aria-sort={sort.key === key ? (sort.asc ? 'ascending' : 'descending') : undefined}>
      {label}{sort.key === key ? (sort.asc ? <ArrowUp size={13} /> : <ArrowDown size={13} />) : null}
    </button>
  );

  // ---- header ----
  const s = summary;
  const isUnit = s?.kind === 'unit';
  const covered = isUnit ? s!.sections.filter((x) => x.files > 0).length : 0;
  const pct = isUnit && s!.sections.length ? covered / s!.sections.length : s?.kind === 'course' && s.unitsTotal ? s.unitsPresent / s.unitsTotal : null;
  // The grid would shuffle its tiles, so there the details are always beside it.
  const displayDetails = showDetails && tab === 'resources' && (mode === 'grid' || settled);
  const heroCourse = s?.course ?? null;
  const title = !cwd ? `${profile.name} Library` : s?.title ?? crumbs[crumbs.length - 1]?.name ?? '';

  return (
    <div className="workspace-wrap" style={{ display: 'contents' }}>
      <div className="folder-bar">
        <nav className="crumbs" aria-label="Breadcrumb">
          <button type="button" className="press" aria-label="Library home" data-drop="" onClick={() => go('')} aria-current={!cwd ? 'page' : undefined}><Home size={18} /></button>
          <span className="sep"><ChevronRight size={16} /></span>
          <button type="button" className="press" data-drop="" onClick={() => go('')} aria-current={!cwd ? 'page' : undefined}>{profile.name}</button>
          {crumbs.map((c, i) => (
            <span key={c.path} style={{ display: 'contents' }}>
              <span className="sep"><ChevronRight size={16} /></span>
              <button type="button" className="press" data-drop={c.path} onPointerEnter={() => prefetch(c.path)} onClick={() => go(c.path)} aria-current={i === crumbs.length - 1 ? 'page' : undefined}>{c.name}</button>
            </span>
          ))}
        </nav>
        <div className="hero-actions">
          <button className="btn primary press" onClick={addFiles} disabled={!isLive} title={isLive ? 'Copy files into this folder (or drag them in from Explorer)' : 'Available in the desktop app'}><Plus size={17} /> Add</button>
          <button className="btn press" onClick={() => setDialog({ type: 'newFolder' })}><FolderPlus size={16} /> New folder</button>
          <button className="btn icon press" aria-label="Folder actions" onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); folderMenu(r.right - 220, r.bottom + 6); }}><MoreHorizontal size={18} /></button>
        </div>
      </div>

      <section className="hero" {...courseAttr(heroCourse)} aria-label="Folder summary">
        <div className="hero-main">
          <h1 className="page-title" title={title}>{title}</h1>
          <div className="hero-meta">
            <span>
              {heroCourse && <><b>{COURSE[heroCourse]}</b>{'  ·  '}</>}
              {s ? `${s.files.toLocaleString()} ${s.files === 1 ? 'resource' : 'resources'}` : '…'}
              {isUnit && `  ·  ${covered} of ${s!.sections.length} sections have files`}
              {s?.kind === 'course' && `  ·  ${s.unitsPresent} of ${s.unitsTotal} units have a folder`}
              {s && !isUnit && s.kind !== 'course' && `  ·  ${bytes(s.bytes)}`}
              {!cwd && intake && `  ·  ${intake.inbox} waiting in the Inbox`}
            </span>
          </div>
          {pct != null && <div className="meter" role="progressbar" aria-valuenow={Math.round(pct * 100)} aria-valuemin={0} aria-valuemax={100} aria-label="Sections with files"><span style={{ width: `${Math.round(pct * 100)}%` }} /></div>}
          {!cwd && intake && intake.watched === 0 && <div className="route-note">Not watching any folders yet. <button className="linkish" onClick={() => onView('settings')}>Watch Downloads</button> and new files will be organized as they arrive.</div>}
        </div>
      </section>

      <div className={`workspace${displayDetails ? '' : ' no-details'}`}>
        <div className="files-col">
          <section className={`panel files-panel${profile.inDrive ? ' one-home' : ''}`} aria-label="Contents">
            <div className="subbar">
              {isUnit ? <div className="seg-pill" role="tablist" aria-label="Folder views">
                <button role="tab" aria-selected={tab === 'resources'} className={`seg-pill__tab press${tab === 'resources' ? ' is-active' : ''}`} onClick={() => setTab('resources')}><FolderOpen size={17} /> Resources</button>
                <button role="tab" aria-selected={tab === 'overview'} className={`seg-pill__tab press${tab === 'overview' ? ' is-active' : ''}`} onClick={() => setTab('overview')}><BookOpen size={17} /> Unit Overview</button>
              </div> : <strong className="resources-title">Resources</strong>}
              <span className="grow" />
              {tab === 'resources' && (
                <>
                  {showFilter ? (
                    <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                      <input className="filter-input" autoFocus placeholder="Filter this folder" aria-label="Filter this folder" value={filter} onChange={(e) => setFilter(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') { setFilter(''); setShowFilter(false); } }} />
                      <button className="btn icon ghost press" aria-label="Close filter" onClick={() => { setFilter(''); setShowFilter(false); }}><X size={16} /></button>
                    </span>
                  ) : null}
                  <div className="seg" role="group" aria-label="View">
                    <button type="button" className="press" aria-pressed={mode === 'grid'} onClick={() => setMode('grid')} title="Thumbnail view" aria-label="Thumbnail view"><LayoutGrid size={17} /></button>
                    <button type="button" className="press" aria-pressed={mode === 'list'} onClick={() => setMode('list')} title="List view" aria-label="List view"><List size={17} /></button>
                  </div>
                  <select className="select" aria-label="Sort by" value={`${sort.key}:${sort.asc}`} onChange={(e) => { const [k, a] = e.target.value.split(':'); setSort({ key: k as SortKey, asc: a === 'true' }); }}>
                    <option value="name:true">Name ↑</option><option value="name:false">Name ↓</option>
                    <option value="modified:false">Newest</option><option value="modified:true">Oldest</option>
                    <option value="size:false">Largest</option><option value="kind:true">Type</option>
                  </select>
                  {!showFilter && <button className="btn icon press" aria-label="Filter" title="Filter (Ctrl+F)" onClick={() => setShowFilter(true)}><Filter size={17} /></button>}
                  <button className="btn icon press" aria-pressed={showDetails} aria-label="Details panel" title="Details panel" onClick={() => setShowDetails((v) => !v)}><Info size={17} /></button>
                </>
              )}
            </div>

            {tab === 'resources' && selected.size > 0 && (
              <div className="sel-bar" role="toolbar" aria-label="Selected items">
                <span className="n">{selected.size} selected</span>
                <button className="btn danger press" onClick={() => setDialog({ type: 'recycle', paths: [...selected] })}><Trash2 size={16} /> Move to Recycle Bin</button>
                <button className="btn icon ghost press" aria-label="Clear selection" title="Clear selection (Esc)" onClick={() => setSelected(new Set())}><X size={16} /></button>
              </div>
            )}
            <div className={`scroller${fresh ? ' fresh' : ''}`} ref={scrollRef} tabIndex={0} onKeyDown={onKey} data-autoscroll data-drop={cwd}
              role={tab === 'resources' ? (mode === 'list' ? 'grid' : 'listbox') : undefined} aria-multiselectable={tab === 'resources' ? 'true' : undefined}
              aria-label={`Contents of ${title}`}
              onContextMenu={(e) => { if ((e.target as HTMLElement).closest('[data-entry]')) return; e.preventDefault(); setSelected(new Set()); folderMenu(e.clientX, e.clientY); }}
              onPointerDown={(e) => { if (e.button === 0 && !(e.target as HTMLElement).closest('[data-entry]') && e.target === e.currentTarget) setSelected(new Set()); }}>
              <div>
                {tab === 'overview' && s && (
                  <div className="overview enter" {...courseAttr(heroCourse)}>
                    {s.sections.map((sec) => (
                      <button key={sec.code} type="button" className={`sec press${sec.files ? '' : ' zero'}`} onClick={() => { setFilter(`${sec.code} `); setShowFilter(true); setTab('resources'); }} title={`Show files for ${sec.code}`}>
                        <span className="code">{sec.code}</span><span className="t title">{sec.title}</span>
                        <span className="c short">{sec.files ? `${sec.files} file${sec.files === 1 ? '' : 's'}` : 'nothing yet'}</span>
                      </button>
                    ))}
                    {s.unitLevelFiles > 0 && <div className="sec" style={{ cursor: 'default' }}><span className="code">U{s.unit}</span><span className="t title">Unit-wide files</span><span className="c short">{s.unitLevelFiles} {s.unitLevelFiles === 1 ? 'file' : 'files'}</span></div>}
                    <div className="route-note" style={{ gridColumn: '1 / -1' }}>Choose a section to see files with that section code.</div>
                  </div>
                )}
                {tab === 'resources' && (error ? <div className="empty" role="alert">{error}</div>
                  : loading && !entries.length ? <Loading className="empty" />
                  : shown.length === 0 ? (
                    <div className="empty">
                      <FileIcon kind="folder" size={40} />
                      <div>{entries.length ? 'Nothing matches the filter.' : 'This folder is empty.'}</div>
                      {!entries.length && <div style={{ fontSize: 12 }}>{isLive ? 'Drag files here from Explorer, or use Add.' : 'Drag files here.'}</div>}
                      {!entries.length && !cwd && <button className="btn primary press" onClick={onImport} style={{ marginTop: 10 }}><Search size={16} /> Find &amp; import your existing files</button>}
                    </div>
                  ) : mode === 'list' ? (
                    <>
                      <div className="thead" role="row">
                        <span role="columnheader"><button type="button" aria-label={selected.size === shown.length ? 'Clear selection' : 'Select all'} onClick={() => setSelected(selected.size === shown.length ? new Set() : new Set(shown.map((x) => x.path)))}><span className={`check${selected.size && selected.size === shown.length ? ' on' : ''}`}>{selected.size && selected.size === shown.length ? <Check size={12} strokeWidth={3} /> : null}</span></button></span>
                        <span role="columnheader">{sortBtn('name', 'Name')}</span><span role="columnheader">{sortBtn('kind', 'Type')}</span><span role="columnheader">{sortBtn('modified', 'Modified')}</span>
                        <span role="columnheader" style={{ textAlign: 'right', paddingRight: 12 }}>{sortBtn('size', 'Size')}</span><span role="columnheader">Rev</span>{!profile.inDrive && <span role="columnheader">Backup</span>}
                      </div>
                      <div style={{ height: rowVirtual.getTotalSize(), position: 'relative' }}>
                        {rowVirtual.getVirtualItems().map((v) => {
                          const e = shown[v.index];
                          const sel = selected.has(e.path);
                          return (
                            <div key={e.path} role="row" data-entry={e.path} aria-selected={sel} className="trow" {...courseAttr(e.course)} data-drop={e.kind === 'folder' ? e.path : undefined}
                              style={{ position: 'absolute', top: 0, left: 0, right: 0, transform: `translateY(${v.start}px)`, ['--i' as string]: v.index }}
                              onPointerDown={(ev) => pointerDown(ev, e)} onClick={(ev) => click(ev, e)} onDoubleClick={() => open(e)} onContextMenu={(ev) => itemMenu(e, ev)}
                              onPointerEnter={e.kind === 'folder' ? () => prefetch(e.path) : undefined}>
                              <span role="gridcell"><span className={`check${sel ? ' on' : ''}`}>{sel ? <Check size={12} strokeWidth={3} className="draw" /> : null}</span></span>
                              <span className="nm" role="gridcell">{e.course && !cwd ? <CourseIcon course={e.course} size={21} /> : <FileIcon kind={e.kind} />}<span title={e.name}>{e.name}</span></span>
                              <span className="muted" role="gridcell">{e.kind === 'folder' ? 'Folder' : typeLabel(e.kind, e.extension)}</span>
                              <span className="muted" role="gridcell" title={when(e.modified)}>{whenShort(e.modified)}</span>
                              <span className="muted num" role="gridcell">{e.kind === 'folder' ? '' : bytes(e.size)}</span>
                              <span role="gridcell">{e.kind === 'folder' ? null : revs[e.path] ? (
                                <span className={`rev${revs[e.path] > 1 ? ' many' : ''}`} aria-label={`${revs[e.path]} version${revs[e.path] === 1 ? '' : 's'} kept`}>v{revs[e.path]}</span>
                              ) : <span className="rev" aria-label="not tracked yet">—</span>}</span>
                              {!profile.inDrive && <span role="gridcell">{e.kind === 'folder' ? null : <BackupDot state={bks[e.path]} />}</span>}
                            </div>
                          );
                        })}
                      </div>
                    </>
                  ) : (
                    <div className="grid">
                      {shown.map((e, i) => (
                        <div key={e.path} role="option" data-entry={e.path} aria-selected={selected.has(e.path)} className={`tile press${e.kind === 'folder' ? ' folder' : ''}`} style={{ ['--i' as string]: i }} {...courseAttr(e.course)} data-drop={e.kind === 'folder' ? e.path : undefined}
                          onPointerDown={(ev) => pointerDown(ev, e)} onClick={(ev) => click(ev, e)} onDoubleClick={() => open(e)} onContextMenu={(ev) => itemMenu(e, ev)} title={e.name}
                          onPointerEnter={e.kind === 'folder' ? () => prefetch(e.path) : undefined}>
                          <Thumb entry={e} root={profile.rootPath} />
                          <div className="tname" title={e.name}>{e.name}</div>
                          <div className="tmeta"><span>{e.kind === 'folder' ? 'Folder' : bytes(e.size)}</span><span>{when(e.modified).split(',')[0]}</span></div>
                        </div>
                      ))}
                    </div>
                  ))}
              </div>
            </div>
          </section>
        </div>

        {displayDetails && (
          <DetailsPanel onClose={() => setShowDetails(false)} entry={one} count={selected.size} profile={profile} summary={summary} onOpen={open} onReveal={reveal}
            onRename={(e) => setDialog({ type: 'rename', entry: e })} menuFor={(e, x, y) => setMenu({ x, y, items: itemMenuItems(e) })} onView={onView} notify={notify} go={go} />
        )}
      </div>

      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
      {dialog?.type === 'rename' && (
        <NameDialog title="Rename" label="New name" initial={dialog.entry.name} confirm="Rename"
          hint="Renaming can break links elsewhere (Classroom posts, bookmarks). Nest refuses names Windows can't store."
          onClose={() => setDialog(null)} onSubmit={async (v) => { await api.rename(dialog.entry.path, v); invalidate(); notify('Renamed'); }} />
      )}
      {dialog?.type === 'bulkRename' && (
        <BulkRename paths={dialog.paths} teaching={profile.kind === 'teaching'} onClose={() => setDialog(null)}
          onDone={(m, undo) => { setDialog(null); invalidate(); notify(m, undo ? () => { undo(); setTimeout(invalidate, 300); } : undefined); }} />
      )}
      {dialog?.type === 'newFolder' && (
        <NameDialog title="New folder" label="Folder name" initial="" confirm="Create" onClose={() => setDialog(null)} onSubmit={async (v) => { await api.createFolder(cwd, v); invalidate(); }} />
      )}
      {dialog?.type === 'recycle' && (
        <ConfirmDialog title="Move to Recycle Bin?" confirm="Move to Recycle Bin" onClose={() => setDialog(null)}
          body={<>{dialog.paths.length === 1 ? <strong>{dialog.paths[0].split('/').pop()}</strong> : `${dialog.paths.length} items`} will go to the Windows Recycle Bin. You can restore from there. Nest never deletes permanently.</>}
          onConfirm={async () => { const n = await api.recycle(dialog.paths); setSelected(new Set()); invalidate(); notify(`${n} item${n === 1 ? '' : 's'} moved to the Recycle Bin`); }} />
      )}
    </div>
  );
}

export { useCallback };
