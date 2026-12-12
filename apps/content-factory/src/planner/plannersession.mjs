/* The Planner's working copy (playbook D2): the open year and its lessons, held in memory, with every
 * change saved through the planner store (ADR-0024). Each saved document remembers the copy it was
 * loaded as (`bases`), so a save from a stale window is refused and shown as a conflict instead of
 * overwriting work done on the other computer. Nothing here deletes a lesson.
 *
 * Every action resolves { ok, message?, conflicts? } and leaves the session as it was on failure. */
import { addField, renameField, moveField, removeField, isDate as isDateStr, updateDaysOff, removeDaysOff, commonDaysOff, relay, placeLesson, setRemoved, duplicateExtras, isDuplicateOf, newYear, newClass, addClass, newLesson, editLesson, bump, cancelDay, addDaysOff, upgrade, useShullTemplate, carryClasses, rollOver, classDays, curriculumSnapshot, unitMoves, sectionMoves, renumberLessons } from './planner.mjs';
import { nextFreeDay } from './plannerview.mjs';

export function plannerSession(store, { now = () => new Date().toISOString() } = {}) {
  const s = {
    year: null, lessons: [], removed: [], loaded: false, years: [], renumber: null,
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

  const api = {
    state: s,

    /** Open the current year (or the newest), with all its lessons. */
    load: (id = null) => wrap(async () => {
      const [settings, years] = await Promise.all([store.settings(), store.years()]);
      const year = years.find((y) => y.id === (id ?? settings.current)) ?? years[0] ?? null;
      s.years = years.map((y) => ({ id: y.id, label: y.label, start: y.start, end: y.end })).sort((a, b) => a.start.localeCompare(b.start));
      s.year = year; s.yearBase = year ? structuredClone(year) : null;
      const all = year ? await store.lessons(year.id) : [];
      s.lessons = all.filter((l) => !l.removed); s.removed = all.filter((l) => l.removed);
      s.bases = new Map(); all.forEach(keepBase);
      s.loaded = true;
      // Matt's lesson template (2026-12-07) for a year made before it existed. Saved once; a refusal
      // (the other computer changed the year) just leaves it for the next load.
      if (year) {
        const t = useShullTemplate(year);
        if (t.changed) { const r = await saveYear({ ...t.year, updatedAt: now() }); if (!r.saved) s.year = t.year; }
      }
      return { ok: true };
    }),

    /**
     * Compare the year's record of unit titles with the live WorkWork tree (`courses`). A year with no
     * record gets one. When WorkWork moved units to new numbers (SHULL-CHG-0172), `state.renumber`
     * holds the moves and the lessons that would follow; nothing changes until `applyRenumber`.
     * Any other change to the titles just updates the record. Only call with the live tree.
     */
    checkCurriculum: (courses) => wrap(async () => {
      s.renumber = null;
      if (!s.year || !courses?.some((c) => c.units?.length)) return { ok: true };
      const snap = curriculumSnapshot(courses);
      if (!s.year.curriculum) {
        const r = await saveYear({ ...s.year, curriculum: snap, updatedAt: now() });
        return { ok: true, recorded: r.saved };
      }
      const moves = unitMoves(s.year.curriculum, courses);
      const sections = sectionMoves(s.year.curriculum, courses, moves);
      const { changed, stuck } = renumberLessons([...s.lessons, ...s.removed], moves, now(), sections);
      if ((moves.length || sections.length) && (changed.length || stuck.length)) { s.renumber = { moves, sections, changed, stuck, snap }; return { ok: true }; }
      if (JSON.stringify(snap) !== JSON.stringify(s.year.curriculum)) await saveYear({ ...s.year, curriculum: snap, updatedAt: now() });
      return { ok: true };
    }),

    /** Point the moved lessons at their units' new numbers, then remember the new titles. */
    applyRenumber: () => wrap(async () => {
      const R = s.renumber;
      if (!R) return { ok: true };
      const r = await saveLessons(R.changed);
      const saved = R.changed.filter((l) => r.saved.includes(l.id));
      replace(saved.filter((l) => !l.removed));
      s.removed = s.removed.map((l) => saved.find((x) => x.id === l.id) ?? l);
      if (r.conflicts?.length) return { ok: false, conflicts: r.conflicts, message: `${r.conflicts.length} lesson${r.conflicts.length === 1 ? ' was' : 's were'} changed on another computer and kept as saved there. Reopen the Planner and try again.` };
      await saveYear({ ...s.year, curriculum: R.snap, updatedAt: now() });
      s.renumber = null;
      const left = R.stuck.length ? ` ${R.stuck.length} lesson${R.stuck.length === 1 ? "'s section has" : "s' sections have"} no place in the new unit and kept the old reference.` : '';
      return { ok: true, message: `Moved ${saved.length} lesson${saved.length === 1 ? '' : 's'} to the new numbers.${left}` };
    }),

    /** Keep the lessons as they are and stop offering for these titles. */
    dismissRenumber: () => wrap(async () => {
      const R = s.renumber;
      if (!R) return { ok: true };
      await saveYear({ ...s.year, curriculum: R.snap, updatedAt: now() });
      s.renumber = null;
      return { ok: true, message: 'Lessons left on their old unit numbers.' };
    }),

    /** Open another saved year, and open it first next time. */
    openYear: (id) => wrap(async () => {
      await store.setCurrent(id);
      return api.load(id);
    }),

    createYear: ({ start, end }) => wrap(async () => {
      const y = newYear({ start, end, now: now() });
      const existing = await store.year(y.id);
      if (existing) return { ok: false, message: `A ${existing.label} year is already saved. Open it instead.` };
      const r = await store.saveYear(y, null);
      if (!r.saved) return { ok: false, message: 'That year was just created on another computer. Reopen the Planner.' };
      await store.setCurrent(y.id);
      s.year = y; s.yearBase = structuredClone(y); s.lessons = []; s.bases = new Map(); s.loaded = true;
      s.years = [...s.years, { id: y.id, label: y.label, start: y.start, end: y.end }].sort((a, b) => a.start.localeCompare(b.start));
      return { ok: true };
    }),

    addClass: ({ name, course, meets }) => wrap(async () => {
      const y = addClass(s.year, newClass(s.year, { name, course, meets }));
      const r = await saveYear({ ...y, updatedAt: now() });
      return r.saved ? { ok: true } : { ok: false, message: 'The year was changed on another computer. Reopen the Planner to see it.' };
    }),

    /**
     * Edit a class: its name, course and meeting days. Lessons are never moved or deleted; one left on a
     * day the class no longer meets is flagged on its card. Returns how many lessons that affects.
     */
    updateClass: (classId, { name, course, meets }) => wrap(async () => {
      const cls = s.year.classes.find((c) => c.id === classId);
      if (!cls) return { ok: false, message: 'That class isn\'t in this year.' };
      const days = [...new Set((meets ?? cls.meets).map(Number))].filter((d) => s.year.weekdays.includes(d)).sort();
      const label = String(name ?? cls.name).trim();
      if (!label) return { ok: false, message: 'A class needs a name.' };
      if (!days.length) return { ok: false, message: 'A class has to meet on at least one day.' };
      const next = { ...cls, name: label, course: course ?? cls.course, meets: days };
      const y = { ...s.year, classes: s.year.classes.map((c) => (c.id === classId ? next : c)), updatedAt: now() };
      const r = await saveYear(y);
      if (!r.saved) return { ok: false, message: 'The year was changed on another computer. Reopen the Planner to see it.' };
      const stranded = s.lessons.filter((l) => l.classId === classId && l.date && !classDays(s.year, next).includes(l.date)).length;
      return { ok: true, stranded, message: stranded ? `${label} saved. ${stranded} lesson${stranded === 1 ? ' is' : 's are'} on days it no longer meets; they stay where they are and are marked on their cards.` : `${label} saved.` };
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

    /** A stored year and its lessons, read for importing from (the open session is not changed). */
    readYear: (yearId) => wrap(async () => {
      if (s.year && yearId === s.year.id) return { ok: true, year: structuredClone(s.year), lessons: structuredClone(s.lessons) };
      const year = await store.year(yearId);
      if (!year) return { ok: false, message: 'That year isn\'t stored.' };
      return { ok: true, year, lessons: (await store.lessons(yearId)).filter((l) => !l.removed) };
    }),

    /** The day an import into a class starts by default: the class day after its last lesson. */
    importStart: (classId) => {
      const cls = s.year?.classes.find((c) => c.id === classId);
      if (!cls) return s.year?.start ?? null;
      const last = s.lessons.filter((l) => l.classId === classId && l.date).map((l) => l.date).sort().at(-1) ?? null;
      return classDays(s.year, cls).find((d) => !last || d > last) ?? last ?? s.year.start;
    },

    /**
     * Copy chosen lessons of a stored year's class into a class of the open year: new cards laid onto its
     * class days from `from`, in unit and section order. The source is never changed, and a lesson already
     * imported into this class (same source lesson) is skipped.
     */
    importLessons: ({ sourceLessons, sourceClassId, ids, targetClassId, from = null }) => wrap(async () => {
      const cls = s.year?.classes.find((c) => c.id === targetClassId);
      if (!cls) return { ok: false, message: 'Choose a class to import into.' };
      const have = new Set(s.lessons.filter((l) => l.classId === targetClassId && l.fromLesson).map((l) => l.fromLesson));
      const want = new Set(ids.filter((id) => sourceLessons.some((l) => l.id === id)));
      const fresh = new Set([...want].filter((id) => !have.has(id)));
      const already = want.size - fresh.size;
      if (!want.size) return { ok: false, message: 'Tick the lessons to import.' };
      if (!fresh.size) return { ok: true, added: 0, message: `Those ${want.size} lesson${want.size === 1 ? ' is' : 's are'} already imported into ${cls.name}, so nothing was added.` };
      const r = rollOver({ lessons: sourceLessons, newYear: s.year, classMap: { [sourceClassId]: targetClassId }, now: now(), only: fresh, from: from && isDateStr(from) ? from : null });
      const sv = await saveLessons(r.lessons);
      const done = r.lessons.filter((l) => sv.saved.includes(l.id));
      s.lessons.push(...done);
      const n = done.length, over = done.filter((l) => !l.date).length;
      return { ok: n === r.lessons.length, added: n, message: `${n} lesson${n === 1 ? '' : 's'} imported into ${cls.name}.${over ? ` ${over} didn't fit before the last day and are unscheduled.` : ''}${already ? ` ${already} already imported before, so skipped.` : ''}${n < r.lessons.length ? ` ${r.lessons.length - n} couldn't be saved.` : ''}` };
    }),

    /** Rename or re-date a day off or break. */
    updateDaysOff: (key, change) => wrap(async () => {
      const y = updateDaysOff(s.year, key, change);
      const r = await saveYear({ ...y, updatedAt: now() });
      return r.saved ? { ok: true, message: 'Saved.' } : { ok: false, message: 'The year was changed on another computer. Reopen the Planner to see it.' };
    }),
    /** Take a day off or break off the calendar (lessons are not moved). */
    removeDaysOff: (key) => wrap(async () => {
      const y = removeDaysOff(s.year, key);
      const r = await saveYear({ ...y, updatedAt: now() });
      return r.saved ? { ok: true, message: 'Taken off the calendar.' } : { ok: false, message: 'The year was changed on another computer. Reopen the Planner to see it.' };
    }),
    /**
     * Add ticked common days off. With `movePlan`, every class's plan keeps its place in its sequence of
     * class days, so the lessons after a new break move forward past it (as for a snow day).
     */
    addCommonDaysOff: (ids, { movePlan = false } = {}) => wrap(async () => {
      const picked = commonDaysOff(s.year).filter((c) => ids.includes(c.id) && !c.added);
      if (!picked.length) return { ok: false, message: 'Tick at least one that isn\'t on the calendar yet.' };
      let y = s.year;
      for (const c of picked) y = addDaysOff(y, { from: c.from, to: c.to, label: c.label });
      y = { ...y, updatedAt: now() };
      const moved = movePlan ? relay(s.lessons, s.year, y, { from: picked[0].from, now: now() }) : null;
      const r = await saveYear(y);
      if (!r.saved) return { ok: false, message: 'The year was changed on another computer. Reopen the Planner to see it.' };
      let n = 0, over = 0;
      if (moved) {
        const ch = moved.lessons.filter((l) => moved.moved.includes(l.id));
        const sv = await saveLessons(ch);
        replace(ch.filter((l) => sv.saved.includes(l.id)));
        n = sv.saved.length; over = moved.overflow.length;
      }
      return { ok: true, added: picked.length, message: `${picked.length} day${picked.length === 1 ? '' : 's'} off added.${moved ? ` ${n} lesson${n === 1 ? '' : 's'} moved forward${over ? `; ${over} went past the last day and are unscheduled` : ''}.` : ''}` };
    }),

    /** A new lesson on a date, or on the class's next free day. */
    addLesson: ({ classId, date = null, copy = null }) => wrap(async () => {
      const cls = s.year.classes.find((c) => c.id === classId);
      if (!cls) return { ok: false, message: 'That class isn\'t in this year.' };
      const d = date ?? nextFreeDay(s.year, s.lessons, cls);
      if (copy && (!classDays(s.year, cls).includes(d) || s.year.classes.find((c) => c.id === copy.classId)?.course !== cls.course)) {
        return { ok: false, message: 'Choose a meeting day for the same course.' };
      }
      const order = s.lessons.filter((l) => l.classId === classId && l.date === d).reduce((next, l) => Math.max(next, l.order + 1), 0);
      const content = copy ? { section: copy.section, fields: copy.fields, standards: copy.standards, resources: copy.resources, drafts: copy.drafts } : {};
      const l = newLesson({ ...content, classId, date: d, order, now: now() });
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

    /**
     * Drag a lesson to a day of its own class. `mode` says what to do when that day already has a lesson:
     *   'move'     nothing there: just place it
     *   'replace'  the lessons there are removed (kept, can be put back) and this one takes the day
     *   'forward'  the lessons there, and every later lesson of the class, move one class day later
     *   'back'     the lessons there move one class day earlier
     * Days off are skipped (class days are counted), and taught lessons never move.
     */
    moveLesson: ({ lessonId, date, mode = 'move' }) => wrap(async () => {
      const l = s.lessons.find((x) => x.id === lessonId);
      if (!l) return { ok: false, message: 'That lesson isn\'t open.' };
      const cls = s.year.classes.find((c) => c.id === l.classId);
      if (!classDays(s.year, cls).includes(date)) return { ok: false, message: `${cls.name} doesn't meet on that day.` };
      if (l.date === date) return { ok: true, message: null, unchanged: true };
      const others = s.lessons.filter((x) => x.id !== l.id);
      const there = others.filter((x) => x.classId === cls.id && x.date === date);
      let list = others, shifted = [], gone = [];
      if (there.length && mode === 'replace') gone = there.map((x) => setRemoved(x, true, now()));
      else if (there.length && mode === 'forward') { const r = bump(others, s.year, cls, { by: 1, from: date, now: now() }); list = r.lessons; shifted = r.moved; }
      else if (there.length && mode === 'back') for (const e of there) { const r = bump(list, s.year, cls, { by: -1, lessonId: e.id, now: now() }); list = r.lessons; shifted.push(...r.moved); }
      else if (there.length) return { ok: false, message: 'Choose what happens to the lesson already there.' };
      const order = list.filter((x) => x.classId === cls.id && x.date === date && !gone.some((g) => g.id === x.id)).length;
      const placed = placeLesson(l, date, order, now());
      const changed = [placed, ...gone, ...list.filter((x) => shifted.includes(x.id))];
      const r = await saveLessons(changed);
      const ok = (x) => r.saved.includes(x.id);
      s.removed.push(...gone.filter(ok));
      s.lessons = s.lessons.filter((x) => !(gone.some((g) => g.id === x.id) && ok(x)));
      replace(changed.filter((x) => ok(x) && !x.removed));
      const n = shifted.filter((id) => r.saved.includes(id)).length;
      return { ok: !r.conflicts.length, conflicts: r.conflicts, removed: gone.filter(ok).map((x) => x.id),
        message: r.conflicts.length ? `${r.conflicts.length} lesson${r.conflicts.length === 1 ? ' was' : 's were'} changed on another computer and stayed put.`
          : mode === 'replace' && gone.length ? `Moved here, replacing ${gone.length} lesson${gone.length === 1 ? '' : 's'}.`
          : n ? `Moved here; ${n} lesson${n === 1 ? '' : 's'} moved ${mode === 'forward' ? 'forward' : 'back'} a class day.` : 'Moved.' };
    }),

    /** Take lessons out of the plan (kept in storage; restore brings them back). */
    removeLessons: (ids) => wrap(async () => {
      const gone = s.lessons.filter((l) => ids.includes(l.id)).map((l) => setRemoved(l, true, now()));
      if (!gone.length) return { ok: false, message: 'Those lessons aren\'t in the plan.' };
      const r = await saveLessons(gone);
      const done = gone.filter((l) => r.saved.includes(l.id));
      s.lessons = s.lessons.filter((l) => !r.saved.includes(l.id));
      s.removed.push(...done);
      const n = done.length;
      return { ok: !r.conflicts.length, removed: done.map((l) => l.id), conflicts: r.conflicts,
        message: `${n} lesson${n === 1 ? '' : 's'} removed.${r.conflicts.length ? ` ${r.conflicts.length} had been changed on another computer and stayed.` : ''}` };
    }),

    /** Put removed lessons back. */
    restoreLessons: (ids) => wrap(async () => {
      const back = s.removed.filter((l) => ids.includes(l.id)).map((l) => setRemoved(l, false, now()));
      if (!back.length) return { ok: false, message: 'Nothing to restore.' };
      const r = await saveLessons(back);
      const done = back.filter((l) => r.saved.includes(l.id));
      s.removed = s.removed.filter((l) => !r.saved.includes(l.id));
      s.lessons.push(...done);
      const n = done.length;
      return { ok: !r.conflicts.length, message: `${n} lesson${n === 1 ? '' : 's'} restored.` };
    }),

    /** Exact duplicates in the plan (a double click on save): the extra copies' ids. */
    duplicates: () => duplicateExtras(s.lessons),
    removeDuplicates: () => api.removeLessons(duplicateExtras(s.lessons)),

    /** "Looks good": the I can statement was checked, so it is no longer a draft. */
    approve: (ids) => wrap(async () => {
      const ch = s.lessons.filter((l) => ids.includes(l.id) && l.drafts?.length).map((l) => { const { drafts: _d, ...rest } = editLesson(l, {}, now()); return rest; });
      if (!ch.length) return { ok: false, message: 'Nothing there is waiting to be checked.' };
      const r = await saveLessons(ch);
      replace(ch.filter((l) => r.saved.includes(l.id)));
      const n = r.saved.length;
      return { ok: !r.conflicts.length, message: `${n} lesson${n === 1 ? '' : 's'} marked as checked.` };
    }),

    /**
     * Add many lessons at once (a scanned week). Each is a new card; nothing already planned is
     * touched. Returns how many saved.
     */
    addLessons: (ls) => wrap(async () => {
      if (!ls.length) return { ok: false, message: 'Nothing was chosen to add.' };
      const fresh = [], seen = [...s.lessons];
      for (const l of ls) if (!isDuplicateOf(l, seen)) { fresh.push(l); seen.push(l); }
      const already = ls.length - fresh.length;
      if (!fresh.length) return { ok: true, added: 0, message: `Those ${ls.length} lessons are already in the plan, so none were added again.` };
      ls = fresh;
      const r = await saveLessons(ls);
      const saved = ls.filter((l) => r.saved.includes(l.id));
      s.lessons.push(...saved);
      const n = saved.length;
      return { ok: n === ls.length, added: n, message: `${n} lesson${n === 1 ? '' : 's'} added.${already ? ` ${already} already in the plan, so skipped.` : ''}${n < ls.length ? ` ${ls.length - n} couldn't be saved.` : ''}` };
    }),

    /**
     * Start next school year from this one: its classes and template, and a copy of every lesson laid
     * onto the new year's class days in unit and section order (ADR-0024, roll over). This year is
     * never changed. The new year opens.
     */
    startNextYear: ({ start, end }) => wrap(async () => {
      if (!s.year) return { ok: false, message: 'Open a year first.' };
      const fresh = newYear({ start, end, now: now() });
      if (fresh.id === s.year.id) return { ok: false, message: `That's this year (${s.year.label}). Pick next year's dates.` };
      if (await store.year(fresh.id)) return { ok: false, message: `A ${fresh.label} year is already saved. Open it from the year list instead.` };
      const { year, classMap } = carryClasses(s.year, { ...fresh, templates: [] });
      const r = rollOver({ lessons: s.lessons, newYear: year, classMap, now: now() });
      const y = await store.saveYear(year, null);
      if (!y.saved) return { ok: false, message: 'That year was just created on another computer. Reopen the Planner.' };
      const saved = r.lessons.length ? await store.saveLessons(year.id, r.lessons, {}) : { saved: [], conflicts: [] };
      await store.setCurrent(year.id);
      const old = s.year.label;
      const n = saved.saved.length;
      const done = await store.lessons(year.id);
      s.year = year; s.yearBase = structuredClone(year); s.lessons = done; s.removed = []; s.bases = new Map(); done.forEach(keepBase);
      s.years = [...s.years.filter((x) => x.id !== year.id), { id: year.id, label: year.label, start: year.start, end: year.end }].sort((a, b) => a.start.localeCompare(b.start));
      return { ok: n === r.lessons.length, copied: n, overflow: r.overflow.length,
        message: `${year.label} started from ${old}: ${n} lesson${n === 1 ? '' : 's'} copied in unit order${r.overflow.length ? `; ${r.overflow.length} didn't fit before the last day and are unscheduled` : ''}. ${old} is unchanged.` };
    }),

    /**
     * Change a lesson template's fields (playbook D2's leftover, done in D4): add, rename, move or
     * remove one. Lessons keep what they hold in every field, so removing one never loses writing, and
     * a field that comes back shows it again.
     * @param change {op: 'add', label, kind} | {op: 'rename', fieldId, label} | {op: 'move', fieldId, to} | {op: 'remove', fieldId}
     */
    editTemplate: (templateId, change) => wrap(async () => {
      const t = s.year?.templates.find((x) => x.id === templateId);
      if (!t) return { ok: false, message: 'That template isn\'t in this year.' };
      const next = change.op === 'add' ? addField(t, change.label, change.kind ?? 'text')
        : change.op === 'rename' ? renameField(t, change.fieldId, change.label)
        : change.op === 'move' ? moveField(t, change.fieldId, Number(change.to))
        : change.op === 'remove' ? removeField(t, change.fieldId)
        : null;
      if (!next) return { ok: false, message: 'Not a template change.' };
      const r = await saveYear({ ...s.year, templates: s.year.templates.map((x) => (x.id === templateId ? next : x)), updatedAt: now() });
      if (!r.saved) return { ok: false, message: 'The year was changed on another computer. Reopen the Planner to see it.' };
      const f = change.op === 'add' ? next.fields.at(-1) : t.fields.find((x) => x.id === change.fieldId);
      return { ok: true, message: change.op === 'add' ? `${f.label} added to ${t.name}.` : change.op === 'remove' ? `${f.label} taken off ${t.name}. What lessons wrote in it is kept.` : 'Template saved.' };
    }),

    /** Which template a class uses. */
    setClassTemplate: (classId, templateId) => wrap(async () => {
      if (!s.year.templates.some((t) => t.id === templateId)) return { ok: false, message: 'That template isn\'t in this year.' };
      const r = await saveYear({ ...s.year, classes: s.year.classes.map((c) => (c.id === classId ? { ...c, templateId } : c)), updatedAt: now() });
      return r.saved ? { ok: true, message: 'Saved.' } : { ok: false, message: 'The year was changed on another computer. Reopen the Planner to see it.' };
    }),

    /**
     * Add days off read from a district calendar file (already checked by readIcsDaysOff). With
     * `movePlan`, lessons after them move forward as for a snow day.
     */
    addDaysOffList: (list, { movePlan = false } = {}) => wrap(async () => {
      const picked = list.filter((d) => !d.added);
      if (!picked.length) return { ok: false, message: 'Tick at least one that isn\'t on the calendar yet.' };
      let y = s.year;
      for (const d of picked) y = addDaysOff(y, { from: d.from < s.year.start ? s.year.start : d.from, to: d.to > s.year.end ? s.year.end : d.to, label: d.label });
      y = { ...y, updatedAt: now() };
      const first = picked.map((d) => d.from).sort()[0];
      const moved = movePlan ? relay(s.lessons, s.year, y, { from: first < s.year.start ? s.year.start : first, now: now() }) : null;
      const r = await saveYear(y);
      if (!r.saved) return { ok: false, message: 'The year was changed on another computer. Reopen the Planner to see it.' };
      let n = 0, over = 0;
      if (moved) {
        const ch = moved.lessons.filter((l) => moved.moved.includes(l.id));
        const sv = await saveLessons(ch);
        replace(ch.filter((l) => sv.saved.includes(l.id)));
        n = sv.saved.length; over = moved.overflow.length;
      }
      return { ok: true, added: picked.length, message: `${picked.length} day${picked.length === 1 ? '' : 's'} off added from the calendar file.${moved ? ` ${n} lesson${n === 1 ? '' : 's'} moved forward${over ? `; ${over} went past the last day and are unscheduled` : ''}.` : ''}` };
    }),

    /** The year's Google Calendar links (null before the first send), remembered for saving. */
    calendarLinks: () => wrap(async () => {
      const links = await store.calendarLinks(s.year.id);
      s.calendarBase = links;
      return { ok: true, links };
    }),
    /** Keep the links after a send. A copy changed on another computer is merged, never lost. */
    saveCalendarLinks: (links) => wrap(async () => {
      const doc = { ...links, updatedAt: now() };
      let r = await store.saveCalendarLinks(s.year.id, doc, s.calendarBase ?? null);
      if (!r.saved && r.conflict) {
        const merged = { ...doc, events: { ...(r.conflict.calendarId === doc.calendarId ? r.conflict.events : {}), ...doc.events } };
        r = await store.saveCalendarLinks(s.year.id, merged, r.conflict);
        if (r.saved) s.calendarBase = merged;
      } else if (r.saved) s.calendarBase = doc;
      return r.saved ? { ok: true } : { ok: false, message: "Which events are which lessons couldn't be saved. Send again to carry on." };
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
  return api;
}
