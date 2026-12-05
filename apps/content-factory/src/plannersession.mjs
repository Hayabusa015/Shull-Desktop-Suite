/* The Planner's working copy (playbook D2): the open year and its lessons, held in memory, with every
 * change saved through the planner store (ADR-0024). Each saved document remembers the copy it was
 * loaded as (`bases`), so a save from a stale window is refused and shown as a conflict instead of
 * overwriting work done on the other computer. Nothing here deletes a lesson.
 *
 * Every action resolves { ok, message?, conflicts? } and leaves the session as it was on failure. */
import { newYear, newClass, addClass, newLesson, editLesson, bump, cancelDay, addDaysOff, upgrade } from './planner.mjs';
import { nextFreeDay } from './plannerview.mjs';

export function plannerSession(store, { now = () => new Date().toISOString() } = {}) {
  const s = {
    year: null, lessons: [], loaded: false,
    yearBase: null, bases: new Map(),
  };
  const keepBase = (l) => s.bases.set(l.id, structuredClone(l));
  const setLessons = (ls) => { s.lessons = ls; };
  const replace = (changed) => {
    const m = new Map(changed.map((l) => [l.id, l]));
    setLessons(s.lessons.map((l) => m.get(l.id) ?? l));
    for (const l of changed) if (!s.lessons.some((x) => x.id === l.id)) s.lessons.push(l);
  };

  /** Save some lessons; those saved become the new bases. Conflicts keep the stored copy aside. */
  async function saveLessons(ls) {
    const r = await store.saveLessons(s.year.id, ls, Object.fromEntries(ls.map((l) => [l.id, s.bases.get(l.id) ?? null])));
    for (const id of r.saved) keepBase(ls.find((l) => l.id === id));
    return r;
  }
  async function saveYear(y) {
    const r = await store.saveYear(y, s.yearBase);
    if (r.saved) { s.year = y; s.yearBase = structuredClone(y); }
    return r;
  }
  const wrap = async (f) => { try { return await f(); } catch (e) { return { ok: false, message: e.message ?? String(e) }; } };

  return {
    state: s,

    /** Open the current year (or the newest), with all its lessons. */
    load: () => wrap(async () => {
      const [settings, years] = await Promise.all([store.settings(), store.years()]);
      const year = years.find((y) => y.id === settings.current) ?? years[0] ?? null;
      s.year = year; s.yearBase = year ? structuredClone(year) : null;
      s.lessons = year ? await store.lessons(year.id) : [];
      s.bases = new Map(); s.lessons.forEach(keepBase);
      s.loaded = true;
      return { ok: true };
    }),

    createYear: ({ start, end }) => wrap(async () => {
      const y = newYear({ start, end, now: now() });
      const existing = await store.year(y.id);
      if (existing) return { ok: false, message: `A ${existing.label} year is already saved. Open it instead.` };
      const r = await store.saveYear(y, null);
      if (!r.saved) return { ok: false, message: 'That year was just created on another computer. Reopen the Planner.' };
      await store.setCurrent(y.id);
      s.year = y; s.yearBase = structuredClone(y); s.lessons = []; s.bases = new Map(); s.loaded = true;
      return { ok: true };
    }),

    addClass: ({ name, course, meets }) => wrap(async () => {
      const y = addClass(s.year, newClass(s.year, { name, course, meets }));
      const r = await saveYear({ ...y, updatedAt: now() });
      return r.saved ? { ok: true } : { ok: false, message: 'The year was changed on another computer. Reopen the Planner to see it.' };
    }),

    /**
     * Days off. A cancelled day (snow day) moves every class that met that day forward one class day;
     * a planned break just marks the days.
     */
    addDaysOff: ({ from, to, label, cancel = false }) => wrap(async () => {
      if (cancel) {
        if (to && to !== from) return { ok: false, message: 'A cancelled day is one day. Add a break as days off instead.' };
        const r = cancelDay(s.year, s.lessons, from, { label: label || 'Cancelled', now: now() });
        const y = await saveYear(r.year);
        if (!y.saved) return { ok: false, message: 'The year was changed on another computer. Reopen the Planner to see it.' };
        const moved = r.lessons.filter((l) => r.moved.includes(l.id));
        const saved = await saveLessons(moved);
        replace(moved.filter((l) => saved.saved.includes(l.id)));
        return { ok: !saved.conflicts.length, moved: r.moved.length, overflow: r.overflow.length, conflicts: saved.conflicts,
          message: `${r.moved.length} lesson${r.moved.length === 1 ? '' : 's'} moved forward${r.overflow.length ? `; ${r.overflow.length} went past the last day and are unscheduled` : ''}.${saved.conflicts.length ? ` ${saved.conflicts.length} had been changed on another computer and stayed put.` : ''}` };
      }
      const y = addDaysOff(s.year, { from, to: to || from, label: label || 'Day off' });
      const r = await saveYear({ ...y, updatedAt: now() });
      return r.saved ? { ok: true } : { ok: false, message: 'The year was changed on another computer. Reopen the Planner to see it.' };
    }),

    /** A new lesson on a date, or on the class's next free day. */
    addLesson: ({ classId, date = null }) => wrap(async () => {
      const cls = s.year.classes.find((c) => c.id === classId);
      if (!cls) return { ok: false, message: 'That class isn\'t in this year.' };
      const d = date ?? nextFreeDay(s.year, s.lessons, cls);
      const order = s.lessons.filter((l) => l.classId === classId && l.date === d).length;
      const l = newLesson({ classId, date: d, order, now: now() });
      const r = await saveLessons([l]);
      if (!r.saved.length) return { ok: false, message: 'That lesson couldn\'t be saved.' };
      s.lessons.push(l);
      return { ok: true, lesson: l };
    }),

    /** Save edits to one lesson. A conflict leaves the session's copy alone and hands back the stored one. */
    saveLesson: (id, change) => wrap(async () => {
      const old = s.lessons.find((l) => l.id === id);
      if (!old) return { ok: false, message: 'That lesson isn\'t open.' };
      const l = editLesson(old, change, now());
      const r = await saveLessons([l]);
      if (r.conflicts.length) return { ok: false, conflict: r.conflicts[0].stored, mine: l, message: 'This lesson was changed on another computer.' };
      replace([l]);
      return { ok: true, lesson: l };
    }),

    /** Resolve a conflict: take the saved copy, or save mine over it on purpose. */
    takeTheirs: (stored) => { const l = upgrade(stored); keepBase(l); replace([l]); return { ok: true, lesson: l }; },
    keepMine: (mine, stored) => wrap(async () => {
      s.bases.set(mine.id, structuredClone(stored));
      const l = { ...mine, updatedAt: now() };
      const r = await saveLessons([l]);
      if (r.conflicts.length) return { ok: false, conflict: r.conflicts[0].stored, mine: l, message: 'It changed again on the other computer.' };
      replace([l]);
      return { ok: true, lesson: l };
    }),

    /** Bump one lesson, or the class's sequence from a lesson's date on, by class days. */
    bump: ({ lessonId, by, all = false }) => wrap(async () => {
      const l = s.lessons.find((x) => x.id === lessonId);
      if (!l) return { ok: false, message: 'That lesson isn\'t open.' };
      const cls = s.year.classes.find((c) => c.id === l.classId);
      const r = all ? bump(s.lessons, s.year, cls, { by, from: l.date, now: now() }) : bump(s.lessons, s.year, cls, { by, lessonId, now: now() });
      const moved = r.lessons.filter((x) => r.moved.includes(x.id));
      const saved = await saveLessons(moved);
      replace(moved.filter((x) => saved.saved.includes(x.id)));
      const n = saved.saved.length;
      return { ok: !saved.conflicts.length, conflicts: saved.conflicts,
        message: `${n} lesson${n === 1 ? '' : 's'} moved ${by > 0 ? 'forward' : 'back'} ${Math.abs(by)} class day${Math.abs(by) === 1 ? '' : 's'}${r.overflow.length ? `; ${r.overflow.length} went past the last day and are unscheduled` : ''}.${saved.conflicts.length ? ` ${saved.conflicts.length} had been changed on another computer and stayed put.` : ''}` };
    }),

    /** Attach or detach a library resource (File Butler's resource id). */
    setResources: (id, resources) => wrap(async () => {
      const old = s.lessons.find((l) => l.id === id);
      if (!old) return { ok: false, message: 'That lesson isn\'t open.' };
      const l = editLesson(old, { resources: [...new Set(resources)] }, now());
      const r = await saveLessons([l]);
      if (r.conflicts.length) return { ok: false, conflict: r.conflicts[0].stored, mine: l, message: 'This lesson was changed on another computer.' };
      replace([l]);
      return { ok: true, lesson: l };
    }),
  };
}
