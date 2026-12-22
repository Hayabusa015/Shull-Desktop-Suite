import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Check, ChevronRight, Clock, Cloud, Copy, FolderSearch, GraduationCap, SidebarToggle, Star, Trash2, User, type Icon } from '../lib/icons';
import { glide } from '../lib/motion';
import type { BackupStatus, Entry, ProfileSummary } from '@shull/shared-types';
import { backupSummary } from '../lib/backup';
import { api, isLive, where, type SyncInfo } from '../api';
import { cached, load, onInvalidate, prefetch } from '../lib/cache';
import { useSmoothScroll } from '../lib/smooth';
import { CourseIcon, FileIcon } from './FileIcon';
import type { View } from './TitleBar';

function Node({ entry, cwd, depth, expanded, toggle, go }: {
  entry: Entry; cwd: string; depth: number; expanded: Set<string>; toggle: (p: string, open?: boolean) => void; go: (p: string) => void;
}) {
  const open = expanded.has(entry.path);
  const [kids, setKids] = useState<Entry[] | null>(() => cached(entry.path)?.filter((e) => e.kind === 'folder') ?? null);
  const ref = useRef<HTMLButtonElement>(null);
  const [version, setVersion] = useState(0);
  useEffect(() => onInvalidate(() => setVersion((v) => v + 1)), []);
  useEffect(() => { if (open) load(entry.path).then((e) => setKids(e.filter((x) => x.kind === 'folder'))).catch(() => setKids([])); }, [open, entry.path, version]);
  useEffect(() => {
    const el = ref.current;
    const h = () => toggle(entry.path, true);
    el?.addEventListener('dnd-expand', h);
    return () => el?.removeEventListener('dnd-expand', h);
  }, [entry.path, toggle]);
  const isCourse = depth === 0 && !!entry.course;
  return (
    <li role="treeitem" aria-expanded={entry.hasChildren ? open : undefined} aria-selected={cwd === entry.path}>
      <button ref={ref} type="button" className={`tree-row press${isCourse ? ' course' : ''}`} aria-current={cwd === entry.path}
        data-drop={entry.path} data-expand={entry.hasChildren ? '1' : undefined} data-course={entry.course ?? undefined}
        onClick={() => { go(entry.path); if (entry.hasChildren && !open) toggle(entry.path, true); }} onPointerEnter={() => prefetch(entry.path)} data-tip={entry.name}>
        <span className={`twisty${open ? ' open' : ''}`} onClick={(e) => { e.stopPropagation(); if (entry.hasChildren) toggle(entry.path); }} aria-hidden>
          {entry.hasChildren ? <ChevronRight size={15} /> : null}
        </span>
        {isCourse ? <CourseIcon course={entry.course} size={20} /> : <FileIcon kind="folder" open={cwd === entry.path} size={22} />}
        <span className="tname lbl">{entry.name}</span>
      </button>
      {open && kids && kids.length > 0 && (
        <ul role="group">{kids.map((k) => <Node key={k.path} entry={k} cwd={cwd} depth={depth + 1} expanded={expanded} toggle={toggle} go={go} />)}</ul>
      )}
    </li>
  );
}

function SideLink({ icon: I, label, on, onClick, tip, children }: { icon: Icon; label: string; on?: boolean; onClick: () => void; tip?: string; children?: ReactNode }) {
  return (
    <button type="button" className="side-link press" aria-current={on ? 'page' : undefined} onClick={onClick} data-tip={tip ?? label} aria-label={label}>
      {on && <motion.span layoutId="side-glow" className="side-glow" transition={glide} aria-hidden />}
      <I size={18} weight={on ? 'duotone' : 'regular'} />
      <span className="lbl">{label}</span>
      {children}
    </button>
  );
}

