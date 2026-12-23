/* Send back for revision, from the Review tab: Matt writes what to change and presses one button.
 *
 * Two ways, picked from where the job stands, never by Matt:
 *   redo    The job isn't filed. A new job is made from the same ticket (a new job id), with the last
 *           attempt's files copied into its previous/ folder and Matt's notes in the prompt. The last
 *           attempt's folder is never changed. If it was itself a revision, its current/ copies come too.
 *   revise  The job is filed. The filed document is revised the way the Library's Revise does it, so it
 *           keeps its identity and File Butler keeps the old version in History (create/revise.mjs).
 * While File Butler is filing, or has been asked to, neither is offered: half a document could be filed.
 *
 * Codex pictures are never run again for a redo: the last attempt's pictures are already in its files,
 * and a new set would use Matt's ChatGPT allowance without being asked to. Plain functions; the view calls them. */
import { FILES, PREVIOUS, CURRENT, REFERENCE } from '../run/runner.mjs';
import { EARLIER } from '../create/earlier.mjs';
import { ticketHead } from '../content/ticket.mjs';
import { LAST_STEP, NAMES, lastStep } from '../content/prompt.mjs';
import { documents } from './review.mjs';

/** The prompt section a redo adds; also how a prompt is recognized as one. */
export const SENT_BACK = '## Sent back for revision';
const PICTURES = '## Pictures: Codex makes them';
const HELPERS = '## Helper models';
const PIC_DIR = 'pictures';
export const NOTES_MAX = 2000;

const short = (id) => String(id ?? '').slice(-6);
const filedId = (r) => r?.outputs?.find((o) => o.filed?.resourceId)?.filed.resourceId ?? null;

/**
 * What the Send back button does for a job, and why not when it can't.
 * @returns {{key: 'not-finished'|'sent'|'busy'|'revise'|'redo', can: boolean, why: string, resourceId?: string, sentAs?: string}}
 */
export function sendBackState(job, reviews = {}) {
  const sentAs = reviews[job.ticket.jobId]?.sentBackAs;
  if (sentAs) return { key: 'sent', can: false, why: `Already sent back as job ${short(sentAs)}.`, sentAs };
  if (!job.finished) return { key: 'not-finished', can: false, why: 'The job has to finish first.' };
  const r = job.receipt && !job.receipt.stale ? job.receipt : null;
  const rid = filedId(r);
  if (r?.state === 'filed' && rid) return { key: 'revise', can: true, why: '', resourceId: rid };
  const pending = !!job.fileRequest && job.fileRequest.requestId !== r?.fileRequestId;
  if (r?.state === 'filing' || pending) return { key: 'busy', can: false, why: 'Nest is saving this. Once it is saved, send it back and the saved document is revised.' };
  if (rid) return { key: 'busy', can: false, why: 'Part of this is saved and part is not. Press Try again under Save first, then send it back.' };
  return { key: 'redo', can: true, why: '' };
}

/** Which job this one was sent back from, if any: the review that names it. */
export function sentBackFrom(reviews, jobId) {
  const hit = Object.entries(reviews ?? {}).find(([, d]) => d?.sentBackAs === jobId);
  return hit ? { jobId: hit[0], note: hit[1].note ?? '' } : null;
}

/** Record the send-back on the old job: Needs revision, with the notes and the new job's id. */
export function recordSentBack(reviews, jobId, newJobId, note, now = new Date()) {
  return { ...reviews, [jobId]: { state: 'needs-revision', note: String(note).slice(0, NOTES_MAX), at: now.toISOString(), sentBackAs: newJobId } };
}

/** Take one `## ` section (heading to the next `## ` heading) out of a prompt. */
export function dropSection(text, heading) {
  const at = text.indexOf(`\n\n${heading}`);
  if (at < 0) return text;
  const end = text.indexOf('\n\n## ', at + 2);
  return end < 0 ? `${text.slice(0, at)}\n` : text.slice(0, at) + text.slice(end);
}

/** The new ticket: the old one with a new head (job id, time, WorkWork commit). Everything it asks for stays. */
export function redoTicket(old, { jobId, createdAt, device, pack, pulled, version }) {
  const { schema: _s, kind: _k, jobId: _j, createdAt: _c, createdBy: _b, workwork: _w, ...rest } = old;
  return { ...ticketHead({ jobId, createdAt, device, pack, pulled, version }), ...rest };
}

/**
 * The new prompt: the old one, pointed at the new job folder (`<job-id>`, filled in when the job is made),
 * without its Codex picture section or its helper models (the ones picked now are added when it's queued),
 * and with a section that says to start from the last attempt's files and what Matt wants changed.
 * @param {{prompt: string, oldJobId: string, oldDir: string, notes: string, previous: string[], sep?: string, pictures?: boolean, revision?: boolean}} o
 */
