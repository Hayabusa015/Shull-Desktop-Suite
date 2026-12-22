/* Review: what to show for a generated job, the automatic checks, Matt's decision, and the File request.
 *
 * Everything here reads the job folder (ticket, receipt) and decides nothing about the documents:
 * the checks say whether the files are the ones asked for, never whether they are right (plan §8).
 * File Butler alone files; the File button only writes a request for it (ADR-0022 addendum). */
export const FILE_REQUEST = 'file-request.json';
/** The first File Butler that reads file-request.json. Before it, writing one would be an "unexpected file". */
export const FILE_REQUEST_FROM = '0.7.1';
export const DECISIONS = {
  approved: 'Approved',
  'needs-revision': 'Needs revision',
  'ready-for-class': 'Ready for class',
};

/**
 * How a job reads on the Review tab: File Butler's state and your decision as one status, so the list and the
 * heading can't disagree ("Approved" beside "Needs review").
 * @param {{key: string, label: string, tone: string}} st the job's status (run/runner.mjs jobStatus)
 * @param {{state: string, sentBackAs?: string}} [d] your decision
 * @returns {{short: string, label: string, tone: string}}
 */
export function reviewStatus(st, d) {
  if (d?.sentBackAs) return { short: 'Sent back', label: 'Sent back for revision', tone: 'off' };
  if (st.key !== 'needs-review' || !DECISIONS[d?.state]) return { short: st.label.split(' · ')[0], label: st.label, tone: st.tone };
  if (d.state === 'needs-revision') return { short: DECISIONS[d.state], label: `${DECISIONS[d.state]} · not saved`, tone: 'wait' };
  return { short: DECISIONS[d.state], label: `${DECISIONS[d.state]} · ready to save`, tone: 'ok' };
}

const ULID_CHARS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export function newRequestId(now = Date.now(), random = (n) => crypto.getRandomValues(new Uint8Array(n))) {
  let t = now, time = '';
  for (let i = 0; i < 10; i++) { time = ULID_CHARS[t % 32] + time; t = Math.floor(t / 32); }
  return time + [...random(16)].map((b) => ULID_CHARS[b % 32]).join('');
}

const num = (v) => v.split('.').map((n) => parseInt(n, 10) || 0);
export function versionAtLeast(v, min) {
  const a = num(String(v ?? '0')), b = num(min);
  for (let i = 0; i < 3; i++) { if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0); }
  return true;
}

const ext = (name) => String(name ?? '').split('.').pop().toLowerCase();

/** The ticket's documents: one per resource line, with its files, from the receipt where it has them. */
export function documents(job) {
  const rec = job.receipt && !job.receipt.stale ? job.receipt : null;
  const out = new Map((rec?.outputs ?? []).map((o) => [o.line, o]));
  return job.ticket.resources.map((r) => ({
    line: r.line,
    sections: r.sections ?? [],
    intent: r.intent,
    outputs: r.outputs.map((o) => ({ ...o, receipt: out.get(o.line) ?? null })),
  }));
}

/**
 * Student and key pages side by side: for each document, the PDF(s) by role. A document with several
 * versions or forms gives one pair per version (A with its key, B with its key ...).
 */
export function pdfPairs(doc) {
  const pdfs = doc.outputs.filter((o) => o.format === 'pdf');
  const keyOf = (s) => pdfs.find((k) => k.role === 'key' && (k.version ?? null) === (s.version ?? null) && (k.differentiation ?? null) === (s.differentiation ?? null));
  const students = pdfs.filter((o) => o.role === 'student');
  const pairs = students.map((s) => ({ student: s, key: keyOf(s) ?? null }));
  const used = new Set(pairs.map((p) => p.key).filter(Boolean));
  for (const k of pdfs.filter((o) => o.role === 'key' && !used.has(o))) pairs.push({ student: null, key: k });
  return pairs;
}

/** Practice sets are exactly two pages; for everything else the page count is "whatever was specified" (QA_GATE.md §2). */
export const pageBudget = (type) => (type === 'Practice_Set' ? { exact: 2, source: 'standards/QA_GATE.md §2' } : null);

/**
 * The automatic checks (plan §8), each pass / fail / info with plain words. `pdf` maps a file name to
 * `{pages, error}` once the page has opened it. None of this says a document is right.
 * @returns {{id, label, state: 'pass'|'fail'|'wait'|'info', detail: string}[]}
 */
