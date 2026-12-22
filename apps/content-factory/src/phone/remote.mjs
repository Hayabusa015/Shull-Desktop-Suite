/* Phone mode: plan a job away from the PC, and the PC builds it when Content Factory opens there.
 *
 * Everything travels through the artifact's own database, in the signed-in person's private space
 * (data/users/<uid>/, which not even the artifact's owner role reads), like the planner (ADR-0024).
 *
 *   factory                      the catalog: courses, units, sections and templates, as the PC last
 *                                read them from WorkWork. A copy for picking only, never authority.
 *   factory/requests/<id>        one job asked for away from the PC: the choices, not a ticket
 *   factory/status/pc            what the PC's queue looks like, for the phone to show
 *
 * The phone never makes a ticket or a prompt. It sends choices (course, unit, section codes,
 * template, forms, options, notes); the PC rebuilds the job against its live WorkWork clone, exactly
 * as Generate does, so file names, codes and rules come from WorkWork at build time. A code that is no
 * longer in that unit holds the request with the reason, and nothing is built against a guess.
 *
 * A request's state: waiting -> claimed -> queued (jobId) | held (reason); or waiting -> cancelled.
 * Each change first re-reads the stored copy and only moves on from the state it expects, so a phone
 * cancelling while the PC picks up can't both win. Nothing here deletes. */
import { FORMS } from '../content/catalog.mjs';
import { templateFor, optionsFor } from '../content/templates.mjs';
import { COURSES } from '../build.mjs';
import { APP } from '../core/name.mjs';

const MAX_BYTES = 200 * 1024;
const NOTE_MAX = 4000;

export function paths(uid) {
  if (!uid || typeof uid !== 'string') throw new Error('Phone mode needs you signed in to Claude: jobs travel through your own private space.');
  const root = `data/users/${uid}/factory`;
  return { root, requests: `${root}/requests`, request: (id) => `${root}/requests/${id}`, status: `${root}/status/pc` };
}

const plain = (snap) => (snap?.exists ? JSON.parse(JSON.stringify(snap.data())) : null);
const size = (o) => new TextEncoder().encode(JSON.stringify(o)).length;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** The picking catalog from the PC's live pack and template gallery. Plain data only. */
export function catalogFrom(pack, gallery, { device = 'this-computer', now = new Date() } = {}) {
  const courses = COURSES.map((slug) => pack?.courses?.[slug]).filter(Boolean).map((c) => ({
    slug: c.slug, name: c.name,
    units: c.units.filter((u) => u.sections.length).map((u) => ({
      number: u.number, title: u.title, ...(u.warning ? { warning: u.warning } : {}),
      sections: u.sections.map((s) => ({ code: s.code, title: s.title, ...(s.short ? { short: s.short } : {}) })),
    })),
  }));
  const templates = (gallery?.families ?? []).filter((f) => templateFor(f.id) && pack?.types?.includes(templateFor(f.id).type))
    .map((f) => ({ id: f.id, name: f.name }));
  return { v: 1, kind: 'catalog', commit: pack?.commit ?? null, device, updatedAt: now.toISOString(), courses, templates };
}

/** Tidy a phone's choices into a request. Throws a plain-words Error when something needed is missing.
 * `known` is the template ids the PC's catalog offers; without it, the template table on this device decides. */
export function makeRequest(choices, { id, now = new Date(), known = null }) {
  const { course, unit, codes, familyId, split, forms = {}, options = {}, notes = {} } = choices;
  if (!course || unit == null) throw new Error('Choose a course and unit.');
  if (!(known ? known.includes(familyId) : templateFor(familyId))) throw new Error('Choose a template.');
  if (!codes?.length) throw new Error('Choose at least one section.');
  const keepForms = Object.fromEntries(FORMS.filter((f) => forms[f.id]).map((f) => [f.id, true]));
  const keepOpts = Object.fromEntries(optionsFor(familyId).map((d) => [d.id, options[d.id]]).filter(([, v]) => (Array.isArray(v) ? v.length : String(v ?? '').trim())));
  const cut = (s) => String(s ?? '').slice(0, NOTE_MAX);
  const secNotes = Object.fromEntries(Object.entries(notes.sections ?? {}).filter(([c, v]) => codes.includes(c) && String(v).trim()).map(([c, v]) => [c, cut(v)]));
  const at = now.toISOString();
  return {
    v: 1, kind: 'request', id, createdAt: at, updatedAt: at, state: 'waiting',
    course, unit: Number(unit), codes: [...codes], familyId, split: split === 'combined' || split === 'each' ? split : null,
    ...(choices.provider === 'codex' ? { provider: 'codex' } : {}),
    forms: keepForms, options: keepOpts, notes: { overall: cut(notes.overall), sections: secNotes },
  };
}

