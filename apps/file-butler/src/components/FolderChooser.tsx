import { useEffect, useState } from 'react';
import { api } from '../api';
import { ChevronRight, FolderOpen } from '../lib/icons';

/** Browse the library's folders (breadcrumbs + subfolders) and pick one. */
export function FolderChooser({ value, onChange }: { value: string; onChange: (p: string) => void }) {
  const [dirs, setDirs] = useState<{ name: string; path: string }[]>([]);
  useEffect(() => { api.tree(value).then((t) => setDirs(t.map((e) => ({ name: e.name, path: e.path })))).catch(() => setDirs([])); }, [value]);
  const crumbs = [{ name: 'Library', path: '' }, ...value.split('/').filter(Boolean).map((n, i, a) => ({ name: n, path: a.slice(0, i + 1).join('/') }))];
  return (
    <div className="chooser">
      <div className="crumbs" style={{ padding: '0 0 6px' }}>
        {crumbs.map((c, i) => (
          <span key={c.path} style={{ display: 'contents' }}>
            {i > 0 && <ChevronRight size={13} aria-hidden />}
            <button type="button" onClick={() => onChange(c.path)} aria-current={i === crumbs.length - 1 ? 'page' : undefined}>{c.name}</button>
          </span>
        ))}
      </div>
      <ul className="chooser-list" aria-label="Subfolders">
        {dirs.length === 0 && <li className="route-note">No subfolders</li>}
        {dirs.map((d) => <li key={d.path}><button type="button" onClick={() => onChange(d.path)}><FolderOpen size={15} aria-hidden /> {d.name}</button></li>)}
      </ul>
    </div>
  );
}

