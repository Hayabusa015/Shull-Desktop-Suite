/* The Planner tab's views (playbook D2, plan §10): what the day, week and month views show, the
 * Today card, and the lesson card editor. Pure: models are plain data, and the HTML functions take
 * `esc` and `icon` from the page, so all of it is tested in Node. The data model is planner.mjs
 * (ADR-0024); saving is plannersession.mjs. */
import { addDays, mondayOf, weekday, dayOff, isSchoolDay, classDays, toMs, fromMs, sequence, lessonProblems, STATUSES } from './planner.mjs';

const WD = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const VIEWS = ['day', 'week', 'month'];

/** "Mon 24 Aug". */
export const dayLabel = (date) => `${WD[weekday(date) - 1]} ${Number(date.slice(8, 10))} ${MONTHS[Number(date.slice(5, 7)) - 1]}`;

/** The days the week view shows: the year's teaching weekdays (Mon–Fri by default). */
const shownWeekdays = (year) => (year.weekdays.length ? year.weekdays : [1, 2, 3, 4, 5]);

function dayInfo(year, date) {
  const off = dayOff(year, date);
  const short = year.shortDays.find((d) => d.date === date) ?? null;
  const outside = date < year.start || date > year.end;
  return { date, label: dayLabel(date), off: off ? off.label : null, short: short ? short.label + (short.minutes ? ` (${short.minutes} min)` : '') : null, outside, school: isSchoolDay(year, date) };
}

const byDay = (lessons) => {
  const m = new Map();
  for (const l of lessons) if (l.date) { const k = `${l.classId}|${l.date}`; if (!m.has(k)) m.set(k, []); m.get(k).push(l); }
  for (const v of m.values()) v.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  return m;
};

/** Clamp a date into the school year, so the views open somewhere useful. */
export function anchorIn(year, date) {
  if (!date || date < year.start) return year.start;
  if (date > year.end) return year.end;
  return date;
}

/**
 * The week grid: days across, classes down (plan §10). Each cell says whether the class meets that
 * day and holds its lessons.
 */
export function weekModel(year, lessons, date, { classId = null } = {}) {
  const monday = mondayOf(anchorIn(year, date));
  const days = shownWeekdays(year).map((wd) => dayInfo(year, addDays(monday, wd - 1)));
  const map = byDay(lessons);
  const classes = year.classes.filter((c) => !classId || c.id === classId);
  const rows = classes.map((cls) => ({
    cls,
    cells: days.map((d) => ({ date: d.date, meets: d.school && cls.meets.includes(weekday(d.date)), lessons: map.get(`${cls.id}|${d.date}`) ?? [] })),
  }));
  return {
    monday, days, rows,
    title: `Week of ${dayLabel(monday)}`,
    prev: monday > year.start ? addDays(monday, -7) : null,
    next: addDays(monday, 7) <= year.end ? addDays(monday, 7) : null,
  };
}

/** One day: every class that meets, with its lessons. */
export function dayModel(year, lessons, date) {
  const d = dayInfo(year, anchorIn(year, date));
  const map = byDay(lessons);
  const rows = year.classes.map((cls) => ({ cls, meets: d.school && cls.meets.includes(weekday(d.date)), lessons: map.get(`${cls.id}|${d.date}`) ?? [] }));
  const step = (dir) => { let x = addDays(d.date, dir); while (x >= year.start && x <= year.end && !isSchoolDay(year, x)) x = addDays(x, dir); return x >= year.start && x <= year.end ? x : null; };
  return { day: d, rows, title: dayLabel(d.date), prev: step(-1), next: step(1) };
}