/**
 * Check a request against the PC's live pack. Codes come only from that pack: a code the unit no
 * longer has is a problem, never dropped quietly.
 * @returns {{ok: true, course, unit, codes} | {ok: false, problem: string}}
 */
export function resolveRequest(req, pack) {
  const course = pack?.courses?.[req.course];
  if (!course) return { ok: false, problem: `WorkWork has no course "${req.course}".` };
  const unit = course.units.find((u) => u.number === req.unit);
  if (!unit) return { ok: false, problem: `${course.name} has no Unit ${req.unit} in WorkWork's DECISIONS any more.` };
  const have = new Set(unit.sections.map((s) => s.code));
  const gone = req.codes.filter((c) => !have.has(c));
  if (gone.length) return { ok: false, problem: `${gone.length === 1 ? 'Section' : 'Sections'} ${gone.join(', ')} ${gone.length === 1 ? "isn't" : "aren't"} in ${course.name} Unit ${unit.number} in WorkWork's DECISIONS any more. Send it again with the current sections.` };
  if (!templateFor(req.familyId) || !pack.types?.includes(templateFor(req.familyId).type)) return { ok: false, problem: "That template can't make a job ticket on this PC." };
  return { ok: true, course, unit, codes: unit.sections.map((s) => s.code).filter((c) => req.codes.includes(c)) };
}

/** The phone's words for a request, joined with the PC's queue status when it has a job. */
export function requestLine(req, status) {
  if (req.state === 'waiting') return { tone: 'wait', label: 'Waiting for your PC' };
  if (req.state === 'claimed') return { tone: 'run', label: 'Your PC is picking it up' };
  if (req.state === 'cancelled') return { tone: 'off', label: 'Cancelled' };
  if (req.state === 'held') return { tone: 'bad', label: 'Held on your PC', reason: req.reason };
  const job = status?.jobs?.find((j) => j.jobId === req.jobId);
  return job ? { tone: job.tone, label: job.label } : { tone: 'run', label: 'In the queue on your PC' };
}

/** The store, over `db` (claude.use("db")) for the signed-in person `uid`. */
export function remoteStore(db, uid) {
  const p = paths(uid);
  const words = (e) => {
    const code = e?.code ?? 'unavailable';
    const msg = {
      quota_exceeded: `Your ${APP} storage is full.`,
      resource_exhausted: 'Too many saves at once. Wait a moment and try again.',
      revoked: `This window lost access to your storage. Reopen ${APP}.`,
      invalid_argument: "That couldn't be saved (it may be too large).",
    }[code] ?? "Your storage couldn't be reached just now. Try again in a moment.";
    return Object.assign(new Error(msg), { code });
  };
  const call = async (f) => { try { return await f(); } catch (e) { throw e instanceof Error && !e.code ? e : words(e); } };
  const put = async (path, doc) => {
    if (size(doc) > MAX_BYTES) throw new Error('That is too large to send.');
    await call(() => db.doc(path).set(doc));
  };
  let lastStatus = null, lastAt = 0;

  return {
    paths: p,
    async catalog() { return plain(await call(() => db.doc(p.root).get())); },
    /** Save the catalog only when what it lists changed (not just the time). */
    async saveCatalog(cat) {
      const stored = await this.catalog();
      const strip = (c) => c && { ...c, updatedAt: null, device: null };
      if (same(strip(stored), strip(cat))) return false;
      await put(p.root, cat);
      return true;
    },
    async requests() {
      const snap = await call(() => db.collection(p.requests).get());
      return snap.docs.map(plain).filter(Boolean).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    },
    async addRequest(req) { await put(p.request(req.id), req); return req; },
    /**
     * Move a request on only from the state it is expected to be in. Returns the saved copy, or null
     * when it had moved on already (another device got there first).
     */
    async moveRequest(id, from, patch, now = new Date()) {
      const stored = plain(await call(() => db.doc(p.request(id)).get()));
      if (!stored || ![].concat(from).includes(stored.state)) return null;
      const next = { ...stored, ...patch, updatedAt: now.toISOString() };
      await put(p.request(id), next);
      return next;
    },
    async status() { return plain(await call(() => db.doc(p.status).get())); },
    /** Save the PC's queue picture when it changed, and otherwise at most every five minutes (so the phone knows the PC is open). */
    async saveStatus(model, now = Date.now()) {
      const body = { v: 1, kind: 'status', ...model, seenAt: new Date(now).toISOString() };
      const key = JSON.stringify({ ...body, seenAt: null });
      if (key === lastStatus && now - lastAt < 5 * 60 * 1000) return false;
      await put(p.status, body);
      lastStatus = key; lastAt = now;
      return true;
    },
  };
}
