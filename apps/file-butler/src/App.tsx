import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Undo2 } from './lib/icons';
import type { BackupStatus, DriveStatus, IntakeStatus, IntegrityReport, Preferences, ProfileSummary, RulePackInfo } from '@shull/shared-types';
import { backupSummary } from './lib/backup';
import { api, type SyncInfo, isLive, where, onExternalDrop, onIngest, onProfileChanged, onRules, onUpdateAvailable, onlySearchIndex, subscribe } from './api';
import { hear, tell } from './link';
import { MotionConfig, AnimatePresence, motion } from 'motion/react';
import { DndProvider, useDnd, type DragPayload } from './lib/dnd';
import { invalidate } from './lib/cache';
import { useSmoothScroll } from './lib/smooth';
import { readPref, writePref } from './lib/prefs';
import { TitleBar, type View } from './components/TitleBar';
import { Sidebar } from './components/Sidebar';
import { StatusBar } from './components/StatusBar';
import { CommandPalette } from './components/CommandPalette';
import { TipLayer } from './components/TipLayer';
import { Files } from './views/Files';
import { Ready } from './views/Ready';
import { Inbox } from './views/Inbox';
import { QuickFiles, remember } from './views/QuickFiles';
import { Settings, type SettingsPage } from './views/Settings';
import { Activity } from './views/Activity';
import { Placeholder } from './views/Placeholder';
import { Revisions } from './views/Revisions';
import { DuplicatesView } from './views/DuplicatesView';
import { OneHome } from './views/OneHome';
import { Backup } from './views/Backup';
import { Rules } from './views/Rules';
import { SetupAssistant } from './views/SetupAssistant';
import { ImportWizard } from './views/ImportWizard';
import { HomeBanner } from './components/HomeBanner';
import { RenumberOffer } from './components/RenumberOffer';

