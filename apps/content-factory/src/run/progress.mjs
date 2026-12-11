/* An honest progress estimate for a running job (Matt, 2026-12-05: "an estimated progress bar").
 *
 * Claude Code doesn't report how far along it is, so the bar mixes two things it can really see:
 *   - how many of the job's expected files exist in the job folder (real progress), and
 *   - how long this much work has taken on this computer before (an estimate, from finished runs;
 *     until there is one, a stated starting guess).
 * It never reaches 100% until the run has actually ended, and it says "estimate". */

/** Starting guess, before any run on this computer has finished: seconds per output file. */
export const GUESS_SECONDS_PER_FILE = 300;
const KEEP = 8; // how many recent finished runs count

/** Seconds per output file from finished runs: the median of the last few, or null with none. */
export function secondsPerFile(runs, jobs = []) {
  const files = new Map(jobs.map((j) => [j.ticket.jobId, j.ticket.resources.flatMap((r) => r.outputs).length]));
  const per = Object.entries(runs ?? {})
    .filter(([, r]) => r.outcome === 'completed' && r.startedAt && r.endedAt)
    .map(([id, r]) => ({ at: Date.parse(r.endedAt), s: (Date.parse(r.endedAt) - Date.parse(r.startedAt)) / 1000, n: r.files ?? files.get(id) ?? 0 }))
    .filter((x) => x.n > 0 && x.s >= 30 && x.s < 4 * 3600)
    .sort((a, b) => b.at - a.at).slice(0, KEEP)
    .map((x) => x.s / x.n)
    .sort((a, b) => a - b);
  if (!per.length) return null;
  const m = per.length >> 1;
  return per.length % 2 ? per[m] : (per[m - 1] + per[m]) / 2;
}

/**
 * @param {{elapsed: number, files: number, done: number, perFile: number|null}} p
 *   elapsed seconds so far; expected output files; how many exist now; seconds per file from history
 * @returns {{percent: number, left: number|null, note: string, stage: string, basis: 'history'|'guess'}}
 */
export function estimate({ elapsed, files, done, perFile }) {
  const basis = perFile ? 'history' : 'guess';
  const total = Math.max(1, files) * (perFile ?? GUESS_SECONDS_PER_FILE);
  const t = Math.max(0, elapsed);
  // Time alone climbs quickly at first and flattens, so it never claims to be finished.
  const byTime = 0.9 * (1 - Math.exp((-1.6 * t) / total));
  const byFiles = files ? Math.min(1, done / files) : 0;
  const percent = Math.round(100 * Math.min(0.97, Math.max(byTime * 0.85, done ? 0.1 + 0.85 * byFiles : 0)));
  let left = null;
  if (done && done < files) left = Math.max(30, (t * (files - done)) / done);
  else if (!done) left = Math.max(0, total - t);
  const late = !done && t > total * 1.5;
  const stage = done >= files && files ? 'Saving the last touches' : done ? `${done} of ${files} files written` : t < 90 ? 'Planning' : 'Building';
  const note = late ? 'Taking longer than usual' : left == null ? '' : `about ${minutes(left)} left (estimate)`;
  return { percent, left: late ? null : left, note, stage, basis };
}

export function minutes(seconds) {
  const m = Math.round(seconds / 60);
  return m < 1 ? 'under a minute' : m === 1 ? '1 minute' : `${m} minutes`;
}

/** "11m 4s" style, for the elapsed time. */
export function clock(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  return s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
}

/** How many of a job's expected files exist (non-empty) in its folder. `names` is a directory listing. */
export function filesDone(ticket, listing) {
  // The app's readdir gives names; a richer listing gives {name, isFile}.
  const have = new Set(listing.map((e) => (typeof e === 'string' ? e : e.isFile ? e.name : null)).filter(Boolean));
  return ticket.resources.flatMap((r) => r.outputs).filter((o) => o.expectedName && have.has(o.expectedName)).length;
}
