import type { FiledBadge as Badge } from '@shull/shared-types';
import { Check, CircleAlert, Cloud, HardDrive } from '../lib/icons';
import { AsyncButton } from './AsyncButton';
import { whenIso } from '../lib/format';

/* What became of a Content Factory document: On PC, in SHULL Science, and what Drive for Desktop is doing.
 * File Butler can't see Drive's upload (ADR-0023 §6), so it only says "Uploaded" when a receipt says so. */
export function uploadText(upload: string) {
  return upload === 'uploaded' ? 'Uploaded' : upload === 'uploading' ? 'Drive is uploading' : 'In your Drive folder · Drive for Desktop uploads it';
}

export function FiledBadge({ badge, onTryAgain }: { badge: Badge; onTryAgain?: () => Promise<unknown> }) {
  const bad = badge.jobState === 'partly-filed' || badge.jobState === 'failed';
  return (
    <div className={`filed-badge${bad ? ' bad' : ''}`} data-testid="filed-badge">
      <div className="fb-row">
        <span className={`fb-chip${badge.pcVerified ? ' ok' : ''}`}><HardDrive size={13} /> On PC {badge.pcVerified && <Check size={12} strokeWidth={3.2} />}</span>
        <span className={`fb-chip${badge.shullScienceVerified ? ' ok' : ''}`}><Cloud size={13} /> SHULL Science {badge.shullScienceVerified && <Check size={12} strokeWidth={3.2} />}</span>
        {badge.filedAt && <span className="fb-time">{whenIso(badge.filedAt)}</span>}
      </div>
      {badge.shullScienceVerified && <div className="fb-sub">{uploadText(badge.upload)}</div>}
      {bad && (
        <div className="fb-err">
          <CircleAlert size={15} aria-hidden />
          <span>{badge.error?.message ?? 'Not everything was filed.'}</span>
          {onTryAgain && (badge.error?.retryable ?? true) && <AsyncButton className="btn sm" onRun={onTryAgain}>Try again</AsyncButton>}
        </div>
      )}
    </div>
  );
}
