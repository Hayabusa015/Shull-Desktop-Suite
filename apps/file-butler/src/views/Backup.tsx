/* The Backup view (Phase 4). Local files are the real copies; the backup is a copy in File Butler's
   own Google Drive folder ("Shull File Butler/<profile>"), never in SHULL Science. States are shown
   separately and honestly: waiting, written to the Drive folder (Drive for Desktop uploads it), and
   verified in Drive (checked against Google's checksum). Nothing is pulled from the backup unless
   you ask. */
import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { BackupView, NewerInBackup } from '@shull/shared-types';
import { api, isTauri, pickFolder } from '../api';
import { AsyncButton } from '../components/AsyncButton';
import { ConfirmDialog } from '../components/Dialogs';
import { invalidate } from '../lib/cache';
import { whenIso } from '../lib/format';
import { backupSummary } from '../lib/backup';
import { CircleAlert, Cloud, CloudUpload, FolderOpen, RefreshCw, RotateCcw, ShieldCheck, Usb } from '../lib/icons';
import { soft } from '../lib/motion';

function Stat({ n, label, tone }: { n: number; label: string; tone?: 'ok' | 'warn' }) {
  return (
    <div className={`bstat${tone ? ` ${tone}` : ''}`}>
      <motion.b key={n} initial={{ y: 6, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={soft}>{n.toLocaleString()}</motion.b>
      <span>{label}</span>
    </div>
  );
}

export function Backup({ notify, onChanged }: { notify: (m: string) => void; onChanged: () => void }) {
  const [v, setV] = useState<BackupView | null>(null);
  const [root, setRoot] = useState('');
  const [newer, setNewer] = useState<NewerInBackup[] | null>(null);
  const [confirmOff, setConfirmOff] = useState(false);
  const load = () => api.backupView().then((x) => { setV(x); setRoot((r) => r || x.driveRoots[0] || ''); onChanged(); }).catch((e) => notify(String(e)));
  useEffect(() => { load(); const t = setInterval(load, 5000); return () => clearInterval(t); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (!v) return <div className="route-note">Loading…</div>;
  const s = v.status;
  const d = s.destination;
  const sum = backupSummary(s);

  if (!d) {
    return (
      <div>
        <h1 className="page-title">Backup</h1>
        <p className="page-sub">
          Your files on this computer stay the real copies. File Butler keeps a backup in its own Google Drive folder,
          <b> {v.folderName}</b>, and never touches <b>SHULL Science</b> or anything else in your Drive.
        </p>
        <div className="bk-choices">
          <section className="card bk-choice" aria-labelledby="bk-a">
            <div className="bk-icon"><FolderOpen size={26} weight="duotone" /></div>
            <h2 id="bk-a">Google Drive for Desktop</h2>
            <p>If Google Drive is installed on this computer (it shows up as a <b>G:</b> drive or a <b>My Drive</b> folder), File Butler copies your files there and Drive uploads them.</p>
            {v.driveRoots.length > 0 ? (
              <fieldset className="dup-keep">
                <legend className="sr-only">Google Drive folder</legend>
                {v.driveRoots.map((r) => (
                  <label key={r} className={`dup-opt${root === r ? ' on' : ''}`}><input type="radio" name="root" checked={root === r} onChange={() => setRoot(r)} /><span className="mono">{r}</span></label>
                ))}
              </fieldset>
            ) : <p className="route-note">No Google Drive folder was found on this computer. Choose it below if it's somewhere else.</p>}
            <div className="field with-btn">
              <input type="text" aria-label="Google Drive folder" placeholder="G:\My Drive" value={root} onChange={(e) => setRoot(e.target.value)} />
              {isTauri && <button className="btn press" onClick={async () => { const p = await pickFolder(); if (p) setRoot(p); }}>Choose…</button>}
            </div>
            {root && <p className="route-note">Backups go to <span className="mono">{root.replace(/[\\/]$/, '')}\{v.folderName.replace('/', '\\')}</span></p>}
            <AsyncButton className="btn primary" disabled={!root.trim()} onRun={async () => { await api.backupUseFolder(root); notify('Backup is on. Files are being copied to your Google Drive folder.'); await load(); }}>
              <FolderOpen size={16} /> Back up to this folder
            </AsyncButton>
          </section>
          <section className="card bk-choice" aria-labelledby="bk-b">
            <div className="bk-icon"><Cloud size={26} weight="duotone" /></div>
            <h2 id="bk-b">Google Drive (sign in)</h2>
            <p>Works without Drive installed. File Butler uploads to Google itself and checks every file against Google's own checksum, so “backed up” means verified.</p>
            <p className="route-note">File Butler asks only for access to the files it creates. It can't see the rest of your Drive.</p>
            <AsyncButton className="btn primary" disabled={!v.googleAvailable} onRun={async () => { await api.backupGoogleConnect(); notify('Signed in. Backing up to Google Drive.'); await load(); }}>
              <Cloud size={16} /> Sign in with Google
            </AsyncButton>
            {!v.googleAvailable && <p className="route-note" style={{ marginTop: 8 }}>Google sign-in needs a Google Cloud sign-in client. Add one in Settings → Backup, or use the Drive for Desktop option.</p>}
          </section>
        </div>
        <h2 className="section">Starting over on a new computer?</h2>
        <p className="route-note" style={{ maxWidth: '72ch' }}>Set up backup here with the same Google Drive folder or account, then use <b>Rebuild from backup</b> on this page. Your documents, their versions and their links come back.</p>
      </div>
    );
  }

  const done = d.kind === 'drive-api' ? s.verified : s.written;
  return (
    <div>
      <h1 className="page-title">Backup</h1>
      <section className="card bk-head">
        <div className={`bk-icon${sum.complete ? ' ok' : sum.problem ? ' warn' : ''}`}>{d.kind === 'drive-api' ? <Cloud size={26} weight="duotone" /> : <FolderOpen size={26} weight="duotone" />}</div>
        <div className="bk-where">
          <b>{d.kind === 'drive-api' ? 'Google Drive' : 'Google Drive for Desktop folder'}</b>
          <span className="mono">{d.label}</span>
          <span className="route-note">{sum.text}{s.lastBackupAt ? ` Last backup ${whenIso(s.lastBackupAt)}.` : ''}</span>
        </div>
        <div className="bk-actions">
          <AsyncButton className="btn primary" onRun={async () => { await api.backupNow(); setTimeout(load, 800); }}><CloudUpload size={16} /> Back up now</AsyncButton>
          <AsyncButton className="btn" onRun={async () => {
            const r = await api.backupVerify();
            const bad = (r['mismatch'] ?? 0) + (r['remote-missing'] ?? 0);
            const checked = d.kind === 'drive-api' ? r.verified ?? 0 : r.written ?? 0;
            notify(bad ? `${bad} backup cop${bad === 1 ? 'y needs' : 'ies need'} sending again. They're queued.`
              : `${checked} of ${s.tracked} files checked ${d.kind === 'drive-api' ? 'in Google Drive' : 'in the Drive folder'}.`);
            await load();
          }}><ShieldCheck size={16} /> Check backups</AsyncButton>
        </div>
      </section>

      <div className="bstats">
        {d.kind === 'drive-api' ? <Stat n={s.verified} label="Verified in Google Drive" tone="ok" /> : <Stat n={s.written} label="In the Drive folder" tone="ok" />}
        <Stat n={s.queued + s.retrying} label="Waiting" />
        <Stat n={s.failed + s.paused} label="Need attention" tone={s.failed + s.paused ? 'warn' : undefined} />
        <Stat n={Math.max(0, s.tracked - done)} label="Not backed up yet" />
      </div>
      {d.kind === 'drive-desktop' && (
        <p className="route-note" style={{ maxWidth: '76ch' }}>
          File Butler can see that each file reached your Google Drive folder, but not that Drive has finished uploading it. To have every file checked against Google, use <b>Google Drive (sign in)</b> instead.
        </p>
      )}
      {s.lastError && (s.failed + s.paused + s.retrying > 0) && (
        <div className="notice" role="status"><CircleAlert size={16} aria-hidden /><span>{s.lastError}</span>
          {s.paused > 0 && <AsyncButton className="btn" onRun={async () => { await api.backupGoogleConnect(); await load(); }}>Sign in again</AsyncButton>}
        </div>
      )}

      <h2 className="section">Other computers</h2>
      <div className="card">
        <p className="route-note" style={{ marginTop: 0 }}>If you edit documents on another computer that backs up to the same place, File Butler can bring the newer versions here. It never does this on its own.</p>
        <AsyncButton className="btn" onRun={async () => setNewer(await api.backupNewer())}><RefreshCw size={16} /> Check for newer versions</AsyncButton>
        <AnimatePresence initial={false}>
          {newer && (
            <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} transition={soft} style={{ overflow: 'hidden' }}>
              {newer.length === 0 ? <p className="route-note">Everything here is up to date with the backup.</p> : (
                <ul className="dup-list" style={{ marginTop: 12 }}>
                  {newer.map((n) => (
                    <li key={n.fileId} className="dup-row">
                      <Usb size={22} aria-hidden />
                      <span className="dup-main"><b className="lbl">{n.path.split('/').pop()}</b>
                        <span className="muted">{n.diverged ? 'Changed here and on another computer: open its history to choose' : `Newer version from another computer, ${whenIso(n.observedAt)}`}</span></span>
                      {!n.diverged && <AsyncButton className="btn" aria-label={`Refresh ${n.path.split('/').pop()}`} onRun={async () => {
                        await api.backupRefresh(n.fileId);
                        invalidate();
                        setNewer((x) => x?.filter((y) => y.fileId !== n.fileId) ?? null);
                        notify(`Refreshed ${n.path.split('/').pop()}; the version that was here is kept in its history`);
                      }}><RotateCcw size={15} /> Refresh</AsyncButton>}
                    </li>
                  ))}
                </ul>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      <h2 className="section">Recovery</h2>
      <div className="card">
        <p className="route-note" style={{ marginTop: 0 }}>
          If File Butler's records were lost (a new computer, or a damaged database), rebuild them from the backup: documents, every kept version and the links
          between answer keys, versions and exports come back, and any missing files are restored.
        </p>
        <AsyncButton className="btn" onRun={async () => {
          const r = await api.backupRecover();
          invalidate();
          notify(`Rebuilt ${r.resources} document${r.resources === 1 ? '' : 's'} with ${r.revisions} version${r.revisions === 1 ? '' : 's'} from the backup`);
          await load();
        }}><RotateCcw size={16} /> Rebuild from backup</AsyncButton>
      </div>

      <h2 className="section">Turn off</h2>
      <button className="btn ghost press" onClick={() => setConfirmOff(true)}>Stop backing up</button>
      {confirmOff && (
        <ConfirmDialog title="Stop backing up?" confirm="Stop backing up"
          body={<>New changes won't be backed up. Nothing already in {d.kind === 'drive-api' ? 'Google Drive' : 'the Drive folder'} is deleted{d.kind === 'drive-api' ? ', and File Butler forgets its Google sign-in for this profile' : ''}.</>}
          onClose={() => setConfirmOff(false)} onConfirm={async () => { await api.backupOff(); notify('Backup turned off. Nothing in the backup was deleted.'); await load(); }} />
      )}
    </div>
  );
}
