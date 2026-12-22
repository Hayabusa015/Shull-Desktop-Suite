/* Ctrl+K: jump to a unit, a folder or a file, or another screen. Keyboard first. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, BookOpen, FileText, Folder } from '../lib/icons';
import type { Catalog, SearchHit } from '@shull/shared-types';
import { api, type LibraryMatches } from '../api';
import type { View } from './TitleBar';

type Item = { key: string; group: string; label: string; sub?: string; snippet?: string | null; icon: JSX.Element; run: () => void };

/** «match» markers from the search index, as highlighted text. */
function Snippet({ text }: { text: string }) {
  return <span className="snip">{text.split(/(«[^»]*»)/).map((p, i) => (p.startsWith('«') ? <mark key={i}>{p.slice(1, -1)}</mark> : <span key={i}>{p}</span>))}</span>;
}

export function CommandPalette({ onClose, go, openFile, onView, teaching, inDrive, onImport, jump }: {
  jump: (id: string, path: string, file: boolean) => void; onClose: () => void; go: (p: string) => void; openFile: (p: string) => void; onView: (v: View) => void; teaching: boolean; inDrive: boolean; onImport: () => void;
}) {
  const [q, setQ] = useState('');
  const [other, setOther] = useState<LibraryMatches[]>([]);
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [sel, setSel] = useState(0);
  const [looking, setLooking] = useState(false);
  const [unread, setUnread] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);
  useEffect(() => { api.searchUnread().then(setUnread).catch(() => {}); }, []);
  useEffect(() => { if (teaching) api.catalog().then(setCatalog).catch(() => {}); }, [teaching]);
  useEffect(() => {
    let live = true;
    setHits([]); setOther([]);
    setLooking(q.trim().length >= 2);
    const t = window.setTimeout(() => {
      if (q.trim().length < 2) return;
      void Promise.allSettled([
        api.search(q).then(rows => { if (live) setHits(rows); }),
        api.libraryFind(q).then(rows => { if (live) setOther(rows); }),
      ]).then(() => { if (live) setLooking(false); });
    }, 100);
    return () => { live = false; window.clearTimeout(t); };
  }, [q]);

  const items = useMemo<Item[]>(() => {
    const ql = q.trim().toLowerCase();
    const out: Item[] = [];
    const views: [View, string][] = [['files', 'Files'], ['inbox', 'Inbox'], ['ready', 'Ready to save'], ['activity', 'Activity'], ['settings', 'Settings'], ['revisions', 'Revisions'], inDrive ? ['onehome', 'SHULL Science'] : ['backup', 'Backup']];
    for (const [v, l] of views) if ((v !== 'ready' || teaching) && (!ql || l.toLowerCase().includes(ql))) out.push({ key: `v-${v}`, group: 'Go to', label: l, icon: <ArrowRight size={16} />, run: () => onView(v) });
    if (!ql || 'find import files downloads flash drive'.includes(ql) || ql.includes('import')) out.push({ key: 'a-import', group: 'Actions', label: 'Find & import files…', icon: <ArrowRight size={16} />, run: onImport });
    if (catalog && ql) {
      for (const c of catalog.courses) for (const u of c.units) {
        const label = `${c.name} · Unit ${u.number} ${u.title}`;
        if (label.toLowerCase().includes(ql) || `u${u.number}` === ql || `unit ${u.number}` === ql) {
          out.push({ key: `u-${c.slug}-${u.number}`, group: 'Units', label, icon: <BookOpen size={16} />, run: () => api.search(`Unit ${String(u.number).padStart(2, '0')}`).then((h) => {
            const hit = h.find((x) => x.isFolder && x.path.toLowerCase().startsWith(c.name.toLowerCase() + '/'));
            if (hit) go(hit.path); else go(c.name);
          }).catch(() => go(c.name)) });
        }
      }
    }
    for (const h of hits) out.push({ key: `h-${h.path}`, group: h.isFolder ? 'Folders' : h.inText ? 'Inside documents' : 'Files', label: h.name, sub: h.path.split('/').slice(0, -1).join(' / '), snippet: h.snippet, icon: h.isFolder ? <Folder size={16} /> : <FileText size={16} />, run: () => (h.isFolder ? go(h.path) : openFile(h.path)) });
    for (const [name,id,rows] of other) for (const h of rows) out.push({
      key: id + h.path, group: name, label: h.name, sub: [name, ...h.path.split('/').slice(0,-1)].join(' / '),
      icon: h.isFolder ? <Folder size={16}/> : <FileText size={16}/>, run: () => jump(id,h.path,!h.isFolder),
    });
    return out.slice(0, 60);
  }, [q, hits, other, jump, catalog, go, openFile, onView, onImport]);

  useEffect(() => setSel(0), [q]);
  useEffect(() => { listRef.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }); }, [sel]);
  const pick = (i: Item) => { onClose(); i.run(); };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setSel((s) => Math.min(items.length - 1, s + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => Math.max(0, s - 1)); }
    else if (e.key === 'Enter' && items[sel]) { e.preventDefault(); pick(items[sel]); }
    else if (e.key === 'Escape') { e.preventDefault(); onClose(); }
  };
  let lastGroup = '';
  return (
    <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="palette" role="dialog" aria-label="Search" data-lenis-prevent>
        <input autoFocus aria-label="Search files, resources, or units" placeholder="Search all libraries…" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onKey}
          role="combobox" aria-expanded="true" aria-controls="palette-list" aria-activedescendant={items[sel]?.key} />
        <ul id="palette-list" role="listbox" ref={listRef}>
          {items.length === 0 && <li className="grp">{q.trim().length < 2 ? 'Type to search' : looking ? 'Looking…' : unread ? 'Nothing found yet' : 'Nothing found'}</li>}
          {items.map((it, i) => {
            const head = it.group !== lastGroup ? <div className="grp">{it.group}</div> : null;
            lastGroup = it.group;
            return (
              <li key={it.key}>{head}
                <button id={it.key} type="button" role="option" aria-selected={i === sel} onMouseEnter={() => setSel(i)} onClick={() => pick(it)}>
                  {it.icon}<span className="pl-main"><span>{it.label}</span>{it.snippet && <Snippet text={it.snippet} />}</span>{it.sub && <span className="sub">{it.sub}</span>}
                </button>
              </li>
            );
          })}
        </ul>
        {unread > 0 && q.trim().length >= 2 && <p className="pl-note">File Butler is still reading {unread.toLocaleString()} document{unread === 1 ? '' : 's'}. Words inside {unread === 1 ? 'it' : 'them'} can't be found yet; names can.</p>}
      </div>
    </div>
  );
}
