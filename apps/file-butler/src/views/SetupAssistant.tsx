/* First-run setup assistant: everything File Butler needs, in one pass, with safe defaults, so that
   after two minutes it runs on its own. Each step can be skipped; every choice can be changed later
   in Settings or Backup. Nothing is moved or copied until the last step's import (if chosen). */
import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { Preferences, ProfileSummary } from '@shull/shared-types';
import { api, isLive, pickFolder } from '../api';
import { AsyncButton } from '../components/AsyncButton';
import { ArrowRight, Check, Cloud, FolderOpen, FolderSearch, GraduationCap, Inbox, ShieldCheck } from '../lib/icons';
import { soft } from '../lib/motion';

type Step = 'library' | 'downloads' | 'backup' | 'existing' | 'finish';
const ALL: { id: Step; label: string }[] = [
  { id: 'library', label: 'Library' },
  { id: 'downloads', label: 'Downloads' },
  { id: 'backup', label: 'Backup' },
  { id: 'existing', label: 'Your files' },
  { id: 'finish', label: 'Finish' },
];

const isShullScience = (p: string) => /[\\/]SHULL Science[\\/]?$/i.test(p.trim());

export function SetupAssistant({ active, onProfilesChanged, onDone }: {
  active: ProfileSummary | null;
  onProfilesChanged: () => Promise<unknown> | void;
  /** `importNow`: open Find & Import after closing. */
  onDone: (importNow: boolean) => void;
}) {
  const [step, setStep] = useState<Step>(active ? 'downloads' : 'library');
  const [root, setRoot] = useState('');
  const [downloads, setDownloads] = useState('');
  const [watchDl, setWatchDl] = useState(true);
  const [alreadyWatched, setAlreadyWatched] = useState(false);
  const [driveRoots, setDriveRoots] = useState<string[]>([]);
  const [drive, setDrive] = useState<string>('');
  const [backupSet, setBackupSet] = useState(false);
  const [importNow, setImportNow] = useState(true);
  const [prefs, setPrefs] = useState<Preferences | null>(null);
  const [startup, setStartup] = useState(true);
  const [notify, setNotify] = useState(true);
  const [err, setErr] = useState<string | null>(null);

  const findRoot = () => api.defaultLibraryRoot('teaching').then(setRoot).catch(() => {});
  useEffect(() => { if (!active) findRoot(); }, [active]);
  useEffect(() => {
    if (!active) return;
    api.defaultDownloads().then(setDownloads).catch(() => {});
    api.watched().then((w) => setAlreadyWatched(w.some((x) => x.kind === 'downloads'))).catch(() => {});
    if (!active.inDrive) api.backupView().then((b) => { setDriveRoots(b.driveRoots); setDrive((d) => d || b.driveRoots[0] || ''); setBackupSet(!!b.status.destination); }).catch(() => {});
    api.prefs().then(setPrefs).catch(() => {});
  }, [active?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // SHULL Science is in Google Drive already, with everything in it: nothing to back up or bring in.
  const inDrive = active ? active.inDrive : isShullScience(root);
  const STEPS = inDrive ? ALL.filter((s) => s.id !== 'backup' && s.id !== 'existing') : ALL;
  const at = STEPS.findIndex((s) => s.id === step);
  const go = (s: Step) => { setErr(null); setStep(s); };
  const fail = (x: unknown) => { setErr(String(x)); throw x; };

  return (
    <div className="overlay wiz-overlay" role="dialog" aria-modal="true" aria-label="Set up File Butler">
      <div className="wizard setup-wizard enter" data-lenis-prevent>
        <header className="wiz-head">
          <div className="wiz-tile" aria-hidden><ShieldCheck size={30} weight="duotone" /></div>
          <div className="wiz-titles">
            <div className="wiz-kicker">Set up</div>
            <h2>Let’s get File Butler running</h2>
            <p>About a minute. After this it runs on its own.</p>
          </div>
          <ol className="wiz-steps" aria-label="Steps">
            {STEPS.map((s, i) => (
              <li key={s.id} className={i === at ? 'on' : i < at ? 'past' : ''} aria-current={i === at ? 'step' : undefined}>
                <span className="dot">{i < at ? <Check size={12} strokeWidth={3} /> : i + 1}</span>{s.label}
              </li>
            ))}
          </ol>
        </header>

        <AnimatePresence mode="wait">
          <motion.div key={step} className="wiz-body setup-body" initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -16 }} transition={soft}>
            {step === 'library' && (
              <>
                <div className="setup-hero"><GraduationCap size={34} weight="duotone" /><div>
                  <h3>Your teaching library</h3>
                  <p>SHULL Science in Google Drive holds every finished document. Every PC opens the same folder, so this one has them all as soon as you choose it.</p>
                </div></div>
                {root && !inDrive && <div className="notice" data-testid="setup-no-drive"><Cloud size={18} aria-hidden /><span><strong>SHULL Science wasn’t found on this PC.</strong> Install Google Drive or sign in to it, then look again. Without it, documents stay on this PC only.</span><AsyncButton onRun={findRoot}>Look again</AsyncButton></div>}
                <div className="field">
                  <label htmlFor="setup-root">Library folder</label>
                  <div className="with-btn">
                    <input id="setup-root" type="text" value={root} onChange={(e) => setRoot(e.target.value)} />
                    {isLive && <button type="button" className="btn press" onClick={async () => { const p = await pickFolder(); if (p) setRoot(p); }}><FolderSearch size={16} /> Browse</button>}
                  </div>
                </div>
                <footer className="wiz-foot">
                  <span className="route-note">You can add a personal profile later in Settings.</span>
                  <AsyncButton className="btn primary" disabled={!root.trim()} onRun={async () => {
                    try { await api.createProfile('Teaching', 'teaching', root.trim()); await onProfilesChanged(); go('downloads'); } catch (x) { fail(x); }
                  }}>{inDrive ? 'Use SHULL Science' : 'Create my library'} <ArrowRight size={16} /></AsyncButton>
                </footer>
              </>
            )}

            {step === 'downloads' && (
              <>
                <div className="setup-hero"><Inbox size={34} weight="duotone" /><div>
                  <h3>Organise downloads as they arrive</h3>
                  <p>When a finished download looks like a teaching document, File Butler names it the WorkWork way and files it. Anything it isn’t sure about waits in the Inbox, untouched.</p>
                </div></div>
                {alreadyWatched ? <p className="route-note"><Check size={14} /> Downloads is already being watched.</p> : (
                  <label className="switch"><input type="checkbox" checked={watchDl} onChange={(e) => setWatchDl(e.target.checked)} /><span className="track" aria-hidden /> Watch <span className="mono">{downloads || 'Downloads'}</span></label>
                )}
                <footer className="wiz-foot">
                  <button className="btn ghost press" onClick={() => go(inDrive ? 'finish' : 'backup')}>Skip</button>
                  <AsyncButton className="btn primary" onRun={async () => {
                    try { if (watchDl && !alreadyWatched && downloads) await api.addWatched(downloads, 'downloads', false, null); go(inDrive ? 'finish' : 'backup'); } catch (x) { fail(x); }
                  }}>Next <ArrowRight size={16} /></AsyncButton>
                </footer>
              </>
            )}

            {step === 'backup' && (
              <>
                <div className="setup-hero"><Cloud size={34} weight="duotone" /><div>
                  <h3>Back up to Google Drive</h3>
                  <p>File Butler copies your library into its own <b>Shull File Butler</b> folder in Google Drive, and keeps it up to date. It never touches SHULL Science or anything else in your Drive.</p>
                </div></div>
                {backupSet ? <p className="route-note"><Check size={14} /> Backup is already set up.</p> : driveRoots.length > 0 ? (
                  <fieldset className="dup-keep">
                    <legend className="route-note">Google Drive for Desktop was found:</legend>
                    {driveRoots.map((r) => (
                      <label key={r} className={`dup-opt${drive === r ? ' on' : ''}`}><input type="radio" name="drive" checked={drive === r} onChange={() => setDrive(r)} /><span className="mono">{r}</span></label>
                    ))}
                  </fieldset>
                ) : (
                  <div className="notice"><FolderOpen size={16} aria-hidden /><span>Google Drive for Desktop wasn’t found on this computer. Install it (or sign in to it), then set up backup from the Backup tab. You can also choose its folder here.</span></div>
                )}
                {!backupSet && (
                  <div className="field with-btn">
                    <input type="text" aria-label="Google Drive folder" value={drive} onChange={(e) => setDrive(e.target.value)} placeholder="G:\My Drive" />
                    {isLive && <button className="btn press" onClick={async () => { const p = await pickFolder(); if (p) setDrive(p); }}>Choose…</button>}
                  </div>
                )}
                <footer className="wiz-foot">
                  <button className="btn ghost press" onClick={() => go('existing')}>Not now</button>
                  <AsyncButton className="btn primary" disabled={!backupSet && !drive.trim()} onRun={async () => {
                    try { if (!backupSet) { await api.backupUseFolder(drive.trim()); setBackupSet(true); } go('existing'); } catch (x) { fail(x); }
                  }}>{backupSet ? 'Next' : 'Back up here'} <ArrowRight size={16} /></AsyncButton>
                </footer>
              </>
            )}

            {step === 'existing' && (
              <>
                <div className="setup-hero"><FolderSearch size={34} weight="duotone" /><div>
                  <h3>Bring in the files you already have</h3>
                  <p>Find &amp; Import looks through Downloads, a flash drive or Google Drive, keeps only the newest of repeated downloads, and shows you everything before it copies a thing.</p>
                </div></div>
                <label className="switch"><input type="checkbox" checked={importNow} onChange={(e) => setImportNow(e.target.checked)} /><span className="track" aria-hidden /> Open Find &amp; Import when setup is done</label>
                <footer className="wiz-foot">
                  <span className="route-note">You can run it any time from the sidebar.</span>
                  <button className="btn primary press" onClick={() => go('finish')}>Next <ArrowRight size={16} /></button>
                </footer>
              </>
            )}

            {step === 'finish' && (
              <>
                <div className="setup-hero"><ShieldCheck size={34} weight="duotone" /><div>
                  <h3>Keep it running</h3>
                  <p>File Butler works quietly from the system tray. Closing the window doesn’t stop it.</p>
                </div></div>
                <div className="pref-list">
                  <label className="switch"><input type="checkbox" checked={startup} onChange={(e) => setStartup(e.target.checked)} /><span className="track" aria-hidden /> Start File Butler when I sign in to Windows</label>
                  <label className="switch"><input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} /><span className="track" aria-hidden /> Tell me when a file needs a decision{inDrive ? '' : ' or backup has a problem'}</label>
                </div>
                <footer className="wiz-foot">
                  <span className="route-note">Change these any time in Settings.</span>
                  <AsyncButton className="btn primary" onRun={async () => {
                    const base = prefs ?? (await api.prefs());
                    try {
                      await api.setPrefs({ ...base, launchAtStartup: startup, startHidden: true, notifyReview: notify, notifyBackup: notify, setupDone: true });
                    } catch (x) {
                      // Windows may refuse start-up registration (school policy): finish anyway, say so.
                      await api.setPrefs({ ...base, launchAtStartup: false, notifyReview: notify, notifyBackup: notify, setupDone: true });
                      setErr(`${String(x)} Everything else is set up.`);
                    }
                    onDone(importNow && !inDrive);
                  }}>Finish</AsyncButton>
                </footer>
              </>
            )}
            {err && <div className="err" role="alert">{err}</div>}
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  );
}