export function runChecks(job, pdf = {}) {
  const rec = job.receipt && !job.receipt.stale ? job.receipt : null;
  const t = job.ticket;
  const docs = documents(job);
  const all = docs.flatMap((d) => d.outputs);
  const required = all.filter((o) => o.required !== false);
  const checks = [];
  const add = (id, label, state, detail) => checks.push({ id, label, state, detail });

  if (!rec) {
    add('files', 'The expected files exist', 'wait', 'Waiting for File Butler to check the folder.');
  } else {
    const missing = required.filter((o) => !rec.outputs.find((x) => x.line === o.line && x.status !== 'missing'));
    add('files', 'The expected files exist', missing.length ? 'fail' : 'pass',
      missing.length ? `Missing: ${missing.map((o) => o.expectedName).join(', ')}.` : `${required.length} of ${required.length} required file${required.length === 1 ? '' : 's'} found.`);
  }

  const wrong = all.filter((o) => ext(o.expectedName) !== o.format);
  add('formats', 'The formats are right', !rec ? 'wait' : wrong.length ? 'fail' : 'pass',
    wrong.length ? `Not the format asked for: ${wrong.map((o) => o.expectedName).join(', ')}.` : `${[...new Set(all.map((o) => o.format.toUpperCase()))].join(' and ')} as the ticket asked.`);

  const nameProblems = (rec?.problems ?? []).filter((p) => ['name-mismatch', 'unknown-type', 'unknown-section'].includes(p.code));
  add('names', "The names follow WorkWork's naming rules", !rec ? 'wait' : nameProblems.length ? 'fail' : 'pass',
    !rec ? 'File Butler checks them against the rules.' : nameProblems.length ? nameProblems.map((p) => p.message).join(' ') : `File Butler checked them against WorkWork ${String(rec.fileButler?.rules ?? '').slice(0, 7)}.`);

  const wantsKey = all.some((o) => o.role === 'key');
  if (wantsKey) {
    const keys = all.filter((o) => o.role === 'key');
    const gone = keys.filter((o) => rec && !rec.outputs.find((x) => x.line === o.line && x.status !== 'missing'));
    add('key', 'The key is there', !rec ? 'wait' : gone.length ? 'fail' : 'pass', gone.length ? `No key for: ${gone.map((o) => o.expectedName).join(', ')}.` : `${keys.length} key file${keys.length === 1 ? '' : 's'}, as asked.`);
  } else add('key', 'The key is there', 'info', 'No key was asked for in this job.');

  const stale = job.receipt?.stale;
  add('ticket', 'The receipt is for this ticket', !job.receipt ? 'wait' : stale ? 'fail' : 'pass',
    !job.receipt ? 'No receipt yet.' : stale ? "The receipt is for a different copy of the ticket, or from before the last run, so it's ignored." : `Job ${t.jobId.slice(-8)}, fingerprint ${job.ticketSha256.slice(0, 8)}.`);

  if (job.finished?.outcome === 'completed') {
    const c = job.docCheck, stops = (c?.found ?? []).filter((p) => p.level === 'stop'), looks = (c?.found ?? []).filter((p) => p.level !== 'stop');
    const list = (ps) => ps.map((p) => `${p.file}: ${p.words}`).join(' ');
    add('inside', 'The fonts and text inside the files', !c || c.error ? 'info' : stops.length ? 'fail' : 'pass',
      !c ? 'Not checked: this job finished before Content Factory had this check.'
        : c.error ? `Couldn't be checked on this computer: ${c.error}.${/missing (pymupdf|fitz)/i.test(c.error) ? ' To add it, run: py -3 -m pip install pymupdf' : ''}`
        : stops.length || looks.length ? `${list(stops)}${stops.length && looks.length ? ' ' : ''}${looks.length ? `Worth a look: ${list(looks)}` : ''}`
        : `${c.looked} file${c.looked === 1 ? '' : 's'} read: the right fonts, no answer key or leftover notes on a student page, nothing off the page, and each PDF matches its source.`);
  }

  const pdfs = all.filter((o) => o.format === 'pdf');
  if (!pdfs.length) {
    add('opens', 'The documents open', 'info', 'There is no PDF to open here; the preview needs one.');
  } else {
    const seen = pdfs.map((o) => ({ o, r: pdf[o.expectedName] }));
    const bad = seen.filter((x) => x.r?.error);
    const pending = seen.filter((x) => !x.r);
    add('opens', 'The documents open', bad.length ? 'fail' : pending.length ? 'wait' : 'pass',
      bad.length ? `Couldn't open: ${bad.map((x) => x.o.expectedName).join(', ')}.` : pending.length ? 'Opening the PDFs…' : `${pdfs.length} PDF${pdfs.length === 1 ? '' : 's'} opened.`);
    const budget = pageBudget(t.type);
    if (budget) {
      const wrongCount = seen.filter((x) => x.r?.pages != null && x.r.pages !== budget.exact);
      const known = seen.filter((x) => x.r?.pages != null);
      add('pages', 'The page count is within budget', wrongCount.length ? 'fail' : known.length < seen.length ? 'wait' : 'pass',
        wrongCount.length ? `${wrongCount.map((x) => `${x.o.expectedName}: ${x.r.pages} pages`).join('; ')}. A practice set is exactly ${budget.exact} (${budget.source}).` : known.length < seen.length ? 'Counting pages…' : `${budget.exact} pages each, as a practice set must be.`);
    } else {
      const counts = seen.filter((x) => x.r?.pages != null);
      add('pages', 'The page count', 'info', counts.length ? `${counts.map((x) => `${x.r.pages}`).join(', ')} page${counts.length === 1 && counts[0].r.pages === 1 ? '' : 's'}. WorkWork sets no fixed budget for a ${String(t.type).replace(/_/g, ' ')}.` : 'Counting pages…');
    }
  }
  return checks;
}

