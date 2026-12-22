/* The Planner's D3 and D4 panels (plan §10): Talk to plan, Print or send (PDF, calendar file, Google
 * Calendar), days off from a calendar file, and editing the lesson template. Pure HTML builders like
 * plannerview.mjs: they take `esc` and `icon` from the page and are tested in Node. */
import { FIELD_KINDS, partsToText } from './planner.mjs';
import { dayLabel } from './plannerview.mjs';
import { TALK_FIELDS } from './plantalk.mjs';
import { SCOPES } from './planpdf.mjs';
import { APP } from '../core/name.mjs';

const COURSE_NAME = { chemistry: 'Chemistry', physics: 'Physics', geology: 'Geology' };

/* The buttons that open the panels are in plannerview.mjs's toolbar: pl-talk-open and pl-out-open. */

const EXAMPLE = 'Monday chemistry period 2, finish 6.3, then the naming acids worksheet, exit ticket on acid names, homework the 6.3 practice set. Tuesday physics, friction lab with the Vernier tracks, print the lab sheet.';

function secOptions(h, courses, course, sel) {
  const units = (courses.find((c) => c.slug === course)?.units ?? []).filter((u) => u.sections.length);
  const cur = sel ? `${sel.unit}|${sel.code ?? ''}` : '';
  return `<option value="">No unit chosen</option>${units.map((u) => `<optgroup label="Unit ${u.number}: ${h.esc(u.title)}"><option value="${u.number}|" ${cur === `${u.number}|` ? 'selected' : ''}>Whole unit ${u.number}</option>${u.sections.map((x) => `<option value="${u.number}|${h.esc(x.code)}" ${cur === `${u.number}|${x.code}` ? 'selected' : ''}>${h.esc(x.code)} ${h.esc(x.title)}</option>`).join('')}</optgroup>`).join('')}`;
}

/**
 * Talk to plan. Stages: input (say or type it), writing (Claude is writing it up), review (the
 * transcript beside the cards; nothing saved yet), error.
 * @param talk {stage, transcript, cells, keep, notes, error, message}
 * @param dictation whether the window has a microphone button (the `dictation` capability)
 */
