/* Set up sync: one guided pass through everything that has to agree between File Butler, Content
   Factory and Google Drive, on the first PC or the second. It starts with a check of both apps and
   every library, says what's wrong in plain words, and fixes one thing per step.

   Safe by design: every change is shown before it's made and needs a press. The only changes it can
   make are settings (which library is open, the outbox, the SHULL Science folder, backup) and one new
   empty folder in My Drive for Home and school. It never moves, renames, replaces or deletes a file.
   Reopen it any time from Settings › Storage & sync to check that everything is still set up. */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { LibraryHealth, LinkFolder, ProfileSummary, SetupHealth, SetupIssue, UpdateStatus } from '@shull/shared-types';
import { api, isTauri, pickFolder } from '../api';
import { AsyncButton } from '../components/AsyncButton';
import { AlertTriangle, ArrowRight, Check, Cloud, FolderSearch, GraduationCap, Info, Link, RefreshCw, ShieldCheck, X } from '../lib/icons';

type Step = 'check' | 'library' | 'outbox' | 'shull' | 'sync' | 'backup' | 'done';
const STEPS: { id: Step; label: string }[] = [
  { id: 'check', label: 'Check' },
  { id: 'library', label: 'Library' },
  { id: 'outbox', label: 'Content Factory' },
  { id: 'shull', label: 'SHULL Science' },
  { id: 'sync', label: 'Home and school' },
  { id: 'backup', label: 'Backup' },
  { id: 'done', label: 'Done' },
];
type Role = 'first' | 'second';

const sep = (p: string) => (p.includes('\\') ? '\\' : '/');
const join = (a: string, ...parts: string[]) => [a.replace(/[\\/]+$/, ''), ...parts].join(sep(a));

function Issue({ issue }: { issue: SetupIssue }) {
  return (
    <div className={`notice sw-issue ${issue.severity}`} data-testid="sw-issue" data-code={issue.code}>
      {issue.severity === 'problem' ? <AlertTriangle size={18} aria-hidden /> : <Info size={18} aria-hidden />}
      <span><strong>{issue.title}.</strong> {issue.detail}</span>
    </div>
  );
}

function Row({ ok, title, path, children }: { ok: boolean | null; title: string; path?: string | null; children?: React.ReactNode }) {
  return (
    <div className="storage-step">
      <span className={`step-icon${ok ? ' ok' : ''}`}>{ok ? <Check size={17} /> : ok === false ? <AlertTriangle size={17} /> : <Info size={17} />}</span>
      <div><strong>{title}</strong>{path && <div className="mono">{path}</div>}{children}</div>
    </div>
  );
}

