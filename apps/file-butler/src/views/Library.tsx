import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  ArrowDown, ArrowUp, ChevronDown, ChevronRight, ClipboardCopy, ExternalLink, FolderOpen, FolderPlus, Info, LayoutGrid, List,
  PanelRightClose, PanelRightOpen, PenLine, RefreshCw, Trash2,
} from 'lucide-react';
import type { Entry, ProfileSummary, Properties } from '@shull/shared-types';
import { api, imageUrl } from '../api';
import { KindIcon } from '../components/KindIcon';
import { ContextMenu, type MenuItem } from '../components/ContextMenu';
import { ConfirmDialog, NameDialog } from '../components/Dialogs';
import { bytes, joinPath, KIND_LABEL, when } from '../lib/format';
import { readPref, writePref } from '../lib/prefs';

type SortKey = 'name' | 'kind' | 'modified' | 'size';
type Dialog = { type: 'rename'; entry: Entry } | { type: 'newFolder' } | { type: 'recycle'; paths: string[] } | null;

const courseAttr = (e: { course: string | null }) => (e.course ? { 'data-course': e.course } : {});

/* ---------- folder tree (lazy) ---------- */
function TreeNode({ entry, cwd, expanded, toggle, go, version }: {
  entry: Entry; cwd: string; expanded: Set<string>; toggle: (p: string) => void; go: (p: string) => void; version: number;
}) {
  const open = expanded.has(entry.path);
  const [kids, setKids] = useState<Entry[] | null>(null);
  useEffect(() => { if (open) api.tree(entry.path).then(setKids).catch(() => setKids([])); }, [open, entry.path, version]);
  return (
    <li role="treeitem" aria-expanded={entry.hasChildren ? open : undefined} aria-selected={cwd === entry.path}>
      <button type="button" className="tree-row" aria-current={cwd === entry.path} {...courseAttr(entry)} onClick={() => go(entry.path)} title={entry.name}>
        <span className="twisty" onClick={(e) => { e.stopPropagation(); if (entry.hasChildren) toggle(entry.path); }} aria-hidden>
          {entry.hasChildren ? (open ? <ChevronDown size={14} /> : <ChevronRight size={14} />) : null}
        </span>
        {entry.course && entry.path.indexOf('/') < 0 ? <span className="cmark" aria-hidden /> : null}
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{entry.name}</span>
      </button>
      {open && kids && kids.length > 0 && (
        <ul role="group">{kids.map((k) => <TreeNode key={k.path} entry={k} cwd={cwd} expanded={expanded} toggle={toggle} go={go} version={version} />)}</ul>
      )}
    </li>
  );
}

function Thumb({ entry, root, big }: { entry: Entry; root: string; big?: boolean }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setSrc(null);
    if (entry.kind === 'image') imageUrl(joinPath(root, entry.path)).then((u) => live && setSrc(u));
    return () => { live = false; };
  }, [entry.path, entry.kind, root]);
  return src ? <img src={src} alt="" loading="lazy" draggable={false} /> : <KindIcon kind={entry.kind} size={big ? 56 : 40} />;
}

