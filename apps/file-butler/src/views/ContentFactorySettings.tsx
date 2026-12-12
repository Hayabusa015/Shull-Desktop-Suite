import { useEffect, useState } from 'react';
import type { OutboxInfo, ProfileSummary, ShullScienceInfo } from '@shull/shared-types';
import { Check, AlertTriangle, HardDrive, RefreshCw } from '../lib/icons';
import { api, isTauri, pickFolder } from '../api';
import { AsyncButton } from '../components/AsyncButton';

type Props = { profile: ProfileSummary; onView: (view: 'ready' | 'drivecheck') => void };

export function ContentFactorySettings({ profile, onView }: Props) {
  const [outbox, setOutbox] = useState<OutboxInfo | null>(null);
  const [drive, setDrive] = useState<ShullScienceInfo | null>(null);
  const [index, setIndex] = useState('');
  const [error, setError] = useState('');
  const [driveError, setDriveError] = useState('');
  const [revision, setRevision] = useState(0);
  const refresh = () => setRevision(n => n + 1);

  useEffect(() => {
    let live = true;
    setIndex('');
    setError('');
    setDriveError('');
    setOutbox(null);
    setDrive(null);
    api.outboxGet().then(async o => {
      if (!live) return;
      setOutbox(o);
      if (o.path) {
        const date = await api.outboxCheck();
        if (live) setIndex(new Date(date).toLocaleString());
      }
    }).catch(e => { if (live) setError(String(e)); });
    api.shullScienceGet().then(d => { if (live) setDrive(d); })
      .catch(e => { if (live) setDriveError(String(e)); });
    return () => { live = false; };
  }, [revision]);

  const ask = async (label: string) => isTauri ? pickFolder() : window.prompt(label);
  const chooseDrive = async () => {
    const dir = await ask('SHULL Science folder');
    if (dir) { await api.shullScienceSet(dir); refresh(); }
  };
  const chooseOutbox = async (path?: string) => {
    const dir = path ?? await ask('Content Factory Outbox folder');
    if (dir) { await api.outboxSet(dir); refresh(); }
  };
  const destination = drive?.path ?? drive?.detected;
  const problem = driveError || drive?.problem;
  const checksPass = index && !error && destination && !problem;
  return (
    <section className={`card connection${checksPass ? ' connected' : ''}`} aria-labelledby="s-cf">
      <div className="settings-heading">
        <h2 className="section" id="s-cf">Content Factory</h2>
        <button className="btn" onClick={refresh}><RefreshCw size={16} /> Check again</button>
      </div>
      <p className="route-note">Choose the same outbox in both apps. Keep File Butler open while saving from Content Factory.</p>
      <div className="storage-step">
        <span className={`step-icon${index && !error ? ' ok' : ''}`}>{index && !error ? <Check size={17} /> : error || outbox ? <AlertTriangle size={17} /> : '1'}</span>
        <div>
          <strong>Content Factory outbox</strong>
          {outbox && <div className="mono">{outbox.path ?? 'No folder selected'}</div>}
          <div role="status" className={error ? 'notice' : 'route-note'}>
            {error || (index ? 'Library index matches this library · Updated ' + index :
              outbox && !outbox.path ? 'Choose the folder where Content Factory leaves jobs.' : 'Checking the library index…')}
          </div>
          <div className="pactions">
            <AsyncButton onRun={() => chooseOutbox()}>{outbox?.path ? 'Change outbox…' : 'Choose outbox…'}</AsyncButton>
            {outbox?.defaultPath && !outbox.path && <AsyncButton onRun={() => chooseOutbox(outbox.defaultPath!)}>Use default outbox</AsyncButton>}
            <button className="linkish" onClick={() => onView('ready')}>Review jobs</button>
          </div>
        </div>
      </div>
      <div className="storage-step">
        <span className="step-icon"><HardDrive size={17} /></span>
        <div><strong>{profile.name} library</strong><div className="mono">{profile.rootPath}</div>
          <div className="route-note">File Butler saves the library version here first.</div></div>
      </div>
      <div className="storage-step">
        <span className={`step-icon${destination && !problem ? ' ok' : ''}`}>{destination && !problem ? <Check size={17} /> : problem || drive ? <AlertTriangle size={17} /> : '3'}</span>
        <div>
          <strong>SHULL Science copy</strong>
          <div className="mono">{destination ?? (drive || problem ? 'Folder unavailable' : 'Checking folder…')}</div>
          {problem ? <div role="status" className="notice">{problem} For a partial job, use Try again in Review jobs after reconnecting.</div> :
            drive && <div className="route-note">{drive.path ? 'Folder found. Make sure Drive for Desktop syncs this location' : 'Found automatically in Google Drive for Desktop'}. Check upload progress in Drive for Desktop.</div>}
          <div className="pactions">
            <AsyncButton onRun={chooseDrive}>Choose SHULL Science…</AsyncButton>
            {drive?.path && <AsyncButton onRun={async () => { await api.shullScienceSet(null); refresh(); }}>Find it automatically</AsyncButton>}
            <button className="linkish" onClick={() => onView('drivecheck')}>Compare files</button>
          </div>
          <p className="route-note">File Butler uses WorkWork’s folders and never replaces a file it didn't put there.</p>
        </div>
      </div>
    </section>
  );
}
