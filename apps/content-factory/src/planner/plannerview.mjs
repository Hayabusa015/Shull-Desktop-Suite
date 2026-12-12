/* The Planner tab's views (playbook D2, plan §10): what the day, week and month views show, the
 * Today card, and the lesson card editor. Pure: models are plain data, and the HTML functions take
 * `esc` and `icon` from the page, so all of it is tested in Node. The data model is planner.mjs
 * (ADR-0024); saving is plannersession.mjs. */
import { commonDaysOff, addDays, mondayOf, weekday, dayOff, isSchoolDay, classDays, toMs, fromMs, sequence, lessonProblems, STATUSES, PART_KINDS, partsFromText, partsToText } from './planner.mjs';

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

/** A lesson's one-line name: Matt's lesson topic, else its section, else its objective, else "Lesson". */
export function lessonTitle(lesson, courses = []) {
  const topic = String(lesson.fields?.topic ?? '').trim();
  if (topic) return topic.length > 60 ? `${topic.slice(0, 57)}…` : topic;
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

export const DENSITIES = [['compact', 'Compact'], ['semi', 'Semi'], ['full', 'Full'], ['dynamic', 'Dynamic']];

/**
 * A lesson card. `density` is how much of the lesson it shows: compact (the title), semi (plus the unit
 * code, I can statement and its parts' kinds), full (everything written, in full).
 */
function lessonChip(h, year, l, courses, resources, density = 'semi') {
  if (density === 'dynamic') {
    const unit = l.section?.unit;
    const unitName = courses?.find((c) => c.slug === l.section?.course)?.units.find((u) => u.number === unit)?.title;
    return `<button type="button" class="lcard press d-dynamic ${h.esc(l.status)}" data-act="pl-open" data-id="${h.esc(l.id)}" data-preview-day="${h.esc(l.date)}" data-course="${h.esc(courseOf(year, l.classId))}" ${l.status === 'taught' ? '' : 'draggable="true"'}>
      ${unit != null ? `<span class="dynamic-unit">Unit ${h.esc(unit)}${unitName ? ` · ${h.esc(unitName)}` : ''}</span>` : ''}
      <b>${h.esc(l.fields?.topic?.trim() || 'Untitled lesson')}</b></button>`;
  }
  const problems = lessonProblems(l, { year, courses });
  const made = l.section?.code ? resourcesFor(resources, l.section).length : 0;
  const cls = year.classes.find((c) => c.id === l.classId);
  const tpl = year.templates.find((t) => t.id === cls?.templateId) ?? year.templates[0];
  const text = (f) => String(l.fields?.[f.id] ?? '').trim();
  const ican = tpl?.fields.find((f) => f.kind === 'ican'), parts = tpl?.fields.find((f) => f.kind === 'parts');
  const list = Array.isArray(l.fields?.[parts?.id]) ? l.fields[parts.id] : [];
  const draft = l.drafts?.length ? `<span class="ldraft" title="Has a drafted I can statement to check">draft</span>` : '';
  let detail = '';
  if (density === 'semi') {
    detail = `${ican && text(ican) ? `<span class="ldetail lican"><em>Objective</em>${h.esc(text(ican))}</span>` : ''}${list.length ? `<span class="ldetail"><em>Procedures</em>${h.esc(list[0].text)}${list.length > 1 ? ` <small>+${list.length - 1} more</small>` : ''}</span>` : ''}`;
  } else if (density === 'full') {
    const more = (tpl?.fields ?? []).filter((f) => ['text', 'materials', 'agenda'].includes(f.kind) && f.id !== 'topic' && text(f));
    detail = `${ican && text(ican) ? `<span class="ldetail lican"><em>Objective</em>${h.esc(text(ican))}</span>` : ''}${list.length ? `<span class="ldetail"><em>Procedures</em></span><ul class="lparts">${list.map((p) => `<li><b>${h.esc(p.kind)}</b> ${h.esc(p.text)}</li>`).join('')}</ul>` : ''}${more.map((f) => `<span class="ldetail"><em>${h.esc(f.label)}</em> ${h.esc(text(f))}</span>`).join('')}`;
  }
  const code = l.fields?.topic && l.section?.code ? `<span class="lcode">${h.esc(l.section.code)}</span>` : '';
  const drag = l.status === 'taught' ? '' : ' draggable="true"';
  const badges = density === 'compact'
    ? `${draft ? '<span class="ldot" title="Has a drafted I can statement to check"></span>' : ''}${problems.length ? `<span class="lwarn" title="${h.esc(problems.map((p) => p.message).join(' '))}">${h.icon('warn', { size: 12 })}</span>` : ''}`
    : `${code}${draft}${l.status !== 'planned' ? `<span class="lstatus">${h.esc(l.status)}</span>` : ''}${l.resources.length || made ? `<span class="lres">${h.icon('library', { size: 13 })}${l.resources.length}</span>` : ''}${problems.length ? `<span class="lwarn" title="${h.esc(problems.map((p) => p.message).join(' '))}">${h.icon('warn', { size: 13 })}</span>` : ''}`;
  return `<button type="button" class="lcard press ${l.status} d-${density}" data-act="pl-open" data-id="${h.esc(l.id)}" data-course="${h.esc(courseOf(year, l.classId))}"${drag}>
    <b>${h.esc(lessonTitle(l, courses))}</b>${badges}${detail}
  </button>`;
}

function dayHead(h, d) {
  return `<time class="week-date" datetime="${d.date}" aria-label="${h.esc(d.label)}"><span>${WD[weekday(d.date) - 1]}</span><b>${Number(d.date.slice(8))}</b></time>${d.off ? `<span class="doff">${h.esc(d.off)}</span>` : d.short ? `<span class="dshort">${h.esc(d.short)}</span>` : ''}`;
}

/** "Scan a week": a file picker for a scan (PDF) or a photo. A label, so the browser opens it natively. */
export const scanButton = (h, text = 'Scan a week', cls = 'primary') => `<label class="btn ${cls} press scanbtn">${h.icon('pulse')}${h.esc(text)}<input type="file" class="pl-scanfile" accept="image/*,application/pdf" hidden></label>`;

/** The small window beside a clicked lesson: what it is, check it, move it, edit it, remove it. */
export function popHtml(h, { year, lesson: l, courses = [] }) {
  const cls = year.classes.find((c) => c.id === l.classId);
  const tpl = year.templates.find((t) => t.id === cls?.templateId) ?? year.templates[0];
  const ican = tpl.fields.find((f) => f.kind === 'ican');
  const parts = tpl.fields.find((f) => f.kind === 'parts');
  const text = (f) => String(l.fields?.[f.id] ?? '').trim();
  const draft = l.drafts?.includes('ican');
  const movable = l.date && l.status !== 'taught';
  const sec = l.section?.code ? `<span class="lcode">${h.esc(l.section.code)}</span> ` : '';
  const rows = [
    ican && text(ican) ? `<p class="pop-ican"><strong class="outline-label">Objective</strong>${draft ? '<span class="ldraft">draft</span> ' : ''}${h.esc(text(ican))}${draft ? ` <button type="button" class="btn press" data-act="pl-approve" data-id="${h.esc(l.id)}">${h.icon('check', { size: 14 })}Looks good</button>` : ''}</p>` : '',
    parts && Array.isArray(l.fields?.[parts.id]) && l.fields[parts.id].length ? `<div><strong class="outline-label">Procedures</strong><ul class="pop-parts">${l.fields[parts.id].map((p) => `<li><b>${h.esc(p.kind)}</b> ${h.esc(p.text)}</li>`).join('')}</ul></div>` : '',
    ...tpl.fields.filter((f) => ['text', 'materials', 'agenda'].includes(f.kind) && f.id !== 'topic' && text(f)).map((f) => `<p class="pop-line"><span class="muted">${h.esc(f.label)}</span> ${h.esc(text(f))}</p>`),
  ].join('');
  return `<div class="plpop" role="dialog" aria-label="Lesson" data-id="${h.esc(l.id)}" data-course="${h.esc(cls?.course ?? '')}">
    <div class="pop-head"><div><span class="muted">${h.esc(cls?.name ?? '')} · ${h.esc(l.date ? dayLabel(l.date) : 'Unscheduled')}</span><b>${sec}${h.esc(lessonTitle(l, courses))}</b></div>
      <button type="button" class="icon-btn press" data-act="pl-pop-close" aria-label="Close">${h.icon('x')}</button></div>
    ${rows || '<p class="muted">Nothing written yet.</p>'}
    ${movable ? `<div class="pop-move"><button type="button" class="btn press arrow" data-act="pl-bump" data-by="-1" title="Move this lesson one class day earlier"><span class="arr l">←</span> Pull back</button><button type="button" class="btn press arrow" data-act="pl-bump" data-by="1" title="Move this lesson one class day later">Bump <span class="arr r">→</span></button></div>
      <div class="pop-move small"><span class="muted">From here on</span><button type="button" class="btn press arrow" data-act="pl-bump-all" data-by="-1"><span class="arr l">←</span> Pull back</button><button type="button" class="btn press arrow" data-act="pl-bump-all" data-by="1">Bump <span class="arr r">→</span></button></div>` : ''}
    <div class="pop-foot"><button type="button" class="btn press" data-act="pl-copy" data-id="${h.esc(l.id)}">Copy lesson</button><button type="button" class="btn press" data-act="pl-edit" data-id="${h.esc(l.id)}">Edit</button><button type="button" class="btn danger press" data-act="pl-remove" data-id="${h.esc(l.id)}">Remove</button></div>
  </div>`;
}

/** What to do when a dragged lesson lands on a day that already has one. Opens where the mouse was let go. */
export function dropHtml(h, { year, drop, lessons, courses = [] }) {
  const l = lessons.find((x) => x.id === drop.id);
  const there = lessons.filter((x) => x.id !== drop.id && x.classId === drop.classId && x.date === drop.date);
  if (!l || !there.length) return '';
  const names = there.map((x) => lessonTitle(x, courses)).join(', ');
  const btn = (mode, text, tip) => `<button type="button" class="btn press" data-act="pl-drop" data-mode="${mode}" title="${h.esc(tip)}">${text}</button>`;
  return `<div class="pldrop" role="dialog" aria-label="Where this lesson goes" style="left:${Math.round(drop.x)}px;top:${Math.round(drop.y)}px">
    <p><b>${h.esc(lessonTitle(l, courses))}</b> on <b>${h.esc(dayLabel(drop.date))}</b>, where ${h.esc(names)} already ${there.length === 1 ? 'is' : 'are'}:</p>
    ${btn('replace', 'Replace it', 'The lesson there is removed (kept, so you can put it back)')}
    ${btn('forward', 'Bump it forward', 'It, and every later lesson in this class, move one class day later')}
    ${btn('back', 'Bump it back', 'It moves one class day earlier')}
    <button type="button" class="btn press" data-act="pl-drop-cancel">Cancel</button>
  </div>`;
}

/**
 * Import lessons from a stored year: pick the year, one of its classes, the lessons wanted, and the
 * class of this year they go into. Nothing is copied until "Import".
 */
export function importHtml(h, { year, years = [], imp = null, courses = [] }) {
  const yopts = years.map((y) => `<option value="${h.esc(y.id)}" ${imp?.yearId === y.id ? 'selected' : ''}>${h.esc(y.label)}${y.id === year.id ? ' (open now)' : ''}</option>`).join('');
  const stored = `<h3>Import lessons</h3><p class="muted">Every school year you've saved is kept, and its lessons can be reused. Pick a stored year, one of its classes, and the lessons you want; they're copied into a class of ${h.esc(year.label)}. The stored year isn't changed.</p>
    <form data-form="pl-imp-load" class="plform"><label>Stored year <select name="year">${yopts}</select></label><button type="submit" class="btn press">Show its classes</button></form>`;
  if (!imp?.year) return stored;
  const src = imp.year;
  const classBtns = src.classes.map((c) => `<button type="button" class="seg-btn" data-act="pl-imp-class" data-class="${h.esc(c.id)}" aria-pressed="${c.id === imp.classId}">${h.esc(c.name)} <span class="muted">${imp.lessons.filter((l) => l.classId === c.id).length}</span></button>`).join('');
  const classes = `<div class="segs" role="group" aria-label="Class in ${h.esc(src.label)}">${classBtns}</div>`;
  const cls = src.classes.find((c) => c.id === imp.classId);
  if (!cls) return `${stored}<h4>${h.esc(src.label)}: choose a class</h4>${classes}`;
  const ls = sequence(imp.lessons, cls.id).filter((l) => l.status !== 'skipped');
  const picked = new Set(imp.picked ?? []);
  const units = [...new Set(ls.map((l) => l.section?.unit).filter((u) => u != null))].sort((a, b) => a - b);
  const label = (l) => lessonTitle(l, courses);
  const shortcuts = `<div class="pimp-short"><button type="button" class="btn press" data-act="pl-imp-all">All</button><button type="button" class="btn press" data-act="pl-imp-none">None</button>${units.map((u) => `<button type="button" class="btn press" data-act="pl-imp-unit" data-unit="${u}">Unit ${u} <span class="muted">${ls.filter((l) => l.section?.unit === u).length}</span></button>`).join('')}</div>`;
  const list = ls.length ? `<ul class="plist pimp">${ls.map((l) => `<li><label class="chk"><input type="checkbox" name="ids" value="${h.esc(l.id)}" ${picked.has(l.id) ? 'checked' : ''}> ${l.section?.code ? `<span class="lcode">${h.esc(l.section.code)}</span>` : ''}<b>${h.esc(label(l))}</b> <span class="muted">${h.esc(l.date ? dayLabel(l.date) : 'Unscheduled')}</span></label></li>`).join('')}</ul>` : '<p class="muted">That class has no lessons.</p>';
  const targets = year.classes.map((c) => `<option value="${h.esc(c.id)}" ${c.id === imp.targetClassId ? 'selected' : ''}>${h.esc(c.name)}</option>`).join('');
  return `${stored}<h4>${h.esc(src.label)}</h4>${classes}
    <form data-form="pl-imp-go" class="pimpform">
      ${shortcuts}${list}
      <div class="plform"><label>Into <select name="target">${targets}</select></label>
        <label>Starting <input type="date" name="from" value="${h.esc(imp.from ?? '')}" min="${year.start}" max="${year.end}"></label>
        <button type="submit" class="btn primary press" data-imp-count ${year.classes.length ? '' : 'disabled'}>Import ${picked.size} lesson${picked.size === 1 ? '' : 's'}</button></div>
      <p class="muted">${year.classes.length ? 'They are laid onto the class\'s meeting days in unit and section order, skipping days off, starting after what is already planned unless you pick a date.' : `Add a class to ${h.esc(year.label)} first (on the Classes tab).`}</p>
    </form>`;
}

/** The removed lessons, kept so they can come back. */
function removedHtml(h, { year, removed = [], courses = [] }) {
  if (!removed.length) return '';
  return `<details class="plremoved"><summary>Removed lessons (${removed.length})</summary><p class="muted">Removed from the plan but kept, so you can put them back.</p><ul class="plist">${removed.map((l) => `<li><span><b>${h.esc(lessonTitle(l, courses))}</b> <span class="muted">${h.esc(year.classes.find((c) => c.id === l.classId)?.name ?? '')} · ${h.esc(l.date ? dayLabel(l.date) : 'Unscheduled')}</span></span><button type="button" class="btn press" data-act="pl-restore" data-id="${h.esc(l.id)}">Put back</button></li>`).join('')}</ul></details>`;
}

/** The toolbar: views, back and forward, and the year. */
/** Lessons on the plan in the day, the week (Monday to Sunday) and the month around `date`. Real counts. */
export function viewCounts(lessons = [], date) {
  if (!date) return { day: 0, week: 0, month: 0 };
  const d = new Date(`${date}T00:00:00Z`), mon = new Date(d); mon.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  const sun = new Date(mon); sun.setUTCDate(mon.getUTCDate() + 6);
  const iso = (x) => x.toISOString().slice(0, 10), a = iso(mon), b = iso(sun);
  const on = lessons.filter((l) => l.date && !l.removed);
  return { day: on.filter((l) => l.date === date).length, week: on.filter((l) => l.date >= a && l.date <= b).length, month: on.filter((l) => l.date.slice(0, 7) === date.slice(0, 7)).length };
}
const VIEW_LABEL = { day: 'Daily', week: 'Weekly', month: 'Monthly' };

function toolbar(h, view, model, year, density = null, around = null) {
  const n = viewCounts(around?.lessons, around?.date);
  /* From Uiverse.io by uiverse-astronaut: the segmented control (laboratory-graphite.css .seg-pill). Each chip is
     the number of lessons planned in that day, week or month. */
  const views = VIEWS.map((v) => `<button type="button" class="seg-pill__tab${v === view ? ' is-active' : ''}" data-act="pl-view" data-view="${v}" aria-pressed="${v === view}" aria-label="${VIEW_LABEL[v]}, ${n[v]} lesson${n[v] === 1 ? '' : 's'}">${VIEW_LABEL[v]}<span class="seg-pill__chip" aria-hidden="true">${n[v]}</span></button>`).join('');
  return `<div class="pltools calendar-tools">
    <div class="calendar-period"><span class="calendar-year">${h.esc(year.label)}</span><h2 class="pltitle">${h.esc(model.title)}</h2></div>
    <div class="plnav">
      <button type="button" class="icon-btn press" data-act="pl-go" data-date="${h.esc(model.prev ?? '')}" ${model.prev ? '' : 'disabled'} aria-label="Back"><span class="flip">${h.icon('caret')}</span></button>
      <button type="button" class="icon-btn press" data-act="pl-go" data-date="${h.esc(model.next ?? '')}" ${model.next ? '' : 'disabled'} aria-label="Forward">${h.icon('caret')}</button>
      <button type="button" class="btn press" data-act="pl-today">Today</button>
    </div>
    <div class="calendar-actions"><div class="seg-pill" role="group" aria-label="View">${views}</div>
    ${density ? `<div class="segs" role="group" aria-label="How much of each lesson to show">${DENSITIES.map(([d, t]) => `<button type="button" class="seg-btn" data-act="pl-density" data-density="${d}" aria-pressed="${d === density}">${t}</button>`).join('')}</div>` : ''}
    ${scanButton(h)}
    <button type="button" class="btn press" data-act="pl-talk-open">${h.icon('pulse')}Talk to plan</button>
    <button type="button" class="btn press" data-act="pl-out-open">${h.icon('download')}Print or send</button>
    </div>
  </div>`;
}

function pasteButton(h, year, clipboard, cls, date) {
  if (!clipboard || year.classes.find((c) => c.id === clipboard.classId)?.course !== cls.course) return '';
  return `<button type="button" class="btn press plpaste" data-act="pl-paste" data-class="${h.esc(cls.id)}" data-date="${date}">Paste lesson</button>`;
}

export function weekHtml(h, { year, lessons, date, courses, resources, clipboard, density = 'semi' }) {
  const m = weekModel(year, lessons, date);
  const head = m.days.map((d) => `<th scope="col" class="${d.off ? 'brk' : d.outside ? 'off' : ''}">${density === 'dynamic' ? `<button type="button" class="dynamic-date" data-act="pl-day" data-date="${d.date}" data-preview-day="${d.date}" aria-label="Open ${h.esc(d.label)}">${dayHead(h, d)}</button>` : dayHead(h, d)}</th>`).join('');
  const rows = m.rows.map((r) => `<tr data-course="${h.esc(r.cls.course)}"><th scope="row"><span class="cdot"></span>${h.esc(r.cls.name)}</th>${r.cells.map((c) => {
    if (!c.meets) return `<td class="nomeet${m.days.find((d) => d.date === c.date)?.off ? ' brk' : ''}"></td>`;
    const add = `<button type="button" class="ladd press" data-act="pl-add" data-class="${h.esc(r.cls.id)}" data-date="${c.date}" aria-label="Add a lesson for ${h.esc(r.cls.name)} on ${h.esc(dayLabel(c.date))}">+ Add lesson</button>`;
    return `<td class="drop" data-class="${h.esc(r.cls.id)}" data-date="${c.date}">${c.lessons.map((l) => lessonChip(h, year, l, courses, resources, density)).join('')}${add}${pasteButton(h, year, clipboard, r.cls, c.date)}</td>`;
  }).join('')}</tr>`).join('');
  const later = year.classes.map((cls) => ({ cls, ls: unscheduled(lessons, cls.id) })).filter((x) => x.ls.length);
  const drafts = m.rows.flatMap((r) => r.cells.flatMap((c) => c.lessons ?? [])).filter((l) => l.drafts?.length);
  const previews = density === 'dynamic' ? m.days.map((d) => {
    const classes = m.rows.filter((r) => r.cells.some((c) => c.date === d.date && (c.meets || c.lessons.length)));
    return `<aside popover="manual" role="tooltip" id="day-preview-${d.date}" class="dynamic-preview"><h3>${h.esc(d.label)}</h3>
      ${classes.map((r) => {
        const cell = r.cells.find((c) => c.date === d.date);
        return `<section data-course="${h.esc(r.cls.course)}"><h4>${h.esc(r.cls.name)}</h4>${cell.lessons.map((l) => dayLesson(h, year, l, courses, resources, true)).join('') || '<p>No lesson planned.</p>'}</section>`;
      }).join('') || `<p>${h.esc(d.off || 'No classes scheduled.')}</p>`}</aside>`;
  }).join('') : '';
  const banner = drafts.length ? `<div class="notice" role="status">${h.icon('pulse')}<span>${drafts.length} I can statement${drafts.length === 1 ? ' is a draft' : 's are drafts'} this week. Click a lesson to read and check it, or <button type="button" class="btn press" data-act="pl-approve-week" data-ids="${h.esc(drafts.map((l) => l.id).join(','))}">Mark this week checked</button></span></div>` : '';
  return `${toolbar(h, 'week', m, year, density, { lessons, date })}${banner}
    <div class="weekwrap"><table class="week"><thead><tr><th scope="col">Class</th>${head}</tr></thead><tbody>${rows}</tbody></table></div>${previews}
    ${later.length ? `<h3 class="sub">Unscheduled</h3><p class="muted">Pushed past the last day, or waiting for a date. Drag one onto a day to schedule it.</p>${later.map((x) => `<div class="unsched" data-course="${h.esc(x.cls.course)}"><b>${h.esc(x.cls.name)}</b>${x.ls.map((l) => lessonChip(h, year, l, courses, resources, 'semi')).join('')}</div>`).join('')}` : ''}`;
}

export function dayHtml(h, { year, lessons, date, courses, resources, clipboard }) {
  const m = dayModel(year, lessons, date);
  const body = m.day.off ? `<div class="card"><p style="margin:0"><strong>${h.esc(m.day.off)}.</strong> No classes.</p></div>`
    : m.rows.filter((r) => r.meets).map((r) => `<section class="card dayclass" data-course="${h.esc(r.cls.course)}"><h3><span class="cdot"></span>${h.esc(r.cls.name)}</h3>
      ${r.lessons.length ? r.lessons.map((l) => dayLesson(h, year, l, courses, resources)).join('') : '<p class="muted">Nothing planned yet.</p>'}
      <button type="button" class="btn press" data-act="pl-add" data-class="${h.esc(r.cls.id)}" data-date="${m.day.date}">Add a lesson</button> ${pasteButton(h, year, clipboard, r.cls, m.day.date)}</section>`).join('') || '<p class="muted">No class meets on this day.</p>';
  return `${toolbar(h, 'day', m, year, null, { lessons, date })}${m.day.short ? `<p class="dshort">${h.esc(m.day.short)}</p>` : ''}<div class="dayview">${body}</div>`;
}

function dayLesson(h, year, l, courses, resources, preview = false) {
  const cls = year.classes.find((c) => c.id === l.classId);
  const tpl = year.templates.find((t) => t.id === cls?.templateId) ?? year.templates[0];
  const lines = tpl.fields.filter((f) => ['text', 'agenda', 'ican', 'parts', 'materials'].includes(f.kind) && f.id !== 'topic')
    .map((f) => [f.label + (f.kind === 'ican' && l.drafts?.includes('ican') ? ' (draft)' : ''), f.kind === 'parts' ? partsToText(l.fields?.[f.id]) : String(l.fields?.[f.id] ?? '').trim()]).filter(([, v]) => v);
  return `<div class="dlesson">${preview ? `<strong>${h.esc(l.fields?.topic || lessonTitle(l, courses))}</strong>` : lessonChip(h, year, l, courses, resources, 'compact')}${lines.length ? `<dl>${lines.map(([k, v]) => `<dt>${h.esc(k)}</dt><dd>${h.esc(v)}</dd>`).join('')}</dl>` : ''}</div>`;
}

export function monthHtml(h, { year, lessons, date, courses }) {
  const m = monthModel(year, lessons, date);
  const head = shownWeekdays(year).map((wd) => `<th scope="col">${WD[wd - 1]}</th>`).join('');
  const rows = m.weeks.map((w) => `<tr>${w.map((d) => `<td class="${d.inMonth ? '' : 'out'} ${d.off ? 'brk' : d.outside ? 'off' : ''}"><button type="button" class="mday press" data-act="pl-day" data-date="${d.date}"><span class="mnum">${Number(d.date.slice(8, 10))}</span>${d.off && d.inMonth ? `<span class="doff">${h.esc(d.off)}</span>` : ''}${d.classes.map((x) => `<span class="mcls" data-course="${h.esc(x.cls.course)}" title="${h.esc(`${x.cls.name}: ${x.lessons.map((l) => lessonTitle(l, courses)).join(', ')}`)}"><strong>${h.esc(x.cls.name)}</strong>${x.lessons.map((l) => `<span>${h.esc(lessonTitle(l, courses))}</span>`).join('')}</span>`).join('')}</button></td>`).join('')}</tr>`).join('');
  return `${toolbar(h, 'month', m, year, null, { lessons, date })}<div class="weekwrap"><table class="month"><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></div>`;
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
export function yearEditHtml(h, { year, years = [], courses, error = null, stab = 'classes', imp = null, extraTabs = [] }) {
  const yopts = (years.length ? years : [year]).map((y) => `<option value="${h.esc(y.id)}" ${y.id === year.id ? 'selected' : ''}>${h.esc(y.label)}</option>`).join('');
  const yearsHtml = `<h3>School years</h3>
    <form data-form="pl-open-year" class="plform"><label>Year <select name="year">${yopts}</select></label><button type="submit" class="btn press">Open</button></form>
    <form data-form="pl-next" class="plform">
      <p class="muted" style="flex-basis:100%;margin:0">Start next year from ${h.esc(year.label)}: the same classes and template, and a copy of every lesson laid onto next year's school days in unit and section order. ${h.esc(year.label)} stays exactly as it is.</p>
      <label>First day <input type="date" name="start" required></label>
      <label>Last day <input type="date" name="end" required></label>
      <button type="submit" class="btn press">Start next year from this one</button>
    </form>`;
  const opts = courses.map((c) => `<option value="${h.esc(c.slug)}">${h.esc(c.name)}</option>`).join('');
  const wd = shownWeekdays(year).map((d) => `<label class="chk"><input type="checkbox" name="meets" value="${d}" checked>${WD[d - 1]}</label>`).join('');
  const classesHtml = `<h3>Classes</h3>
    ${year.classes.length ? `<ul class="plist">${year.classes.map((c) => `<li data-course="${h.esc(c.course)}"><i class="cdot"></i><b>${h.esc(c.name)}</b> <span class="muted">${h.esc(c.meets.map((d) => WD[d - 1]).join(' '))}</span>
        <details class="cledit"><summary class="btn press">Edit</summary>
          <form data-form="pl-class-edit" data-class="${h.esc(c.id)}" class="plform">
            <label>Name <input name="name" value="${h.esc(c.name)}" required></label>
            <label>Course <select name="course">${courses.map((x) => `<option value="${h.esc(x.slug)}" ${x.slug === c.course ? 'selected' : ''}>${h.esc(x.name)}</option>`).join('')}</select></label>
            <fieldset class="checks"><legend>Meets</legend>${shownWeekdays(year).map((d) => `<label class="chk"><input type="checkbox" name="meets" value="${d}" ${c.meets.includes(d) ? 'checked' : ''}>${WD[d - 1]}</label>`).join('')}</fieldset>
            <button type="submit" class="btn primary press">Save class</button>
          </form></details></li>`).join('')}</ul>` : '<p class="muted">No classes yet. Add one for each period you teach.</p>'}
    <form data-form="pl-class" class="plform">
      <label>Name <input name="name" placeholder="Chemistry – Period 2" required></label>
      <label>Course <select name="course">${opts}</select></label>
      <fieldset class="checks"><legend>Meets</legend>${wd}</fieldset>
      <button type="submit" class="btn press">Add class</button>
    </form>
    <h3>Days off</h3>
    ${year.daysOff.length ? `<ul class="plist">${year.daysOff.map((d) => `<li class="offrow"><span><b>${h.esc(d.label)}</b> <span class="muted">${h.esc(d.from === d.to ? dayLabel(d.from) : `${dayLabel(d.from)} to ${dayLabel(d.to)}`)}</span></span>
        <details class="cledit"><summary class="btn press">Edit</summary>
          <form data-form="pl-off-edit" data-key="${h.esc(d.from)}" class="plform">
            <label>What <input name="label" value="${h.esc(d.label)}" required></label>
            <label>From <input type="date" name="from" value="${h.esc(d.from)}" required></label>
            <label>To <input type="date" name="to" value="${h.esc(d.to)}" required></label>
            <button type="submit" class="btn primary press">Save</button>
            <button type="button" class="btn danger press" data-act="pl-off-remove" data-key="${h.esc(d.from)}">Remove</button>
          </form></details></li>`).join('')}</ul>` : '<p class="muted">No days off yet. Tick common ones on the "Common days off" tab, or add your own below.</p>'}
    <form data-form="pl-off" class="plform">
      <label>From <input type="date" name="from" min="${year.start}" max="${year.end}" required></label>
      <label>To <input type="date" name="to" min="${year.start}" max="${year.end}"></label>
      <label>What <input name="label" placeholder="Thanksgiving break"></label>
      <label class="chk"><input type="checkbox" name="cancel"> Cancelled day (lessons move forward)</label>
      <button type="submit" class="btn press">Add</button>
    </form>`;
  const commonHtml = () => {
    const list = commonDaysOff(year);
    const span = (c) => (c.from === c.to ? dayLabel(c.from) : `${dayLabel(c.from)} to ${dayLabel(c.to)}`);
    return `<h3>Common days off</h3><p class="muted">Typical days off for ${h.esc(year.label)}, worked out from its dates. Districts differ, so tick what applies; each can be edited after it's added.</p>
      <form data-form="pl-common" class="plcommon">
        <ul class="plist">${list.map((c) => `<li><label class="chk ${c.added ? 'off' : ''}"><input type="checkbox" name="ids" value="${h.esc(c.id)}" ${c.added ? 'disabled' : ''}> <b>${h.esc(c.label)}</b> <span class="muted">${h.esc(span(c))}${c.added ? ' · already on the calendar' : ''}</span></label>${c.note ? `<p class="muted cnote">${h.esc(c.note)}</p>` : ''}</li>`).join('') || '<li class="muted">Nothing common falls inside this year.</li>'}</ul>
        <label class="chk"><input type="checkbox" name="move"> Move the plan forward past these days (like a snow day)</label>
        <p class="muted cnote">Left unticked, lessons already planned on those days stay where they are and are flagged.</p>
        <button type="submit" class="btn primary press">Add the ticked days off</button>
      </form>`;
  };
  // D4's tabs (the lesson template, days off from a calendar file) are built by plannerextras.mjs and
  // handed in as extraTabs: [{key, label, html}].
  const tabs = [['classes', 'Classes and days off'], ['common', 'Common days off'], ...extraTabs.map((t) => [t.key, t.label]), ['import', 'Import lessons'], ['years', 'School years']];
  const tab = tabs.some(([k]) => k === stab) ? stab : 'classes';
  const extra = extraTabs.find((t) => t.key === tab);
  const tabBar = `<div class="navtabs" role="tablist" aria-label="Calendar settings">${tabs.map(([k, t]) => `<button type="button" role="tab" class="navlink" data-act="pl-stab" data-stab="${k}" aria-selected="${k === tab}" aria-pressed="${k === tab}">${t}</button>`).join('')}</div>`;
  return `<div class="card plyear">${tabBar}${extra ? extra.html : tab === 'common' ? commonHtml() : tab === 'import' ? importHtml(h, { year, years, imp, courses }) : tab === 'years' ? yearsHtml : classesHtml}${error ? `<p class="err" role="alert">${h.esc(error)}</p>` : ''}</div>`;
}

/* ---------- scan a week ---------- */

const DAYS5 = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];
const COURSE_NAME = { chemistry: 'Chemistry', physics: 'Physics', geology: 'Geology' };

/** The scan panel: reading, a problem, or the week to review before anything is saved. */
export function scanHtml(h, { scan, year, courses }) {
  if (!scan) return '';
  const close = `<button type="button" class="icon-btn press" data-act="pl-scan-close" aria-label="Close">${h.icon('x')}</button>`;
  if (scan.stage === 'reading') return `<div class="card plscan" role="status"><div class="phead"><h2>Reading your week…</h2>${close}</div><p class="loading">${h.esc(scan.message ?? 'Claude is reading the handwriting. This takes about a minute.')}</p></div>`;
  if (scan.stage === 'error') return `<div class="card plscan" role="alert"><div class="phead"><h2>The scan couldn't be read</h2>${close}</div><p>${h.esc(scan.message)}</p>${scanButton(h, 'Try another scan', '')}</div>`;
  const p = scan.proposal;
  const used = [...new Set(p.cells.map((c) => c.course))];
  const classSel = used.map((course) => {
    // Every class is offered, so a class saved with the wrong course can still be chosen.
    const opts = year.classes.map((c) => `<option value="${h.esc(c.id)}" ${scan.classFor?.[course] === c.id ? 'selected' : ''}>${h.esc(c.name)}</option>`).join('');
    return `<label data-course="${course}"><i class="cdot"></i>${COURSE_NAME[course]} goes to <select name="class:${course}">${opts}<option value="" ${scan.classFor?.[course] ? '' : 'selected'}>Don't add</option></select>${year.classes.length ? '' : ' <span class="muted">(add a class for it under Classes and calendar)</span>'}</label>`;
  }).join('');
  const secOpts = (course, sel) => {
    const units = (courses.find((c) => c.slug === course)?.units ?? []).filter((u) => u.sections.length);
    const cur = sel ? `${sel.unit}|${sel.code ?? ''}` : '';
    return `<option value="">No unit chosen</option>${units.map((u) => `<optgroup label="Unit ${u.number}: ${h.esc(u.title)}"><option value="${u.number}|" ${cur === `${u.number}|` ? 'selected' : ''}>Whole unit ${u.number}</option>${u.sections.map((x) => `<option value="${u.number}|${h.esc(x.code)}" ${cur === `${u.number}|${x.code}` ? 'selected' : ''}>${h.esc(x.code)} ${h.esc(x.title)}</option>`).join('')}</optgroup>`).join('')}`;
  };
  const card = (c) => `<div class="scell ${c.unsure.length ? 'unsure' : ''}" data-course="${c.course}">
      <label class="chk skeep"><input type="checkbox" name="keep" value="${h.esc(c.key)}" ${scan.keep?.includes(c.key) ?? true ? 'checked' : ''}><b>${DAYS5[c.day - 1]}</b></label>
      ${c.unsure.length ? `<p class="sunsure">${h.icon('warn', { size: 13 })}Check: ${h.esc(c.unsure.join('; '))}</p>` : ''}
      <p class="swritten muted" title="As written">${h.esc(c.written)}</p>
      <label>Lesson topic<input name="topic:${h.esc(c.key)}" value="${h.esc(c.topic)}"></label>
      <label>Unit and section<select name="sec:${h.esc(c.key)}">${secOpts(c.course, c.section)}</select></label>
      <label>I can <span class="ldraft">draft</span><textarea name="ican:${h.esc(c.key)}" rows="2">${h.esc(c.ican)}</textarea></label>
      <label>The lesson<textarea name="parts:${h.esc(c.key)}" rows="3">${h.esc(partsToText(c.parts))}</textarea></label>
      <label>Assessment<input name="assess:${h.esc(c.key)}" value="${h.esc(c.assessment)}"></label>
      <label>Prep &amp; reminders<input name="prep:${h.esc(c.key)}" value="${h.esc(c.prep)}"></label>
    </div>`;
  const groups = used.map((course) => `<h3 class="sub" data-course="${course}"><i class="cdot"></i>${COURSE_NAME[course]}</h3><div class="scangrid">${p.cells.filter((c) => c.course === course).map(card).join('')}</div>`).join('');
  return `<div class="card plscan"><div class="phead"><h2>Your scanned week</h2>${close}</div>
    <p class="lede">Check it, fix anything, untick a day to leave it out. Nothing is saved until you add the lessons. Days marked yellow have words Claude wasn't sure of.</p>
    ${p.notes.length ? `<div class="notice">${h.icon('warn')}<span>${p.notes.map((n) => h.esc(n)).join(' ')}</span></div>` : ''}
    <form data-form="pl-scan-save" class="pscan">
      <div class="prow"><label>Week of <input type="date" name="weekOf" value="${h.esc(p.weekOf ?? '')}" required></label>${classSel}</div>
      ${groups}
      ${scan.error ? `<p class="err" role="alert">${h.esc(scan.error)}</p>` : ''}
      <div class="pactions"><button type="submit" class="btn primary press">Add these lessons</button><button type="button" class="btn press" data-act="pl-scan-close">Cancel</button></div>
    </form></div>`;
}

/** Read the review form back: the edited proposal, the classes chosen and the days kept. */
export function readScanForm(form, proposal) {
  const classFor = {};
  for (const [k, v] of form) if (k.startsWith('class:')) classFor[k.slice(6)] = String(v);
  const keep = new Set(form.getAll('keep').map(String));
  const cells = proposal.cells.map((c) => {
    const get = (n, d) => (form.has(`${n}:${c.key}`) ? String(form.get(`${n}:${c.key}`)) : d);
    const sec = get('sec', c.section ? `${c.section.unit}|${c.section.code ?? ''}` : '');
    const [u, code] = sec.split('|');
    return { ...c, topic: get('topic', c.topic).trim(), ican: get('ican', c.ican).trim(), assessment: get('assess', c.assessment).trim(), prep: get('prep', c.prep).trim(),
      parts: form.has(`parts:${c.key}`) ? partsFromText(form.get(`parts:${c.key}`)) : c.parts,
      section: u ? { course: c.course, unit: Number(u), code: code || null } : null };
  });
  return { weekOf: String(form.get('weekOf') ?? '') || proposal.weekOf, classFor, keep, proposal: { ...proposal, cells } };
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
        ${needsMaking(resources, lesson.section) ? `<p class="pmake"><span class="muted">Nothing is filed for ${h.esc(lesson.section.code)} yet.</span> <button type="button" class="btn press" data-act="pl-make">${h.icon('pulse')}Make it</button></p>` : ''}</div>`;
    }
    if (f.kind === 'ican') {
      const draft = lesson.drafts?.includes('ican');
      return `<div class="pfield ican"><label for="${id}">${h.esc(f.label)} ${draft ? '<span class="ldraft">draft</span>' : ''}</label>
        <textarea id="${id}" name="f:${f.id}" rows="2" placeholder="I can …">${h.esc(lesson.fields?.[f.id] ?? '')}</textarea>
        <div class="prow">${draft ? `<label class="chk"><input type="checkbox" name="ican-ok"> I've checked this I can statement</label>` : ''}
        <button type="button" class="btn press" data-act="pl-ican">${h.icon('pulse')}${lesson.fields?.[f.id] ? 'Draft a new one' : 'Draft one'}</button></div>
        ${draft ? '<p class="muted">Claude drafted this. It stays marked as a draft until you check it.</p>' : ''}</div>`;
    }
    if (f.kind === 'parts') {
      return `<div class="pfield"><label for="${id}">${h.esc(f.label)}</label><textarea id="${id}" name="f:${f.id}" data-kind="parts" rows="4" placeholder="Notes: Naming acids&#10;Activity: Naming acids worksheet&#10;Lab: …">${h.esc(partsToText(lesson.fields?.[f.id]))}</textarea>
        <p class="muted">One part per line, starting with its kind: ${h.esc(PART_KINDS.join(', '))}.</p></div>`;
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
        <button type="button" class="btn danger press" data-act="pl-remove" data-id="${h.esc(lesson.id)}">Remove lesson</button>
        ${lesson.date && lesson.status !== 'taught' ? `<button type="button" class="btn press" data-act="pl-bump" data-by="1">Bump this lesson a day</button>
        <button type="button" class="btn press" data-act="pl-bump-all" data-by="1">Bump everything from here</button>
        <button type="button" class="btn press" data-act="pl-bump-all" data-by="-1">Pull everything back a day</button>` : ''}
      </div>
    </form></div>`;
}

/** Read the editor form back into a lesson change (section, fields, status). */
export function readEditor(form, { lesson, year }) {
  const cls = year.classes.find((c) => c.id === lesson.classId);
  const tpl = year.templates.find((t) => t.id === cls?.templateId) ?? year.templates[0];
  const kinds = Object.fromEntries((tpl?.fields ?? []).map((f) => [f.id, f.kind]));
  const fields = { ...lesson.fields };
  for (const [k, v] of form) if (k.startsWith('f:')) fields[k.slice(2)] = kinds[k.slice(2)] === 'parts' ? partsFromText(v) : String(v);
  // A drafted I can statement stays a draft until Matt ticks that he checked it, or clears it.
  let drafts = [...(lesson.drafts ?? [])];
  if (drafts.includes('ican') && (form.get('ican-ok') === 'on' || !String(fields.ican ?? '').trim())) drafts = drafts.filter((d) => d !== 'ican');
  const unit = form.get('unit') ? Number(form.get('unit')) : null;
  const code = form.get('section') || null;
  const section = unit != null ? { course: cls.course, unit, code } : null;
  const status = form.get('status') || lesson.status;
  return { fields, section, status, drafts };
}

/** The whole Planner tab. */
export function plannerHtml(h, ctx) {
  const { year, view = 'week', notice = null } = ctx;
  if (ctx.unavailable) {
    return `<div class="planner"><h1 class="page-title">Planner</h1><div class="notice">${h.icon('info')}<span>${h.esc(ctx.unavailable)}</span></div></div>`;
  }
  if (!year) return `<div class="planner"><h1 class="page-title">Planner</h1>${yearSetupHtml(h, ctx)}</div>`;
  const body = view === 'day' ? dayHtml(h, ctx) : view === 'month' ? monthHtml(h, ctx) : weekHtml(h, ctx);
  const popLesson = ctx.pop && !ctx.editing ? ctx.lessons.find((l) => l.id === ctx.pop) : null;
  const pop = popLesson ? popHtml(h, { year, lesson: popLesson, courses: ctx.courses }) : '';
  const dupes = ctx.duplicates ?? 0;
  const dupeBanner = dupes ? `<div class="notice" role="status">${h.icon('warn')}<span>${dupes} lesson${dupes === 1 ? ' looks' : 's look'} like exact copies of another (a double click on save, probably). <button type="button" class="btn press" data-act="pl-dedupe">Remove the extra copies</button> The first of each stays.</span></div>` : '';
  const undo = ctx.undo ? ` <button type="button" class="btn press" data-act="pl-undo">Undo</button>` : '';
  const R = ctx.renumber;
  const cname = (slug) => (ctx.courses ?? []).find((c) => c.slug === slug)?.name ?? slug;
  const renumberBanner = R ? `<div class="notice" role="status" data-renumber>${h.icon('info')}<span><strong>WorkWork renumbered ${R.moves.length ? 'units' : 'sections'}.</strong> ${[...R.moves.map((m) => `${cname(m.course)}: ${m.title} moved from Unit ${m.from} to Unit ${m.to}.`), ...(R.sections ?? []).map((m) => `${cname(m.course)}: ${m.title} moved from ${m.from} to ${m.to}.`)].map((t) => h.esc(t)).join(' ')} ${R.changed.length} lesson${R.changed.length === 1 ? '' : 's'} still point${R.changed.length === 1 ? 's' : ''} at the old number${R.stuck.length ? ` (${R.stuck.length} more ha${R.stuck.length === 1 ? 's a section' : 've sections'} with no place in the new unit and will stay as they are)` : ''}. <button type="button" class="btn primary press" data-act="pl-renumber">Move them to the new numbers</button> <button type="button" class="btn press" data-act="pl-renumber-keep">Leave them</button></span></div>` : '';
  const editor = ctx.editing ? editorHtml(h, { ...ctx, lesson: ctx.editing, conflict: ctx.conflict, error: ctx.editError }) : '';
  return `<div class="planner"><h1 class="page-title">Planner</h1>
    ${notice ? `<div class="notice" role="status">${h.icon('info')}<span>${h.esc(notice)}${undo}</span></div>` : ''}
    ${renumberBanner}${dupeBanner}
    ${scanHtml(h, ctx)}${ctx.panels ?? ''}
    ${year.classes.length ? body : '<p class="lede">Add a class for each course you teach (below), then scan a week or add lessons by hand.</p>'}
    ${editor}${pop}${ctx.drop ? dropHtml(h, { year, drop: ctx.drop, lessons: ctx.lessons, courses: ctx.courses }) : ''}
    ${removedHtml(h, { year, removed: ctx.removed ?? [], courses: ctx.courses })}
    <details class="plsettings" ${year.classes.length && !ctx.settingsOpen ? '' : 'open'}><summary>Classes and calendar</summary>${yearEditHtml(h, { ...ctx, error: ctx.yearError, stab: ctx.stab, imp: ctx.imp, extraTabs: ctx.extraTabs ?? [] })}</details></div>`;
}

export const _test = { dayInfo, toMs };