/** A month: weeks of teaching weekdays, each day with how many lessons each class has. */
export function monthModel(year, lessons, date) {
  const a = anchorIn(year, date);
  const first = `${a.slice(0, 7)}-01`;
  const last = fromMs(Date.UTC(Number(a.slice(0, 4)), Number(a.slice(5, 7)), 0));
  const map = byDay(lessons);
  const weeks = [];
  for (let m = mondayOf(first); m <= last; m = addDays(m, 7)) {
    weeks.push(shownWeekdays(year).map((wd) => {
      const date = addDays(m, wd - 1);
      const info = dayInfo(year, date);
      return { ...info, inMonth: date.slice(0, 7) === a.slice(0, 7), classes: year.classes.map((cls) => ({ cls, lessons: map.get(`${cls.id}|${date}`) ?? [] })).filter((x) => x.lessons.length) };
    }));
  }
  const pm = fromMs(Date.UTC(Number(a.slice(0, 4)), Number(a.slice(5, 7)) - 2, 1));
  const nm = fromMs(Date.UTC(Number(a.slice(0, 4)), Number(a.slice(5, 7)), 1));
  return {
    weeks, title: `${MONTHS_LONG[Number(a.slice(5, 7)) - 1]} ${a.slice(0, 4)}`,
    prev: pm.slice(0, 7) >= year.start.slice(0, 7) ? anchorIn(year, pm) : null,
    next: nm <= year.end ? nm : null,
  };
}

/**
 * The Today card (dashboard): today's lessons, or the next teaching day's when today has no school.
 */
export function todayModel(year, lessons, today) {
  if (!year) return null;
  let date = today < year.start ? year.start : today;
  if (date > year.end) return { date: null, label: 'The school year is over.', rows: [] };
  let guard = 0;
  while (!isSchoolDay(year, date) && date <= year.end && guard++ < 400) date = addDays(date, 1);
  if (date > year.end) return { date: null, label: 'No more teaching days this year.', rows: [] };
  const map = byDay(lessons);
  const rows = year.classes.filter((c) => c.meets.includes(weekday(date))).map((cls) => ({ cls, lessons: map.get(`${cls.id}|${date}`) ?? [] }));
  return { date, label: date === today ? 'Today' : `Next teaching day: ${dayLabel(date)}`, rows };
}

/** A lesson's one-line name: its section, else its objective, else "Lesson". */
export function lessonTitle(lesson, courses = []) {
  const s = lesson.section;
  if (s?.code) {
    const sec = courses.find((c) => c.slug === s.course)?.units.find((u) => u.number === s.unit)?.sections.find((x) => x.code === s.code);
    return sec ? `${s.code} ${sec.title}` : s.code;
  }
  if (s?.unit != null) {
    const u = courses.find((c) => c.slug === s.course)?.units.find((x) => x.number === s.unit);
    return u ? `Unit ${u.number}: ${u.title}` : `Unit ${s.unit}`;
  }
  const obj = String(lesson.fields?.objective ?? '').trim();
  return obj ? (obj.length > 60 ? `${obj.slice(0, 57)}…` : obj) : 'Lesson';
}

/** Library resources for a section (File Butler's index), newest-looking first by title. */
export function resourcesFor(resources = [], section) {
  if (!section?.code) return [];
  return resources.filter((r) => r.course === section.course && (r.sections ?? []).includes(section.code))
    .sort((a, b) => a.title.localeCompare(b.title));
}

/** A section with nothing filed yet gets a "Make it" button (plan §10). */
export const needsMaking = (resources, section) => !!section?.code && !resourcesFor(resources, section).length;

/** Lessons with no date, per class, in the order they'd be taught. */
export const unscheduled = (lessons, classId) => sequence(lessons, classId).filter((l) => l.date === null);

/** The next free class day for a class on or after `from` (for adding a lesson to the end). */
export function nextFreeDay(year, lessons, cls, from = year.start) {
  const taken = new Set(lessons.filter((l) => l.classId === cls.id && l.date).map((l) => l.date));
  return classDays(year, cls).find((d) => d >= from && !taken.has(d)) ?? null;
}

/* ---------- HTML ---------- */