const stopped = (job) => ['failed', 'cancelled'].includes(job.finished?.outcome);
// An older File Butler could start filing before it checked the generation outcome.
// A current receipt owns that filing lifecycle, including retries of failed copies.
const filingRetry = (state) => state === 'partly-filed' || state === 'failed';
const filingBegun = (state) => state === 'filing' || filingRetry(state);
const retryGeneration = 'Generation did not complete. Retry in the queue before saving.';

/** What the Save button does and says, from the receipt and any request already written. */
export function fileState(job, now = Date.now()) {
  const r = job.receipt && !job.receipt.stale ? job.receipt : null;
  const req = job.fileRequest ?? null;
  const pending = !!req && req.requestId !== r?.fileRequestId;
  const supported = versionAtLeast(r?.fileButler?.version, FILE_REQUEST_FROM);
  if (!job.finished) return { key: 'not-finished', can: false, label: 'Save', why: 'The job has to finish first.' };
  if (['ready', 'mismatch'].includes(r?.state) && stopped(job)) return { key: 'blocked', can: false, label: 'Save', why: retryGeneration };
  if (!r || r.state === 'waiting') return { key: 'waiting', can: false, label: 'Save', why: 'File Butler needs to be open. It checks the files first, then Save works.' };
  if (r.state === 'rejected' || r.state === 'mismatch') return { key: 'blocked', can: false, label: 'Save', why: "File Butler found a problem with the files (see the checks). Nothing is saved until that's fixed." };
  if (r.state === 'filed') return { key: 'filed', can: false, label: 'Saved', why: '' };
  // File Butler writes the receipt again after every document, so a quiet one was interrupted.
  const cut = r.state === 'filing' && now - Date.parse(r.writtenAt) > INTERRUPTED;
  if (r.state === 'filing' && !cut) return { key: 'filing', can: false, label: 'Saving…', why: '' };
  const again = cut || filingRetry(r.state);
  if (pending) return { key: 'requested', can: false, label: 'Saving…', why: 'File Butler needs to be open to save this. Nothing is lost if it is closed: it saves when it next starts.' };
  if (!supported) return { key: 'old-file-butler', can: false, label: 'Save', why: `This File Butler (${r.fileButler?.version ?? 'unknown'}) can't be asked from here yet. Press Save in File Butler, or update it to ${FILE_REQUEST_FROM}.` };
  return { key: again ? 'try-again' : 'ready', can: true, label: again ? 'Try again' : 'Save', why: cut ? 'Saving was interrupted. File Butler goes on with it by itself once it is open.' : '' };
}
const INTERRUPTED = 120000;

