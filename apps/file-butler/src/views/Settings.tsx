import { useEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { backupSummary } from '../lib/backup';
import { whenIso } from '../lib/format';
import { ChevronRight, HardDrive, FolderInput, BookOpen, User, Settings as Gear, Cloud, Moon, ShieldCheck, Sun, TriangleAlert, type Icon } from '../lib/icons';
import type { BackupStatus, AppInfo, IntegrityReport, OAuthInfo, Preferences, ProfileSummary } from '@shull/shared-types';
import { LinkedLibrary } from './LinkedLibrary';
import { SetupCheck } from '../components/SetupCheck';
import { api, type SyncInfo, isLive, where, onlySearchIndex, onRules, pickFolder, subscribe } from '../api';
import { rulesLabel } from '../lib/rules';
import { ProfileForm } from './ProfileForm';
import { IntakeSettings } from './IntakeSettings';
import { ContentFactorySettings } from './ContentFactorySettings';
import { AsyncButton } from '../components/AsyncButton';
import { ConfirmDialog } from '../components/Dialogs';
import { UpdatesCard } from '../components/UpdatesCard';

const pages = [
  ['storage', HardDrive, 'Storage & sync', 'Fenix, Drive, backup'],
  ['folders', FolderInput, 'Watched folders', 'Downloads and filing rules'],
  ['rules', BookOpen, 'WorkWork', 'Curriculum and file names'],
  ['general', Gear, 'General', 'Theme, scans, alerts and versions'],
  ['support', ShieldCheck, 'Updates & help', 'Database and diagnostics'],
] as const;
export type SettingsPage = typeof pages[number][0] | 'google' | 'profiles';

/** In Fenix's window: one screen without a menu of its own. The window's settings have the WorkWork folder and the
 * look, and its Sync screen says how SHULL Science is. */
const joined = where === 'joined';

/** A part of the settings: a card that opens in Fenix's window, a page of its own elsewhere. */
function Part({ icon: Ico, title, hint, on, open, at, children }: { icon: Icon; title: string; hint: string; on: boolean; open?: boolean; at?: Ref<HTMLDetailsElement>; children: ReactNode }) {
  if (!joined) return <div hidden={!on}>{children}</div>;
  return (
    <details className="settings-fold" hidden={!on} open={open} ref={at}>
      <summary><Ico size={20} aria-hidden /><h2>{title}<small>{hint}</small></h2><ChevronRight size={16} aria-hidden /></summary>
      {children}
    </details>
  );
}

export function Settings({ profiles, onProfiles, theme, setTheme, onChecked, notify, page, select, onView, sync, onSync }: {
  sync: SyncInfo | null; onSync: (info: SyncInfo) => void;
  page: SettingsPage; select: (page: SettingsPage) => void;
  onView: (view: 'backup' | 'ready' | 'onehome') => void;
  profiles: ProfileSummary[]; onProfiles: () => Promise<unknown> | void; theme: 'dark' | 'light'; setTheme: (t: 'dark' | 'light') => void; onChecked: (r: IntegrityReport) => void; notify: (m: string, undo?: () => void) => void;
}) {
  const active = profiles.find((p) => p.active);
  const on = (key: SettingsPage) => (joined ? (page === 'google') === (key === 'google') && key !== 'rules' : page === key);
  const libraries = useRef<HTMLDetailsElement>(null);
  const showLibraries = () => {
    if (!joined) { select('profiles'); return; }
    if (libraries.current) { libraries.current.open = true; libraries.current.scrollIntoView({ block: 'start' }); }
  };
  useEffect(() => {
    document.querySelector('.settings-shell')?.closest('.page')?.scrollTo(0, 0);
  }, [page]);
  const [backup, setBackup] = useState<BackupStatus | null>(null);
  const [backupError, setBackupError] = useState('');
  const [removing, setRemoving] = useState<ProfileSummary | null>(null);
  useEffect(() => {
    if (!on('storage') || active?.inDrive) return;
    let live = true;
    let timer: number;
    setBackup(null);
    setBackupError('');
    async function refresh() {
      try {
        const result = await api.backupView();
        if (live) { setBackup(result.status); setBackupError(''); }
      } catch (error) {
        if (live) { setBackup(null); setBackupError(String(error)); }
      }
      if (live) timer = window.setTimeout(refresh, 10000);
    }
    refresh();
    return () => { live = false; clearTimeout(timer); };
  }, [active?.id, page]);
  const summary = backupSummary(backup);
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [integrity, setIntegrity] = useState<IntegrityReport | null>(null);
  const check = async () => { const r = await api.integrity(); setIntegrity(r); onChecked(r); };
  const [checking, setChecking] = useState(false);
  const [report, setReport] = useState<string | null>(null);
  const [stamp, setStamp] = useState<boolean | null>(null);
  const [oauth, setOauth] = useState<OAuthInfo | null>(null);
  const [prefs, setPrefs] = useState<Preferences | null>(null);
  useEffect(() => { api.prefs().then(setPrefs).catch(() => {}); }, []);
  const setPref = async (k: keyof Preferences, v: boolean) => {
    if (!prefs) return;
    const next = { ...prefs, [k]: v };
    setPrefs(next);
    try { setPrefs(await api.setPrefs(next)); } catch (x) { setPrefs(prefs); notify(String(x)); }
  };
  const [cid, setCid] = useState('');
  const [csec, setCsec] = useState('');
  useEffect(() => { api.oauthGet().then((o) => { setOauth(o); setCid(o.builtIn ? '' : o.clientId ?? ''); }).catch(() => {}); }, []);
  useEffect(() => { api.appInfo().then(setInfo).catch(() => {}); api.stamping().then(setStamp).catch(() => {}); }, [active?.id]);
  useEffect(() => subscribe(onRules((r) => setInfo((i) => (i ? { ...i, rulePack: r } : i)))), []);
  const setRules = (r: AppInfo['rulePack']) => setInfo((i) => (i ? { ...i, rulePack: r } : i));
  const chooseClone = async () => {
    // The preview backend has no folder picker: it asks for the path instead.
    const dir = isLive ? await pickFolder() : window.prompt('WorkWork folder');
    if (!dir) return;
    try { const r = await api.rulesSetClone(dir); setRules(r); notify(rulesLabel(r)); } catch (x) { notify(String(x)); }
  };
  const gaps = info?.rulePack.courses.filter((c) => c.unmappedCodes.length) ?? [];
  const origin = info?.rulePack.origin;
  return (
    <div className="settings-shell">
      <div className="settings-heading">
        <h1 className="page-title">{joined ? 'Files and folders' : 'Settings'}</h1>
        {!joined && <button className="btn" aria-label="Libraries" aria-pressed={page === 'profiles'} onClick={() => select('profiles')}><User size={16} />Manage libraries · {active?.name}</button>}
      </div>
      <div className="settings-grid">
        {!joined && <nav className="settings-nav" aria-label="Settings categories">
          {pages.map(([key, Icon, label, hint]) => (
            <button key={key} aria-current={(page === 'google' ? 'storage' : page) === key ? 'page' : undefined} aria-label={label}
              onClick={() => select(key)}>
              <Icon size={20} weight={page === key ? 'duotone' : 'regular'} aria-hidden />
              <span>{label}<small>{key === 'storage' && active?.kind !== 'teaching' ? 'Library and backup' : hint}</small></span>
            </button>
          ))}
        </nav>}
        <div className="settings-content">
        {on('storage') && active && <>
          <SetupCheck stamp={profiles.map((p) => p.id + p.rootPath + p.active).join()} onHome={() => onView('onehome')} onLibraries={showLibraries} />
          {!active.inDrive && <LinkedLibrary active={active} sync={sync} onSync={onSync} notify={notify}/>}
          {joined && active.inDrive ? null : active.kind === 'teaching' ?
            <ContentFactorySettings key={active.id} profile={active} onView={onView} /> :
            <section className="card"><h2 className="section">Personal library</h2>
              <div className="mono">{active.rootPath}</div>
              <p className="route-note">Select Teaching in Files to use Fenix.</p>
            </section>}
          {!active.inDrive && <section className="card" aria-label="Library backup">
            <div className="settings-heading">
              <h2 className="section"><Cloud size={21} /> Library backup</h2>
              <button className="btn" onClick={() => onView('backup')}>{backup && !backup.destination ? 'Set up backup' : 'Open Backup'}</button>
            </div>
            <p role="status" className={backupError || summary.problem ? 'notice' : ''}>
              {backupError || (backup ? summary.text : 'Checking backup…')}
            </p>
            {backup?.destination && <div className="mono">{backup.destination.label}</div>}
            <p className="route-note">{backup?.lastBackupAt && <>Last backup {whenIso(backup.lastBackupAt)}. </>}
              Backup keeps a separate recovery copy. Use Home and school for automatic transfers between PCs.
            </p>
            <button className="linkish" onClick={() => select('google')}>Advanced Google sign-in settings</button>
          </section>}
        </>}
        <Part icon={FolderInput} title="Watched folders" hint="Where new files are picked up, and when they are filed" on={on('folders')} open>
          {active && <IntakeSettings key={active.id} profile={active} notify={notify} />}
        </Part>
        <Part icon={User} title="Libraries" hint={active ? `${active.name} is open` : 'None is open'} on={on('profiles')} at={libraries}>
        <section className="card" aria-labelledby="s-profiles">
          <h2 className="section titled" id="s-profiles" style={{ marginTop: 0 }}>Libraries</h2>
          <p className="route-note">All libraries appear in Files. Teaching uses WorkWork rules. Personal is optional and stays outside Fenix.</p>
          {profiles.map((p) => (
            <div key={p.id} className="profile-row">
              <span className={`kind-dot ${p.kind}`} aria-hidden />
              <div className="pmeta">
                <div>{p.name} <small style={{ color: 'var(--text-muted)' }}>· {p.kind}{p.active ? ' · active' : ''}</small></div>
                <div className="ppath" title={p.rootPath}>{p.rootPath}</div>
              </div>
              {!p.active && <div className="pactions">
                <AsyncButton onRun={async () => { await api.switchProfile(p.id); onProfiles(); }}>Select</AsyncButton>
                <button className="btn ghost" onClick={() => setRemoving(p)}>Remove</button>
              </div>}
            </div>
          ))}
          <h2 className="section">Add a library</h2>
          <ProfileForm defaultKind={profiles.some((p) => p.kind === 'personal') ? 'teaching' : 'personal'}
            defaultName={profiles.some((p) => p.kind === 'personal') ? 'Teaching 2' : 'Personal'} onCreated={(m) => { notify(m); onProfiles(); }} />
        </section>
        </Part>
        <Part icon={Gear} title="Scans, alerts and versions" hint="Reading scans, Windows notifications, document IDs" on={on('general')}>
        <section className="card" aria-labelledby="s-look">
          {!joined && <>
            <h2 className="section" style={{ marginTop: 0 }}>Appearance</h2>
            <div className="radio-row">
              <label><input type="radio" name="theme" checked={theme === 'dark'} onChange={() => setTheme('dark')} /> <Moon size={16} aria-hidden /> Dark</label>
              <label><input type="radio" name="theme" checked={theme === 'light'} onChange={() => setTheme('light')} /> <Sun size={16} aria-hidden /> Light</label>
            </div>
          </>}
          <h2 className="section titled" id="s-look">Preferences</h2>
          {prefs && (
            <div className="pref-list">
              <label className="switch"><input type="checkbox" checked={prefs.launchAtStartup} onChange={(e) => setPref('launchAtStartup', e.target.checked)} /><span className="track" aria-hidden /> Start File Butler when I sign in to Windows</label>
              <label className="switch"><input type="checkbox" checked={prefs.startHidden} disabled={!prefs.launchAtStartup} onChange={(e) => setPref('startHidden', e.target.checked)} /><span className="track" aria-hidden /> …and keep it in the tray until I open it</label>
              <label className="switch"><input type="checkbox" checked={prefs.readScans} onChange={(e) => setPref('readScans', e.target.checked)} /><span className="track" aria-hidden /> Read scanned PDFs and photos, so they can be filed and found</label>
              <p className="route-note">Uses Windows’ built-in text recognition, on this computer only. Anything read from a scan is suggested in the Inbox, never filed on its own. Scanned student work is read for filing only; its text isn’t kept for search.</p>
              <p className="route-note">Show a Windows notification, while File Butler isn't in front, when:</p>
              <label className="switch"><input type="checkbox" checked={prefs.notifyReview} onChange={(e) => setPref('notifyReview', e.target.checked)} /><span className="track" aria-hidden /> a file needs a decision</label>
              <label className="switch"><input type="checkbox" checked={prefs.notifyFiled} onChange={(e) => setPref('notifyFiled', e.target.checked)} /><span className="track" aria-hidden /> a file was filed, or a new version kept</label>
              {!active?.inDrive && <label className="switch"><input type="checkbox" checked={prefs.notifyBackup} onChange={(e) => setPref('notifyBackup', e.target.checked)} /><span className="track" aria-hidden /> backup has a problem</label>}
            </div>
          )}

          <h2 className="section">Versions</h2>
          <label className="switch">
            <input type="checkbox" checked={!!stamp} disabled={stamp === null} onChange={async (e) => { const on = e.target.checked; setStamp(on); try { await api.setStamping(on); } catch (x) { setStamp(!on); notify(String(x)); } }} />
            <span className="track" aria-hidden /> Add a hidden document ID when filing Word, PowerPoint and Excel files
          </label>
          <p className="route-note" style={{ marginTop: 6 }}>
            The ID lives in the file's custom properties (File → Info → Properties → Advanced). It lets File Butler recognise a document as the same one after it's renamed, emailed or edited on another computer. PDFs and other files are never changed.
          </p>
        </section>
        </Part>
        <section hidden={!on('rules')} className="card">
          <h2 className="section">Rules from WorkWork</h2>
          {info ? (
            <>
              <p style={{ margin: "0 0 8px" }}><strong>{rulesLabel(info.rulePack)}</strong></p>
              <dl className="kv">
                <dt>WorkWork folder</dt><dd className="mono" title={origin?.clonePath ?? undefined}>{origin?.clonePath ?? 'None found (looked in Documents\\Shull\\WorkWork)'}</dd>
                <dt>Commit</dt><dd className="mono">{info.rulePack.commit ? info.rulePack.commit.slice(0, 12) : 'not a git clone'}{origin?.localChanges ? ' · with edits not yet committed' : ''}</dd>
                {info.rulePack.committedAt && <><dt>Committed</dt><dd>{new Date(info.rulePack.committedAt).toLocaleString()}</dd></>}
                <dt>Courses</dt><dd className="wrap-words">{info.rulePack.courses.map((c) => <div key={c.slug}>{c.letter ? `${c.letter} · ` : ''}{c.name}: {c.units} units, {c.sections} sections</div>)}</dd>
                <dt>Document types</dt><dd className="wrap-words">{info.rulePack.types.map((t) => t.replace('_', ' ')).join(', ')}</dd>
              </dl>
              <div className="pactions" style={{ marginTop: 10 }}>
                <AsyncButton onRun={chooseClone}>Choose folder…</AsyncButton>
                <AsyncButton onRun={async () => { const r = await api.rulesReload(); setRules(r); notify(rulesLabel(r)); }}>Reload rules</AsyncButton>
                {origin?.clonePath && <AsyncButton onRun={async () => { const r = await api.rulesSetClone(null); setRules(r); notify(rulesLabel(r)); }}>Find it automatically</AsyncButton>}
              </div>
              <p className="route-note" style={{ marginTop: 10 }}>File Butler reads the curriculum and file names from your WorkWork folder, using WorkWork's own code, and reloads them a few seconds after a decisions file changes or you pull. With no WorkWork folder it uses the rules built into this version.</p>
              {origin?.fallbackReason && (
                <div className="notice" style={{ marginTop: 12 }}>
                  <TriangleAlert size={18} aria-hidden />
                  <span><strong>Using the built-in rules.</strong> {origin.fallbackReason}</span>
                </div>
              )}
              {origin?.namingDrift && (
                <div className="notice" style={{ marginTop: 12 }}>
                  <TriangleAlert size={18} aria-hidden />
                  <span><strong>File names may be out of date.</strong> {origin.namingDrift}</span>
                </div>
              )}
              {gaps.length > 0 && (
                <div className="notice" style={{ marginTop: 12 }}>
                  <TriangleAlert size={18} aria-hidden />
                  <span><strong>Some section codes aren't mapped to a unit.</strong> WorkWork's curriculum parser didn't place them, so File Butler won't
                    auto-file them: {gaps.map((c) => `${c.name} ${c.unmappedCodes.join(', ')}`).join('; ')}. This needs fixing in WorkWork, not here.</span>
                </div>
              )}
            </>
          ) : <p>Loading…</p>}

        </section>
        <section hidden={!on('google')} className="card">
          <button className="linkish" onClick={() => select('storage')}>← Storage &amp; sync</button>
          <h2 className="section">Google sign-in</h2>
          {oauth?.builtIn ? (
            <p className="route-note">Google sign-in is built into this copy of File Butler.</p>
          ) : (
            <>
              <p className="route-note" style={{ marginTop: 0 }}>
                Signing in to Google Drive needs a sign-in client from Google Cloud Console (APIs &amp; Services → Credentials → OAuth client ID → <b>Desktop app</b>, with the Google Drive API enabled).
                The Drive for Desktop backup doesn't need this.
              </p>
              <div className="form-grid">
                <label>Client ID<input type="text" value={cid} onChange={(e) => setCid(e.target.value)} placeholder="…apps.googleusercontent.com" /></label>
                <label>Client secret<input type="password" value={csec} onChange={(e) => setCsec(e.target.value)} placeholder={oauth?.hasSecret ? '(saved)' : 'optional for Desktop clients'} autoComplete="off" /></label>
              </div>
              <AsyncButton onRun={async () => { await api.oauthSet(cid, csec || null); setCsec(''); setOauth(await api.oauthGet()); notify(cid ? 'Google sign-in client saved' : 'Google sign-in client removed'); }}>Save sign-in client</AsyncButton>
            </>
          )}

        </section>
        <Part icon={ShieldCheck} title="Updates and help" hint="Version, checks and a report to send" on={on('support')}>
        <section className="card">
          <UpdatesCard notify={notify} />
          <h2 className="section">Database</h2>
          <AsyncButton disabled={checking} onRun={async () => { setChecking(true); try { await check(); } finally { setChecking(false); } }}>
            <ShieldCheck size={16} /> Run integrity check
          </AsyncButton>
          {integrity && (integrity.ok || !onlySearchIndex(integrity)) && (
            <p style={{ fontSize: 13, color: 'var(--text-muted)' }} role="status">
              {integrity.ok ? 'Passed.' : `Problems: ${[...integrity.integrity, ...integrity.foreignKeys].join('; ')}`} Schema v{integrity.schemaVersion}.
            </p>
          )}
          {integrity && !integrity.ok && onlySearchIndex(integrity) && (
            <div className="notice" role="status" style={{ marginTop: 8 }}>
              <TriangleAlert size={16} aria-hidden />
              <span><strong>The search index is damaged.</strong> Your files, their history and backups are fine: the index only helps Ctrl+K find words inside documents, and File Butler builds it from your files. Rebuild it and searching works again as files are read in the background.
                <span style={{ display: 'block', marginTop: 8 }}><AsyncButton onRun={async () => { await api.searchRebuild(); await check(); notify('Search index rebuilt. Files are being read again in the background.'); }}>Rebuild search index</AsyncButton></span>
              </span>
            </div>
          )}


          <h2 className="section">Help</h2>
          <p style={{ fontSize: 13, color: 'var(--text-muted)' }}>If something isn’t working, save a report and send it along. It lists file names, counts and error messages: never what’s inside your documents, and never passwords or sign-in tokens.</p>
          <div className="row" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <AsyncButton onRun={async () => { const p = await api.diagnosticsSave(); setReport(p); notify('Diagnostics report saved'); }}>Save diagnostics report</AsyncButton>
            {report && <button className="btn press" onClick={() => api.diagnosticsReveal(report).catch((x) => notify(String(x)))}>Show in folder</button>}
          </div>
          {report && <p className="mono" style={{ fontSize: 12, color: 'var(--text-muted)' }} role="status">Saved to {report}</p>}
          {info && (
            <dl className="kv" style={{ marginTop: 12 }}>
              <dt>Version</dt><dd>{info.version}</dd>
              <dt>This computer</dt><dd className="mono">{info.deviceId}</dd>
              <dt>Data folder</dt><dd className="mono">{info.dataDir}</dd>
            </dl>
          )}
        </section>
        </Part>
        </div>
      </div>
      {removing && (
        <ConfirmDialog title={`Remove ${removing.name} from the list?`} confirm="Remove from list"
          body={<>File Butler stops using this library. Nothing in <span className="mono">{removing.rootPath}</span> is moved, renamed or deleted, and you can add the folder again later as a new library (its File Butler history starts over).</>}
          onClose={() => setRemoving(null)}
          onConfirm={async () => { await api.removeProfile(removing.id); await onProfiles(); notify(`${removing.name} is off the list. Its files are untouched.`); }} />
      )}
    </div>
  );
}
