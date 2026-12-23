/* The Revisions view: the newest versions across the library. Each row opens the file's folder;
   its full history (with restore) is in the details panel. */
import { useEffect, useState } from 'react';
import type { RecentRevision } from '@shull/shared-types';
import { api } from '../api';
import { onInvalidate } from '../lib/cache';
import { whenIso } from '../lib/format';
import { ArrowRight, History } from '../lib/icons';
import { FileIcon } from '../components/FileIcon';
import { Loading } from '../components/Loading';
import { kind } from '../lib/kind';

const HOW: Record<string, string> = { ingest: 'New version filed', 'in-place': 'Saved in place', restore: 'Restored' };

export function Revisions({ go }: { go: (p: string) => void }) {
  const [rows, setRows] = useState<RecentRevision[] | null>(null);
  const [v, setV] = useState(0);
  useEffect(() => onInvalidate(() => setV((x) => x + 1)), []);
  useEffect(() => { api.recentRevisions().then(setRows).catch(() => setRows([])); }, [v]);
  return (
    <div>
      <h1 className="page-title">Revisions</h1>
      <p className="page-sub">
        Every document keeps its current file plus five earlier versions, outside the normal folders. A newer copy only replaces the current file after
        the current one is safely stored. Select a file in Files to see its full history and restore any version.
      </p>
      {rows === null ? <Loading /> : rows.length === 0 ? (
        <div className="empty card"><History size={34} weight="duotone" /><div style={{ color: 'var(--text)', fontWeight: 650 }}>No new versions yet</div>
          <div>When a newer copy of a filed document arrives, or you save over one, it shows up here.</div></div>
      ) : (
        <ul className="rev-list" aria-label="Recent versions">
          {rows.map((r, i) => {
            const name = r.path.split('/').pop()!;
            return (
              <li key={r.revisionId} style={{ ['--i' as string]: i }}>
                <button type="button" className="rev-row press" onClick={() => go(r.path.split('/').slice(0, -1).join('/'))}>
                  <FileIcon kind={kind(name)} size={30} />
                  <span className="rev-main"><b className="lbl">{name}</b><span className="rev-path">{r.path.split('/').slice(0, -1).join(' › ')}</span></span>
                  <span className="rev-how">{HOW[r.provenance] ?? r.provenance}</span>
                  <span className="rev-when">{whenIso(r.observedAt)}</span>
                  <span className="rev many" aria-label={`${r.versions} versions kept`}>v{r.versions}</span>
                  <ArrowRight size={16} aria-hidden />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
