/* The Planner's D3 and D4 (plan §10): Talk to plan, the PDF, calendar files, Google Calendar through
 * Matt's connector, days off from a calendar file, and editing the lesson template. Against the real
 * course tree from the rule pack and the fake artifact database. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { newYear, newClass, addClass, newLesson, addDaysOff, setShortDay, setRemoved } from '../src/planner/planner.mjs';
import { talkInstructions, readTalk, fieldsFor, talkLessons, readTalkForm } from '../src/planner/plantalk.mjs';
import { printModel, pdfBytes, scopeRange, winAnsi, wrap } from '../src/planner/planpdf.mjs';
import { icsFile, readIcsDaysOff, googlePlan, sendToGoogle, eventIdOf, calendarsOf, googleProblem, lessonEvent } from '../src/planner/plancal.mjs';
import { talkHtml, outHtml, icsDaysHtml, templateHtml, unitChoices } from '../src/planner/plannerextras.mjs';
import { plannerHtml } from '../src/planner/plannerview.mjs';
import { plannerStore } from '../src/planner/plannerstore.mjs';
import { plannerSession } from '../src/planner/plannersession.mjs';
import { fakeDb } from './fakedb.mjs';

const pack = JSON.parse(readFileSync(new URL('../../../packages/rule-pack/rule-pack.json', import.meta.url)));
const courses = ['chemistry', 'physics', 'geology'].map((c) => pack.courses[c]).filter(Boolean);
const chem = pack.courses.chemistry;
const u6 = chem.units.find((u) => u.number === 6) ?? chem.units.find((u) => u.sections.length >= 2);
const s3 = u6.sections[Math.min(2, u6.sections.length - 1)];
const NOW = '2026-08-01T12:00:00.000Z';
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const h = { esc, icon: (n) => `<i data-icon="${n}"></i>` };
const form = (entries) => { const f = new FormData(); for (const [k, v] of entries) f.append(k, v); return f; };

function year() {
  let y = newYear({ start: '2026-08-24', end: '2027-06-03', now: NOW });
  y = addClass(y, newClass(y, { name: 'Chemistry – Period 2', course: 'chemistry', id: 'C2' }));
  y = addClass(y, newClass(y, { name: 'Chemistry – Period 6', course: 'chemistry', id: 'C6' }));
  y = addClass(y, newClass(y, { name: 'Physics – Period 4', course: 'physics', meets: [1, 3, 5], id: 'P4' }));
  y = addDaysOff(y, { from: '2026-12-09', label: 'Snow day' });
  y = setShortDay(y, { date: '2026-12-10', label: 'Early release', minutes: 30 });
  return y;
}

/* ---------- Talk to plan ---------- */

const ANSWER = JSON.stringify({ lessons: [
  { class: 'C2', course: 'chemistry', date: '2026-12-07', said: 'Monday chemistry period 2, finish 6.3', topic: 'Naming acids', ican: 'name acids from their formulas',
    parts: [{ kind: 'Notes', text: 'Finish the acids notes', minutes: 15 }, { kind: 'Practice', text: 'Naming acids worksheet', minutes: null }],
    assessment: 'Exit ticket on acid names', materials: '', homework: '6.3 practice set', prep: 'Print the worksheet', unit: u6.number, section: s3.code, unclear: ['materials'] },
  { class: null, course: 'chemistry', date: '2026-12-08', said: 'Tuesday chem, lab', topic: 'Reaction rates lab', ican: '', parts: [{ kind: 'Lab', text: 'Reaction rates' }], unit: 99, section: '99.1', unclear: [] },
  { class: 'P4', course: 'physics', date: '2026-13-40', said: 'physics sometime', topic: 'Friction lab', parts: [{ kind: 'Lab', text: 'Friction with Vernier tracks' }], unclear: ['date'] },
  { class: 'nope', course: 'biology', topic: '', parts: [], said: '' },
] });

