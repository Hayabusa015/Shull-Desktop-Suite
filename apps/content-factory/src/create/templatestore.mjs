/* Where Matt's own templates are kept: the artifact's own database, in his private part of it, like the planner
 * (planner/plannerstore.mjs), so both PCs have the same ones. One document each: data/users/<uid>/make/templates/<id>.
 *
 * A save never overwrites newer work: a template changed on another computer since this window read it is refused and
 * handed back. Nothing is deleted: a removed template is marked so and no longer shown. */
import { cleanTemplate } from './pageplan.mjs';
import { APP } from '../core/name.mjs';

const plain = (snap) => (snap?.exists ? JSON.parse(JSON.stringify(snap.data())) : null);
const WORDS = {
  quota_exceeded: 'The storage your templates and plans share is full, so this wasn\'t saved.',
  resource_exhausted: 'Too many saves at once. Wait a moment and try again.',
  revoked: `This window lost access to your templates. Reopen ${APP}.`,
  invalid_argument: "That couldn't be saved.",
};

export function templateStore(db, uid) {
  if (!uid || typeof uid !== 'string') throw new Error('Sign in to Claude to keep templates.');
  const root = `data/users/${uid}/make/templates`;
  const call = async (f) => {
    try { return await f(); } catch (e) { throw Object.assign(new Error(WORDS[e?.code] ?? "Your templates couldn't be reached just now. Try again in a moment."), { code: e?.code ?? 'unavailable' }); }
  };
  const shown = (list) => list.map(cleanTemplate).filter((t) => t && !t.removed).sort((a, b) => a.name.localeCompare(b.name));
  return {
    /** Every template still in use, by name. One that can't be read is left out, never repaired in place. */
    async list() { return shown((await call(() => db.collection(root).get())).docs.map(plain)); },

    /**
     * Save one. `base` is the copy it was opened from (null for a new one).
     * @returns {Promise<{saved: object} | {conflict: object | null}>} the template as saved, or what the other computer made of it
     */
    async save(template, base = null, now = new Date()) {
      const ref = db.doc(`${root}/${template.id}`), stored = plain(await call(() => ref.get()));
      if ((stored?.updatedAt ?? null) !== (base?.updatedAt ?? null)) return { conflict: cleanTemplate(stored) };
      const doc = cleanTemplate({ ...template, updatedAt: now.toISOString() });
      if (!doc) throw new Error("That couldn't be saved: a template needs a name and a course.");
      await call(() => ref.set(doc));
      return { saved: doc };
    },
    /** Take one off the list. The document stays, marked. */
    remove(template) { return this.save({ ...template, removed: true }, template); },
  };
}
