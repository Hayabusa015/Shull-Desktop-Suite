import { useCallback, useEffect, useRef, useState } from 'react';
import { Cloud, CloudOff, ExternalLink, FolderOpen, GitCompare, History, Link, MoreHorizontal, PenLine, RefreshCw, X } from '../lib/icons';
import { FiledBadge } from '../components/FiledBadge';
import { useHistory, versionCount, VersionHistory } from './VersionHistory';
import type { ActivityEvent, FiledBadge as FiledBadgeT, Entry, FolderSummary, NameInfo, ProfileSummary, Properties } from '@shull/shared-types';
import { api, where } from '../api';
import { tell } from '../link';
import { bytes, when, whenIso } from '../lib/format';
import { previewFor } from '../lib/preview';
import { useSmoothScroll } from '../lib/smooth';
import { CourseIcon, FileIcon, typeLabel } from '../components/FileIcon';
import type { MenuItem } from '../components/ContextMenu';

const COURSE: Record<string, string> = { chemistry: 'Chemistry', physics: 'Physics', geology: 'Geology' };

export function DetailsPanel({ entry, count, onClose, profile, summary, onOpen, onReveal, onRename, menuFor, onView, notify, go }: {
  entry: Entry | null; count: number; onClose: () => void; profile: ProfileSummary; summary: FolderSummary | null;
  onOpen: (e: Entry) => void; onReveal: (e: Entry) => void; onRename: (e: Entry) => void;
  menuFor: (e: Entry, x: number, y: number) => void; onView: (v: 'revisions' | 'backup') => void;
  notify: (m: string, undo?: () => void) => void; go: (p: string) => void;
}) {
  const [history, reloadHistory] = useHistory(entry);
  const [filed, setFiled] = useState<FiledBadgeT | null>(null);
  const shown = useRef<string>();
  shown.current = entry?.path;
  const loadFiled = useCallback(() => (!entry || entry.kind === 'folder' ? Promise.resolve(null) : api.filedBadge(entry.path)).catch(() => null)
    .then((f) => { if (shown.current === entry?.path) setFiled(f); }), [entry?.path, entry?.kind]);
  useEffect(() => { setFiled(null); loadFiled(); }, [loadFiled]);
  const versions = versionCount(history);
  const [bk, setBk] = useState<string | undefined>(undefined);
  useEffect(() => {
    setBk(undefined);
    if (!entry || entry.kind === 'folder' || profile.inDrive) return;
    let live = true;
    api.backupFileStates(entry.path.split('/').slice(0, -1).join('/')).then((m) => live && setBk(m[entry.path])).catch(() => {});
    return () => { live = false; };
  }, [entry?.path, entry?.modified, history]);
  const [img, setImg] = useState<string | null>(null);
  const [info, setInfo] = useState<NameInfo | null>(null);
  const [props, setProps] = useState<Properties | null>(null);
  const [tab, setTab] = useState<'revisions' | 'details' | 'related' | 'activity'>('revisions');
  const [events, setEvents] = useState<ActivityEvent[]>([]);
  const [hashing, setHashing] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  useSmoothScroll(bodyRef, [entry?.path, tab]);

  useEffect(() => {
    setImg(null); setInfo(null); setProps(null);
    if (!entry) return;
    let live = true;
    previewFor(entry, profile.rootPath, 340).then((u) => live && setImg(u));
    if (entry.kind !== 'folder') api.describe(entry.name).then((i) => live && setInfo(i)).catch(() => {});
    api.properties(entry.path).then((p) => live && setProps(p)).catch(() => {});
    return () => { live = false; };
  }, [entry?.path, entry?.modified, profile.rootPath]);
  useEffect(() => {
    if (tab !== 'activity' || !entry) return;
    api.activity(300).then((ev) => setEvents(ev.filter((x) => x.summary.includes(entry.name)))).catch(() => setEvents([]));
  }, [tab, entry?.path]);

  const heading = (
    <div className="details-heading">
      <strong>{entry?.kind === 'folder' ? 'Folder details' : 'File details'}</strong>
      <button type="button" className="btn ghost icon press" aria-label="Close details" onClick={onClose}><X size={16} /></button>
    </div>
  );
  if (!entry) {
    return (
      <aside className="panel details" aria-label="Details">
        {heading}
        <div className="d-body">
          <div className="empty" style={{ paddingTop: 80 }}>
            <FileIcon kind="folder" size={44} />
            <div style={{ color: 'var(--text)', fontWeight: 650, fontSize: 16 }}>{count > 1 ? `${count} items selected` : summary?.title ?? 'Library'}</div>
            <div>{count > 1 ? 'Drag them onto a folder to move them.' : summary ? `${summary.files.toLocaleString()} files · ${bytes(summary.bytes)}` : ''}</div>
            <div style={{ fontSize: 12, marginTop: 10 }}>Select a file to see its preview and details.</div>
          </div>
        </div>
      </aside>
    );
  }
  const parts = entry.path.split('/');
  const unit = parts.find((p) => /^unit\s+\d/i.test(p));
  const loc = parts.slice(0, -1).join('\\') || 'Library';
  const paper = img && (entry.kind === 'pdf' || entry.kind === 'document');
  return (
    <aside className="panel details enter" key={entry.path} aria-label="Details" data-course={entry.course ?? undefined}>
      {heading}
      <div className="details-top">
        <div className={`preview${paper ? ' paper' : ''}`}>
          {img ? <img src={img} alt={`Preview of ${entry.name}`} draggable={false} /> : entry.kind === 'folder' ? <CourseIcon course={entry.course} size={54} /> : (
            <div className="no-preview">
              <FileIcon kind={entry.kind} size={64} />
              {['document', 'presentation', 'spreadsheet', 'pdf'].includes(entry.kind) && (
                <button type="button" className="linkish" onClick={() => onOpen(entry)}>
                  Open in {entry.kind === 'document' ? 'Word' : entry.kind === 'presentation' ? 'PowerPoint' : entry.kind === 'spreadsheet' ? 'Excel' : 'your PDF reader'}
                </button>
              )}
            </div>
          )}
        </div>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div className="d-name selectable">{entry.name}</div>
          <div className="d-sub">{entry.kind === 'folder' ? 'Folder' : `${typeLabel(entry.kind, entry.extension)} · ${bytes(entry.size)}`}</div>
          <div className="pills">
{entry.kind !== 'folder' && (
              <button type="button" className={`pill press${versions > 1 ? ' ok' : ''}`} onClick={() => setTab('revisions')} data-tip="Open the version history" data-tip-always>
                <History size={13} /> {history ? (versions > 1 ? `${versions} versions kept` : 'Version history on') : 'Checking…'}
              </button>
            )}
{entry.kind !== 'folder' && !profile.inDrive && (
              <button type="button" className={`pill press${bk === 'verified' || bk === 'written' ? ' ok' : ''}`} onClick={() => onView('backup')}
                data-tip={bk === 'written' ? 'Copied into your Google Drive folder; Drive for Desktop uploads it' : 'Open Backup'} data-tip-always>
                {bk === 'verified' || bk === 'written' ? <Cloud size={13} weight="duotone" /> : <CloudOff size={13} />}
                {bk === 'verified' ? ' Backed up' : bk === 'written' ? ' In Drive folder' : bk === 'queued' ? ' Backing up…' : bk === 'failed' ? ' Backup problem' : ' Not backed up'}
              </button>
            )}
          </div>
          {filed && <FiledBadge badge={filed} onTryAgain={async () => { await api.jobsFile(filed.jobId); await loadFiled(); }} />}
          <dl className="props">
            {entry.course && (<><dt>Course</dt><dd>{COURSE[entry.course]}</dd></>)}
            {unit && (<><dt>Unit</dt><dd title={unit}>{unit}</dd></>)}
            {info?.docType && (<><dt>Category</dt><dd>{info.docType}{info.version ? ` ${info.version}` : ''}{info.key ? ' · Key' : ''}</dd></>)}
            {history?.variant && (<><dt>Variant</dt><dd>{history.variant}</dd></>)}
            <dt>Modified</dt><dd>{when(entry.modified)}</dd>
            <dt>Location</dt><dd title={loc} style={{ direction: 'rtl', textAlign: 'left' }}>{loc}</dd>
          </dl>
        </div>
      </div>
      <div className="d-actions">
        <button className="btn press" onClick={() => onOpen(entry)}><ExternalLink size={16} /> Open</button>
        <button className="btn press" onClick={() => onReveal(entry)}><FolderOpen size={16} /> Show</button>
        {where === 'joined' && entry.course && entry.kind !== 'folder'
          ? <button className="btn press" onClick={() => tell('revise', entry.path)}><RefreshCw size={16} /> Revise</button>
          : <button className="btn press" onClick={() => onRename(entry)}><PenLine size={16} /> Rename</button>}
        <button className="btn icon press" aria-label="More actions" onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); menuFor(entry, r.left, r.bottom + 4); }}><MoreHorizontal size={18} /></button>
      </div>
      <div className="d-tabs" role="tablist">
        {(['revisions', 'details', 'related', 'activity'] as const).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} className="press" onClick={() => setTab(t)}>{t[0].toUpperCase() + t.slice(1)}</button>
        ))}
      </div>
      <div className="d-body" ref={bodyRef} data-lenis-prevent-touch>
        <div>
          {tab === 'revisions' && <VersionHistory entry={entry} history={history} reload={reloadHistory} notify={notify} />}
          {tab === 'details' && (
            <dl className="kv">
              <dt>Full path</dt><dd className="mono selectable">{props?.absolutePath ?? '…'}</dd>
              <dt>Created</dt><dd>{when(props?.created)}</dd>
              {entry.kind === 'folder' ? (<><dt>Items</dt><dd>{props?.itemCount ?? '…'}</dd></>) : (<><dt>Size</dt><dd>{bytes(entry.size)}</dd></>)}
              {props?.readOnly && (<><dt>Attributes</dt><dd>Read-only</dd></>)}
              {entry.kind !== 'folder' && (<><dt>SHA-256</dt><dd className="mono selectable">{props?.sha256 ?? <button className="linkish" disabled={hashing} onClick={async () => { setHashing(true); try { setProps(await api.properties(entry.path, true)); } finally { setHashing(false); } }}>{hashing ? 'Hashing…' : 'Compute'}</button>}</dd></>)}
            </dl>
          )}
          {tab === 'related' && (
            !history ? <div className="route-note">{entry.kind === 'folder' ? 'Select a file to see what belongs with it.' : 'Checking…'}</div>
            : history.formats.length + history.siblings.length === 0 ? <div className="route-note">Nothing else belongs to this document yet. Its answer key, a PDF export or a version B would be linked here automatically.</div>
            : (
              <ul className="related">
                {[...history.formats.map((f) => ({ ...f, why: f.formatRole === 'export' ? 'PDF export of this file' : 'Same document, another format' })),
                  ...history.siblings.map((f) => ({ ...f, why: /key/i.test(f.path.split('/').pop() ?? '') ? 'Answer key' : 'Another variant' }))].map((f) => (
                  <li key={f.path}>
                    <button type="button" className="related-row press" onClick={() => go(f.path.split('/').slice(0, -1).join('/'))} data-tip={f.path} data-tip-always>
                      <Link size={15} /><span className="lbl">{f.path.split('/').pop()}</span><em>{f.why}</em>
                    </button>
                  </li>
                ))}
              </ul>
            )
          )}
          {tab === 'activity' && (events.length === 0 ? <div className="route-note">No activity mentions this file yet.</div> : (
            <ul className="events">{events.map((e) => <li key={e.id}><time>{whenIso(e.at)}</time><span>{e.summary}</span></li>)}</ul>
          ))}
        </div>
      </div>
      <div className="d-foot">
        <button className="btn" disabled data-tip="Side-by-side compare arrives with document previews (Phase 5)" data-tip-always><GitCompare size={16} /> Compare</button>
        <button className="btn press" onClick={() => onView('revisions')}>All recent versions</button>
      </div>
    </aside>
  );
}

export type { MenuItem };