test('talk to plan: what Claude is asked names the classes, the week, the tree, and never to invent', () => {
  const y = year();
  const t = talkInstructions({ transcript: 'Monday chemistry period 2, finish 6.3', year: y, courses, weekOf: '2026-12-09', today: '2026-12-06' });
  assert.match(t, /id "C2": Chemistry – Period 2 \(chemistry\), meets Monday/);
  assert.match(t, /Monday 2026-12-07, Tuesday 2026-12-08/);
  assert.match(t, new RegExp(`${s3.code.replace('.', '\\.')} ${s3.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
  assert.match(t, /Never invent/);
  assert.match(t, /finish 6\.3/);
});

test("talk to plan: Claude's answer is checked: real classes, dates and sections only; unclear and empty fields are flagged", () => {
  const y = year();
  const { cells, notes } = readTalk(ANSWER, { year: y, courses });
  assert.equal(cells.length, 3, 'the empty card is dropped');
  const [a, b, c] = cells;
  assert.equal(a.classId, 'C2');
  assert.deepEqual(a.section, { course: 'chemistry', unit: u6.number, code: s3.code });
  assert.equal(a.ican, 'I can name acids from their formulas.');
  assert.deepEqual(a.parts, [{ kind: 'Notes', text: 'Finish the acids notes (15 min)' }, { kind: 'Practice', text: 'Naming acids worksheet' }]);
  assert.ok(a.unclear.includes('materials'));
  assert.ok(!a.unclear.includes('topic'));
  // Two chemistry classes and none named: Matt picks; a unit that isn't WorkWork's is dropped.
  assert.equal(b.classId, '');
  assert.ok(b.unclear.includes('class'));
  assert.equal(b.section, null);
  assert.ok(b.unclear.includes('section'));
  assert.ok(notes.some((n) => /isn't in WorkWork's list/.test(n)));
  // Not a real date: left blank.
  assert.equal(c.date, null);
  assert.ok(c.unclear.includes('date'));
  assert.throws(() => readTalk('not json', { year: y, courses }), /expected form/);
});

test('talk to plan: one course with one class goes to that class; the card is laid onto the class template', () => {
  let y = newYear({ start: '2026-08-24', end: '2027-06-03', now: NOW });
  y = addClass(y, newClass(y, { name: 'Geology', course: 'geology', id: 'G' }));
  const { cells } = readTalk({ lessons: [{ course: 'geology', date: '2026-12-07', topic: 'Rock cycle', parts: [{ kind: 'Review', text: 'Rock cycle sheet' }] }] }, { year: y, courses });
  assert.equal(cells[0].classId, 'G');
  const shull = y.templates.find((t) => t.id === 'shull'), std = y.templates.find((t) => t.id === 'standard');
  const cell = { topic: 'Rock cycle', ican: 'I can trace the rock cycle.', parts: [{ kind: 'Review', text: 'Sheet' }], assessment: 'Quiz', materials: 'Samples', homework: 'Read 4.2', prep: 'Get samples' };
  assert.deepEqual(fieldsFor(shull, cell), { topic: 'Rock cycle', ican: 'I can trace the rock cycle.', lesson: cell.parts, assessment: 'Quiz', materials: 'Samples', prep: 'Get samples\nHomework: Read 4.2' });
  const f = fieldsFor(std, cell);
  assert.equal(f.objective, 'I can trace the rock cycle.');
  assert.equal(f.agenda, 'Review: Sheet');
  assert.equal(f.homework, 'Read 4.2');
  assert.equal(f.notes, 'Get samples');
});

test('talk to plan: the reviewed cards become lessons; cards with no class, no day, or a day off are left out with the reason', () => {
  const y = year();
  const { cells } = readTalk(ANSWER, { year: y, courses });
  const read = readTalkForm(form([
    ['transcript', 'edited words'], ['keep', 't0'], ['keep', 't1'], ['keep', 't2'],
    ['class:t1', 'C6'], ['date:t1', '2026-12-09'], // the snow day
    ['topic:t0', 'Naming acids (finish)'], ['parts:t0', 'Notes: Acids\nPractice: Worksheet'],
  ]), cells, { courses, year: y });
  assert.equal(read.transcript, 'edited words');
  assert.equal(read.cells[1].classId, 'C6');
  const { lessons, skipped } = talkLessons(read.cells, { year: y, keep: read.keep, now: NOW });
  assert.equal(lessons.length, 1);
  assert.equal(lessons[0].classId, 'C2');
  assert.equal(lessons[0].fields.topic, 'Naming acids (finish)');
  assert.deepEqual(lessons[0].fields.lesson, [{ kind: 'Notes', text: 'Acids' }, { kind: 'Practice', text: 'Worksheet' }]);
  assert.deepEqual(lessons[0].drafts, ['ican']);
  assert.equal(skipped.length, 2);
  assert.ok(skipped.some((s) => /doesn't meet on 2026-12-09/.test(s.reason)));
  assert.ok(skipped.some((s) => /No day was chosen/.test(s.reason)));
});

test('talk to plan: the panel shows the transcript beside the cards, marks what it couldn\'t tell, and escapes everything', () => {
  const y = year();
  const { cells, notes } = readTalk(ANSWER, { year: y, courses });
  const input = talkHtml(h, { talk: { stage: 'input', transcript: '<b>hi</b>' }, year: y, courses, dictation: false });
  assert.match(input, /Windows key \+ H/);
  assert.doesNotMatch(input, /pl-talk-mic/);
  assert.match(input, /&lt;b&gt;hi&lt;\/b&gt;/);
  assert.match(talkHtml(h, { talk: { stage: 'input' }, year: y, courses, dictation: true }), /data-act="pl-talk-mic"[^>]*>.*Start talking/);
  const review = talkHtml(h, { talk: { stage: 'review', transcript: 'Monday chemistry', cells, notes }, year: y, courses, dictation: true, listening: true });
  assert.match(review, /data-form="pl-talk-save"/);
  assert.match(review, /name="transcript"/);
  assert.match(review, /Stop/);
  assert.match(review, /class="blank">Materials <span class="tblank">/);
  assert.match(review, /class="blank">Class/);
  assert.match(review, /Write it up again/);
  assert.equal(talkHtml(h, { talk: null, year: y }), '');
});

/* ---------- PDF ---------- */

function lessons() {
  return [
    newLesson({ classId: 'C2', date: '2026-12-07', section: { course: 'chemistry', unit: u6.number, code: s3.code }, fields: { topic: 'Naming acids', ican: 'I can name acids.', lesson: [{ kind: 'Notes', text: 'Acids → names' }], assessment: 'Exit ticket', prep: 'Print copies' }, drafts: ['ican'], id: 'L1', now: NOW }),
    newLesson({ classId: 'P4', date: '2026-12-07', fields: { topic: 'Friction lab', lesson: [{ kind: 'Lab', text: 'Vernier tracks' }] }, id: 'L2', now: NOW }),
    newLesson({ classId: 'C2', date: '2026-12-10', section: { course: 'chemistry', unit: u6.number, code: s3.code }, fields: { topic: 'Acids review' }, id: 'L3', now: NOW }),
    newLesson({ classId: 'C2', date: '2027-01-12', section: { course: 'chemistry', unit: 7, code: null }, fields: { topic: 'Reactions intro' }, id: 'L4', now: NOW }),
  ];
}

test('PDF: a week, a day, a month and a unit hold the right lessons, days off and shortened days', () => {
  const y = year(), ls = lessons();
  assert.deepEqual(scopeRange(y, 'week', '2026-12-09'), { from: '2026-12-07', to: '2026-12-13' });
  assert.deepEqual(scopeRange(y, 'month', '2026-12-09'), { from: '2026-12-01', to: '2026-12-31' });
  const w = printModel({ year: y, lessons: ls, courses, scope: 'week', date: '2026-12-09' });
  assert.equal(w.title, 'Week of Mon 7 Dec');
  assert.equal(w.count, 3);
  assert.ok(w.blocks.some((b) => b.kind === 'note' && b.text === 'Wed 9 Dec: Snow day'));
  assert.ok(w.blocks.some((b) => b.kind === 'heading' && /Thu 10 Dec · Early release/.test(b.text)));
  const l1 = w.blocks.find((b) => b.kind === 'lesson' && b.title === 'Naming acids');
  assert.equal(l1.section, `${s3.code} ${s3.title}`);
  assert.deepEqual(l1.lines.map((x) => x[0]), ['I can statement (draft)', 'The lesson', 'Assessment', 'Prep & reminders']);
  assert.equal(w.filename, 'Plans week of 2026-12-07.pdf');
  const one = printModel({ year: y, lessons: ls, courses, scope: 'day', date: '2026-12-07', classIds: ['P4'] });
  assert.equal(one.count, 1);
  assert.equal(one.subtitle, 'Physics – Period 4 · 2026–2027');
  assert.equal(one.filename, 'Plans 2026-12-07 - Physics – Period 4.pdf');
  const unit = printModel({ year: y, lessons: [...ls, setRemoved(ls[2], true, NOW)].filter((l, i) => i !== 2), courses, scope: 'unit', unit: { course: 'chemistry', unit: u6.number } });
  assert.equal(unit.count, 1, 'a removed lesson is not printed');
  assert.match(unit.title, new RegExp(`Chemistry Unit ${u6.number}: `));
  assert.throws(() => printModel({ year: y, lessons: ls, scope: 'unit' }), /Pick a unit/);
  const empty = printModel({ year: y, lessons: [], courses, scope: 'week', date: '2026-10-05' });
  assert.ok(empty.blocks.some((b) => /No lessons are planned/.test(b.text)));
  assert.deepEqual(unitChoices(y, ls, courses).map((x) => `${x.course}|${x.unit}`), [`chemistry|${u6.number}`, 'chemistry|7']);
});

test('PDF: a real PDF that a PDF reader opens, with the text in it, over as many pages as it needs', async () => {
  const y = year();
  const many = Array.from({ length: 30 }, (_, i) => newLesson({ classId: 'C2', date: '2026-12-07', order: i, fields: { topic: `Lesson ${i + 1}`, lesson: [{ kind: 'Notes', text: 'A long line of notes '.repeat(12) }] }, id: `M${i}`, now: NOW }));
  const bytes = pdfBytes(printModel({ year: y, lessons: [...lessons(), ...many], courses, scope: 'week', date: '2026-12-07' }), { made: '2026-12-11' });
  assert.ok(bytes.every((b) => b < 128), 'plain ASCII, so it can be written as text');
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({ data: bytes, verbosity: 0 }).promise;
  assert.ok(doc.numPages >= 3);
  const text = async (n) => (await (await doc.getPage(n)).getTextContent()).items.map((i) => i.str).join(' ');
  const first = await text(1);
  assert.match(first, /SHULL SCIENCE · LESSON PLANS/);
  assert.match(first, /Week of Mon 7 Dec/);
  assert.match(first, /Naming acids/);
  assert.match(first, /Acids -> names/);
  assert.match(await text(doc.numPages), new RegExp(`Page ${doc.numPages} of ${doc.numPages}`));
  assert.deepEqual(winAnsi('é “q” – x→y Ω'), [233, 32, 147, 113, 148, 32, 150, 32, 120, 45, 62, 121, 32, 63]);
  assert.ok(wrap('word '.repeat(60), 'F1', 10, 200).length > 3);
});

/* ---------- calendar files ---------- */

test('calendar file: all-day events with stable UIDs, escaped and folded, plus the days off', () => {
  const y = year();
  const { text, lessons: n } = icsFile({ year: y, lessons: lessons(), courses, from: '2026-12-01', to: '2026-12-31', stamp: '2026-12-11T15:00:00.000Z' });
  assert.equal(n, 3);
  assert.match(text, /^BEGIN:VCALENDAR\r\n/);
  assert.match(text, /UID:L1@planner\.shull-content-factory/);
  assert.match(text, /DTSTART;VALUE=DATE:20261207\r\nDTEND;VALUE=DATE:20261208/);
  assert.match(text, /SUMMARY:Chemistry – Period 2: /);
  assert.match(text, /DTSTAMP:20261211T150000Z/);
  assert.match(text, /SUMMARY:Snow day/);
  assert.ok(text.split('\r\n').every((l) => new TextEncoder().encode(l).length <= 75), 'lines are folded');
  assert.doesNotMatch(text, /L4@/, 'outside the range');
  const only = icsFile({ year: y, lessons: lessons(), from: '2026-12-01', to: '2026-12-31', classIds: ['P4'], daysOff: false });
  assert.equal(only.lessons, 1);
  assert.doesNotMatch(only.text, /Snow day/);
});

test("days off from a district calendar file: all-day events in the year, not timed ones, and what's already on the calendar", () => {
  const y = year();
  const ics = ['BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'SUMMARY:Winter Break', 'DTSTART;VALUE=DATE:20261221', 'DTEND;VALUE=DATE:20270102', 'END:VEVENT',
    'BEGIN:VEVENT', 'SUMMARY:Boys basketball', 'DTSTART:20261215T190000Z', 'DTEND:20261215T210000Z', 'END:VEVENT',
    'BEGIN:VEVENT', 'SUMMARY:Snow', '  day', 'DTSTART;VALUE=DATE:20261209', 'END:VEVENT',
    'BEGIN:VEVENT', 'SUMMARY:Teacher work day\\, no students', 'DTSTART;VALUE=DATE:20270115', 'DTEND;VALUE=DATE:20270116', 'RRULE:FREQ=YEARLY', 'END:VEVENT',
    'BEGIN:VEVENT', 'SUMMARY:Summer', 'DTSTART;VALUE=DATE:20270701', 'DTEND;VALUE=DATE:20270801', 'END:VEVENT',
    'BEGIN:VEVENT', 'SUMMARY:A weekend', 'DTSTART;VALUE=DATE:20261212', 'DTEND;VALUE=DATE:20261214', 'END:VEVENT',
    'END:VCALENDAR'].join('\r\n');
  const list = readIcsDaysOff(ics, y);
  assert.deepEqual(list.map((d) => [d.label, d.from, d.to, d.added]), [
    ['Snow day', '2026-12-09', '2026-12-09', true],
    ['Winter Break', '2026-12-21', '2027-01-01', false],
    ['Teacher work day, no students', '2027-01-15', '2027-01-15', false],
  ]);
  assert.ok(list[2].repeats);
});

/* ---------- Google Calendar ---------- */

test('Google Calendar: what would change, then sending creates, updates and removes only its own events', async () => {
  const y = year();
  let ls = lessons();
  const plan = googlePlan({ year: y, lessons: ls, courses, from: '2026-12-01', to: '2026-12-31' });
  assert.equal(plan.create.length, 3);
  const calls = [];
  let next = 1;
  const call = async (tool, input) => {
    calls.push([tool, input]);
    if (tool === 'create_event') return { payload: { id: `ev${next++}`, summary: input.summary } };
    if (tool === 'update_event' && input.eventId === 'gone') throw { code: 'tool_error', message: 'Not Found' };
    return { payload: {} };
  };
  const first = await sendToGoogle(plan, { call, calendarId: 'lessons@group.calendar.google.com' });
  assert.equal(first.error, null);
  assert.deepEqual(first.done, { created: 3, updated: 0, removed: 0 });
  assert.equal(Object.keys(first.links.events).length, 3);
  const c0 = calls[0][1];
  assert.equal(c0.allDay, true);
  assert.equal(c0.startTime, '2026-12-07T00:00:00');
  assert.equal(c0.endTime, '2026-12-08T00:00:00');
  assert.equal(c0.calendarId, 'lessons@group.calendar.google.com');
  assert.equal(c0.notificationLevel, 'NONE');
  // Nothing changed: nothing to send.
  assert.deepEqual(googlePlan({ year: y, lessons: ls, courses, from: '2026-12-01', to: '2026-12-31', links: first.links }), { create: [], update: [], remove: [], same: 3 });
  // One moved, one removed, one deleted by hand in Google (made again).
  ls = ls.map((l) => (l.id === 'L1' ? { ...l, date: '2026-12-08' } : l.id === 'L2' ? setRemoved(l, true, NOW) : l.id === 'L3' ? { ...l, fields: { ...l.fields, topic: 'Acids quiz' } } : l));
  const links = { ...first.links, events: { ...first.links.events, L3: { ...first.links.events.L3, eventId: 'gone' } } };
  const p2 = googlePlan({ year: y, lessons: ls, courses, from: '2026-12-01', to: '2026-12-31', links });
  assert.deepEqual([p2.create.length, p2.update.length, p2.remove.length], [0, 2, 1]);
  calls.length = 0;
  const second = await sendToGoogle(p2, { call, calendarId: 'lessons@group.calendar.google.com', links });
  assert.deepEqual(second.done, { created: 1, updated: 1, removed: 1 });
  assert.ok(!second.links.events.L2);
  assert.match(second.links.events.L3.eventId, /^ev/);
  assert.deepEqual(calls.map((c) => c[0]), ['delete_event', 'update_event', 'update_event', 'create_event']);
  assert.equal(calls[1][1].startTime, '2026-12-08T00:00:00');
  // A failure stops the run and keeps what was done.
  let made = 0;
  const fail = await sendToGoogle(googlePlan({ year: y, lessons: lessons(), courses, from: '2026-12-01', to: '2026-12-31' }), { call: async () => { if (++made > 1) throw { code: 'needs_reauth' }; return { payload: { id: 'x1' } }; }, calendarId: null });
  assert.equal(fail.done.created, 1);
  assert.equal(fail.error.code, 'needs_reauth');
  assert.match(googleProblem(fail.error), /Reconnect Google Calendar/);
  assert.match(lessonEvent(y, lessons()[0], courses).description, /I can statement:\nI can name acids\./);
});

test('Google Calendar answers in more than one shape', () => {
  assert.equal(eventIdOf({ id: 'a1' }), 'a1');
  assert.equal(eventIdOf({ event: { id: 'b2' } }), 'b2');
  assert.equal(eventIdOf('{"eventId":"c3c3c"}'), 'c3c3c');
  assert.equal(eventIdOf(null), null);
  assert.deepEqual(calendarsOf({ calendars: [{ id: 'me@x', summary: 'Me', primary: true, accessRole: 'owner' }, { id: 'hol', summary: 'Holidays', accessRole: 'reader' }] }), [{ id: 'me@x', name: 'Me', primary: true, writable: true }]);
  assert.deepEqual(calendarsOf('[{"calendarId":"k","name":"K"}]').map((c) => c.id), ['k']);
});

/* ---------- the panels in the page ---------- */

test('Print or send: PDF, calendar file, and Google only where the window can reach connectors', () => {
  const y = year();
  const base = { out: { scope: 'week', from: '2026-12-07', to: '2026-12-13' }, year: y, lessons: lessons(), courses, date: '2026-12-07' };
  const noMcp = outHtml(h, { ...base, can: { downloads: {} } });
  assert.match(noMcp, /data-form="pl-pdf"/);
  assert.match(noMcp, /data-form="pl-ics"/);
  assert.match(noMcp, /needs Content Factory opened in the Claude app/);
  assert.doesNotMatch(noMcp, /pl-gcal-plan/);
  const g = outHtml(h, { ...base, out: { ...base.out, google: { calendars: [{ id: 'c1', name: 'Lessons <1>', primary: false }], calendarId: 'c1', plan: { create: [1, 2], update: [], remove: [3], same: 4 } } }, can: { mcp: {} } });
  assert.match(g, /Lessons &lt;1&gt;/);
  assert.match(g, /2 new events, 1 removed/);
  assert.match(g, /data-act="pl-gcal-send"/);
  assert.equal(outHtml(h, { ...base, out: null }), '');
});

test('Planner page: the toolbar opens the panels; the settings get the template and calendar-file tabs', () => {
  const y = year();
  const html = plannerHtml(h, { year: y, lessons: lessons(), courses, resources: [], view: 'week', date: '2026-12-07', panels: '<div id="PANELS"></div>', extraTabs: [{ key: 'template', label: 'Lesson template', html: '<p id="TPL"></p>' }], stab: 'template', settingsOpen: true });
  assert.match(html, /data-act="pl-talk-open"/);
  assert.match(html, /data-act="pl-out-open"/);
  assert.match(html, /<div id="PANELS"><\/div>/);
  assert.match(html, /data-stab="template"[^>]*aria-selected="true"/);
  assert.match(html, /<p id="TPL"><\/p>/);
  assert.match(icsDaysHtml(h, { year: y, icsDays: { name: 'district.ics', list: readIcsDaysOff('BEGIN:VCALENDAR\nBEGIN:VEVENT\nSUMMARY:MLK\nDTSTART;VALUE=DATE:20270118\nEND:VEVENT\nEND:VCALENDAR', y) } }), /MLK/);
  const tpl = templateHtml(h, { year: y });
  assert.match(tpl, /data-form="pl-tpl-add"/);
  assert.match(tpl, /value="Lesson topic"/);
  assert.doesNotMatch(tpl.split('Unit and section')[1].split('</li>')[0], /pl-tpl-remove/, 'the unit field stays');
});

/* ---------- the working copy ---------- */

test('session: edit the template, add days off from a file (moving the plan), and keep Google links', async () => {
  const { db } = fakeDb();
  const store = plannerStore(db, 'u1');
  let t = 0;
  const S = plannerSession(store, { now: () => new Date(Date.parse(NOW) + ++t * 1000).toISOString() });
  await S.load();
  assert.ok((await S.createYear({ start: '2026-08-24', end: '2027-06-03' })).ok);
  assert.ok((await S.addClass({ name: 'Chemistry – Period 2', course: 'chemistry' })).ok);
  const tid = S.state.year.templates[0].id;
  let r = await S.editTemplate(tid, { op: 'add', label: 'Homework' });
  assert.ok(r.ok, r.message);
  assert.equal(S.state.year.templates[0].fields.at(-1).id, 'homework');
  r = await S.editTemplate(tid, { op: 'rename', fieldId: 'prep', label: 'Before class' });
  assert.ok(r.ok);
  r = await S.editTemplate(tid, { op: 'move', fieldId: 'homework', to: 1 });
  assert.equal(S.state.year.templates[0].fields[1].id, 'homework');
  r = await S.editTemplate(tid, { op: 'remove', fieldId: 'section' });
  assert.equal(r.ok, false);
  assert.match(r.message, /can't be removed/);
  r = await S.editTemplate(tid, { op: 'remove', fieldId: 'homework' });
  assert.match(r.message, /What lessons wrote in it is kept/);
  assert.ok((await S.setClassTemplate(S.state.year.classes[0].id, 'standard')).ok);
  assert.equal(S.state.year.classes[0].templateId, 'standard');

  const cls = S.state.year.classes[0];
  const l = (await S.addLesson({ classId: cls.id, date: '2026-12-21' })).lesson;
  const days = readIcsDaysOff('BEGIN:VCALENDAR\nBEGIN:VEVENT\nSUMMARY:Winter Break\nDTSTART;VALUE=DATE:20261221\nDTEND;VALUE=DATE:20270102\nEND:VEVENT\nEND:VCALENDAR', S.state.year);
  r = await S.addDaysOffList(days, { movePlan: true });
  assert.ok(r.ok, r.message);
  assert.match(r.message, /1 day off added from the calendar file\. 1 lesson moved forward/);
  assert.equal(S.state.lessons.find((x) => x.id === l.id).date, '2027-01-04');
  assert.equal((await S.addDaysOffList(days.map((d) => ({ ...d, added: true })))).ok, false);

  assert.equal((await S.calendarLinks()).links, null);
  assert.ok((await S.saveCalendarLinks({ v: 1, kind: 'planner-calendar', calendarId: 'c1', events: { [l.id]: { eventId: 'e1', sig: 's' } } })).ok);
  // Another computer sent too: its links are merged, not lost.
  const other = await store.calendarLinks(S.state.year.id);
  await store.saveCalendarLinks(S.state.year.id, { ...other, events: { ...other.events, X: { eventId: 'e9', sig: 's' } }, updatedAt: 'later' }, other);
  assert.ok((await S.saveCalendarLinks({ v: 1, kind: 'planner-calendar', calendarId: 'c1', events: { [l.id]: { eventId: 'e1', sig: 't' } } })).ok);
  const kept = await store.calendarLinks(S.state.year.id);
  assert.deepEqual(Object.keys(kept.events).sort(), [l.id, 'X'].sort());
  assert.equal(kept.events[l.id].sig, 't');
});
