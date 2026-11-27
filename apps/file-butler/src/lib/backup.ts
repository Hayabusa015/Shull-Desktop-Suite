import type { BackupStatus } from '@shull/shared-types';

/** One honest sentence about the backup, in the wording used everywhere in the app. A Drive for
 *  Desktop folder can only be "written to the Drive folder"; only the Drive API can say "verified". */
export function backupSummary(s: BackupStatus | null): { on: boolean; complete: boolean; problem: boolean; text: string; short: string } {
  if (!s || !s.destination) return { on: false, complete: false, problem: false, text: 'Backup isn’t set up yet.', short: 'not set up' };
  const pending = s.queued + s.retrying;
  const problem = s.failed + s.paused > 0;
  const done = s.verified + s.written;
  const complete = !problem && pending === 0 && done >= s.tracked;
  const folder = s.destination.kind === 'drive-desktop';
  if (s.paused > 0) return { on: true, complete: false, problem: true, text: 'Backup is paused: sign in to Google Drive again.', short: 'sign in needed' };
  if (s.failed > 0) return { on: true, complete: false, problem: true, text: `${s.failed} file${s.failed === 1 ? '' : 's'} couldn’t be backed up.`, short: `${s.failed} problem${s.failed === 1 ? '' : 's'}` };
  if (pending > 0) return { on: true, complete: false, problem: false, text: `${pending} file${pending === 1 ? '' : 's'} waiting to back up.`, short: `${pending} waiting` };
  if (folder) return { on: true, complete, problem: false, text: 'Everything is in your Google Drive folder. Drive for Desktop uploads it.', short: 'in Drive folder' };
  return { on: true, complete, problem: false, text: 'Everything is backed up and verified in Google Drive.', short: 'backed up' };
}