/* ---------- preview / properties panel ---------- */
function PreviewPanel({ selected, root, onOpen, onReveal, onRename, onRecycle }: {
  selected: Entry[]; root: string; onOpen: (e: Entry) => void; onReveal: (e: Entry) => void; onRename: (e: Entry) => void; onRecycle: () => void;
}) {
  const [props, setProps] = useState<Properties | null>(null);
  const [hashing, setHashing] = useState(false);
  const one = selected.length === 1 ? selected[0] : null;
  useEffect(() => { setProps(null); if (one) api.properties(one.path).then(setProps).catch(() => setProps(null)); }, [one?.path]);
  if (!one) {
    return (
      <aside className="preview" aria-label="Details">
        {selected.length > 1 ? (
          <>
            <h3>{selected.length} items selected</h3>
            <p className="page-sub" style={{ margin: '6px 0 14px' }}>{bytes(selected.reduce((s, e) => s + e.size, 0))} in files</p>
            <button className="btn" onClick={onRecycle}><Trash2 size={16} /> Move to Recycle Bin</button>
          </>
        ) : <div className="empty"><Info size={22} aria-hidden /> Select a file to see its details.</div>}
      </aside>
    );
  }
  return (
    <aside className="preview" aria-label="Details" {...courseAttr(one)}>
      <h3>{one.name}</h3>
      <div style={{ color: 'var(--text-muted)', fontSize: 12.5 }}>{KIND_LABEL[one.kind]}{one.extension ? ` · .${one.extension}` : ''}</div>
      <div className="pthumb"><Thumb entry={one} root={root} big /></div>
      <dl>
        <dt>Location</dt><dd>{one.path.split('/').slice(0, -1).join(' / ') || 'Library root'}</dd>
        {one.kind !== 'folder' && (<><dt>Size</dt><dd>{bytes(one.size)}</dd></>)}
        {one.kind === 'folder' && props && (<><dt>Items</dt><dd>{props.itemCount}</dd></>)}
        <dt>Modified</dt><dd>{when(one.modified)}</dd>
        {props && (<><dt>Created</dt><dd>{when(props.created)}</dd></>)}
        {props?.readOnly && (<><dt>Attributes</dt><dd>Read-only</dd></>)}
        {one.course && (<><dt>Course</dt><dd style={{ color: 'var(--course-text)', textTransform: 'capitalize' }}>{one.course}</dd></>)}
        {props?.sha256 && (<><dt>SHA-256</dt><dd className="mono">{props.sha256}</dd></>)}
      </dl>
      <div className="pactions">
        <button className="btn primary" onClick={() => onOpen(one)}>{one.kind === 'folder' ? <FolderOpen size={16} /> : <ExternalLink size={16} />} Open</button>
        <button className="btn" onClick={() => onReveal(one)}><FolderOpen size={16} /> Show in Explorer</button>
        <button className="btn" onClick={() => onRename(one)}><PenLine size={16} /> Rename</button>
        {one.kind !== 'folder' && !props?.sha256 && (
          <button className="btn" disabled={hashing} onClick={async () => { setHashing(true); try { setProps(await api.properties(one.path, true)); } finally { setHashing(false); } }}>
            {hashing ? 'Hashing…' : 'Compute SHA-256'}
          </button>
        )}
      </div>
      <div className="soon">Revision history, resource relationships and backup status for this file arrive with Phases 3 and 4.</div>
    </aside>
  );
}

