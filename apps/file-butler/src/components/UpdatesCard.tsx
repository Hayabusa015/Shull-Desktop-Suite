/* Settings › Updates. Fenix keeps File Butler up to date by itself when its window opens; this is the way by hand.
   It asks one public address for a newer version; nothing is downloaded until "Update now", and the installer must carry File Butler's signature (ADR-0020). */
import { useEffect, useState } from 'react';
import type { UpdateProgress, UpdateStatus } from '@shull/shared-types';
import { api, onUpdateProgress, subscribe } from '../api';
import { AsyncButton } from './AsyncButton';
import { RefreshCw, UpdateIcon } from '../lib/icons';

const mb = (n: number) => `${(n / 1048576).toFixed(1)} MB`;

export function UpdatesCard({ notify }: {
  notify: (m: string) => void;
}) {
  const [st, setSt] = useState<UpdateStatus | null>(null);
  const [progress, setProgress] = useState<UpdateProgress | null>(null);
  const [installing, setInstalling] = useState(false);
  useEffect(() => { api.updateStatus().then(setSt).catch(() => {}); }, []);
  useEffect(() => subscribe(onUpdateProgress(setProgress)), []);

  const a = st?.available;
  const pct = progress?.total ? Math.min(100, Math.round((progress.downloaded / progress.total) * 100)) : null;
  return (
    <>
      <h2 className="section">Updates</h2>
      <p style={{ fontSize: 13, color: 'var(--text-muted)' }}>
        This is version <b>{st?.current ?? '…'}</b>. Fenix updates by itself when you open it, so there is nothing to do here. If that ever doesn’t work, you can update here instead.
      </p>
      {a ? (
        <div className="update-card" role="region" aria-label="Update available">
          <div className="update-head"><UpdateIcon size={22} weight="duotone" aria-hidden /> <strong>File Butler {a.version} is available</strong></div>
          {a.notes && <pre className="update-notes">{a.notes}</pre>}
          {installing && (
            <div className="update-progress" role="status">
              <div className="bar"><span style={{ width: `${pct ?? 5}%` }} /></div>
              {progress ? `Downloading ${mb(progress.downloaded)}${progress.total ? ` of ${mb(progress.total)}` : ''}…` : 'Starting the download…'}
            </div>
          )}
          <p className="route-note">File Butler closes while the update installs, then opens again. Your files, settings and history are kept.</p>
          <AsyncButton className="btn primary" disabled={installing} onRun={async () => {
            setInstalling(true);
            try { await api.updateInstall(); } catch (x) { setInstalling(false); notify(String(x)); throw x; }
          }}>Update now</AsyncButton>
        </div>
      ) : (
        st?.checkedAt && !st.error && <p className="route-note" role="status">File Butler is up to date.</p>
      )}
      {st?.error && <p className="route-note" role="status">{st.error}</p>}
      <AsyncButton onRun={async () => { setSt(await api.updateCheck()); }}><RefreshCw size={16} /> Check for updates</AsyncButton>
    </>
  );
}
