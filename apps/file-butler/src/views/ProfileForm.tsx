import { useEffect, useState } from 'react';
import { FolderSearch } from '../lib/icons';
import type { ProfileKind } from '@shull/shared-types';
import { api, isTauri, pickFolder } from '../api';

export function ProfileForm({ defaultKind, defaultName, onCreated, submitLabel = 'Create profile' }: {
  defaultKind: ProfileKind; defaultName: string; onCreated: () => void; submitLabel?: string;
}) {
  const [name, setName] = useState(defaultName);
  const [kind, setKind] = useState<ProfileKind>(defaultKind);
  const [root, setRoot] = useState('');
  const [touched, setTouched] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (!touched) api.defaultLibraryRoot(kind).then(setRoot).catch(() => {}); }, [kind, touched]);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr(null);
    try { await api.createProfile(name, kind, root); onCreated(); } catch (x) { setErr(String(x)); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={submit}>
      <div className="field">
        <label htmlFor="pf-name">Profile name</label>
        <input id="pf-name" type="text" value={name} onChange={(e) => setName(e.target.value)} required />
      </div>
      <fieldset className="field" style={{ border: 0, padding: 0, margin: '0 0 12px' }}>
        <legend style={{ fontSize: 12, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '.05em', marginBottom: 4 }}>Kind</legend>
        <div className="radio-row">
          <label><input type="radio" name="kind" checked={kind === 'teaching'} onChange={() => setKind('teaching')} /> Teaching <small style={{ color: 'var(--text-muted)' }}>WorkWork rules</small></label>
          <label><input type="radio" name="kind" checked={kind === 'personal'} onChange={() => setKind('personal')} /> Personal <small style={{ color: 'var(--text-muted)' }}>your own categories</small></label>
        </div>
      </fieldset>
      <div className="field">
        <label htmlFor="pf-root">Library folder</label>
        <div className="with-btn">
          <input id="pf-root" type="text" value={root} onChange={(e) => { setTouched(true); setRoot(e.target.value); }} required />
          {isTauri && <button type="button" className="btn" onClick={async () => { const p = await pickFolder(); if (p) { setTouched(true); setRoot(p); } }}><FolderSearch size={16} /> Browse</button>}
        </div>
        <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>Each profile keeps its own folder. Folders can't overlap between profiles.</div>
      </div>
      {err && <div className="err" role="alert">{err}</div>}
      <button type="submit" className="btn primary" disabled={busy || !name.trim() || !root.trim()} style={{ marginTop: 10 }}>{submitLabel}</button>
    </form>
  );
}
