/* One line across File Butler's own window when SHULL Science needs something. Nothing when all is well. */
import type { DriveStatus } from '@shull/shared-types';
import { homeSummary } from '../lib/home';

export function HomeBanner({ inDrive, home, onOpen }: { inDrive: boolean; home: DriveStatus | null; onOpen: () => void }) {
  const h = homeSummary(home);
  const missing = home?.open ? home.missingFolders.length : 0;
  const [title, detail] = !inDrive ? ['Your documents are in two places.', 'This PC, and SHULL Science in Google Drive. Move to SHULL Science once and every PC has the same ones.']
    : h.problem ? [`${h.text}.`, home?.open ? '' : 'What you save is kept, and goes in by itself when it opens.']
    : missing ? [`${missing} unit or section folder${missing === 1 ? ' isn’t' : 's aren’t'} in SHULL Science yet.`, ''] : [];
  if (!title) return null;
  return (
    <div className="renumber-banner" role="status" data-testid="home-banner">
      <span><strong>{title}</strong> {detail}</span>
      <button type="button" className="btn primary press" onClick={onOpen}>{inDrive ? 'Look' : 'Move them'}</button>
    </div>
  );
}
