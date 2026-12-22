/* Where the planner keeps its data: the artifact's own database (the `db` capability), in Matt's
 * private part of it, so the same plans open at home, at work and in a plain browser (plan §10,
 * ADR-0024). The page declares `db` and `user` in D2; until then nothing here runs in the app.
 *
 * Layout, under data/users/<uid>/ (private to Matt: not even the artifact's owner role reads it):
 *   planner                                    {v, kind: 'planner', current}   which year opens first
 *   planner/years/<yearId>                     the year: calendar, classes, templates
 *   planner/years/<yearId>/lessons/<lessonId>  one lesson card
 *   planner/years/<yearId>/calendar/google     which Google Calendar event is which lesson's (D4)
 *
 * One document per lesson: a save replaces exactly one card (no merge surprises), a move is a date
 * change, and a year's lessons are one modest collection (about 900 a year; the store scans
 * collections and holds at most 25,000 documents per artifact, so about 25 years before old years
 * need compacting).
 *
 * Saving never overwrites newer work: each save first reads the stored copy, and if it was changed
 * since this page loaded it (another computer), the save is refused and reported as a conflict.
 * Nothing here deletes a lesson; removing one is a decision the page shows first (D2). */
import { upgrade } from './planner.mjs';
import { APP } from '../core/name.mjs';

const MAX_BYTES = 256 * 1024;

export function paths(uid) {
  if (!uid || typeof uid !== 'string') throw new Error("The planner needs you signed in to Claude: it keeps your plans in your own private space.");
  const root = `data/users/${uid}/planner`;
  return {
    root,
    year: (yearId) => `${root}/years/${yearId}`,
    lessons: (yearId) => `${root}/years/${yearId}/lessons`,
    lesson: (yearId, lessonId) => `${root}/years/${yearId}/lessons/${lessonId}`,
    calendar: (yearId) => `${root}/years/${yearId}/calendar/google`,
  };
}

const plain = (snap) => (snap?.exists ? JSON.parse(JSON.stringify(snap.data())) : null);
const size = (o) => new TextEncoder().encode(JSON.stringify(o)).length;

/**
 * The planner store over `db` (claude.use("db")) for the signed-in person `uid` (await user.id()).
 * Every method resolves plain JSON; database errors reject with a plain-words Error that keeps the
 * database's code as `.code`.
 */
export function plannerStore(db, uid) {
  const p = paths(uid);
  const words = (e) => {
    const code = e?.code ?? 'unavailable';
    const msg = {
      quota_exceeded: "The planner's storage is full. Older years need compacting before more can be saved.",
      resource_exhausted: 'Too many saves at once. Wait a moment and try again.',
      revoked: `This window lost access to your plans. Reopen ${APP}.`,
      invalid_argument: "That couldn't be saved (it may be too large, or this view can't write).",
    }[code] ?? "Your plans couldn't be reached just now. Try again in a moment.";
    return Object.assign(new Error(msg), { code });
  };
  const call = async (f) => { try { return await f(); } catch (e) { throw e instanceof Error && !e.code ? e : words(e); } };

  /**
   * Write `doc` only if the stored copy is still the one this edit started from (`base`; null for a
   * new document). Otherwise nothing is written and the stored copy is returned as `conflict`.
   */
  async function guardedSet(path, doc, base) {
    if (size(doc) > MAX_BYTES) throw new Error('This is too large to save as one card. Shorten it, or split it into two lessons.');
    const ref = db.doc(path);
    const stored = plain(await call(() => ref.get()));
    if ((stored?.updatedAt ?? null) !== (base?.updatedAt ?? null)) return { saved: false, conflict: stored };
    await call(() => ref.set(doc));
    return { saved: true };
  }

  return {
    paths: p,

    /** Which year opens first, and nothing else. */
    async settings() { return plain(await call(() => db.doc(p.root).get())) ?? { v: 1, kind: 'planner', current: null }; },
    async setCurrent(yearId) { await call(() => db.doc(p.root).set({ v: 1, kind: 'planner', current: yearId })); },

    /** Every saved year, newest first. */
    async years() {
      const snap = await call(() => db.collection(`${p.root}/years`).get());
      return snap.docs.map(plain).filter(Boolean).map(upgrade).sort((a, b) => b.start.localeCompare(a.start));
    },
    async year(yearId) { const y = plain(await call(() => db.doc(p.year(yearId)).get())); return y ? upgrade(y) : null; },

    /**
     * Save a year. `base` is the copy it was loaded from (null for a new year): if the stored one
     * changed since, nothing is written and the stored copy comes back as `conflict`.
     */
    async saveYear(year, base = null) { return guardedSet(p.year(year.id), year, base); },

    /**
     * The year's links to Google Calendar events ({calendarId, events: {lessonId: {eventId, sig}}}), kept
     * beside the lessons so sending again updates the same events. Saved like the rest: a copy changed
     * on another computer since `base` is not overwritten.
     */
    async calendarLinks(yearId) { return plain(await call(() => db.doc(p.calendar(yearId)).get())); },
    async saveCalendarLinks(yearId, links, base = null) { return guardedSet(p.calendar(yearId), links, base); },

    /** A year's lessons, optionally only those dated from..to (unscheduled ones come with a full read). */
    async lessons(yearId, { from = null, to = null } = {}) {
      let q = db.collection(p.lessons(yearId));
      if (from) q = q.where('date', '>=', from);
      if (to) q = q.where('date', '<=', to);
      const snap = await call(() => q.get());
      return snap.docs.map(plain).filter(Boolean).map(upgrade);
    },

    /**
     * Save lessons one at a time (one write per document, as the store asks). `bases` maps lesson id ->
     * the copy it was loaded from; a lesson changed elsewhere since is skipped and returned in
     * `conflicts`, never overwritten. New lessons have no base.
     */
    async saveLessons(yearId, lessons, bases = {}) {
      const saved = [], conflicts = [];
      for (const l of lessons) {
        const r = await guardedSet(p.lesson(yearId, l.id), l, bases[l.id] ?? null);
        if (r.saved) saved.push(l.id); else conflicts.push({ id: l.id, stored: r.conflict });
      }
      return { saved, conflicts };
    },
  };
}