export function talkHtml(h, { talk, year, courses = [], dictation = false, listening = false }) {
  if (!talk) return '';
  const close = `<button type="button" class="icon-btn press" data-act="pl-talk-close" aria-label="Close">${h.icon('x')}</button>`;
  const mic = dictation
    ? `<button type="button" class="btn press pl-mic ${listening ? 'on' : ''}" data-act="pl-talk-mic" aria-pressed="${listening}">${h.icon('pulse')}${listening ? 'Stop' : 'Start talking'}</button>`
    : '';
  const hint = dictation
    ? '<p class="muted">Press Start talking and say it, or type. You can also click in the box and press the Windows key + H to use Windows voice typing.</p>'
    : '<p class="muted">To talk instead of typing, click in the box and press the Windows key + H (Windows voice typing). It works in the installed app and in any browser on Windows.</p>';
  const box = (rows = 6) => `<label for="pl-talk-text" class="plabel">What you'd say</label>
    <textarea id="pl-talk-text" name="transcript" rows="${rows}" placeholder="${h.esc(EXAMPLE)}">${h.esc(talk.transcript ?? '')}</textarea>
    <p class="ptalk-live muted" aria-live="polite"></p>`;
  if (talk.stage === 'writing') return `<div class="card pltalk" role="status"><div class="phead"><h2>Writing it up…</h2>${close}</div><p class="loading">${h.esc(talk.message ?? 'Claude is writing your lesson plans. This takes a few seconds.')}</p></div>`;
  if (talk.stage !== 'review') {
    return `<div class="card pltalk"><div class="phead"><h2>Talk to plan</h2>${close}</div>
      <p class="lede">Describe the lesson the way you'd say it: the day, the class, what you'll do. One go can cover several days and classes. Claude writes it up as lesson cards for you to check; nothing is saved until you add them.</p>
      ${talk.stage === 'error' ? `<div class="notice" role="alert">${h.icon('warn')}<span>${h.esc(talk.error)}</span></div>` : ''}
      <form data-form="pl-talk-go" class="ptalk">${box()}
        <div class="pactions">${mic}<button type="submit" class="btn primary press">Write it up</button></div>${hint}</form></div>`;
  }
  const keep = new Set(talk.keep ?? talk.cells.map((c) => c.key));
  const classOpts = (sel) => `<option value="" ${sel ? '' : 'selected'}>Pick a class</option>${year.classes.map((c) => `<option value="${h.esc(c.id)}" ${c.id === sel ? 'selected' : ''}>${h.esc(c.name)}</option>`).join('')}`;
  const card = (c) => {
    const un = new Set(c.unclear ?? []);
    const tag = (id) => (un.has(id) ? ' <span class="tblank">couldn\'t tell</span>' : '');
    const cl = (id) => (un.has(id) ? ' class="blank"' : '');
    const input = (name, id, value, label) => `<label${cl(id)}>${label}${tag(id)}<input name="${name}:${h.esc(c.key)}" value="${h.esc(value ?? '')}"></label>`;
    return `<div class="scell tcell" data-course="${h.esc(c.course ?? '')}">
      <label class="chk skeep"><input type="checkbox" name="keep" value="${h.esc(c.key)}" ${keep.has(c.key) ? 'checked' : ''}><b>${h.esc(c.topic || 'Lesson')}</b></label>
      ${c.said ? `<p class="swritten muted" title="What you said">“${h.esc(c.said)}”</p>` : ''}
      <div class="prow"><label${cl('class')}>Class${tag('class')}<select name="class:${h.esc(c.key)}">${classOpts(c.classId)}</select></label>
        <label${cl('date')}>Day${tag('date')}<input type="date" name="date:${h.esc(c.key)}" value="${h.esc(c.date ?? '')}" min="${year.start}" max="${year.end}"></label></div>
      <label${cl('section')}>Unit and section${tag('section')}<select name="sec:${h.esc(c.key)}">${secOptions(h, courses, c.course, c.section)}</select></label>
      ${input('topic', 'topic', c.topic, 'Lesson topic')}
      <label>I can <span class="ldraft">draft</span><textarea name="ican:${h.esc(c.key)}" rows="2">${h.esc(c.ican)}</textarea></label>
      <label${cl('parts')}>The lesson${tag('parts')}<textarea name="parts:${h.esc(c.key)}" rows="4">${h.esc(partsToText(c.parts))}</textarea></label>
      ${input('assess', 'assessment', c.assessment, 'Assessment')}
      ${input('mat', 'materials', c.materials, 'Materials')}
      ${input('hw', 'homework', c.homework, 'Homework')}
      ${input('prep', 'prep', c.prep, 'Prep &amp; reminders')}
    </div>`;
  };
  return `<div class="card pltalk"><div class="phead"><h2>Check your lessons</h2>${close}</div>
    <p class="lede">What you said is on the left, and Claude's write-up on the right. Fix either: change the words and write it up again, or edit a card. Fields marked yellow are things it couldn't tell, so they're left blank for you. Untick a card to leave it out.</p>
    ${talk.notes?.length ? `<div class="notice">${h.icon('warn')}<span>${talk.notes.map((n) => h.esc(n)).join(' ')}</span></div>` : ''}
    <form data-form="pl-talk-save" class="ptalk review">
      <div class="ptalk-say">${box(10)}<div class="pactions">${mic}<button type="button" class="btn press" data-act="pl-talk-redo">Write it up again</button></div></div>
      <div class="ptalk-cards"><div class="scangrid">${talk.cells.map(card).join('')}</div>
        ${talk.error ? `<p class="err" role="alert">${h.esc(talk.error)}</p>` : ''}
        <div class="pactions"><button type="submit" class="btn primary press">Add these lessons</button><button type="button" class="btn press" data-act="pl-talk-close">Cancel</button></div></div>
    </form></div>`;
}