export function redoPrompt({ prompt, oldJobId, oldDir, notes, previous, sep = '/', pictures = false, revision = false }) {
  let text = String(prompt).split(oldJobId).join('<job-id>').replace(/\r\n/g, '\n');
  for (const h of [SENT_BACK, PICTURES, HELPERS, NAMES]) while (text.includes(`\n\n${h}`)) text = dropSection(text, h);
  // A revision made before revisions had a last step gets it now, so the new job can close by itself.
  if (!text.includes(`\n${LAST_STEP}`)) text = `${text.replace(/\n+$/, '')}\n${lastStep().join('\n')}\n`;
  const folder = (oldDir.includes('\\') ? oldDir.split('\\') : oldDir.split('/')).slice(0, -1).concat('<job-id>').join(sep);
  const L = ['', SENT_BACK];
  L.push(`Matt reviewed the last attempt at this job (job ${short(oldJobId)}) and sent it back with the notes below. Copies of the files it made are in \`${folder}${sep}${PREVIOUS}\`:`);
  for (const n of previous) L.push(`- ${folder}${sep}${PREVIOUS}${sep}${n}`);
  if (!previous.length) L.push('- (none: the last attempt left no files, so build it as the job above says)');
  L.push(`Start from them, not from scratch: read them first, make the changes in Matt's notes, and keep everything else that is already right.${revision ? ` They replace the \`${CURRENT}\` copies as the starting point; read those only to see the filed version.` : ''}`);
  L.push(`Save the finished files into the job folder itself (not into \`${PREVIOUS}\`), with exactly the names under "Files to make". Leave \`${PREVIOUS}\` as it is.`);
  if (pictures) {
    L.push(`The last attempt had pictures made by Codex, and they are already in these files. Keep them; don't ask for new pictures, and don't make, draw or download any. Codex is not run for this job.`);
    L.push(`If you rebuild a document from its spec, the last attempt's specs and pictures are in \`${oldDir}${sep}${PIC_DIR}\`. Read them from there and don't change that folder.`);
  }
  L.push('');
  L.push("Matt's notes (quoted word for word):");
  for (const line of String(notes).trim().slice(0, NOTES_MAX).split(/\r?\n/)) L.push(`> ${line}`);
  const section = L.join('\n');
  for (const h of ['## Where things are', '## The current files', '## Files to make', '## Done when']) {
    const at = text.indexOf(`\n\n${h}`);
    if (at >= 0) return text.slice(0, at) + '\n' + section + text.slice(at);
  }
  return `${text.replace(/\n+$/, '')}\n${section}\n`;
}

/**
 * The last attempt's files to copy: each output it made (into previous/) and, for a revision, its current/
 * copies again (into current/). Only files that are there; nothing is opened but to check it exists.
 * @returns {Promise<{from: string, name: string, folder: string}[]>}
 */
export async function lastAttemptCopies(sys, job) {
  const out = [];
  const seen = new Set();
  for (const o of documents(job).flatMap((d) => d.outputs)) {
    const name = o.receipt?.file ?? o.expectedName;
    if (!name || seen.has(name.toLowerCase())) continue;
    const from = sys.join(job.dir, name);
    if (await sys.exists(from)) { seen.add(name.toLowerCase()); out.push({ from, name, folder: PREVIOUS }); }
  }
  if (job.ticket.resources.some((r) => r.intent === 'revision') && (await sys.exists(sys.join(job.dir, CURRENT)))) {
    for (const name of (await sys.readdir(sys.join(job.dir, CURRENT))).filter((n) => !n.startsWith('.'))) out.push({ from: sys.join(job.dir, CURRENT, name), name, folder: CURRENT });
  }
  // The filed documents the job builds on (create/earlier.mjs): its prompt still names them.
  if (await sys.exists(sys.join(job.dir, EARLIER))) {
    for (const name of (await sys.readdir(sys.join(job.dir, EARLIER))).filter((n) => !n.startsWith('.'))) out.push({ from: sys.join(job.dir, EARLIER, name), name, folder: EARLIER, optional: true });
  }
  return out;
}

/** The reference documents Matt attached to the last attempt, read so the new job has its own copies. */
export async function lastAttemptReferences(sys, job) {
  const dir = sys.join(job.dir, REFERENCE);
  if (!(await sys.exists(dir))) return [];
  const refs = [];
  for (const name of (await sys.readdir(dir)).filter((n) => !n.startsWith('.'))) {
    const b64 = await sys.readBase64(sys.join(dir, name));
    refs.push({ name, bytes: Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)) });
  }
  return refs;
}

/**
 * Everything the new job needs, from the last attempt's folder: the ticket, the prompt and the files.
 * `make` is runGenerate's ({pulled, jobId, createdAt}).
 */
export async function redoJob(sys, job, { notes, pack, device, version, pulled, jobId, createdAt, hadPictures = false }) {
  if (!String(notes ?? '').trim()) throw new Error('Write what to change in the notes first.');
  const prompt = await sys.readText(sys.join(job.dir, FILES.prompt));
  const copies = await lastAttemptCopies(sys, job);
  const references = await lastAttemptReferences(sys, job);
  const pictures = hadPictures || prompt.includes(`\n${PICTURES}`) || (await sys.exists(sys.join(job.dir, PIC_DIR)));
  return {
    ticket: redoTicket(job.ticket, { jobId, createdAt, device, pack, pulled, version }),
    prompt: redoPrompt({ prompt, oldJobId: job.ticket.jobId, oldDir: job.dir, notes, previous: copies.filter((c) => c.folder === PREVIOUS).map((c) => c.name), sep: sys.sep ?? '/', pictures, revision: job.ticket.resources.some((r) => r.intent === 'revision') }),
    copies, references,
  };
}