export function Sidebar({ profiles, active, onSwitch, cwd, go, view, onView, duplicates, onImport, rail = false, onToggleRail, backup, sync, onSync, onSearch }: {
  profiles: ProfileSummary[]; active: ProfileSummary; onSwitch: (id: string, path?: string) => void; sync: SyncInfo | null; onSync: () => void; onSearch: () => void; cwd: string; go: (p: string) => void; view: View; onView: (v: View) => void; duplicates: number; onImport: () => void;
  rail?: boolean; onToggleRail?: () => void; backup?: BackupStatus | null;
}) {
  const bk = backupSummary(backup ?? null);
  const folderBackup = backup?.destination?.kind === 'drive-desktop';
  const covered = backup ? Math.min(backup.tracked, folderBackup ? backup.written : backup.verified) : 0;
  const report = sync?.report;
  const linkLabel = !sync ? 'Checking setup…' : !sync.folder ? 'Connect another PC' : !report ? 'Checking linked folder…'
    : report.issues.length ? 'Sync needs attention' : report.moves?.length ? 'Review moved files' : 'Drive folder checked';
  const [roots, setRoots] = useState<Entry[]>([]);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const scrollRef = useRef<HTMLDivElement>(null);
  useSmoothScroll(scrollRef, [active.id]);
  const [version, setVersion] = useState(0);
  useEffect(() => onInvalidate(() => setVersion((v) => v + 1)), []);
  useEffect(() => { load('').then((e) => setRoots(e.filter((x) => x.kind === 'folder'))).catch(() => setRoots([])); }, [active.id, version]);
  useEffect(() => {
    // Keep the current folder's ancestors open.
    const parts = cwd.split('/').filter(Boolean);
    if (parts.length > 1) setExpanded((s) => { const n = new Set(s); parts.slice(0, -1).forEach((_, i) => n.add(parts.slice(0, i + 1).join('/'))); return n; });
  }, [cwd]);
  useEffect(() => setExpanded(new Set()), [active.id]);
  const toggle = (p: string, open?: boolean) => setExpanded((s) => { const n = new Set(s); (open ?? !n.has(p)) ? n.add(p) : n.delete(p); return n; });
  const [links, setLinks] = useState(new Map<string, string[]>());
  useEffect(() => {
    let live = true;
    api.libraryLinks().then(rows => { if (live) setLinks(new Map(rows)); }).catch(() => {});
    return () => { live = false; };
  }, [active.id, profiles.length, version]);
  const courses = roots.filter((r) => r.course);
  const rest = roots.filter((r) => !r.course);

  return (
    <aside className={`sidebar${rail ? ' rail' : ''}`} aria-label="Library">
      <div className="side-card side-scroll" ref={scrollRef} data-autoscroll>
        <div>
          <div className="side-title">
            <span className="lbl">Library</span>
            {onToggleRail && (
              <button type="button" className="rail-toggle press" onClick={onToggleRail} aria-label={rail ? 'Expand sidebar (Ctrl+B)' : 'Collapse sidebar (Ctrl+B)'} data-tip={rail ? 'Expand  Ctrl+B' : 'Collapse  Ctrl+B'}>
                <SidebarToggle size={18} />
              </button>
            )}
          </div>
          {where !== 'joined' && <button className="btn search-libraries" onClick={onSearch} aria-label="Search all files" data-tip="Search all files · Ctrl+K">
            <FolderSearch size={19} /><span className="lbl">Search all files</span>{!rail && <kbd>Ctrl K</kbd>}
          </button>}
          <button type="button" className="import-cta press" onClick={onImport} data-tip="Find & import files"><FolderSearch size={17} weight="duotone" /> <span className="lbl">Find &amp; import files…</span></button>
          {profiles.map(p => <div className="library-root" key={p.id}>
            <SideLink icon={p.kind === 'teaching' ? GraduationCap : User} label={p.name} on={p.active && cwd === ''}
              onClick={() => p.active ? go('') : onSwitch(p.id)} />
            {p.active ? <ul className="tree" role="tree" aria-label="Library folders">
              {[...courses, ...rest].map((r) => <Node key={r.path} entry={r} cwd={cwd} depth={0} expanded={expanded} toggle={toggle} go={go} />)}
            </ul> : !rail && links.get(p.id)?.map(path =>
              <button key={path} className="other-folder" onClick={() => onSwitch(p.id,path)}><FileIcon kind="folder" size={19} /><span>{path}</span></button>)}
          </div>)}
          {!roots.length && <div className="drop-hint" data-drop="">Drop files into {active.name}</div>}
          <div className="side-sep" />
          <SideLink icon={Star} label="Favorites" on={view === 'favorites'} onClick={() => onView('favorites')} />
          <SideLink icon={Clock} label="Recent" on={view === 'recent'} onClick={() => onView('recent')} />
          {/* In Content Factory's window these are in its menu. */}
          {where !== 'joined' && <SideLink icon={Copy} label="Duplicates" on={view === 'duplicates'} onClick={() => onView('duplicates')}>
            <AnimatePresence initial={false}>
              {duplicates > 0 && <motion.span key={duplicates} className="n count" initial={{ scale: 0.4, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.4, opacity: 0 }} transition={{ type: 'spring', stiffness: 700, damping: 18 }}>{duplicates}</motion.span>}
            </AnimatePresence>
          </SideLink>}
          {where !== 'joined' && active.kind === 'teaching' && <SideLink icon={Cloud} label="SHULL Science" tip="SHULL Science: the one place your documents are kept, in Google Drive" on={view === 'onehome'} onClick={() => onView('onehome')} />}
          {isLive && <SideLink icon={Trash2} label="Recycle Bin" tip="Recycle Bin: everything removed can be restored" onClick={() => { api.openRecycleBin().catch(() => {}); }} />}
        </div>
      </div>

      {/* SHULL Science itself needs neither: the status line says how it is. */}
      {!active.inDrive && <div className="sync-card">
        <h3 className="lbl">{active.name}</h3>
        <button className="sync-row as-link press" onClick={onSync} data-tip="Home and school sync">
          <Cloud size={17} className={report?.issues.length || report?.moves?.length ? 'link-warn' : report ? 'link-ok' : ''}/>
          <span className="lbl">{linkLabel}</span>
        </button>
        <button type="button" className="sync-row as-link press" onClick={() => onView('backup')} data-tip={`Google Drive: ${bk.short}`}>
          {bk.complete ? <span className="chk"><Check size={12} strokeWidth={3.5} /></span> : <span className={`chk off${bk.on ? ' pending' : ''}${bk.problem ? ' problem' : ''}`} />}
          <span className="lbl">Google Drive (Backup)</span>
        </button>
        {!rail && backup?.destination && backup.tracked > 0 && (
          <div className="backup-meter">
            <div>{folderBackup ? 'In Drive folder' : 'Cloud verified'}<b>{covered} / {backup.tracked}</b></div>
            <div className="copy-track" role="progressbar" aria-label={folderBackup ? 'In Drive folder' : 'Cloud verified'} aria-valuenow={covered} aria-valuemax={backup.tracked} aria-valuemin={0}>
              <i style={{width: (100 * covered / backup.tracked) + '%', background: bk.complete ? 'var(--accent)' : undefined}} />
            </div>
          </div>
        )}
        <div className="sync-note lbl">{bk.text}</div>
      </div>}
    </aside>
  );
}