/** The units that have lessons in the year, for the unit PDF. */
export function unitChoices(year, lessons, courses = []) {
  const seen = new Map();
  for (const l of lessons) {
    if (l.removed || !l.section || l.section.unit == null) continue;
    const k = `${l.section.course}|${l.section.unit}`;
    if (!seen.has(k)) {
      const u = courses.find((c) => c.slug === l.section.course)?.units.find((x) => x.number === l.section.unit);
      seen.set(k, { course: l.section.course, unit: l.section.unit, label: `${COURSE_NAME[l.section.course] ?? l.section.course} Unit ${l.section.unit}${u ? `: ${u.title}` : ''}` });
    }
  }
  return [...seen.values()].sort((a, b) => a.course.localeCompare(b.course) || a.unit - b.unit);
}

/**
 * Print or send: a PDF of a day, week, month or unit; a calendar file; Google Calendar.
 * @param out {scope, classIds, unit, from, to, google: {stage, calendars, calendarId, plan, message, error, progress}}
 * @param can {downloads, mcp} what this window can do
 */
export function outHtml(h, { out, year, lessons = [], courses = [], date, can = {} }) {
  if (!out) return '';
  const close = `<button type="button" class="icon-btn press" data-act="pl-out-close" aria-label="Close">${h.icon('x')}</button>`;
  const picked = new Set(out.classIds?.length ? out.classIds : year.classes.map((c) => c.id));
  const classes = (name) => `<fieldset class="checks"><legend>Classes</legend>${year.classes.map((c) => `<label class="chk" data-course="${h.esc(c.course)}"><input type="checkbox" name="${name}" value="${h.esc(c.id)}" ${picked.has(c.id) ? 'checked' : ''}><i class="cdot"></i>${h.esc(c.name)}</label>`).join('')}</fieldset>`;
  const units = unitChoices(year, lessons, courses);
  const scope = out.scope ?? 'week';
  const pdf = `<h3>PDF</h3>
    <form data-form="pl-pdf" class="plform pout">
      <fieldset class="checks"><legend>What</legend>${SCOPES.map(([k, t]) => `<label class="chk"><input type="radio" name="scope" value="${k}" ${k === scope ? 'checked' : ''} ${k === 'unit' && !units.length ? 'disabled' : ''}>${t}</label>`).join('')}</fieldset>
      <label>Around <input type="date" name="date" value="${h.esc(date ?? '')}" min="${year.start}" max="${year.end}"></label>
      <label>Unit <select name="unit" ${units.length ? '' : 'disabled'}>${units.map((u) => `<option value="${h.esc(`${u.course}|${u.unit}`)}" ${out.unit === `${u.course}|${u.unit}` ? 'selected' : ''}>${h.esc(u.label)}</option>`).join('') || '<option value="">No unit has lessons yet</option>'}</select></label>
      ${classes('classes')}
      <button type="submit" class="btn primary press">Save as PDF</button>
      <p class="muted cnote">${can.downloads ? 'Day, week and month print the lessons around the date you pick; a unit prints every lesson in it.' : can.desktop ? 'Saved in your Downloads folder.' : `This window can't save files. Open ${APP} in the Claude app to save a PDF.`}</p>
    </form>`;
  const ics = `<h3>Calendar file</h3>
    <form data-form="pl-ics" class="plform pout">
      <label>From <input type="date" name="from" value="${h.esc(out.from ?? year.start)}" min="${year.start}" max="${year.end}" required></label>
      <label>To <input type="date" name="to" value="${h.esc(out.to ?? year.end)}" min="${year.start}" max="${year.end}" required></label>
      ${classes('classes')}
      <label class="chk"><input type="checkbox" name="daysoff" checked> Include days off</label>
      <button type="submit" class="btn press">Download calendar file</button>
      <p class="muted cnote">An .ics file of your lessons as all-day events, for Google Calendar, Outlook or Apple Calendar. In Google Calendar, use Settings, Import.</p>
    </form>`;
  const g = out.google ?? {};
  let google;
  if (!can.mcp) google = `<h3>Google Calendar</h3><p class="muted">Sending straight to Google Calendar needs ${APP} opened in the Claude app or on claude.ai. The calendar file above works everywhere.</p>`;
  else {
    const cals = g.calendars?.length ? `<label>Calendar <select name="calendar">${g.calendars.map((c) => `<option value="${h.esc(c.id)}" ${c.id === g.calendarId ? 'selected' : ''}>${h.esc(c.name)}${c.primary ? ' (main)' : ''}</option>`).join('')}</select></label>` : '';
    const plan = g.plan ? `<div class="notice" role="status">${h.icon('info')}<span>${[g.plan.create.length ? `${g.plan.create.length} new event${g.plan.create.length === 1 ? '' : 's'}` : '', g.plan.update.length ? `${g.plan.update.length} changed` : '', g.plan.remove.length ? `${g.plan.remove.length} removed (lessons no longer in the plan)` : ''].filter(Boolean).join(', ') || 'Nothing to change: Google Calendar already matches.'}${g.plan.same ? ` ${g.plan.same} already up to date.` : ''} ${g.plan.create.length + g.plan.update.length + g.plan.remove.length ? '<button type="button" class="btn primary press" data-act="pl-gcal-send">Send to Google Calendar</button>' : ''}</span></div>` : '';
    google = `<h3>Google Calendar</h3>
      <p class="muted">Puts each lesson on your Google Calendar as an all-day event, through the Google Calendar connector in your Claude account. Claude asks you to allow it the first time. Sending again updates the same events, and only events ${APP} made are ever changed.</p>
      <form data-form="pl-gcal-plan" class="plform pout">
        ${cals || '<button type="button" class="btn press" data-act="pl-gcal-cals">Choose a calendar</button>'}
        <label>From <input type="date" name="from" value="${h.esc(g.from ?? out.from ?? year.start)}" min="${year.start}" max="${year.end}" required></label>
        <label>To <input type="date" name="to" value="${h.esc(g.to ?? out.to ?? year.end)}" min="${year.start}" max="${year.end}" required></label>
        ${classes('classes')}
        <button type="submit" class="btn press" ${g.stage === 'sending' ? 'disabled' : ''}>Check what would change</button>
      </form>
      ${g.stage === 'loading' ? `<p class="loading">${h.esc(g.message ?? 'Asking Google Calendar…')}</p>` : ''}
      ${g.stage === 'sending' ? `<p class="loading" role="status">${h.esc(g.message ?? 'Sending…')}</p>` : ''}
      ${plan}
      ${g.error ? `<p class="err" role="alert">${h.esc(g.error)}</p>` : ''}
      ${g.done ? `<p class="ok" role="status">${h.esc(g.done)}</p>` : ''}`;
  }
  return `<div class="card plout"><div class="phead"><h2>Print or send your plans</h2>${close}</div>${pdf}${ics}${google}</div>`;
}

/** Days off from the district's calendar file: pick the file, then tick the days. */
export function icsDaysHtml(h, { year, icsDays = null }) {
  const span = (c) => (c.from === c.to ? dayLabel(c.from) : `${dayLabel(c.from)} to ${dayLabel(c.to)}`);
  const pick = `<label class="btn press">${h.icon('calendar')}Choose a calendar file<input type="file" class="pl-icsfile" accept=".ics,text/calendar" hidden></label>`;
  const head = `<h3>Days off from a calendar file</h3><p class="muted">Most districts publish their school calendar as a calendar file (.ics), or you can export one from Google Calendar. Its all-day events inside ${h.esc(year.label)} are listed here to tick; nothing is added until you do.</p>`;
  if (!icsDays) return `${head}${pick}`;
  if (icsDays.error) return `${head}<p class="err" role="alert">${h.esc(icsDays.error)}</p>${pick}`;
  if (!icsDays.list.length) return `${head}<p class="muted">${h.esc(icsDays.name)} has no all-day events on school days in ${h.esc(year.label)}.</p>${pick}`;
  return `${head}<p><b>${h.esc(icsDays.name)}</b> ${pick}</p>
    <form data-form="pl-ics-days" class="plcommon">
      <ul class="plist">${icsDays.list.map((c) => `<li><label class="chk ${c.added ? 'off' : ''}"><input type="checkbox" name="ids" value="${h.esc(c.id)}" ${c.added ? 'disabled' : ''}> <b>${h.esc(c.label)}</b> <span class="muted">${h.esc(span(c))}${c.added ? ' · already on the calendar' : ''}${c.repeats ? ' · repeats in the file (only this date is listed)' : ''}</span></label></li>`).join('')}</ul>
      <label class="chk"><input type="checkbox" name="move"> Move the plan forward past these days (like a snow day)</label>
      <button type="submit" class="btn primary press">Add the ticked days off</button>
    </form>`;
}

/** The lesson template editor: rename, reorder, add and remove fields, and which class uses which. */
export function templateHtml(h, { year, tplId = null }) {
  const t = year.templates.find((x) => x.id === tplId) ?? year.templates.find((x) => year.classes.some((c) => c.templateId === x.id)) ?? year.templates[0];
  if (!t) return '<p class="muted">This year has no lesson template.</p>';
  const seg = year.templates.length > 1 ? `<div class="segs" role="group" aria-label="Template">${year.templates.map((x) => `<button type="button" class="seg-btn" data-act="pl-tpl-pick" data-tpl="${h.esc(x.id)}" aria-pressed="${x.id === t.id}">${h.esc(x.name)}</button>`).join('')}</div>` : '';
  const users = year.classes.filter((c) => c.templateId === t.id);
  const rows = t.fields.map((f, i) => `<li class="tplrow">
      <form data-form="pl-tpl-rename" data-tpl="${h.esc(t.id)}" data-field="${h.esc(f.id)}" class="plform"><input name="label" value="${h.esc(f.label)}" aria-label="Name of field ${i + 1}" required><span class="muted">${h.esc(f.kind === 'text' ? 'text' : f.kind === 'agenda' ? 'agenda' : f.kind === 'parts' ? 'lesson parts' : f.kind === 'ican' ? 'I can statement' : f.kind)}</span><button type="submit" class="btn press">Rename</button></form>
      <button type="button" class="icon-btn press" data-act="pl-tpl-move" data-tpl="${h.esc(t.id)}" data-field="${h.esc(f.id)}" data-to="${i - 1}" ${i ? '' : 'disabled'} aria-label="Move ${h.esc(f.label)} up">↑</button>
      <button type="button" class="icon-btn press" data-act="pl-tpl-move" data-tpl="${h.esc(t.id)}" data-field="${h.esc(f.id)}" data-to="${i + 1}" ${i < t.fields.length - 1 ? '' : 'disabled'} aria-label="Move ${h.esc(f.label)} down">↓</button>
      ${f.locked ? '<span class="muted" title="Pacing and the unit map use it">kept</span>' : `<button type="button" class="btn danger press" data-act="pl-tpl-remove" data-tpl="${h.esc(t.id)}" data-field="${h.esc(f.id)}">Remove</button>`}
    </li>`).join('');
  const kinds = [['text', 'Text'], ['agenda', 'Agenda with minutes']];
  const classSel = year.classes.length ? `<h4>Which classes use it</h4><ul class="plist">${year.classes.map((c) => `<li data-course="${h.esc(c.course)}"><i class="cdot"></i><b>${h.esc(c.name)}</b> <select data-act-change="pl-tpl-class" data-class="${h.esc(c.id)}" aria-label="Template for ${h.esc(c.name)}">${year.templates.map((x) => `<option value="${h.esc(x.id)}" ${x.id === c.templateId ? 'selected' : ''}>${h.esc(x.name)}</option>`).join('')}</select></li>`).join('')}</ul>` : '';
  return `<h3>Lesson template</h3>${seg}
    <p class="muted">The fields every lesson card of ${users.length ? h.esc(users.map((c) => c.name).join(', ')) : 'this template'} shows, in order. Renaming or removing a field keeps what lessons already wrote in it; a removed field's writing shows again if you add it back.</p>
    <ul class="plist tpllist">${rows}</ul>
    <form data-form="pl-tpl-add" data-tpl="${h.esc(t.id)}" class="plform"><label>New field <input name="label" placeholder="Differentiation" required></label><label>Kind <select name="kind">${kinds.filter(([k]) => FIELD_KINDS.includes(k)).map(([k, x]) => `<option value="${k}">${x}</option>`).join('')}</select></label><button type="submit" class="btn press">Add field</button></form>
    ${classSel}`;
}