/** Outputs File Butler wouldn't save over the document that is there: another one with the name, or the one being revised, changed since the job started. Each is replaced only on Matt's press. */
export function replaceable(job) {
  const r = job.receipt && !job.receipt.stale ? job.receipt : null;
  if (!r || !['partly-filed', 'failed'].includes(r.state)) return [];
  return r.outputs.filter((o) => ['name-taken', 'revision-conflict'].includes(o.error?.code) && o.error.taken?.path && o.error.taken?.sha256)
    .map((o) => ({ line: o.line, path: o.error.taken.path, sha256: o.error.taken.sha256 }));
}

/** The badge after saving: in SHULL Science, or on this PC only; just what File Butler could confirm (plan §6a.5, ADR-0029). */
export function filedBadge(job) {
  const r = job.receipt && !job.receipt.stale ? job.receipt : null;
  if (!r) return null;
  const filed = r.outputs.filter((o) => o.filed);
  if (!filed.length) return null;
  const at = filed.map((o) => o.filed.at).sort().at(-1);
  const pc = filed.every((o) => o.filed.pc?.verified);
  const sci = filed.filter((o) => o.filed.shullScience);
  const sciOk = sci.length === filed.length && sci.every((o) => o.filed.shullScience.verified);
  return { at, files: filed.length, of: r.outputs.length, pc, shullScience: sciOk };
}

/** Write the File request: a new request id each press, the old one kept as a dot-file (never deleted). */
export async function writeFileRequest(sys, job, { version, now = new Date(), id = newRequestId(now.getTime()), replace = [] } = {}) {
  if (stopped(job) && (job.receipt?.stale || !filingBegun(job.receipt?.state))) throw new Error(retryGeneration);
  const dir = job.dir, p = sys.join(dir, FILE_REQUEST);
  if (await sys.exists(p)) await sys.rename(p, sys.join(dir, `.file-request-${job.fileRequest?.requestId ?? Date.now().toString(36)}.json`));
  const req = { schema: 'shull.generation/1', kind: 'file-request', jobId: job.ticket.jobId, ticketSha256: job.ticketSha256, requestId: id, requestedAt: now.toISOString().replace(/\.\d{3}Z$/, 'Z'), requestedBy: { app: 'content-factory', version } };
  if (replace.length) req.replace = replace.map(({ line, path, sha256 }) => ({ line, path, sha256 }));
  const tmp = sys.join(dir, `.${FILE_REQUEST}.${Date.now().toString(36)}.tmp`);
  await sys.writeText(tmp, `${JSON.stringify(req, null, 2)}\n`);
  await sys.rename(tmp, p);
  return req;
}

/** Review decisions live on this computer for now (the synced database arrives with the unit map, C8). */
export function decide(reviews, jobId, state, note = '', now = new Date()) {
  if (!DECISIONS[state]) throw new Error(`Not a review decision: ${state}`);
  return { ...reviews, [jobId]: { state, note: String(note).slice(0, 2000), at: now.toISOString() } };
}

/** Approve and Ready for class need the job ready to file or filed: only you approve, and only what exists. */
export function canDecide(job, state, reviews) {
  const r = job.receipt && !job.receipt.stale ? job.receipt : null;
  const filingStarted = r?.state === 'filed' || filingBegun(r?.state);
  if (state === 'needs-revision') return { can: !!job.finished, why: job.finished ? '' : 'The job has to finish first.' };
  if (!filingStarted && stopped(job)) return { can: false, why: retryGeneration };
  if (!filingStarted && r?.state !== 'ready') return { can: false, why: 'File Butler has to mark the files ready first.' };
  if (state === 'ready-for-class' && reviews[job.ticket.jobId]?.state !== 'approved' && reviews[job.ticket.jobId]?.state !== 'ready-for-class') return { can: false, why: 'Approve it first.' };
  return { can: true, why: '' };
}

/** Jobs to look at: finished ones. Newest first. */
export const reviewable = (jobs) => jobs.filter((j) => j.finished);
export const needsReview = (jobs, reviews) => reviewable(jobs).filter((j) => !reviews[j.ticket.jobId] && j.receipt && !j.receipt.stale &&
  (filingRetry(j.receipt.state) || (j.receipt.state === 'ready' && !stopped(j))));
