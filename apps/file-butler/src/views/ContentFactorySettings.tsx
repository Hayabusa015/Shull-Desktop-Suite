import { useEffect, useState } from 'react';
import type { OutboxInfo, ShullScienceInfo } from '@shull/shared-types';
import { TriangleAlert } from '../lib/icons';
import { api, isTauri, pickFolder } from '../api';
import { AsyncButton } from '../components/AsyncButton';

/* Where Content Factory jobs come from (the outbox) and the SHULL Science folder the File button copies
 * into (ADR-0022, ADR-0023). Teaching profiles only. */
export function ContentFactorySettings({ notify }: { notify: (m: string) => void }) {
  const [outbox, setOutbox] = useState<OutboxInfo | null>(null);
  const [drive, setDrive] = useState<ShullScienceInfo | null>(null);
  useEffect(() => {
    api.outboxGet().then(setOutbox).catch(() => {});
    api.shullScienceGet().then(setDrive).catch(() => {});
  }, []);
  if (!outbox?.teaching) return null;

  // The preview backend has no folder picker: it asks for the path instead.
  const ask = async (label: string) => (isTauri ? pickFolder() : window.prompt(label));
  const chooseDrive = async () => {
    const dir = await ask('SHULL Science folder');
    if (!dir) return;
    try { setDrive(await api.shullScienceSet(dir)); notify('Content Factory documents will be copied into this SHULL Science folder.'); } catch (x) { notify(String(x)); }
  };
  const chooseOutbox = async () => {
    const dir = await ask('Content Factory Outbox folder');
    if (!dir) return;
    try { setOutbox(await api.outboxSet(dir)); notify('Watching it for Content Factory jobs.'); } catch (x) { notify(String(x)); }
  };
  const inUse = drive?.path ?? drive?.detected ?? null;

  return (
    <section className="card" aria-labelledby="s-cf">
      <h2 className="section" id="s-cf" style={{ marginTop: 0 }}>Content Factory</h2>
      <dl className="kv">
        <dt>Jobs from</dt>
        <dd className="mono" title={outbox.path ?? undefined}>{outbox.path ?? 'Not watched yet'}</dd>
        <dt>SHULL Science</dt>
        <dd title={inUse ?? undefined}>
          <span className="mono">{inUse ?? 'Not found'}</span>
          {inUse && !drive?.path && <div style={{ color: 'var(--text-muted)', fontSize: 12, marginTop: 2 }}>Found automatically in Google Drive for Desktop</div>}
        </dd>
      </dl>
      <div className="pactions" style={{ marginTop: 10 }}>
        <AsyncButton onRun={chooseDrive}>Choose SHULL Science…</AsyncButton>
        {drive?.path && <AsyncButton onRun={async () => setDrive(await api.shullScienceSet(null))}>Find it automatically</AsyncButton>}
        {!outbox.path && outbox.defaultPath && (
          <AsyncButton onRun={async () => {
            try { setOutbox(await api.outboxSet(outbox.defaultPath)); } catch { await chooseOutbox(); }
          }}>Watch the outbox</AsyncButton>
        )}
        {outbox.path && <AsyncButton onRun={chooseOutbox}>Change outbox…</AsyncButton>}
      </div>
      {drive?.problem && (
        <div className="notice" style={{ marginTop: 12 }}>
          <TriangleAlert size={18} aria-hidden />
          <span><strong>Documents can't be copied into SHULL Science right now.</strong> {drive.problem} They're still filed on this PC, and Try again copies them later.</span>
        </div>
      )}
      <p className="route-note" style={{ marginTop: 10 }}>
        When you press File on a Content Factory document, File Butler puts it in your library and copies it into SHULL Science
        in WorkWork's folder layout, through Google Drive for Desktop. It never deletes, moves or renames anything there, and never
        replaces a file it didn't put there.
      </p>
    </section>
  );
}