const courseOf = (year, classId) => year.classes.find((c) => c.id === classId)?.course ?? '';

function lessonChip(h, year, l, courses, resources) {
  const problems = lessonProblems(l, { year, courses });
  const made = l.section?.code ? resourcesFor(resources, l.section).length : 0;
  return `<button type="button" class="lcard press ${l.status}" data-act="pl-open" data-id="${h.esc(l.id)}" data-course="${h.esc(courseOf(year, l.classId))}">
    <b>${h.esc(lessonTitle(l, courses))}</b>
    ${l.status !== 'planned' ? `<span class="lstatus">${h.esc(l.status)}</span>` : ''}
    ${l.resources.length || made ? `<span class="lres">${h.icon('library', { size: 13 })}${l.resources.length}</span>` : ''}
    ${problems.length ? `<span class="lwarn" title="${h.esc(problems.map((p) => p.message).join(' '))}">${h.icon('warn', { size: 13 })}</span>` : ''}
  </button>`;
}

function dayHead(h, d) {
  return `<span class="dname">${h.esc(d.label)}</span>${d.off ? `<span class="doff">${h.esc(d.off)}</span>` : d.short ? `<span class="dshort">${h.esc(d.short)}</span>` : ''}`;
}

/** The toolbar: views, back and forward, and the year. */
function toolbar(h, view, model, year) {
  const views = VIEWS.map((v) => `<button type="button" class="seg-btn" data-act="pl-view" data-view="${v}" aria-pressed="${v === view}">${v[0].toUpperCase() + v.slice(1)}</button>`).join('');
  return `<div class="pltools">
    <div class="segs" role="group" aria-label="View">${views}</div>
    <div class="plnav">
      <button type="button" class="icon-btn press" data-act="pl-go" data-date="${h.esc(model.prev ?? '')}" ${model.prev ? '' : 'disabled'} aria-label="Back"><span class="flip">${h.icon('caret')}</span></button>
      <h2 class="pltitle">${h.esc(model.title)}</h2>
      <button type="button" class="icon-btn press" data-act="pl-go" data-date="${h.esc(model.next ?? '')}" ${model.next ? '' : 'disabled'} aria-label="Forward">${h.icon('caret')}</button>
      <button type="button" class="btn press" data-act="pl-today">Today</button>
    </div>
    <span class="muted">${h.esc(year.label)} · ${h.esc(dayLabel(year.start))} to ${h.esc(dayLabel(year.end))}</span>
  </div>`;
}

export function weekHtml(h, { year, lessons, date, courses, resources }) {
  const m = weekModel(year, lessons, date);
  const head = m.days.map((d) => `<th scope="col" class="${d.off || d.outside ? 'off' : ''}">${dayHead(h, d)}</th>`).join('');
  const rows = m.rows.map((r) => `<tr data-course="${h.esc(r.cls.course)}"><th scope="row"><span class="cdot"></span>${h.esc(r.cls.name)}</th>${r.cells.map((c) => {
    if (!c.meets) return `<td class="nomeet"></td>`;
    const add = `<button type="button" class="ladd press" data-act="pl-add" data-class="${h.esc(r.cls.id)}" data-date="${c.date}" aria-label="Add a lesson for ${h.esc(r.cls.name)} on ${h.esc(dayLabel(c.date))}">+</button>`;
    return `<td class="drop" data-class="${h.esc(r.cls.id)}" data-date="${c.date}">${c.lessons.map((l) => lessonChip(h, year, l, courses, resources)).join('')}${add}</td>`;
  }).join('')}</tr>`).join('');
  const later = year.classes.map((cls) => ({ cls, ls: unscheduled(lessons, cls.id) })).filter((x) => x.ls.length);
  return `${toolbar(h, 'week', m, year)}
    <div class="weekwrap"><table class="week"><thead><tr><th></th>${head}</tr></thead><tbody>${rows}</tbody></table></div>
    ${later.length ? `<h3 class="sub">Unscheduled</h3><p class="muted">Pushed past the last day, or waiting for a date. Nothing is deleted.</p>${later.map((x) => `<div class="unsched" data-course="${h.esc(x.cls.course)}"><b>${h.esc(x.cls.name)}</b>${x.ls.map((l) => lessonChip(h, year, l, courses, resources)).join('')}</div>`).join('')}` : ''}`;
}

