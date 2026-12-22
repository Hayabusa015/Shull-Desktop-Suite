import type { FiledBadge as Badge } from '@shull/shared-types';
import { Check, CircleAlert, Cloud, HardDrive } from '../lib/icons';
import { AsyncButton } from './AsyncButton';
import { whenIso } from '../lib/format';

/* What became of a Content Factory document. "Reached Google" is only said when a receipt or Google
 * Drive says so (ADR-0023 §6, ADR-0029). */
export function FiledBadge({ badge, onTryAgain }: { badge: Badge; onTryAgain?: () => Promise<unknown> }) {
  const bad = badge.jobState === 'partly-filed' || badge.jobState === 'failed';
  return (
    <div className={`filed-badge${bad ? ' bad' : ''}`} data-testid="filed-badge">
      <div className="fb-row">
        {badge.shullScienceVerified ? <span className="fb-chip ok"><Cloud size={13} /> Saved in SHULL Science <Check size={12} strokeWidth={3.2} /></span>
          : <span className="fb-chip"><HardDrive size={13} /> {badge.pcVerified ? 'On this PC only' : 'Not saved yet'}</span>}
        {badge.filedAt && <span className="fb-time">{whenIso(badge.filedAt)}</span>}
      </div>
      {badge.shullScienceVerified && badge.upload === 'uploading' && <div className="fb-sub">Still going up to Google</div>}
      {bad && (
        <div className="fb-err">
          <CircleAlert size={15} aria-hidden />
          <span>{badge.error?.message ?? 'Not everything was saved.'}</span>
          {onTryAgain && (badge.error?.retryable ?? true) && <AsyncButton className="btn sm" onRun={onTryAgain}>Try again</AsyncButton>}
        </div>
      )}
    </div>
  );
}
