import type { DriveStatus } from '@shull/shared-types';

/** SHULL Science in one short sentence, in the wording used everywhere in the app. */
export function homeSummary(h: DriveStatus | null): { ok: boolean; problem: boolean; text: string } {
  if (!h) return { ok: false, problem: false, text: 'Checking Google Drive…' };
  const n = (x: number) => `${x} document${x === 1 ? '' : 's'}`;
  if (!h.open) return { ok: false, problem: true, text: h.waiting.length ? `Open Google Drive: ${n(h.waiting.length)} waiting to be saved` : 'Google Drive isn’t open' };
  if (h.waiting.length) return { ok: false, problem: true, text: `${n(h.waiting.length)} waiting to be saved` };
  if (h.uploading.length) return { ok: true, problem: false, text: `${n(h.uploading.length)} going up to Google` };
  return { ok: true, problem: false, text: h.uploaded ? 'Everything is in Google Drive' : 'Google Drive is open' };
}
