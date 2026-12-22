import { useEffect, useState } from 'react';
import { CircleAlert, FolderSearch } from '../lib/icons';
import type { ProfileKind } from '@shull/shared-types';
import { api, isLive, pickFolder } from '../api';

/* Add a profile. Nothing is saved until "Create profile" is clicked, so the form says so, and what
   was typed survives moving to another tab and back (0.6.4: Matt lost a Drive folder that way).
   The name follows the folder until it's edited, and the new profile is switched to straight away
   unless that's unticked. */

type Draft = { name: string; kind: ProfileKind; root: string; nameTouched: boolean; rootTouched: boolean; switchNow: boolean };
let kept: Draft | null = null;

/** A name from the folder: "SHULL Science (Google Drive)" for G:\My Drive\SHULL Science. */
export function nameFromFolder(root: string, kind: ProfileKind): string {
  const parts = root.replace(/[\\/]+$/, '').split(/[\\/]/).filter(Boolean);
  const last = parts[parts.length - 1] ?? '';
  const drive = /[\\/](my drive|shared drives)[\\/]/i.test(root + '\\');
  if (!last || /^[a-z]:$/i.test(last)) return kind === 'teaching' ? 'Teaching' : 'Personal';
  return drive ? `${last} (Google Drive)` : last;
}

export function ProfileForm({ defaultKind, defaultName, onCreated, submitLabel = 'Create profile' }: {
  defaultKind: ProfileKind; defaultName: string; onCreated: (msg: string) => void; submitLabel?: string;
}) {
  const [d, setD] = useState<Draft>(() => kept ?? { name: defaultName, kind: defaultKind, root: '', nameTouched: false, rootTouched: false, switchNow: true });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (p: Partial<Draft>) => setD((x) => {
    const n = { ...x, ...p };
    if (!n.nameTouched && (p.root !== undefined || p.kind !== undefined)) {
      n.name = n.rootTouched ? nameFromFolder(n.root, n.kind) : n.kind === 'teaching' ? 'Teaching 2' : 'Personal';
    }
    return n;
  });
  useEffect(() => { kept = d.rootTouched || d.nameTouched ? d : null; }, [d]);
  useEffect(() => { if (!d.rootTouched) api.defaultLibraryRoot(d.kind).then((r) => setD((x) => (x.rootTouched ? x : { ...x, root: r }))).catch(() => {}); }, [d.kind, d.rootTouched]);
  const unsaved = d.rootTouched || d.nameTouched;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr(null);
    try {
      const p = await api.createProfile(d.name.trim(), d.kind, d.root.trim());
      if (d.switchNow && !p.active) await api.switchProfile(p.id);
      kept = null;
      setD({ name: '', kind: defaultKind, root: '', nameTouched: false, rootTouched: false, switchNow: true });
      onCreated(d.switchNow ? `Created "${p.name}" and switched to it` : `Created "${p.name}". Switch to it from the list above.`);
    } catch (x) { setErr(String(x)); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={submit} aria-label="Add a profile">
      <div className="field">
        <label htmlFor="pf-name">Library name</label>
        <input id="pf-name" type="text" value={d.name} onChange={(e) => set({ name: e.target.value, nameTouched: true })} required />
      </div>
      <fieldset className="field" style={{ border: 0, padding: 0, margin: '0 0 12px' }}>
        <legend style={{ fontSize: 12, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '.05em', marginBottom: 4 }}>Kind</legend>
        <div className="radio-row">
          <label><input type="radio" name="kind" checked={d.kind === 'teaching'} onChange={() => set({ kind: 'teaching' })} /> Teaching <small style={{ color: 'var(--text-muted)' }}>WorkWork rules</small></label>
          <label><input type="radio" name="kind" checked={d.kind === 'personal'} onChange={() => set({ kind: 'personal' })} /> Personal <small style={{ color: 'var(--text-muted)' }}>your own categories</small></label>
        </div>
      </fieldset>
      <div className="field">
        <label htmlFor="pf-root">Library folder</label>
        <div className="with-btn">
          <input id="pf-root" type="text" value={d.root} onChange={(e) => set({ root: e.target.value, rootTouched: true })} required />
          {isLive && <button type="button" className="btn" onClick={async () => { const p = await pickFolder(); if (p) set({ root: p, rootTouched: true }); }}><FolderSearch size={16} /> Browse</button>}
        </div>
        <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>{d.kind === 'teaching' ? 'Teaching documents are kept in SHULL Science in Google Drive, the same folder on every PC.' : 'Each library keeps its own folder. Folders can\'t overlap.'}</div>
      </div>
      <label className="switch" style={{ marginTop: 6 }}><input type="checkbox" checked={d.switchNow} onChange={(e) => set({ switchNow: e.target.checked })} /><span className="track" aria-hidden /> Switch to it once it's created</label>
      {err && <div className="err" role="alert">{err}</div>}
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 10, flexWrap: 'wrap' }}>
        <button type="submit" className="btn primary" disabled={busy || !d.name.trim() || !d.root.trim()}>{submitLabel}</button>
        {unsaved && <span className="route-note" role="note"><CircleAlert size={13} aria-hidden /> Not saved yet. Click {submitLabel} to add it.</span>}
      </div>
    </form>
  );
}