/* ---------- library ---------- */
export function Library({ profile, query, notify }: { profile: ProfileSummary; query: string; notify: (m: string) => void }) {
  const [cwd, setCwd] = useState('');
  const [entries, setEntries] = useState<Entry[]>([]);
  const [roots, setRoots] = useState<Entry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const anchor = useRef<string | null>(null);
  const [mode, setMode] = useState<'list' | 'grid'>(() => readPref('libraryMode', 'list'));
  const [sort, setSort] = useState<{ key: SortKey; asc: boolean }>(() => readPref('librarySort', { key: 'name' as SortKey, asc: true }));
  const [kind, setKind] = useState('all');
  const [filter, setFilter] = useState('');
  const [showPreview, setShowPreview] = useState(() => readPref('libraryPreview', true));
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [version, setVersion] = useState(0);
  const filesRef = useRef<HTMLDivElement>(null);

  useEffect(() => writePref('libraryMode', mode), [mode]);
  useEffect(() => writePref('librarySort', sort), [sort]);
  useEffect(() => writePref('libraryPreview', showPreview), [showPreview]);
  useEffect(() => { setCwd(''); setExpanded(new Set()); }, [profile.id]);

  const load = useCallback(async () => {
    try {
      setError(null);
      const [list, top] = await Promise.all([api.list(cwd), api.tree('')]);
      setEntries(list);
      setRoots(top);
      setSelected((s) => new Set([...s].filter((p) => list.some((e) => e.path === p))));
    } catch (e) {
      setError(String(e));
      setEntries([]);
    }
  }, [cwd, profile.id]);
  useEffect(() => { load(); }, [load, version]);
  const refresh = () => setVersion((v) => v + 1);

  const go = (p: string) => {
    setCwd(p);
    setSelected(new Set());
    anchor.current = null;
    const parts = p.split('/').filter(Boolean);
    setExpanded((s) => { const n = new Set(s); parts.slice(0, -1).forEach((_, i) => n.add(parts.slice(0, i + 1).join('/'))); return n; });
  };

  const q = (query || filter).trim().toLowerCase();
  const shown = useMemo(() => {
    const list = entries.filter((e) => (kind === 'all' || e.kind === kind) && (!q || e.name.toLowerCase().includes(q)));
    const dir = sort.asc ? 1 : -1;
    return list.sort((a, b) => {
      const fa = a.kind === 'folder', fb = b.kind === 'folder';
      if (fa !== fb) return fa ? -1 : 1;
      let c = 0;
      if (sort.key === 'name') c = a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
      if (sort.key === 'kind') c = a.kind.localeCompare(b.kind) || a.extension.localeCompare(b.extension);
      if (sort.key === 'modified') c = (a.modified ?? 0) - (b.modified ?? 0);
      if (sort.key === 'size') c = a.size - b.size;
      return c * dir || a.name.localeCompare(b.name);
    });
  }, [entries, kind, q, sort]);
  const selectedEntries = shown.filter((e) => selected.has(e.path));

  const select = (e: Entry, ev: React.MouseEvent | React.KeyboardEvent) => {
    const paths = shown.map((x) => x.path);
    if (ev.shiftKey && anchor.current) {
      const [a, b] = [paths.indexOf(anchor.current), paths.indexOf(e.path)].sort((x, y) => x - y);
      setSelected(new Set(paths.slice(a, b + 1)));
    } else if (ev.ctrlKey || ev.metaKey) {
      setSelected((s) => { const n = new Set(s); n.has(e.path) ? n.delete(e.path) : n.add(e.path); return n; });
      anchor.current = e.path;
    } else {
      setSelected(new Set([e.path]));
      anchor.current = e.path;
    }
  };

  const act = async (fn: () => Promise<unknown>, ok?: string) => {
    try { await fn(); if (ok) notify(ok); } catch (e) { notify(String(e)); }
  };
  const open = (e: Entry) => (e.kind === 'folder' ? go(e.path) : act(() => api.open(e.path)));
  const reveal = (e: Entry) => act(() => api.reveal(e.path));
  const copyPath = (e: Entry) => act(async () => navigator.clipboard.writeText(await api.absolutePath(e.path)), 'Path copied');

  const itemMenu = (e: Entry, ev: React.MouseEvent) => {
    ev.preventDefault();
    if (!selected.has(e.path)) { setSelected(new Set([e.path])); anchor.current = e.path; }
    const many = selected.has(e.path) && selected.size > 1;
    const paths = many ? [...selected] : [e.path];
    setMenu({
      x: ev.clientX, y: ev.clientY, items: [
        { label: e.kind === 'folder' ? 'Open folder' : 'Open', icon: <ExternalLink size={16} />, onSelect: () => open(e), disabled: many },
        { label: 'Show in Explorer', icon: <FolderOpen size={16} />, onSelect: () => reveal(e), disabled: many },
        'separator',
        { label: 'Rename…', icon: <PenLine size={16} />, onSelect: () => setDialog({ type: 'rename', entry: e }), disabled: many },
        { label: 'Copy path', icon: <ClipboardCopy size={16} />, onSelect: () => copyPath(e), disabled: many },
        { label: 'Properties', icon: <Info size={16} />, onSelect: () => setShowPreview(true), disabled: many },
        'separator',
        { label: many ? `Move ${paths.length} items to Recycle Bin…` : 'Move to Recycle Bin…', icon: <Trash2 size={16} />, onSelect: () => setDialog({ type: 'recycle', paths }) },
      ],
    });
  };
  const blankMenu = (ev: React.MouseEvent) => {
    if ((ev.target as HTMLElement).closest('[data-entry]')) return;
    ev.preventDefault();
    setSelected(new Set());
    setMenu({ x: ev.clientX, y: ev.clientY, items: [
      { label: 'New folder…', icon: <FolderPlus size={16} />, onSelect: () => setDialog({ type: 'newFolder' }) },
      { label: 'Refresh', icon: <RefreshCw size={16} />, onSelect: refresh },
    ] });
  };

  const onKey = (ev: React.KeyboardEvent) => {
    if ((ev.target as HTMLElement).tagName === 'INPUT') return;
    const paths = shown.map((e) => e.path);
    const cur = anchor.current ? paths.indexOf(anchor.current) : -1;
    const cols = mode === 'grid' ? Math.max(1, Math.floor((filesRef.current?.clientWidth ?? 600) / 162)) : 1;
    const move = (d: number) => {
      const i = Math.max(0, Math.min(paths.length - 1, cur < 0 ? 0 : cur + d));
      const e = shown[i];
      if (e) { select(e, ev); document.querySelector<HTMLElement>(`[data-entry="${CSS.escape(e.path)}"]`)?.scrollIntoView({ block: 'nearest' }); }
    };
    if (ev.key === 'ArrowDown') { ev.preventDefault(); move(cols); }
    else if (ev.key === 'ArrowUp') { ev.preventDefault(); move(-cols); }
    else if (ev.key === 'ArrowRight' && mode === 'grid') { ev.preventDefault(); move(1); }
    else if (ev.key === 'ArrowLeft' && mode === 'grid') { ev.preventDefault(); move(-1); }
    else if (ev.key === 'Enter' && selectedEntries.length === 1) { ev.preventDefault(); open(selectedEntries[0]); }
    else if (ev.key === 'Delete' && selected.size) { ev.preventDefault(); setDialog({ type: 'recycle', paths: [...selected] }); }
    else if (ev.key === 'F2' && selectedEntries.length === 1) { ev.preventDefault(); setDialog({ type: 'rename', entry: selectedEntries[0] }); }
    else if (ev.key === 'Backspace' && cwd) { ev.preventDefault(); go(cwd.split('/').slice(0, -1).join('/')); }
    else if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'a') { ev.preventDefault(); setSelected(new Set(paths)); }
    else if (ev.key === 'Escape') setSelected(new Set());
  };

  const rowVirtual = useVirtualizer({ count: mode === 'list' ? shown.length : 0, getScrollElement: () => filesRef.current, estimateSize: () => 40, overscan: 12 });
  const crumbs = [{ name: profile.name, path: '' }, ...cwd.split('/').filter(Boolean).map((n, i, a) => ({ name: n, path: a.slice(0, i + 1).join('/') }))];
  const sortBtn = (key: SortKey, label: string) => (
    <button type="button" onClick={() => setSort((s) => ({ key, asc: s.key === key ? !s.asc : true }))} aria-sort={sort.key === key ? (sort.asc ? 'ascending' : 'descending') : undefined}>
      {label}{sort.key === key && (sort.asc ? <ArrowUp size={12} /> : <ArrowDown size={12} />)}
    </button>
  );
  const kinds = [...new Set(entries.map((e) => e.kind))].sort();

  return (
    <div className="library" style={showPreview ? undefined : { gridTemplateColumns: '250px 1fr' }}>
      <nav className="tree" aria-label="Folders">
        <ul role="tree" aria-label="Library folders">
          <li role="treeitem" aria-selected={cwd === ''}>
            <button type="button" className="tree-row" aria-current={cwd === ''} onClick={() => go('')}>
              <span className="twisty" aria-hidden><FolderOpen size={14} /></span>{profile.name} library
            </button>
          </li>
          {roots.map((r) => (
            <TreeNode key={r.path} entry={r} cwd={cwd} expanded={expanded} version={version}
              toggle={(p) => setExpanded((s) => { const n = new Set(s); n.has(p) ? n.delete(p) : n.add(p); return n; })} go={go} />
          ))}
        </ul>
      </nav>

      <section className="pane" aria-label="Files">
        <nav className="crumbs" aria-label="Breadcrumb">
          {crumbs.map((c, i) => (
            <span key={c.path} style={{ display: 'contents' }}>
              {i > 0 && <ChevronRight size={14} aria-hidden style={{ color: 'var(--text-muted)' }} />}
              <button type="button" aria-current={i === crumbs.length - 1 ? 'page' : undefined} onClick={() => go(c.path)}>{c.name}</button>
            </span>
          ))}
        </nav>
        <div className="toolbar" role="toolbar" aria-label="Library tools">
          <input type="search" placeholder="Filter this folder" aria-label="Filter this folder" value={filter} onChange={(e) => setFilter(e.target.value)} />
          <select aria-label="Show kind" value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="all">All kinds</option>
            {kinds.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
          </select>
          <select aria-label="Sort by" value={`${sort.key}:${sort.asc}`} onChange={(e) => { const [k, a] = e.target.value.split(':'); setSort({ key: k as SortKey, asc: a === 'true' }); }}>
            <option value="name:true">Name A–Z</option><option value="name:false">Name Z–A</option>
            <option value="modified:false">Newest first</option><option value="modified:true">Oldest first</option>
            <option value="size:false">Largest first</option><option value="size:true">Smallest first</option>
            <option value="kind:true">Kind</option>
          </select>
          <span className="grow" />
          <button type="button" className="btn" onClick={() => setDialog({ type: 'newFolder' })}><FolderPlus size={16} /> New folder</button>
          <button type="button" className="icon-btn" onClick={refresh} title="Refresh" aria-label="Refresh"><RefreshCw size={17} /></button>
          <div className="seg" role="group" aria-label="View">
            <button type="button" aria-pressed={mode === 'list'} onClick={() => setMode('list')} title="List view" aria-label="List view"><List size={17} /></button>
            <button type="button" aria-pressed={mode === 'grid'} onClick={() => setMode('grid')} title="Thumbnail view" aria-label="Thumbnail view"><LayoutGrid size={17} /></button>
          </div>
          <button type="button" className="icon-btn" aria-pressed={showPreview} onClick={() => setShowPreview((v) => !v)} title="Details panel" aria-label="Details panel">
            {showPreview ? <PanelRightClose size={18} /> : <PanelRightOpen size={18} />}
          </button>
        </div>

        <div className="files" ref={filesRef} tabIndex={0} onKeyDown={onKey} onContextMenu={blankMenu}
          role={mode === 'list' ? 'grid' : 'listbox'} aria-multiselectable="true" aria-label={`Contents of ${crumbs[crumbs.length - 1].name}`}
          onMouseDown={(e) => { if (!(e.target as HTMLElement).closest('[data-entry]') && e.button === 0) setSelected(new Set()); }}>
          {error ? <div className="empty" role="alert">{error}</div>
            : shown.length === 0 ? <div className="empty">{entries.length ? 'Nothing matches the filter.' : 'This folder is empty.'}</div>
            : mode === 'list' ? (
              <>
                <div className="list-head" role="row">
                  <span />{sortBtn('name', 'Name')}{sortBtn('kind', 'Kind')}{sortBtn('modified', 'Modified')}
                  <span style={{ textAlign: 'right' }}>{sortBtn('size', 'Size')}</span>
                </div>
                <div style={{ height: rowVirtual.getTotalSize(), position: 'relative' }}>
                  {rowVirtual.getVirtualItems().map((v) => {
                    const e = shown[v.index];
                    return (
                      <div key={e.path} role="row" data-entry={e.path} aria-selected={selected.has(e.path)} className="list-row" {...courseAttr(e)}
                        style={{ position: 'absolute', top: 0, left: 0, right: 0, transform: `translateY(${v.start}px)` }}
                        onClick={(ev) => select(e, ev)} onDoubleClick={() => open(e)} onContextMenu={(ev) => itemMenu(e, ev)}>
                        <span className="cbar" aria-hidden />
                        <span className="name" role="gridcell"><KindIcon kind={e.kind} /><span title={e.name}>{e.name}</span></span>
                        <span className="meta" role="gridcell">{KIND_LABEL[e.kind]}</span>
                        <span className="meta" role="gridcell">{when(e.modified)}</span>
                        <span className="meta size" role="gridcell">{e.kind === 'folder' ? '' : bytes(e.size)}</span>
                      </div>
                    );
                  })}
                </div>
              </>
            ) : (
              <div className="grid">
                {shown.map((e) => (
                  <div key={e.path} role="option" data-entry={e.path} aria-selected={selected.has(e.path)} className="tile" {...courseAttr(e)}
                    onClick={(ev) => select(e, ev)} onDoubleClick={() => open(e)} onContextMenu={(ev) => itemMenu(e, ev)} title={e.name}>
                    <div className="thumb"><Thumb entry={e} root={profile.rootPath} /></div>
                    <div className="tname">{e.name}</div>
                    <div className="tmeta">{e.kind === 'folder' ? 'Folder' : `${bytes(e.size)} · ${KIND_LABEL[e.kind]}`}</div>
                  </div>
                ))}
              </div>
            )}
        </div>
        <div className="statusbar" aria-live="polite">
          <span>{shown.length} item{shown.length === 1 ? '' : 's'}</span>
          {selected.size > 0 && <span>{selected.size} selected</span>}
          <span style={{ marginLeft: 'auto' }}>Manual library · automatic organizing arrives in Phase 2</span>
        </div>
      </section>

      {showPreview && (
        <PreviewPanel selected={selectedEntries} root={profile.rootPath} onOpen={open} onReveal={reveal}
          onRename={(e) => setDialog({ type: 'rename', entry: e })} onRecycle={() => setDialog({ type: 'recycle', paths: [...selected] })} />
      )}

      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
      {dialog?.type === 'rename' && (
        <NameDialog title="Rename" label="New name" initial={dialog.entry.name} confirm="Rename"
          hint="Renaming can break links elsewhere (Classroom posts, bookmarks). File Butler refuses names Windows can't store."
          onClose={() => setDialog(null)} onSubmit={async (v) => { await api.rename(dialog.entry.path, v); refresh(); notify('Renamed'); }} />
      )}
      {dialog?.type === 'newFolder' && (
        <NameDialog title="New folder" label="Folder name" initial="" confirm="Create"
          onClose={() => setDialog(null)} onSubmit={async (v) => { await api.createFolder(cwd, v); refresh(); }} />
      )}
      {dialog?.type === 'recycle' && (
        <ConfirmDialog title="Move to Recycle Bin?" confirm="Move to Recycle Bin" onClose={() => setDialog(null)}
          body={<>{dialog.paths.length === 1 ? <strong>{dialog.paths[0].split('/').pop()}</strong> : `${dialog.paths.length} items`} will go to the Windows Recycle Bin. You can restore from there. File Butler never deletes permanently.</>}
          onConfirm={async () => { const n = await api.recycle(dialog.paths); setSelected(new Set()); refresh(); notify(`${n} item${n === 1 ? '' : 's'} moved to the Recycle Bin`); }} />
      )}
    </div>
  );
}