export function dayHtml(h, { year, lessons, date, courses, resources }) {
  const m = dayModel(year, lessons, date);
  const body = m.day.off ? `<div class="card"><p style="margin:0"><strong>${h.esc(m.day.off)}.</strong> No classes.</p></div>`
    : m.rows.filter((r) => r.meets).map((r) => `<section class="card dayclass" data-course="${h.esc(r.cls.course)}"><h3><span class="cdot"></span>${h.esc(r.cls.name)}</h3>
      ${r.lessons.length ? r.lessons.map((l) => dayLesson(h, year, l, courses, resources)).join('') : '<p class="muted">Nothing planned yet.</p>'}
      <button type="button" class="btn press" data-act="pl-add" data-class="${h.esc(r.cls.id)}" data-date="${m.day.date}">Add a lesson</button></section>`).join('') || '<p class="muted">No class meets on this day.</p>';
  return `${toolbar(h, 'day', m, year)}${m.day.short ? `<p class="dshort">${h.esc(m.day.short)}</p>` : ''}<div class="dayview">${body}</div>`;
}

function dayLesson(h, year, l, courses, resources) {
  const cls = year.classes.find((c) => c.id === l.classId);
  const tpl = year.templates.find((t) => t.id === cls?.templateId) ?? year.templates[0];
  const lines = tpl.fields.filter((f) => f.kind === 'text' || f.kind === 'agenda').map((f) => [f.label, String(l.fields?.[f.id] ?? '').trim()]).filter(([, v]) => v);
  return `<div class="dlesson">${lessonChip(h, year, l, courses, resources)}${lines.length ? `<dl>${lines.map(([k, v]) => `<dt>${h.esc(k)}</dt><dd>${h.esc(v)}</dd>`).join('')}</dl>` : ''}</div>`;
}

export function monthHtml(h, { year, lessons, date, courses }) {
  const m = monthModel(year, lessons, date);
  const head = shownWeekdays(year).map((wd) => `<th scope="col">${WD[wd - 1]}</th>`).join('');
  const rows = m.weeks.map((w) => `<tr>${w.map((d) => `<td class="${d.inMonth ? '' : 'out'} ${d.off || d.outside ? 'off' : ''}"><button type="button" class="mday press" data-act="pl-day" data-date="${d.date}"><span class="mnum">${Number(d.date.slice(8, 10))}</span>${d.off && d.inMonth ? `<span class="doff">${h.esc(d.off)}</span>` : ''}${d.classes.map((x) => `<span class="mcls" data-course="${h.esc(x.cls.course)}" title="${h.esc(`${x.cls.name}: ${x.lessons.map((l) => lessonTitle(l, courses)).join(', ')}`)}"><i class="cdot"></i>${h.esc(lessonTitle(x.lessons[0], courses))}${x.lessons.length > 1 ? ` +${x.lessons.length - 1}` : ''}</span>`).join('')}</button></td>`).join('')}</tr>`).join('');
  return `${toolbar(h, 'month', m, year)}<div class="weekwrap"><table class="month"><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></div>`;
}

