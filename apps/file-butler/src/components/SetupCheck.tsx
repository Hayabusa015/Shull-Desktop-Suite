/* Settings › Storage & sync: what doesn't agree between File Butler, Content Factory and Google Drive,
   each with the way to put it right. Nothing is shown when everything agrees. */
import { useEffect, useState } from 'react';
import type { SetupHealth, SetupIssue } from '@shull/shared-types';
import { api } from '../api';
import { CircleAlert, Info } from '../lib/icons';

export function SetupCheck({ stamp, onHome, onLibraries }: { stamp: string; onHome: () => void; onLibraries: () => void }) {
  const [health, setHealth] = useState<SetupHealth | null>(null);
  const [failed, setFailed] = useState('');
  useEffect(() => {
    let live = true;
    api.setupHealth().then((h) => { if (live) setHealth(h); }).catch((x) => { if (live) setFailed(String(x)); });
    return () => { live = false; };
  }, [stamp]); // checked again when a library is added, removed or moved
  if (failed) return <div className="notice" role="alert"><CircleAlert size={18} aria-hidden /><span>{failed}</span></div>;
  const act = (i: SetupIssue) => i.step === 'home' ? <button className="btn primary press" onClick={onHome}>Open SHULL Science</button>
    : i.step === 'library' ? <button className="btn press" onClick={onLibraries}>Manage libraries</button> : null;
  return <>{health?.issues.map((i) => (
    <div key={i.code + (i.library ?? '')} className="notice" data-testid="setup-issue" data-code={i.code}>
      {i.severity === 'problem' ? <CircleAlert size={18} aria-hidden /> : <Info size={18} aria-hidden />}
      <span><strong>{i.title}.</strong> {i.detail}</span>{act(i)}
    </div>
  ))}</>;
}