type Theme = 'dark' | 'light';
type Toast = { msg: string; undo?: () => void; id: number };
const systemTheme = (): Theme => (window.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
const parentOf = (p: string) => p.split('/').slice(0, -1).join('/');

function Page({ children, k }: { children: React.ReactNode; k: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useSmoothScroll(ref, [k]);
  return <div className="page" ref={ref} data-autoscroll><div className="enter" key={k}>{children}</div></div>;
}

/** Explorer drops: highlight the folder under the pointer, copy into it (or the open folder). */
function ExternalDropLayer({ enabled, cwd, cwdName, notify }: { enabled: boolean; cwd: string; cwdName: string; notify: (m: string) => void }) {
  const dnd = useDnd();
  const [over, setOver] = useState<string | null | undefined>(undefined);
  // Subscribe once while enabled; the current folder and callbacks are read through refs, so
  // navigating never re-subscribes. A repeat of the identical drop within 2 s is ignored.
  const live = useRef({ cwd, notify, dnd });
  live.current = { cwd, notify, dnd };
  const lastDrop = useRef<{ key: string; at: number } | null>(null);
  useEffect(() => {
    if (!enabled) return;
    return subscribe(onExternalDrop(async (e) => {
      const { cwd, notify, dnd } = live.current;
      if (e.type === 'over') setOver(dnd.setExternalOver(e.x, e.y));
      else if (e.type === 'leave') { dnd.clearExternal(); setOver(undefined); }
      else {
        const target = dnd.setExternalOver(e.x, e.y) ?? cwd;
        dnd.clearExternal(); setOver(undefined);
        const key = `${target}|${e.paths.join('|')}`;
        const now = Date.now();
        if (lastDrop.current && lastDrop.current.key === key && now - lastDrop.current.at < 2000) return;
        lastDrop.current = { key, at: now };
        const r = await api.importPaths(e.paths, target).catch((x) => [{ source: '', dest: null, error: String(x), renamed: false, alreadyThere: false }]);
        invalidate();
        const ok = r.filter((x) => x.dest && !x.alreadyThere).length, same = r.filter((x) => x.alreadyThere).length, bad = r.filter((x) => x.error);
        notify(`${ok} item${ok === 1 ? '' : 's'} copied into ${target ? target.split('/').pop() : 'the library'}${same ? ` · ${same} already there (skipped)` : ''}${bad.length ? ` · ${bad.length} skipped (${bad[0].error})` : ''}`);
      }
    }, (e) => live.current.notify(e instanceof Error ? e.message : String(e))));
  }, [enabled]);
  if (over === undefined || over !== null) return null; // a specific folder is highlighted instead
  return <div className="external-drop" aria-hidden>Drop to copy into {cwdName}</div>;
}

export function App() {
  const [profiles, setProfiles] = useState<ProfileSummary[] | null>(null);
  const [settingsPage, setSettingsPage] = useState<SettingsPage>('storage');
  const openSettings = (page: SettingsPage) => { setSettingsPage(page); setView('settings'); };
  const [view, showView] = useState<View>(() => (where === 'joined' ? 'files' : readPref('view2', 'files')));
  // In Content Factory's window the menu is the window's: it hears which screen is open, and has the finished jobs itself.
  const setView = useCallback((v: View) => {
    tell('view', v);
    if (where !== 'joined' || v !== 'ready') showView(v);
  }, []);
  const [cwd, setCwd] = useState('');
  const [collapsed, setCollapsed] = useState(() => readPref('sidebarCollapsed', where === 'joined' || window.innerWidth < 960));
  const [theme, setTheme] = useState<Theme>(() => readPref<Theme | null>('theme', null) ?? systemTheme());
  const [toast, setToast] = useState<Toast | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [inbox, setInbox] = useState(0);
  const [ready, setReady] = useState(0);
  const [intake, setIntake] = useState<IntakeStatus | null>(null);
  const [database, setDatabase] = useState<IntegrityReport | null>(null);
  const health = useMemo(() => (!intake || !database ? { ok: true, msg: 'Checking…' }
    : database.ok ? { ok: true, msg: intake.watched ? (intake.running ? `Watching ${intake.watched} folder${intake.watched === 1 ? '' : 's'} for new files` : 'Watching paused') : 'Ready · no folders are being watched' }
    : onlySearchIndex(database) ? { ok: false, msg: 'Search index damaged: Settings › Updates & help › Database can rebuild it (your files are fine)' }
    : { ok: false, msg: 'Database check found problems (see Settings)' }), [intake, database]);
  const [files, setFiles] = useState<number | null>(null);
  const [palette, setPalette] = useState(false);
  const [importing, setImporting] = useState(false);
  const [dupes, setDupes] = useState(0);
  const [backup, setBackup] = useState<BackupStatus | null>(null);
  const [home, setHome] = useState<DriveStatus | null>(null);
  const [prefs, setPrefs] = useState<Preferences | null>(null);

  const active = profiles?.find((p) => p.active) ?? null;
  const notify = useCallback((msg: string, undo?: () => void) => setToast({ msg, undo, id: Date.now() }), []);
  const reload = useCallback(() => api.listProfiles().then(setProfiles).catch((e) => setLoadErr(String(e))), []);
  useEffect(() => { reload(); }, [reload]);
  useEffect(() => subscribe(onProfileChanged(() => { invalidate(); reload(); })), [reload]);
  useEffect(() => { document.documentElement.dataset.theme = theme; }, [theme]);
  // In Content Factory's window, that window's look applies.
  useEffect(() => (where === 'joined' ? hear<Theme>('window:theme', setTheme) : undefined), []);
  useEffect(() => { if (where !== 'joined') writePref('view2', view); }, [view]);
  useEffect(() => writePref('sidebarCollapsed', collapsed), [collapsed]);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), toast.undo ? 7000 : 3800); return () => clearTimeout(t); }, [toast]);
  const nextFolder = useRef<{id:string; path:string} | null>(null);
  const [sync,setSync] = useState<SyncInfo | null>(null);
  useEffect(() => {
    const next = nextFolder.current;
    setCwd(next && next.id === active?.id ? next.path : '');
    nextFolder.current = null;
    invalidate();
    setSync(null);
    setHome(null);
    if (!active || active.inDrive) return; // SHULL Science is the same folder on every PC: nothing to keep matched
    let live = true;
    const refresh = () => api.syncStatus().then(info => { if (live) setSync(info); }).catch(() => {});
    refresh();
    const timer = window.setInterval(refresh, 5000);
    return () => { live = false; clearInterval(timer); };
  }, [active?.id, active?.inDrive]);
  // Is Google Drive open, and has everything new reached Google?
  const checkHome = useCallback(() => { if (active?.inDrive) api.homeStatus().then(setHome).catch(() => {}); }, [active?.id, active?.inDrive]);
  useEffect(() => {
    checkHome();
    const timer = window.setInterval(checkHome, 20_000);
    return () => clearInterval(timer);
  }, [checkHome]);

  const backupRequest = useRef(0);
  useEffect(() => { setBackup(null); }, [active?.id]);
  const refreshStatus = useCallback(() => {
    if (!active) return;
    api.intake().then((s) => { setIntake(s); setInbox(s.inbox); }).catch(() => {});
    if (active.kind === 'teaching') api.jobsList().then((j) => setReady(j.filter((x) => x.state === 'ready').length)).catch(() => {}); else setReady(0);
    api.summary('').then((x) => setFiles(x.files)).catch(() => {});
    api.duplicates().then((d) => setDupes(d.quarantined.length + d.groups.length)).catch(() => {});
    if (active.inDrive) { checkHome(); return; }
    const request = ++backupRequest.current;
    api.backupView().then((b) => {
      if (backupRequest.current === request) setBackup(b.status);
    }).catch(() => { if (backupRequest.current === request) setBackup(null); });
  }, [active?.id, checkHome]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { refreshStatus(); }, [refreshStatus]);
  // The whole database is read for this, and nothing else answers meanwhile: when a library opens, not at every document.
  const checkDatabase = useCallback(() => { if (active) api.integrity().then(setDatabase).catch(() => {}); }, [active?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setDatabase(null); checkDatabase(); }, [checkDatabase]);
  useEffect(() => { if (active) api.prefs().then(setPrefs).catch(() => {}); }, [active?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const finishSetup = (importNow: boolean) => {
    setPrefs((p) => (p ? { ...p, setupDone: true } : p));
    refreshStatus();
    if (importNow) setImporting(true);
  };
  useEffect(() => subscribe(onIngest((e) => {
      if (!active || e.profileId !== active.id) return;
      invalidate(); refreshStatus();
      if (e.kind === 'search-rebuilt') checkDatabase();
      if (['filed', 'revised', 'review', 'duplicate', 'failed', 'watch-error', 'sync', 'recovered', 'backup-stopped', 'search-rebuilt', 'job', 'drive-open', 'drive-closed'].includes(e.kind)) notify(e.summary);
    })), [active?.id, refreshStatus, checkDatabase, notify]); // eslint-disable-line react-hooks/exhaustive-deps
  // The rules in use (WorkWork clone or built in), shown in the status bar; reloaded live.
  const [rules, setRules] = useState<RulePackInfo | null>(null);
  useEffect(() => {
    api.appInfo().then((i) => setRules(i.rulePack)).catch(() => {});
    return subscribe(onRules((r) => { setRules(r); invalidate(); refreshStatus(); notify(r.origin.live ? `Rules reloaded from WorkWork${r.commit ? ` @ ${r.commit.slice(0, 7)}` : ''}.` : `Using File Butler's built-in rules: ${r.origin.fallbackReason ?? 'no WorkWork clone.'}`); }));
  }, [notify, refreshStatus]);
  // A newer version found by the daily check (or an earlier check this session).
  const [updateVersion, setUpdateVersion] = useState<string | null>(null);
  useEffect(() => {
    api.updateStatus().then((s) => setUpdateVersion(s.available?.version ?? null)).catch(() => {});
    return subscribe(onUpdateAvailable((u) => { setUpdateVersion(u.version); notify(`File Butler ${u.version} is ready to install (Settings › Updates & help).`); }));
  }, [notify]);
  useEffect(() => {
    const h = (e: Event) => notify((e as CustomEvent<string>).detail);
    window.addEventListener('app-error', h);
    return () => window.removeEventListener('app-error', h);
  }, [notify]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'k') { e.preventDefault(); if (where === 'joined') tell('search', null); else setPalette(true); }
      else if (mod && e.key.toLowerCase() === 'b') { e.preventDefault(); setCollapsed((c) => !c); }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);

  // Joined, the window around this page has the one status line, and the counts are in its menu.
  useEffect(() => tell('status', { ok: health.ok, text: health.msg, inbox, dupes, update: updateVersion, home }), [health, inbox, dupes, updateVersion, home]);
  const jump = useRef<(id: string | null, path: string, file: boolean) => void>(() => {});
  useEffect(() => (where === 'joined' ? hear<{ view: View; path?: string; file?: boolean; library?: string | null }>('window:open', (to) => {
    if (to.path) jump.current(to.library ?? null, to.path, !!to.file); else showView(to.view);
  }) : undefined), []);

  const go = useCallback((p: string) => { setCwd(p); setView('files'); }, [setView]);
  const chooseTheme = (t: Theme) => { setTheme(t); writePref('theme', t); };
  const switchProfile = async (id: string, path = '', file = false) => {
    try {
      const folder = file ? parentOf(path) : path;
      if (id !== active?.id) {
        const next = await api.switchProfile(id);
        nextFolder.current = { id, path: folder };
        invalidate(); setProfiles(next);
      }
      go(folder);
      if (file) { await api.open(path); remember(id,path,false); }
    } catch (e) { notify(String(e)); }
  };
  jump.current = (id, path, file) => { const to = id ?? active?.id; if (to) void switchProfile(to, path, file); };

  const onDrop = useCallback(async (p: DragPayload, target: string) => {
    if (p.kind === 'inbox') {
      try {
        const o = await api.inboxFile(p.id, { kind: 'folder', folder: target, newName: null, rememberExtension: false });
        invalidate(); refreshStatus();
        notify(o.outcome === 'filed' ? `Filed ${p.label} → ${o.dest}` : o.outcome === 'duplicate' ? `${p.label} is a copy of ${o.of}; quarantined` : 'Done');
      } catch (e) { notify(String(e)); }
      return;
    }
    const r = await api.move(p.paths, target).catch((e) => [{ source: '', dest: null, error: String(e), renamed: false }]);
    invalidate();
    const moved = r.filter((x) => x.dest);
    const bad = r.filter((x) => x.error);
    const where = target ? target.split('/').pop() : 'Library';
    if (!moved.length) return notify(bad[0]?.error ?? 'Nothing moved');
    notify(`Moved ${moved.length === 1 ? moved[0].source.split('/').pop() : `${moved.length} items`} to ${where}${moved.some((m) => m.renamed) ? ' (kept both: renamed)' : ''}${bad.length ? ` · ${bad.length} not moved` : ''}`,
      async () => {
        for (const m of moved) await api.move([m.dest!], parentOf(m.source)).catch(() => {});
        invalidate(); notify('Move undone');
      });
  }, [notify, refreshStatus]);

  if (loadErr) return <div className="app"><div className="err" role="alert" style={{ margin: 20 }}>{loadErr}</div></div>;
  if (!profiles) return <div className="app" />;

  if (!active) {
    return (
      <div className={where === 'joined' ? 'app joined' : 'app'} style={where === 'joined' ? undefined : { gridTemplateRows: '64px 1fr' }}>
        {where !== 'joined' && <TitleBar view="files" onView={() => {}} inbox={0} backupOn={false} />}
        <main className="page" />
        <SetupAssistant active={null} onProfilesChanged={reload} onDone={finishSetup} />
      </div>
    );
  }

  // Joined, the library's folders are beside the library only: the other screens are in the window's own menu.
  const side = where !== 'joined' || ['files', 'favorites', 'recent'].includes(view);
  const cwdName = cwd ? cwd.split('/').pop()! : `the ${active.name} library`;
  return (
    <MotionConfig reducedMotion="user">
    <DndProvider onDrop={onDrop}>
      <div className={where === 'joined' ? 'app joined' : 'app'}>
        {!isLive && <div className="preview-banner" role="note">Preview data: running outside the desktop app</div>}
        {where !== 'joined' && <TitleBar view={view} onView={setView} inbox={inbox} ready={ready} teaching={active.kind === 'teaching'} inDrive={active.inDrive} backupOn={backupSummary(backup).complete} />}
        <div className={`body${collapsed ? ' collapsed' : ''}${side ? '' : ' alone'}`}>
          {side && <Sidebar key={active.id} sync={sync} onSync={() => openSettings('storage')} onSearch={() => setPalette(true)} profiles={profiles} active={active} onSwitch={switchProfile} cwd={view === 'files' ? cwd : '\u0000'} go={go} view={view} onView={setView} duplicates={dupes} onImport={() => setImporting(true)} rail={collapsed} onToggleRail={() => setCollapsed((c) => !c)} backup={backup} />}
          <main className="main" id="main">
            {active.kind === 'teaching' && <RenumberOffer profileId={active.id} rulesCommit={rules?.commit} notify={notify} onChanged={() => { invalidate(); refreshStatus(); }} />}
            {where !== 'joined' && active.kind === 'teaching' && view !== 'onehome' && <HomeBanner inDrive={active.inDrive} home={home} onOpen={() => setView('onehome')} />}
            {(sync?.report?.moves?.length ?? 0) > 0 && !(view === 'settings' && settingsPage === 'storage') && (
              <div className="renumber-banner" role="status" data-testid="sync-moves-banner">
                <span><strong>Moved on your other PC.</strong> {sync!.report!.moves!.length} document{sync!.report!.moves!.length === 1 ? ' is' : 's are'} in a different place there.</span>
                <button type="button" className="btn primary press" onClick={() => openSettings('storage')}>Review</button>
              </div>)}
            {view === 'files' && <><Files key={active.id} profile={active} cwd={cwd} go={go} notify={notify} onView={setView} filterText="" onImport={() => setImporting(true)} /><ExternalDropLayer enabled cwd={cwd} cwdName={cwdName} notify={notify} /></>}
            {view === 'ready' && active.kind === 'teaching' && <Page k="ready"><Ready notify={notify} onCount={setReady} /></Page>}
            {view === 'inbox' && <Page k="inbox"><Inbox key={active.id} profile={active} notify={notify} onView={setView} onCount={setInbox} /></Page>}
            {(view === 'favorites' || view === 'recent') && <Page k={view}><QuickFiles kind={view} profiles={profiles} jump={switchProfile}/></Page>}
            {view === 'activity' && <Page k="activity"><Activity profile={active} /></Page>}
            {view === 'settings' && <Page k="settings"><Settings sync={sync} onSync={setSync} key={active.id} page={settingsPage} select={setSettingsPage} onView={setView} profiles={profiles} onProfiles={reload} theme={theme} setTheme={chooseTheme} onChecked={setDatabase} notify={notify} /></Page>}
            {view === 'revisions' && <Page k="revisions"><Revisions go={(p) => { setView('files'); go(p); }} /></Page>}
            {view === 'duplicates' && <Page k="duplicates"><DuplicatesView notify={notify} onCount={setDupes} /></Page>}
            {view === 'onehome' && active.kind === 'teaching' && <Page k="onehome"><OneHome key={active.id} profile={active} onProfiles={async () => { await reload(); refreshStatus(); }} notify={notify} /></Page>}
            {view === 'backup' && !active.inDrive && <Page k="backup"><Backup key={active.id} notify={notify} onChanged={refreshStatus} /></Page>}
            {view === 'rules' && <Page k="rules"><Rules profile={active} notify={notify} /></Page>}
            {!['files', 'favorites', 'recent', 'inbox', 'ready', 'activity', 'settings', 'revisions', 'duplicates', 'onehome', 'backup', 'rules'].includes(view) && <Page k={view}><Placeholder id={view} /></Page>}
            {view !== 'files' && <ExternalDropLayer enabled={false} cwd={cwd} cwdName={cwdName} notify={notify} />}
          </main>
        </div>
        {where !== 'joined' && <StatusBar ok={health.ok} message={health.msg} profile={active.name} files={files} inbox={inbox} backup={backup} home={active.inDrive ? home : undefined} rules={rules} onRules={() => openSettings('rules')} update={updateVersion} onUpdate={() => openSettings('support')} />}
      </div>
      {/* Moving to SHULL Science comes first; what is left of the set-up follows on the next screen. */}
      {prefs && !prefs.setupDone && !importing && view !== 'onehome' && <SetupAssistant active={active} onProfilesChanged={reload} onDone={finishSetup} />}
      {importing && <ImportWizard profile={active} onClose={() => { setImporting(false); invalidate(); refreshStatus(); }} onView={setView} go={go} />}
      {palette && <CommandPalette key={active.id} jump={switchProfile} onClose={() => setPalette(false)} go={go} onView={setView} teaching={active.kind === 'teaching'} inDrive={active.inDrive} onImport={() => setImporting(true)}
        openFile={(p) => switchProfile(active.id,p,true)} />}
      <AnimatePresence mode="wait">
        {toast && (
          <motion.div className="toast" role="status" key={toast.id}
            initial={{ opacity: 0, y: 16, scale: 0.96, filter: 'blur(4px)' }} animate={{ opacity: 1, y: 0, scale: 1, filter: 'blur(0px)' }}
            exit={{ opacity: 0, y: 8, scale: 0.98, filter: 'blur(3px)', transition: { duration: 0.18 } }} transition={{ type: 'spring', stiffness: 420, damping: 32 }}>
            <span>{toast.msg}</span>
            {toast.undo && <button className="btn press" onClick={() => { const u = toast.undo!; setToast(null); u(); }}><Undo2 size={15} /> Undo</button>}
            <span className="toast-timer" style={{ animationDuration: toast.undo ? '7s' : '3.8s' }} aria-hidden />
          </motion.div>
        )}
      </AnimatePresence>
      <TipLayer />
    </DndProvider>
    </MotionConfig>
  );
}
