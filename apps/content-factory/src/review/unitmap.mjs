/* The unit map: sections down the side, document types across the top, each square coloured by where
 * that document stands (plan §8, playbook C8).
 *
 * A square's status comes only from facts this computer can see: the job folders in the outbox (and
 * their receipts), the decisions Matt made in Review, and File Butler's library index. Nothing is
 * "Approved" because a file exists; only Matt's decision says so. "Planned" and "Archived" are not
 * shown: they need the planner and a way to archive, which aren't built. */
import { STATUSES } from '../content/catalog.mjs';
import { templates } from '../content/templates.mjs';
import { typeLabel } from '../create/pick.mjs';

export { STATUSES } from '../content/catalog.mjs';
const BY_KEY = new Map(STATUSES.map((s) => [s.key, s]));
export const statusInfo = (key) => BY_KEY.get(key) ?? BY_KEY.get('not-started');

/** The document types the map has columns for: the ones Content Factory can build (WorkWork's template list when it has one). */
const currentColumns = () => [...new Set(Object.values(templates()).map((t) => t.type))].map((type) => ({ type, label: typeLabel(type) }));
export { currentColumns as columns };
/** The columns with the built-in template list. */
export const COLUMNS = currentColumns();

const ATTENTION = new Set(['mismatch', 'rejected', 'filing-failed', 'partly-filed', 'failed', 'interrupted']);

/**
 * Where one job stands as a square's status.
 * @param {string} key  the job's status key (runner.jobStatus)
 * @param {string|undefined} decision  Matt's review decision for it
 */
export function fromJob(key, decision) {
  if (key === 'cancelled') return null; // a cancelled job says nothing about the document
  if (key === 'queued' || key === 'generating' || key === 'not-started' || key === 'waiting-pictures') return 'generating';
  if (ATTENTION.has(key)) return 'attention';
  if (key === 'needs-review' || key === 'filed') {
    if (decision === 'needs-revision' || decision === 'approved' || decision === 'ready-for-class') return decision;
    return key === 'filed' ? 'filed' : 'needs-review';
  }
  if (key === 'generated' || key === 'file-requested' || key === 'filing') return 'generated';
  return 'generated';
}

/**
 * One square. `jobs` are the job records (newest first) with their status keys already worked out.
 * The newest job that says something about the document decides; with no job, a filed library resource
 * means Saved; with neither, Not started. `saved` is a fact of its own: approving a document doesn't
 * save it.
 * @returns {{key: string, saved: boolean, jobId: string|null, resourceId: string|null}}
 */
export function cellStatus({ course, unit, code, type, jobs, library = [], reviews = {} }) {
  const resource = library.find((r) => r.course === course && r.unit === unit && r.type === type && (r.sections ?? []).includes(code)) ?? null;
  const mine = jobs.filter((j) => j.ticket.course === course && j.ticket.unit === unit && j.ticket.type === type && j.ticket.resources.some((r) => (r.sections ?? []).includes(code)));
  for (const j of mine) {
    const key = fromJob(j.statusKey, reviews[j.ticket.jobId]?.state);
    if (key) return { key, saved: !!resource || j.statusKey === 'filed', jobId: j.ticket.jobId, resourceId: resource?.resourceId ?? null };
  }
  return { key: resource ? 'filed' : 'not-started', saved: !!resource, jobId: null, resourceId: resource?.resourceId ?? null };
}

/** The whole grid for a unit: one row per section, one square per column. */
export function unitGrid({ course, unit, columns = currentColumns(), jobs, library, reviews }) {
  return unit.sections.map((s) => ({
    code: s.code, title: s.title,
    cells: columns.map((c) => ({ type: c.type, ...cellStatus({ course: course.slug, unit: unit.number, code: s.code, type: c.type, jobs, library, reviews }) })),
  }));
}

/** Counts for a set of squares: how many exist, how many are in each status, how many are finished (approved and saved). */
export function progress(cells) {
  const by = Object.fromEntries(STATUSES.map((s) => [s.key, 0]));
  for (const c of cells) by[c.key] += 1;
  const total = cells.length;
  const started = total - by['not-started'];
  const done = cells.filter((c) => c.saved && statusInfo(c.key).done).length;
  return { total, started, done, by };
}

/** What each section is still missing: the columns whose square is Not started, per section. */
export function missing(grid) {
  return grid.map((r) => ({ code: r.code, title: r.title, types: r.cells.filter((c) => c.key === 'not-started').map((c) => c.type) })).filter((r) => r.types.length);
}

/** Squares for every unit of a course, for its progress bar. */
export function courseCells({ course, columns = currentColumns(), jobs, library, reviews }) {
  return course.units.flatMap((u) => unitGrid({ course, unit: u, columns, jobs, library, reviews }).flatMap((r) => r.cells));
}
