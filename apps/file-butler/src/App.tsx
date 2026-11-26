import { useCallback, useEffect, useState } from 'react';
import { Command, Moon, Search, Sun } from 'lucide-react';
import type { ProfileSummary } from '@shull/shared-types';
import { api, isTauri, onIngest, onProfileChanged } from './api';
import { Rail, type View } from './components/Rail';
import { Dashboard } from './views/Dashboard';
import { Library } from './views/Library';
import { Settings } from './views/Settings';
import { Activity } from './views/Activity';
import { Placeholder } from './views/Placeholder';
import { Inbox } from './views/Inbox';
import { ProfileForm } from './views/ProfileForm';
import { readPref, writePref } from './lib/prefs';

type Theme = 'dark' | 'light';
const systemTheme = (): Theme => (window.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark');

export function App() {
  const [profiles, setProfiles] = useState<ProfileSummary[] | null>(null);
  const [view, setView] = useState<View>(() => readPref('view', 'dashboard'));
  const [collapsed, setCollapsed] = useState(() => readPref('railCollapsed', false));
  const [theme, setTheme] = useState<Theme>(() => readPref<Theme | null>('theme', null) ?? systemTheme());
  const [query, setQuery] = useState('');
  const [toast, setToast] = useState<string | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [inboxCount, setInboxCount] = useState(0);

  const reload = useCallback(() => api.listProfiles().then(setProfiles).catch((e) => setLoadErr(String(e))), []);
  useEffect(() => { reload(); }, [reload]);
  useEffect(() => { let off = () => {}; onProfileChanged(reload).then((f) => (off = f)); return () => off(); }, [reload]);
  useEffect(() => { document.documentElement.dataset.theme = theme; }, [theme]);
  useEffect(() => writePref('view', view), [view]);
  useEffect(() => writePref('railCollapsed', collapsed), [collapsed]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') { e.preventDefault(); setCollapsed((c) => !c); } };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 3500); return () => clearTimeout(t); }, [toast]);

  const chooseTheme = (t: Theme) => { setTheme(t); writePref('theme', t); };
  const active = profiles?.find((p) => p.active) ?? null;
  const refreshCount = useCallback(() => { if (active) api.intake().then((s) => setInboxCount(s.inbox)).catch(() => {}); }, [active?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { refreshCount(); }, [refreshCount]);
  useEffect(() => {
    let off = () => {};
    onIngest((e) => {
      if (!active || e.profileId !== active.id) return;
      refreshCount();
      if (e.kind === 'filed' || e.kind === 'review' || e.kind === 'duplicate' || e.kind === 'failed' || e.kind === 'watch-error') setToast(e.summary);
    }).then((f) => (off = f));
    return () => off();
  }, [active?.id, refreshCount]); // eslint-disable-line react-hooks/exhaustive-deps

  const header = (
    <header className="topbar">
      <div className="brand"><Command size={26} aria-hidden /><span>Shull / Desktop</span><span className="app-name">· File Butler</span></div>
      <span className="spacer" />
      {active && profiles && (
        <label className="profile-switch" title="Switch profile">
          <span className={`kind-dot ${active.kind}`} aria-hidden />
          <span className="sr-only">Profile</span>
          <select value={active.id} onChange={async (e) => { setProfiles(await api.switchProfile(e.target.value)); setQuery(''); }}>
            {profiles.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
      )}
      {active && (
        <label className="search">
          <Search size={16} aria-hidden />
          <span className="sr-only">Search this folder</span>
          <input type="search" placeholder="Search this folder" value={query}
            onChange={(e) => { setQuery(e.target.value); if (view !== 'library') setView('library'); }} />
        </label>
      )}
      <button className="icon-btn" onClick={() => chooseTheme(theme === 'dark' ? 'light' : 'dark')} aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`} title="Theme">
        {theme === 'dark' ? <Sun size={19} /> : <Moon size={19} />}
      </button>
    </header>
  );

  if (loadErr) return <div className="app">{header}<div className="rule" /><main className="main"><div className="err" role="alert">{loadErr}</div></main></div>;
  if (!profiles) return <div className="app">{header}</div>;

  return (
    <div className="app">
      {!isTauri && <div className="preview-banner" role="note">Preview data: running outside the desktop app. These files are invented samples, not your library.</div>}
      {header}
      <div className="rule" />
      {!active ? (
        <main className="main">
          <div className="setup card">
            <h1 className="page-title" style={{ marginTop: 0 }}>Set up File Butler</h1>
            <p className="page-sub">Start with your teaching profile. It uses the WorkWork course structure and naming rules. You can add a personal profile afterwards in Settings; the two never share folders, rules or backups.</p>
            <ProfileForm defaultKind="teaching" defaultName="Teaching" onCreated={reload} submitLabel="Create teaching profile" />
          </div>
        </main>
      ) : (
        <div className="body">
          <Rail view={view} onView={setView} collapsed={collapsed} onToggle={() => setCollapsed((c) => !c)} counts={{ inbox: inboxCount }} />
          <main className="main" id="main">
            {view === 'dashboard' && <Dashboard profile={active} onView={setView} />}
            {view === 'library' && <Library key={active.id} profile={active} query={query} notify={setToast} />}
            {view === 'inbox' && <Inbox key={active.id} profile={active} notify={setToast} onView={setView} onCount={setInboxCount} />}
            {view === 'activity' && <Activity profile={active} />}
            {view === 'settings' && <Settings profiles={profiles} onProfiles={reload} theme={theme} setTheme={chooseTheme} notify={setToast} />}
            {!['dashboard', 'inbox', 'library', 'activity', 'settings'].includes(view) && <Placeholder id={view} />}
          </main>
        </div>
      )}
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}