export function SyncWizard({ profiles, onProfiles, onClose, notify }: {
  profiles: ProfileSummary[];
  onProfiles: () => Promise<unknown> | void;
  onClose: () => void;
  notify: (m: string) => void;
}) {
  const [step, setStep] = useState<Step>('check');
  const [health, setHealth] = useState<SetupHealth | null>(null);
  const [checking, setChecking] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [role, setRole] = useState<Role | null>(null);
  const [found, setFound] = useState<LinkFolder[] | null>(null);
  const [pick, setPick] = useState('');
  const [newFolder, setNewFolder] = useState('');
  const [backupRoot, setBackupRoot] = useState('');
  const [newRoot, setNewRoot] = useState('');
  const [update, setUpdate] = useState<UpdateStatus | null>(null);
  const [downloads, setDownloads] = useState<{ path: string; watched: boolean } | null>(null);
  const newName = profiles.some((p) => p.name.toLowerCase() === 'teaching') ? 'Teaching 2' : 'Teaching';

  const refresh = async () => {
    setChecking(true);
    try {
      const h = await api.setupHealth();
      setHealth(h);
      setBackupRoot((r) => r || h.driveRoots[0] || '');
      return h;
    } catch (x) { setErr(String(x)); return null; } finally { setChecking(false); }
  };
  useEffect(() => {
    refresh();
    api.syncFindFolders().then(setFound).catch(() => setFound([]));
    api.defaultLibraryRoot('teaching').then(setNewRoot).catch(() => {});
    api.updateStatus().then(setUpdate).catch(() => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const cfLib: LibraryHealth | undefined = health?.libraries.find((l) => l.id === health.cfLibrary);
  const open = health?.libraries.find((l) => l.active);
  const onCf = !!cfLib && open?.id === cfLib.id;
  const teachingFolders = (found ?? []).filter((f) => f.teaching);
  // A guess for "which PC is this": a Home and school folder already in My Drive while this PC isn't
  // connected means another PC set it up first.
  const guess: Role = cfLib && !cfLib.link && teachingFolders.length > 0 ? 'second' : 'first';
  const chosenRole = role ?? guess;
  useEffect(() => { if (teachingFolders.length === 1 && !pick) setPick(teachingFolders[0].path); }, [found]); // eslint-disable-line react-hooks/exhaustive-deps
  const readDownloads = async () => {
    const [path, list] = await Promise.all([api.defaultDownloads(), api.watched()]);
    setDownloads({ path, watched: list.some((w) => w.kind === 'downloads' && w.enabled) });
  };
  useEffect(() => { if (onCf) readDownloads().catch(() => setDownloads(null)); }, [onCf, open?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (step === 'sync' && !newFolder) api.syncSuggestFolder().then((p) => setNewFolder(p ?? '')).catch(() => {});
  }, [step, open?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const at = STEPS.findIndex((s) => s.id === step);
  // Each step starts at its top: the body scrolls when a step is taller than the window.
  const bodyRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { bodyRef.current?.scrollTo({ top: 0 }); }, [step]);
  const go = (s: Step) => { setErr(null); setStep(s); if (s === 'done' || s === 'check') refresh(); };
  const next = () => go(STEPS[Math.min(at + 1, STEPS.length - 1)].id);
  const back = () => go(STEPS[Math.max(at - 1, 0)].id);
  /** Run a change, then check again. Errors are shown in the step, in the backend's own words. */
  const act = async (f: () => Promise<unknown>, done?: string) => {
    setErr(null);
    try { await f(); if (done) notify(done); } catch (x) { setErr(String(x)); }
    await refresh();
  };
  const issues = (...steps: string[]) => (health?.issues ?? []).filter((i) => steps.includes(i.step));
  const ask = async (label: string) => (isTauri ? pickFolder() : window.prompt(label));

  const switchTo = cfLib && !onCf && (
    <div className="notice" data-testid="sw-switch">
      <GraduationCap size={18} aria-hidden />
      <span>These settings belong to the library that's open{open ? ` (${open.name})` : ''}. Content Factory files into <strong>{cfLib.name}</strong>, so switch to it first. Switching changes nothing in either library.</span>
      <AsyncButton className="btn primary" onRun={() => act(async () => { await api.switchProfile(cfLib.id); await onProfiles(); }, `Switched to ${cfLib.name}`)}>Switch to {cfLib.name}</AsyncButton>
    </div>
  );

  const noCopy = chosenRole === 'second' && (
    <div className="notice sw-second" data-testid="sw-no-copy">
      <AlertTriangle size={18} aria-hidden />
      <span><strong>On this PC, don't copy files in from SHULL Science</strong> (Find &amp; Import, or dragging them in). Home and school brings your library over from your first PC; copying from SHULL Science as well would make a second copy of every document.</span>
    </div>
  );

  const problems = health?.issues.filter((i) => i.severity === 'problem').length ?? 0;
  const advice = (health?.issues.length ?? 0) - problems;
  const summary = !health ? 'Checking both apps…' : problems + advice === 0 ? 'Everything is set up.' :
    [problems && `${problems} thing${problems === 1 ? '' : 's'} to fix`, advice && `${advice} suggestion${advice === 1 ? '' : 's'}`].filter(Boolean).join(' and ') + '.';

  return (
    <div className="overlay wiz-overlay" role="dialog" aria-modal="true" aria-label="Set up sync">
      <div className="wizard setup-wizard sync-wizard enter" data-lenis-prevent>
        <header className="wiz-head">
          <div className="wiz-tile" aria-hidden><Link size={30} weight="duotone" /></div>
          <div className="wiz-titles">
            <div className="wiz-kicker">Set up sync</div>
            <h2>Connect File Butler, Content Factory and Drive</h2>
            <p>One pass through every setting that has to agree. Nothing is moved, renamed or deleted.</p>
          </div>
          <button className="btn ghost press" aria-label="Close" onClick={onClose}><X size={18} /></button>
          <ol className="wiz-steps" aria-label="Steps">
            {STEPS.map((s, i) => (
              <li key={s.id} className={i === at ? 'on' : i < at ? 'past' : ''} aria-current={i === at ? 'step' : undefined}>
                <button type="button" className="linkish" onClick={() => go(s.id)}>
                  <span className="dot">{i < at ? <Check size={12} strokeWidth={3} /> : i + 1}</span>{s.label}
                </button>
              </li>
            ))}
          </ol>
        </header>

        <div className="wiz-body setup-body sync-body" ref={bodyRef} data-testid="sw-body">
          {step === 'check' && <>
            <div className="setup-hero"><ShieldCheck size={34} weight="duotone" /><div>
              <h3>How this PC is set up</h3>
              <p role="status" data-testid="sw-summary">{summary}</p>
            </div></div>
            {health && <>
              {health.issues.map((i) => <Issue key={i.code + (i.library ?? '')} issue={i} />)}
              {update?.available && (
                <div className="notice" data-testid="sw-update"><Info size={18} aria-hidden />
                  <span><strong>File Butler {update.available.version} is ready to install.</strong> Install it first in Settings › Updates &amp; help, so both PCs run the same version.</span></div>
              )}
              <dl className="kv sw-facts">
                <dt>File Butler</dt><dd>{update ? `Version ${update.current}` : 'Checking…'}</dd>
                <dt>Libraries</dt><dd>{health.libraries.map((l) => <div key={l.id}>{l.name} ({l.kind}){l.active ? ', open' : ''}: <span className="mono">{l.root}</span></div>)}</dd>
                <dt>Content Factory outbox</dt><dd className="mono">{health.contentFactory?.outbox ?? 'Not found'}</dd>
                <dt>SHULL Science</dt><dd className="mono">{health.shullScience ?? 'Not found'}</dd>
                <dt>Google Drive</dt><dd className="mono">{health.driveRoots.join(', ') || 'Not found on this PC'}</dd>
              </dl>
              <fieldset className="dup-keep" aria-label="Which PC is this?">
                <legend className="route-note">Which PC is this?</legend>
                <label className={`dup-opt${chosenRole === 'first' ? ' on' : ''}`}><input type="radio" name="sw-role" checked={chosenRole === 'first'} onChange={() => setRole('first')} />
                  <span><strong>My first PC.</strong> The library with my files is here. Set up Home and school from this PC.</span></label>
                <label className={`dup-opt${chosenRole === 'second' ? ' on' : ''}`}><input type="radio" name="sw-role" checked={chosenRole === 'second'} onChange={() => setRole('second')} />
                  <span><strong>My second PC.</strong> I already set up the other PC. Connect this one to the same Drive folder.</span></label>
              </fieldset>
            </>}
          </>}

          {step === 'library' && <>
            <div className="setup-hero"><GraduationCap size={34} weight="duotone" /><div>
              <h3>The library Content Factory uses</h3>
              <p>One Teaching library in its own folder on this PC holds your real copies. SHULL Science is the shared Drive copy File Butler fills, never a library.</p>
            </div></div>
            {cfLib ? <Row ok={onCf} title={`${cfLib.name} library`} path={cfLib.root}>
              <div className="route-note">{onCf ? 'Open now. Content Factory files into this library.' : 'Content Factory files into this library.'}</div>
            </Row> : health && <div className="notice sw-preview" data-testid="sw-preview"><GraduationCap size={18} aria-hidden />
              <span><strong>What this changes:</strong> File Butler makes a new, empty {newName} library at <span className="mono">{newRoot || '…'}</span>. Nothing is copied into it.</span>
              <AsyncButton className="btn primary" disabled={!newRoot} onRun={() => act(async () => {
                const p = await api.createProfile(newName, 'teaching', newRoot);
                await api.switchProfile(p.id); await onProfiles();
              }, `${newName} library made`)}>Make a Teaching library</AsyncButton></div>}
            {switchTo}
            {issues('library', 'drive').filter((i) => i.code !== 'other-library-open').map((i) => <Issue key={i.code + (i.library ?? '')} issue={i} />)}
            {health?.libraries.some((l) => l.isShullScience) && (
              <p className="route-note">What to do: leave that library unselected and use {cfLib?.name ?? 'a Teaching library'} instead. Its files stay where they are in SHULL Science.{chosenRole === 'first' && ` If it holds documents you want in ${cfLib?.name ?? 'Teaching'} that aren't there yet, Find & Import can copy them in and shows everything first.`}</p>
            )}
            {noCopy}
            {onCf && downloads && (downloads.watched
              ? <Row ok title="Downloads is watched" path={downloads.path}><div className="route-note">Teaching documents you download are named and filed into {cfLib!.name}.</div></Row>
              : <div className="notice sw-preview" data-testid="sw-preview"><Info size={18} aria-hidden />
                  <span><strong>Optional:</strong> watch <span className="mono">{downloads.path}</span>. When a finished download looks like a teaching document, File Butler names it and files it into {cfLib!.name}; anything it isn't sure about waits in the Inbox, untouched.</span>
                  <AsyncButton onRun={() => act(async () => { await api.addWatched(downloads.path, 'downloads', false, null); await readDownloads(); }, 'Downloads is watched')}>Watch Downloads</AsyncButton>
                </div>)}
          </>}

          {step === 'outbox' && <>
            <div className="setup-hero"><FolderSearch size={34} weight="duotone" /><div>
              <h3>Content Factory's outbox</h3>
              <p>Content Factory leaves finished documents in one folder; File Butler watches that same folder and files them. Both apps have to name the same folder.</p>
            </div></div>
            {switchTo}
            {health?.contentFactory && cfLib && (() => {
              const cf = health.contentFactory;
              const watched = cf.watchedBy === cfLib.id;
              return <>
                <Row ok={watched} title="Content Factory leaves documents in" path={cf.outbox}>
                  <div className="route-note">{watched ? `${cfLib.name} watches this folder. Both apps match.` : cfLib.outbox ? `${cfLib.name} watches a different folder: ${cfLib.outbox}` : `${cfLib.name} isn't watching it yet.`}</div>
                </Row>
                {!watched && onCf && cf.outboxExists && (
                  <div className="notice sw-preview" data-testid="sw-preview">
                    <Info size={18} aria-hidden />
                    <span><strong>What this changes:</strong> the {cfLib.name} library watches <span className="mono">{cf.outbox}</span> for finished documents. Nothing in either folder is moved{cfLib.outbox ? `, and ${cfLib.outbox} is left as it is` : ''}.</span>
                    <AsyncButton className="btn primary" onRun={() => act(() => api.outboxSet(cf.outbox), 'File Butler watches the Content Factory outbox')}>Watch this outbox</AsyncButton>
                  </div>
                )}
              </>;
            })()}
            {issues('outbox', 'content-factory').map((i) => <Issue key={i.code} issue={i} />)}
          </>}

          {step === 'shull' && <>
            <div className="setup-hero"><Cloud size={34} weight="duotone" /><div>
              <h3>SHULL Science in Google Drive</h3>
              <p>After filing a document in your library, File Butler copies it into SHULL Science through Drive for Desktop. It never replaces a file it didn't put there.</p>
            </div></div>
            {switchTo}
            <Row ok={!!health?.shullScience && !health.shullScienceProblem} title="SHULL Science folder" path={health?.shullScience ?? 'Not found'}>
              {health && !health.shullScienceProblem && <div className="route-note">Found and ready. Drive for Desktop uploads what File Butler copies here.</div>}
            </Row>
            {issues('shull-science').map((i) => <Issue key={i.code} issue={i} />)}
            {onCf && <div className="pactions">
              <AsyncButton onRun={() => act(async () => { const d = await ask('SHULL Science folder'); if (d) await api.shullScienceSet(d); }, undefined)}>Choose SHULL Science…</AsyncButton>
            </div>}
          </>}

          {step === 'sync' && <>
            <div className="setup-hero"><Link size={34} weight="duotone" /><div>
              <h3>Home and school</h3>
              <p>{chosenRole === 'first'
                ? 'Your first PC makes a new empty folder in My Drive and sends the library there. Your other PC connects to that folder.'
                : 'Connect this PC to the folder your first PC made in My Drive. Drive for Desktop carries the files between PCs.'}</p>
            </div></div>
            {switchTo}
            {cfLib?.link ? <>
              <Row ok title={`${cfLib.name} is connected`} path={cfLib.link}>
                <div className="route-note">{chosenRole === 'first' ? 'Next, on your other PC: open File Butler, Settings › Storage & sync › Set up sync, and choose My second PC.' : 'This PC sends and receives through this folder.'}</div>
              </Row>
            </> : onCf && (health?.driveRoots.length ?? 0) === 0 ? (
              <div className="notice"><Cloud size={18} aria-hidden /><span>Home and school goes through Google Drive for Desktop, which wasn't found on this PC. Install it or sign in to it, then check again.</span></div>
            ) : onCf && chosenRole === 'first' ? <>
              <div className="field">
                <label htmlFor="sw-new">New folder in My Drive</label>
                <div className="with-btn">
                  <input id="sw-new" type="text" value={newFolder} onChange={(e) => setNewFolder(e.target.value)} />
                  <AsyncButton onRun={async () => { const d = await ask('Folder in My Drive'); if (d) setNewFolder(d); }}>Choose…</AsyncButton>
                </div>
              </div>
              <div className="notice sw-preview" data-testid="sw-preview">
                <Info size={18} aria-hidden />
                <span><strong>What this changes:</strong> File Butler makes <span className="mono">{newFolder || 'this folder'}</span> (it must be new or empty) and starts sending the {cfLib!.name} library's files there. Your library stays where it is. Use only your own private Drive folder: anyone with access to it can read these documents.</span>
                <AsyncButton className="btn primary" disabled={!newFolder.trim()} onRun={() => act(async () => {
                  const dir = await api.syncMakeFolder(newFolder.trim());
                  await api.syncConnect(cfLib!.id, dir, true);
                }, 'Home and school is set up on this PC')}>Make the folder and start syncing</AsyncButton>
              </div>
            </> : onCf && <>
              {teachingFolders.length > 0 ? (
                <fieldset className="dup-keep" aria-label="Home and school folders in My Drive">
                  <legend className="route-note">Found in My Drive:</legend>
                  {teachingFolders.map((f) => (
                    <label key={f.path} className={`dup-opt${pick === f.path ? ' on' : ''}`}><input type="radio" name="sw-link" checked={pick === f.path} onChange={() => setPick(f.path)} /><span className="mono">{f.path}</span></label>
                  ))}
                </fieldset>
              ) : (
                <div className="notice"><Info size={18} aria-hidden /><span>No Home and school folder was found in My Drive yet. Set up your first PC, wait for Drive for Desktop to finish uploading there, then check again here. You can also choose the folder yourself.</span>
                  <AsyncButton onRun={async () => setFound(await api.syncFindFolders())}><RefreshCw size={16} /> Look again</AsyncButton></div>
              )}
              <div className="pactions"><AsyncButton onRun={async () => { const d = await ask('Home and school folder'); if (d) setPick(d); }}>Choose folder…</AsyncButton></div>
              {pick && (
                <div className="notice sw-preview" data-testid="sw-preview">
                  <Info size={18} aria-hidden />
                  <span><strong>What this changes:</strong> this PC's {cfLib!.name} library connects to <span className="mono">{pick}</span>. Documents from your other PC come into this library, and this PC's documents go to the other one. Disconnecting later leaves both copies in place.</span>
                  <AsyncButton className="btn primary" onRun={() => act(() => api.syncConnect(cfLib!.id, pick, false), 'This PC is connected to Home and school')}>Connect this PC</AsyncButton>
                </div>
              )}
            </>}
            {noCopy}
            {issues('sync').map((i) => <Issue key={i.code} issue={i} />)}
          </>}

          {step === 'backup' && <>
            <div className="setup-hero"><ShieldCheck size={34} weight="duotone" /><div>
              <h3>Backup</h3>
              <p>A separate recovery copy in its own Shull File Butler folder in Drive. Home and school moves files between PCs; backup is there if something goes wrong.</p>
            </div></div>
            {switchTo}
            {cfLib?.backup ? <Row ok title={`${cfLib.name} is backed up`} path={cfLib.backup} /> : onCf && health && (health.driveRoots.length > 0 ? <>
              <fieldset className="dup-keep" aria-label="Google Drive folders">
                {health.driveRoots.map((r) => (
                  <label key={r} className={`dup-opt${backupRoot === r ? ' on' : ''}`}><input type="radio" name="sw-backup" checked={backupRoot === r} onChange={() => setBackupRoot(r)} /><span className="mono">{r}</span></label>
                ))}
              </fieldset>
              <div className="notice sw-preview" data-testid="sw-preview">
                <Info size={18} aria-hidden />
                <span><strong>What this changes:</strong> File Butler copies the {cfLib!.name} library into <span className="mono">{join(backupRoot, 'Shull File Butler', cfLib!.name)}</span> and keeps it up to date. It never touches SHULL Science.</span>
                <AsyncButton className="btn primary" disabled={!backupRoot} onRun={() => act(() => api.backupUseFolder(backupRoot), 'Backup is set up')}>Back up here</AsyncButton>
              </div>
            </> : null)}
            {issues('backup').map((i) => <Issue key={i.code} issue={i} />)}
          </>}

          {step === 'done' && <>
            <div className="setup-hero"><Check size={34} weight="duotone" /><div>
              <h3>{health && health.issues.length === 0 ? 'Everything is set up' : 'Where things stand'}</h3>
              <p role="status" data-testid="sw-summary">{summary} Open Set up sync again any time from Settings › Storage &amp; sync to check.</p>
            </div></div>
            {health?.issues.map((i) => <Issue key={i.code + (i.library ?? '')} issue={i} />)}
            {chosenRole === 'first' && cfLib?.link && <p className="route-note">On your other PC: open File Butler, then Settings › Storage &amp; sync › Set up sync, and choose My second PC.</p>}
          </>}

        </div>
        {err && <div className="err" role="alert">{err}</div>}
        <footer className="wiz-foot">
          {at > 0 ? <button className="btn ghost press" onClick={back}>Back</button> : <span />}
          <AsyncButton onRun={async () => { await refresh(); }} disabled={checking}><RefreshCw size={16} /> Check again</AsyncButton>
          {step === 'done'
            ? <button className="btn primary press" onClick={onClose}>Close</button>
            : <button className="btn primary press" onClick={next}>Next <ArrowRight size={16} /></button>}
        </footer>
      </div>
    </div>
  );
}

/** Settings › Storage & sync: what the check found, and the way into the wizard. */
export function SyncSetupCard({ onOpen, profileId, stamp, libraries = '' }: { onOpen: () => void; profileId: string; stamp: number; libraries?: string }) {
  const [health, setHealth] = useState<SetupHealth | null>(null);
  const [failed, setFailed] = useState('');
  useEffect(() => {
    let live = true;
    api.setupHealth().then((h) => { if (live) setHealth(h); }).catch((x) => { if (live) setFailed(String(x)); });
    return () => { live = false; };
  }, [profileId, stamp, libraries]); // checked again when a library is added or removed
  const problems = health?.issues.filter((i) => i.severity === 'problem') ?? [];
  const ok = !!health && health.issues.length === 0;
  return (
    <section className={`card connection${ok ? ' connected' : ''}`} aria-label="Set up sync" data-testid="sync-setup-card">
      <div className="settings-heading">
        <h2 className="section"><ShieldCheck size={21} /> Set up sync</h2>
        <button className="btn primary" onClick={onOpen}>{ok ? 'Check setup' : 'Set up sync'}</button>
      </div>
      <p role="status" className={problems.length ? 'notice' : 'route-note'}>
        {failed || (!health ? 'Checking File Butler, Content Factory and Drive…' : ok
          ? 'File Butler, Content Factory, SHULL Science, Home and school and backup all agree.'
          : problems.length ? `${problems.length} thing${problems.length === 1 ? '' : 's'} to fix: ${problems.map((p) => p.title).join('; ')}.`
          : `Working, with ${health.issues.length} suggestion${health.issues.length === 1 ? '' : 's'}: ${health.issues.map((p) => p.title).join('; ')}.`)}
      </p>
      <p className="route-note">The wizard checks both apps and every library, then walks you through the outbox, SHULL Science, Home and school and backup. It shows each change before making it.</p>
    </section>
  );
}
