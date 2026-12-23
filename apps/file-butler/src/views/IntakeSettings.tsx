import { useCallback, useEffect, useState } from 'react';
import { FolderInput, FolderPlus, Trash2 } from '../lib/icons';
import type { ProfileSummary, Thresholds, UserRule, WatchedFolder } from '@shull/shared-types';
import { api, isLive, pickFolder } from '../api';

const COURSES = [['', 'Any course'], ['chemistry', 'Chemistry'], ['physics', 'Physics'], ['geology', 'Geology']] as const;
const KIND_LABEL: Record<string, string> = { downloads: 'Downloads', 'ai-output': 'AI output', custom: 'Other' };

export function IntakeSettings({ profile, notify }: { profile: ProfileSummary; notify: (m: string) => void }) {
  const [folders, setFolders] = useState<WatchedFolder[]>([]);
  const [rules, setRules] = useState<UserRule[]>([]);
  const [t, setT] = useState<Thresholds | null>(null);
  const [kind, setKind] = useState('downloads');
  const [path, setPath] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const teaching = profile.kind === 'teaching';

  const load = useCallback(() => {
    api.watched().then(setFolders).catch(() => setFolders([]));
    api.rules().then(setRules).catch(() => setRules([]));
    api.thresholds().then(setT).catch(() => {});
  }, [profile.id]);
  useEffect(() => { load(); }, [load]);

  const act = async (fn: () => Promise<unknown>, ok?: string) => {
    setErr(null);
    try { await fn(); if (ok) notify(ok); load(); } catch (e) { setErr(String(e)); }
  };
  const add = (p: string, k = kind) => act(() => api.addWatched(p, k, false, null), `Watching ${p}`);

  return (
    <section className="card" aria-labelledby="s-intake">
      <h2 className="section titled" id="s-intake" style={{ marginTop: 0 }}>Watched folders · {profile.name}</h2>
      <p style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 0 }}>
        New files here are organized once they finish downloading. A folder belongs to one profile only, and a library can't be watched.
      </p>
      {folders.length === 0 && <p style={{ fontSize: 13 }}>No folders yet.</p>}
      {folders.map((f) => (
        <div key={f.id} className="watch-row">
          <div className="wpath"><strong>{KIND_LABEL[f.kind] ?? f.kind}</strong> · <span className="mono">{f.path}</span></div>
          <button className="btn icon ghost press" aria-label={`Stop watching ${f.path}`} title="Stop watching" onClick={() => act(() => api.removeWatched(f.id), 'Stopped watching')}><Trash2 size={16} /></button>
          <div className="wopts">
            <label className="check"><input type="checkbox" checked={f.enabled} onChange={(e) => act(() => api.updateWatched(f.id, e.target.checked, f.recursive, f.courseHint))} /> On</label>
            <label className="check"><input type="checkbox" checked={f.recursive} onChange={(e) => act(() => api.updateWatched(f.id, f.enabled, e.target.checked, f.courseHint))} /> Include subfolders</label>
            {teaching && (
              <label>Files here are usually for{' '}
                <select aria-label="Course hint" value={f.courseHint ?? ''} onChange={(e) => act(() => api.updateWatched(f.id, f.enabled, f.recursive, e.target.value || null))}>
                  {COURSES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </label>
            )}
          </div>
        </div>
      ))}
      <div className="inline-form">
        {!folders.some((f) => f.kind === 'downloads') && (
          <button className="btn" onClick={async () => add(await api.defaultDownloads(), 'downloads')}><FolderInput size={16} /> Watch Downloads</button>
        )}
        <select aria-label="Folder kind" value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="downloads">Downloads</option><option value="ai-output">AI output</option><option value="custom">Other</option>
        </select>
        {isLive ? (
          <button className="btn" onClick={async () => { const p = await pickFolder(); if (p) add(p); }}><FolderPlus size={16} /> Add folder…</button>
        ) : (
          <>
            <input type="text" aria-label="Folder path" placeholder="Folder path" value={path} onChange={(e) => setPath(e.target.value)} style={{ height: 34, borderRadius: 8, border: '1px solid var(--border)', background: 'var(--surface)', padding: '0 8px' }} />
            <button className="btn" disabled={!path.trim()} onClick={() => { add(path.trim()); setPath(''); }}><FolderPlus size={16} /> Add</button>
          </>
        )}
      </div>
      {err && <div className="err" role="alert">{err}</div>}

      {teaching && t && (
        <>
          <h2 className="section">How sure before filing</h2>
          <p style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 0 }}>Confidence only decides whether File Butler asks you. It never proves what a file is, and unmapped codes or ambiguous courses always ask.</p>
          <form className="inline-form" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); act(() => api.setThresholds(Number(f.get('auto')), Number(f.get('suggest'))), 'Saved'); }}>
            <label>File automatically at <input name="auto" type="number" min={0.5} max={1} step={0.05} defaultValue={t.auto} aria-label="Auto-file threshold" /></label>
            <label>Suggest at <input name="suggest" type="number" min={0} max={1} step={0.05} defaultValue={t.suggest} aria-label="Suggestion threshold" /></label>
            <button className="btn" type="submit">Save</button>
          </form>
        </>
      )}

      <h2 className="section">Your rules</h2>
      {rules.length === 0 ? <p style={{ fontSize: 13, color: 'var(--text-muted)' }}>None yet. Tick "Always file … here" when filing from the Inbox to make one. Write and test rules in the Rules tab.</p> : rules.map((r) => (
        <div key={r.id} className="watch-row">
          <div className="wpath">{r.name}</div>
          <button className="btn icon ghost press" aria-label={`Delete rule ${r.name}`} onClick={() => act(() => api.ruleRemove(r.id), 'Rule deleted')}><Trash2 size={16} /></button>
          <div className="wopts"><label className="check"><input type="checkbox" checked={r.enabled} onChange={(e) => act(() => api.ruleSetEnabled(r.id, e.target.checked))} /> On</label></div>
        </div>
      ))}
    </section>
  );
}