/** The Today card on the dashboard. */
export function todayHtml(h, { year, lessons, today, courses }) {
  const t = todayModel(year, lessons, today);
  if (!t) return `<button type="button" class="dcard today press" data-act="pl-open-tab"><span class="dtop">${h.icon('calendar', { size: 18, duo: true })}<strong>Planner</strong><span class="muted">Set up your school year</span></span></button>`;
  const rows = t.rows.map((r) => `<li data-course="${h.esc(r.cls.course)}"><i class="cdot"></i><b>${h.esc(r.cls.name)}</b> ${r.lessons.length ? h.esc(r.lessons.map((l) => lessonTitle(l, courses)).join(', ')) : '<span class="muted">nothing planned</span>'}</li>`).join('');
  return `<button type="button" class="dcard today press" data-act="pl-day" data-date="${h.esc(t.date ?? '')}"><span class="dtop">${h.icon('calendar', { size: 18, duo: true })}<strong>${h.esc(t.label)}</strong></span>${rows ? `<ul class="tlist">${rows}</ul>` : ''}</button>`;
}

/** First run: the school year's dates. */
export function yearSetupHtml(h, { draft = {}, error = null }) {
  return `<div class="card plsetup"><h2>Start your school year</h2>
    <p class="lede">The first and last teaching days. Days off and classes come next; you can change all of it later.</p>
    <form data-form="pl-year" class="plform">
      <label>First day <input type="date" name="start" value="${h.esc(draft.start ?? '')}" required></label>
      <label>Last day <input type="date" name="end" value="${h.esc(draft.end ?? '')}" required></label>
      <button type="submit" class="btn primary press">Create the year</button>
    </form>${error ? `<p class="err" role="alert">${h.esc(error)}</p>` : ''}</div>`;
}

/** Classes and days off: the parts of the year the week grid needs. */
export function yearEditHtml(h, { year, courses, error = null }) {
  const opts = courses.map((c) => `<option value="${h.esc(c.slug)}">${h.esc(c.name)}</option>`).join('');
  const wd = shownWeekdays(year).map((d) => `<label class="chk"><input type="checkbox" name="meets" value="${d}" checked>${WD[d - 1]}</label>`).join('');
  return `<div class="card plyear"><h3>Classes</h3>
    ${year.classes.length ? `<ul class="plist">${year.classes.map((c) => `<li data-course="${h.esc(c.course)}"><i class="cdot"></i><b>${h.esc(c.name)}</b> <span class="muted">${h.esc(c.meets.map((d) => WD[d - 1]).join(' '))}</span></li>`).join('')}</ul>` : '<p class="muted">No classes yet. Add one for each period you teach.</p>'}
    <form data-form="pl-class" class="plform">
      <label>Name <input name="name" placeholder="Chemistry – Period 2" required></label>
      <label>Course <select name="course">${opts}</select></label>
      <fieldset class="checks"><legend>Meets</legend>${wd}</fieldset>
      <button type="submit" class="btn press">Add class</button>
    </form>
    <h3>Days off</h3>
    ${year.daysOff.length ? `<ul class="plist">${year.daysOff.map((d) => `<li><b>${h.esc(d.label)}</b> <span class="muted">${h.esc(d.from === d.to ? dayLabel(d.from) : `${dayLabel(d.from)} to ${dayLabel(d.to)}`)}</span></li>`).join('')}</ul>` : '<p class="muted">None yet.</p>'}
    <form data-form="pl-off" class="plform">
      <label>From <input type="date" name="from" min="${year.start}" max="${year.end}" required></label>
      <label>To <input type="date" name="to" min="${year.start}" max="${year.end}"></label>
      <label>What <input name="label" placeholder="Thanksgiving break"></label>
      <label class="chk"><input type="checkbox" name="cancel"> Cancelled day (lessons move forward)</label>
      <button type="submit" class="btn press">Add</button>
    </form>${error ? `<p class="err" role="alert">${h.esc(error)}</p>` : ''}</div>`;
}

/**
 * The lesson card editor: the class's template fields in order. Units and sections come only from
 * WorkWork's tree; resources only from File Butler's library index.
 */
