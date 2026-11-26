import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, ChevronRight, Clock, Copy, FolderSearch, GraduationCap, Star, Trash2, User } from 'lucide-react';
import type { Entry, ProfileSummary } from '@shull/shared-types';
import { api, isTauri } from '../api';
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
        onClick={() => { go(entry.path); if (entry.hasChildren && !open) toggle(entry.path, true); }} onPointerEnter={() => prefetch(entry.path)} title={entry.name}>
        <span className={`twisty${open ? ' open' : ''}`} onClick={(e) => { e.stopPropagation(); if (entry.hasChildren) toggle(entry.path); }} aria-hidden>
          {entry.hasChildren ? <ChevronRight size={15} /> : null}
        </span>
        {isCourse ? <CourseIcon course={entry.course} size={20} /> : <FileIcon kind="folder" open={cwd === entry.path} size={22} />}
        <span className="tname">{entry.name}</span>
      </button>
      {open && kids && kids.length > 0 && (
        <ul role="group">{kids.map((k) => <Node key={k.path} entry={k} cwd={cwd} depth={depth + 1} expanded={expanded} toggle={toggle} go={go} />)}</ul>
      )}
    </li>
  );
}

export function Sidebar({ profiles, active, onSwitch, cwd, go, view, onView, duplicates, onImport }: {
  profiles: ProfileSummary[]; active: ProfileSummary; onSwitch: (id: string) => void; cwd: string; go: (p: string) => void; view: View; onView: (v: View) => void; duplicates: number; onImport: () => void;
}) {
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
  const other = profiles.find((p) => !p.active);
  const courses = roots.filter((r) => r.course);
  const rest = roots.filter((r) => !r.course);

  return (
    <aside className="sidebar" aria-label="Library">
      <label className="profile-pick">
        <span className="avatar" aria-hidden>{active.kind === 'teaching' ? <GraduationCap size={15} /> : <User size={15} />}</span>
        <span className="sr-only">Profile</span>
        <select value={active.id} onChange={(e) => onSwitch(e.target.value)}>
          {profiles.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <ChevronDown size={17} className="chev" aria-hidden />
      </label>

      <div className="side-card side-scroll" ref={scrollRef} data-autoscroll>
        <div>
          <div className="side-title">Library</div>
          <button type="button" className="import-cta press" onClick={onImport}><FolderSearch size={17} /> Find &amp; import files…</button>
          <ul className="tree" role="tree" aria-label="Library folders">
            {[...courses, ...rest].map((r) => <Node key={r.path} entry={r} cwd={cwd} depth={0} expanded={expanded} toggle={toggle} go={go} />)}
          </ul>
          {roots.length === 0 && <div className="drop-hint" data-drop="">Your library is empty. Drag files or folders here.</div>}
          {other && (
            <>
              <div className="side-sep" />
              <button type="button" className="side-link press" onClick={() => onSwitch(other.id)} title={`Switch to the ${other.name} profile`}>
                {other.kind === 'teaching' ? <GraduationCap size={18} /> : <User size={18} />}<span>{other.name}</span>
              </button>
            </>
          )}
          <div className="side-sep" />
          <button type="button" className="side-link press" aria-current={view === 'favorites' ? 'page' : undefined} onClick={() => onView('favorites')}><Star size={18} /> Favorites</button>
          <button type="button" className="side-link press" aria-current={view === 'recent' ? 'page' : undefined} onClick={() => onView('recent')}><Clock size={18} /> Recent</button>
          <button type="button" className="side-link press" aria-current={view === 'duplicates' ? 'page' : undefined} onClick={() => onView('duplicates')}><Copy size={18} /> Duplicates {duplicates > 0 && <span className="n">({duplicates})</span>}</button>
          {isTauri && <button type="button" className="side-link press" onClick={() => api.openRecycleBin().catch(() => {})} title="Everything File Butler removes goes here and can be restored"><Trash2 size={18} /> Recycle Bin</button>}
        </div>
      </div>

      <div className="side-card sync-card">
        <h3>Sync &amp; Backup</h3>
        <div className="sync-row"><span className="chk"><Check size={12} strokeWidth={3.5} /></span> Local (Master)</div>
        <div className="sync-row"><span className="chk off" /> Google Drive (Backup)</div>
        <div className="sync-note">Backup arrives in Phase 4. Nothing is claimed as backed up until then.</div>
        <svg className="dunes" viewBox="0 0 300 60" preserveAspectRatio="none" aria-hidden>
          <path d="M0 40 C 60 18, 110 22, 170 34 S 260 52, 300 30 L300 60 L0 60 Z" />
          <path d="M0 52 C 70 34, 140 40, 200 50 S 270 58, 300 46 L300 60 L0 60 Z" />
        </svg>
      </div>
    </aside>
  );
}
