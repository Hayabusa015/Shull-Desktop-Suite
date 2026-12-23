/* What the Queue page lists: every job under one heading, in the order Matt looks for it, what its row says and
 * the one button it offers. Pure, so the rules have tests of their own; views/queuepage.mjs draws them. Nothing is
 * capped or left out: a job that is not listed is running (it has its own card) or was removed by Matt. */

/** The headings, top to bottom. `keys` are runner.mjs statuses, and 'sent-back' for a job Review sent back. */
export const GROUPS = [
  { key: 'needs', label: 'Waiting on you', keys: ['needs-review', 'interrupted', 'failed', 'mismatch', 'rejected', 'partly-filed', 'filing-failed', 'not-started', 'unknown'] },
  { key: 'checking', label: 'Checking and saving', keys: ['generated', 'file-requested', 'filing'] },
  { key: 'next', label: 'Up next', keys: ['waiting-pictures', 'queued'] },
  { key: 'saved', label: 'Saved', keys: ['filed'] },
  { key: 'aside', label: 'Cancelled', keys: ['cancelled', 'sent-back'] },
];

/** What Review can send back. A job it sent back waits on nobody any more, unless it was started again since. */
const SENDS_BACK = ['needs-review', 'failed', 'mismatch', 'rejected', 'partly-filed', 'filing-failed', 'cancelled'];
/** A job's status on the lists: its own, or 'sent-back' (`sentBackAs`: the job Review made from it). */
export const listKey = (key, sentBackAs) => (sentBackAs && SENDS_BACK.includes(key) ? 'sent-back' : key);

/** The heading a status goes under: 'now' for the running job. A status nobody listed is one to look at. */
export const groupOf = (key) => (key === 'generating' ? 'now' : GROUPS.find((g) => g.keys.includes(key))?.key ?? 'needs');

/** A heading's words for these jobs: the last one names what is really under it. */
function labelOf(group, keys) {
  if (group !== 'aside') return group === 'now' ? 'Being made' : GROUPS.find((g) => g.key === group).label;
  const back = keys.filter((k) => k === 'sent-back').length;
  return !back ? 'Cancelled' : back === keys.length ? 'Sent back' : 'Cancelled or sent back';
}

/** How the jobs divide, in the order the bar draws them: done, under way, waiting, set aside. */
export const queueShares = (keys) => ['saved', 'checking', 'now', 'needs', 'next', 'aside'].map((key) => {
  const mine = keys.filter((k) => groupOf(k) === key);
  return { key, label: labelOf(key, mine), n: mine.length };
}).filter((g) => g.n);

/** When a job's documents were saved: the last of them, from File Butler's receipt. */
export function savedAt(job) {
  const times = (job.receipt?.outputs ?? []).map((o) => o.filed?.at).filter((t) => !isNaN(Date.parse(t)));
  return times.sort((a, b) => Date.parse(a) - Date.parse(b)).at(-1) ?? job.receipt?.writtenAt ?? job.ticket.createdAt;
}

/**
 * The jobs under their headings, empty headings left out.
 * @param {{job: object, key: string}[]} rows
 * @param {string[]} order the queue's own order, so Up next reads in the order the jobs run
 * @returns {{key: string, label: string, rows: {job: object, key: string, at: string}[]}[]}
 */
export function queueGroups(rows, order = []) {
  const time = (r) => Date.parse(r.at) || 0;
  const newest = (a, b) => time(b) - time(a) || String(b.job.ticket.jobId).localeCompare(String(a.job.ticket.jobId));
  // A job waiting for the ChatGPT limit isn't in the line: it goes on by itself, so it stands before it.
  const place = (r) => order.indexOf(r.job.ticket.jobId);
  return GROUPS.map(({ key }) => {
    const mine = rows.filter((r) => groupOf(r.key) === key)
      .map((r) => ({ ...r, at: key === 'saved' ? savedAt(r.job) : r.job.ticket.createdAt }))
      .sort(key === 'next' ? (a, b) => place(a) - place(b) || newest(a, b) : newest);
    return { key, label: labelOf(key, mine.map((r) => r.key)), rows: mine };
  }).filter((g) => g.rows.length);
}

const midnight = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
const daysAgo = (d, now) => Math.round((midnight(now) - midnight(d)) / 864e5);
/** The day a saved job goes under: today, yesterday, the weekday this past week, then its month. */
export function dayLabel(iso, now = new Date()) {
  const d = new Date(iso);
  if (isNaN(d)) return 'Earlier';
  const ago = daysAgo(d, now);
  if (ago <= 0) return 'Today';
  if (ago === 1) return 'Yesterday';
  if (ago < 7) return d.toLocaleString('en-US', { weekday: 'long' });
  const month = d.toLocaleString('en-US', { month: 'long' });
  if (d.getFullYear() !== now.getFullYear()) return `${month} ${d.getFullYear()}`;
  return d.getMonth() === now.getMonth() ? `Earlier in ${month}` : month;
}

/** A row's time: the clock today and under a day's own heading (`dayShown`), else the date. */
export function rowTime(iso, { now = new Date(), dayShown = false } = {}) {
  const d = new Date(iso);
  if (isNaN(d)) return '';
  const ago = daysAgo(d, now);
  if (ago <= 0 || (dayShown && ago < 7)) return d.toLocaleString('en-US', { hour: 'numeric', minute: '2-digit' });
  return d.toLocaleString('en-US', { month: 'short', day: 'numeric', ...(d.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) });
}

/** What a job is about, from the names WorkWork gave its files: "P3.2 Slides - Free-Body Diagrams.pptx". */
export function topicOf(ticket) {
  const names = (ticket.resources ?? []).map((r) => /\s-\s(.+)\.[a-z0-9]+$/i.exec(r.outputs?.[0]?.expectedName ?? '')?.[1]).filter(Boolean);
  const [first, ...more] = [...new Set(names)];
  return first ? `${first}${more.length ? ` and ${more.length} more` : ''}` : '';
}

const SHORT = {
  generated: 'Being checked', 'file-requested': 'Asked to save it', failed: 'Stopped with an error', mismatch: "The files don't match",
  rejected: 'Ticket refused', 'waiting-pictures': 'Waiting for pictures', cancelled: 'Cancelled', 'sent-back': 'Sent back',
};
const nth = (n) => `${n}${['th', 'st', 'nd', 'rd'][n % 100 > 10 && n % 100 < 14 ? 0 : n % 10] ?? 'th'}`;
/** A status in a few words for a row; the opened job has the whole sentence. `place` counts from 1 in the line. */
export const rowStatus = (key, short, place = 0) => (key === 'queued' && place ? (place === 1 ? 'Next' : `${nth(place)} in line`) : SHORT[key] ?? short);

/** The one button on a job's row: what Matt most likely does next with it. Opening the job has the rest. */
export function rowAction(key) {
  switch (key) {
    case 'needs-review': return { act: 'review', label: 'Review', primary: true };
    case 'partly-filed': case 'filing-failed': return { act: 'review', label: 'Try saving again' };
    case 'interrupted': return { act: 'resume', label: 'Resume' };
    case 'waiting-pictures': return { act: 'resume', label: 'Make them now' };
    case 'not-started': return { act: 'retry', label: 'Start' };
    case 'failed': case 'mismatch': case 'rejected': case 'unknown': return { act: 'view-job', label: 'See why' };
    case 'queued': return { act: 'cancel', label: 'Cancel' };
    case 'filed': return { act: 'open-saved', label: 'Open' };
    default: return null;
  }
}