export function editorHtml(h, { year, lesson, courses, resources, conflict = null, error = null }) {
  const cls = year.classes.find((c) => c.id === lesson.classId);
  const tpl = year.templates.find((t) => t.id === cls?.templateId) ?? year.templates[0];
  const course = courses.find((c) => c.slug === cls?.course);
  const problems = lessonProblems(lesson, { year, courses });
  const field = (f) => {
    const id = `plf-${f.id}`;
    if (f.kind === 'section') {
      const units = (course?.units ?? []).filter((u) => u.sections.length);
      const u = units.find((x) => x.number === lesson.section?.unit);
      return `<div class="pfield"><label for="pl-unit">${h.esc(f.label)}</label><div class="prow">
        <select id="pl-unit" name="unit" data-act="pl-unit"><option value="">No unit</option>${units.map((x) => `<option value="${x.number}" ${x.number === lesson.section?.unit ? 'selected' : ''}>Unit ${x.number}: ${h.esc(x.title)}</option>`).join('')}</select>
        <select id="pl-section" name="section" aria-label="Section"><option value="">Whole unit / none</option>${(u?.sections ?? []).map((s) => `<option value="${h.esc(s.code)}" ${s.code === lesson.section?.code ? 'selected' : ''}>${h.esc(s.code)} ${h.esc(s.title)}</option>`).join('')}</select>
      </div></div>`;
    }
    if (f.kind === 'standards') {
      return `<div class="pfield"><span class="plabel">${h.esc(f.label)}</span>${lesson.standards.length ? `<p>${lesson.standards.map((s) => `<span class="chip">${h.esc(s)}</span>`).join(' ')}</p>` : ''}<p class="muted">Standards are picked from what WorkWork lists. WorkWork doesn't list Ohio standards yet, so none can be attached (never typed in or guessed).</p></div>`;
    }
    if (f.kind === 'materials') {
      const attached = lesson.resources.map((rid) => resources.find((r) => r.resourceId === rid) ?? { resourceId: rid, title: rid, missing: true });
      const offer = resourcesFor(resources, lesson.section).filter((r) => !lesson.resources.includes(r.resourceId));
      return `<div class="pfield"><label for="${id}">${h.esc(f.label)}</label><textarea id="${id}" name="f:${f.id}" rows="2">${h.esc(lesson.fields?.[f.id] ?? '')}</textarea>
        <div class="presdrop" data-drop="resources">${attached.length ? attached.map((r) => `<span class="pres ${r.missing ? 'gone' : ''}">${h.icon('library', { size: 13 })}${h.esc(r.title)}${r.missing ? ' (not in the library now)' : ''}<button type="button" class="x press" data-act="pl-unres" data-res="${h.esc(r.resourceId)}" aria-label="Remove ${h.esc(r.title)}">${h.icon('x', { size: 12 })}</button></span>`).join('') : '<span class="muted">No resources attached. Drag one here, or add it below.</span>'}</div>
        ${offer.length ? `<div class="poffer"><span class="muted">From the library for ${h.esc(lesson.section.code)}:</span>${offer.map((r) => `<button type="button" class="pres add press" draggable="true" data-act="pl-res" data-res="${h.esc(r.resourceId)}">${h.icon('library', { size: 13 })}${h.esc(r.title)}</button>`).join('')}</div>` : ''}
        ${needsMaking(resources, lesson.section) ? `<p class="pmake"><span class="muted">Nothing is filed for ${h.esc(lesson.section.code)} yet.</span> <button type="button" class="btn press" data-act="pl-make">${h.icon('sparkle')}Make it</button></p>` : ''}</div>`;
    }
    const rows = f.kind === 'agenda' ? 5 : 2;
    return `<div class="pfield"><label for="${id}">${h.esc(f.label)}</label><textarea id="${id}" name="f:${f.id}" rows="${rows}" ${f.kind === 'agenda' ? 'placeholder="10 min  Warm-up&#10;25 min  Lab"' : ''}>${h.esc(lesson.fields?.[f.id] ?? '')}</textarea></div>`;
  };
  const status = STATUSES.map((s) => `<label class="chk"><input type="radio" name="status" value="${s}" ${lesson.status === s ? 'checked' : ''}>${s[0].toUpperCase() + s.slice(1)}</label>`).join('');
  return `<div class="pleditor card" data-course="${h.esc(cls?.course ?? '')}" role="dialog" aria-label="Lesson">
    <div class="phead"><h2>${h.esc(cls?.name ?? 'Lesson')} · ${h.esc(lesson.date ? dayLabel(lesson.date) : 'Unscheduled')}</h2>
      <button type="button" class="icon-btn press" data-act="pl-close" aria-label="Close">${h.icon('x')}</button></div>
    ${conflict ? `<div class="notice" role="alert">${h.icon('warn')}<span><strong>This lesson was changed on another computer.</strong> Nothing was overwritten. <button type="button" class="btn press" data-act="pl-take-theirs">Use the saved copy</button> <button type="button" class="btn press" data-act="pl-keep-mine">Keep mine and save</button></span></div>` : ''}
    ${problems.length ? `<div class="notice">${h.icon('warn')}<span>${problems.map((p) => h.esc(p.message)).join(' ')}</span></div>` : ''}
    <form data-form="pl-lesson" class="pform">${tpl.fields.map(field).join('')}
      <fieldset class="checks"><legend>Status</legend>${status}</fieldset>
      ${error ? `<p class="err" role="alert">${h.esc(error)}</p>` : ''}
      <div class="pactions">
        <button type="submit" class="btn primary press">Save</button>
        ${lesson.date && lesson.status !== 'taught' ? `<button type="button" class="btn press" data-act="pl-bump" data-by="1">Bump this lesson a day</button>
        <button type="button" class="btn press" data-act="pl-bump-all" data-by="1">Bump everything from here</button>
        <button type="button" class="btn press" data-act="pl-bump-all" data-by="-1">Pull everything back a day</button>` : ''}
      </div>
    </form></div>`;
}

