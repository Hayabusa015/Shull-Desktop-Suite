/* This computer's Content Factory settings: the folders and programs setup found or the person chose.
 * Kept in a small JSON file in the user's application data folder, per computer (paths differ between
 * home and school). Progress and jobs are not kept here (plan §3: the app's synced database). */
export function settingsPath(sys) {
  if (sys.platform === 'win32') return sys.join(sys.home, 'AppData', 'Roaming', 'Shull Content Factory', 'settings.json');
  if (sys.platform === 'darwin') return sys.join(sys.home, 'Library', 'Application Support', 'Shull Content Factory', 'settings.json');
  return sys.join(sys.home, '.config', 'shull-content-factory', 'settings.json');
}

export async function loadSettings(sys) {
  try {
    const v = JSON.parse(await sys.readText(settingsPath(sys)));
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

/** Written to a temporary file, then renamed over the old one, so a power cut never leaves half a file. */
export async function saveSettings(sys, settings) {
  const p = settingsPath(sys);
  await sys.mkdir(sys.dirname(p));
  const tmp = `${p}.tmp`;
  await sys.writeText(tmp, JSON.stringify(settings, null, 2));
  await sys.rename(tmp, p);
}

/** The job queue on this computer (order, paused, attempts and sessions, checkpoints, whole-unit runs, the outbox trust question asked), beside the settings. */
export const queuePath = (sys) => sys.join(sys.dirname(settingsPath(sys)), 'jobs.json');

export async function loadQueue(sys) {
  try {
    const q = JSON.parse(await sys.readText(queuePath(sys)));
    if (q && Array.isArray(q.order) && q.runs && typeof q.runs === 'object') {
      const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : null);
      // Checkpoints and whole-unit runs (playbook F) are kept when they are there and well formed.
      const units = obj(q.units) ? Object.fromEntries(Object.entries(q.units).filter(([, r]) => obj(r) && Array.isArray(r.jobs))) : null;
      return { order: q.order, paused: !!q.paused, runs: q.runs, ...(obj(q.holds) ? { holds: q.holds } : {}), ...(units ? { units } : {}), ...(typeof q.checkpoint === 'string' ? { checkpoint: q.checkpoint } : {}), ...(obj(q.trustAsked) ? { trustAsked: q.trustAsked } : {}) };
    }
  } catch { /* none yet */ }
  return { order: [], paused: false, runs: {} };
}

export async function saveQueue(sys, q) {
  const p = queuePath(sys);
  await sys.mkdir(sys.dirname(p));
  const tmp = `${p}.tmp`;
  await sys.writeText(tmp, JSON.stringify(q, null, 2));
  await sys.rename(tmp, p);
}

/** Review decisions (Approved, Needs revision, Ready for class), on this computer for now. */
export const reviewsPath = (sys) => sys.join(sys.dirname(settingsPath(sys)), 'reviews.json');

export async function loadReviews(sys) {
  try {
    const r = JSON.parse(await sys.readText(reviewsPath(sys)));
    return r && typeof r === 'object' && !Array.isArray(r) ? r : {};
  } catch { return {}; }
}

export async function saveReviews(sys, reviews) {
  const p = reviewsPath(sys);
  await sys.mkdir(sys.dirname(p));
  const tmp = `${p}.tmp`;
  await sys.writeText(tmp, JSON.stringify(reviews, null, 2));
  await sys.rename(tmp, p);
}