/** Read the editor form back into a lesson change (section, fields, status). */
export function readEditor(form, { lesson, year }) {
  const cls = year.classes.find((c) => c.id === lesson.classId);
  const fields = { ...lesson.fields };
  for (const [k, v] of form) if (k.startsWith('f:')) fields[k.slice(2)] = String(v);
  const unit = form.get('unit') ? Number(form.get('unit')) : null;
  const code = form.get('section') || null;
  const section = unit != null ? { course: cls.course, unit, code } : null;
  const status = form.get('status') || lesson.status;
  return { fields, section, status };
}

/** The whole Planner tab. */
export function plannerHtml(h, ctx) {
  const { year, view = 'week', notice = null } = ctx;
  if (ctx.unavailable) {
    return `<div class="planner"><h1 class="page-title">Planner</h1><div class="notice">${h.icon('info')}<span>${h.esc(ctx.unavailable)}</span></div></div>`;
  }
  if (!year) return `<div class="planner"><h1 class="page-title">Planner</h1>${yearSetupHtml(h, ctx)}</div>`;
  const body = view === 'day' ? dayHtml(h, ctx) : view === 'month' ? monthHtml(h, ctx) : weekHtml(h, ctx);
  const editor = ctx.editing ? editorHtml(h, { ...ctx, lesson: ctx.editing, conflict: ctx.conflict, error: ctx.editError }) : '';
  return `<div class="planner"><h1 class="page-title">Planner</h1>
    ${notice ? `<div class="notice" role="status">${h.icon('info')}<span>${h.esc(notice)}</span></div>` : ''}
    ${year.classes.length ? body : '<p class="lede">Add your classes to see the week.</p>'}
    ${editor}
    <details class="plsettings" ${year.classes.length ? '' : 'open'}><summary>Classes and calendar</summary>${yearEditHtml(h, { ...ctx, error: ctx.yearError })}</details></div>`;
}

export const _test = { dayInfo, toMs };
