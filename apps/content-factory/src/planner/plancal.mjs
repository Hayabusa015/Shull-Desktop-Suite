/* Calendar sync (plan §10 "Calendar", playbook D4).
 *
 * Three ways, none of which signs in to anything on Matt's behalf:
 *   - A calendar file (.ics) of the plans, for any calendar app: Google Calendar, Outlook, Apple.
 *     Each lesson keeps the same UID, so importing again updates rather than duplicates where the app
 *     supports it.
 *   - Days off read from the district's calendar file (.ics), offered for Matt to tick, like the common
 *     days off. Nothing is added until he does.
 *   - Send to Google Calendar, through Matt's own Google Calendar connector in Claude (the artifact's
 *     `mcp` capability). Claude asks him to allow it the first time; the page never sees his password
 *     or token. Each lesson is one all-day event; which event belongs to which lesson is remembered, so
 *     sending again changes those events instead of making new ones, and a lesson taken out of the plan
 *     has its event removed. Only events this app made are ever changed or removed.
 * Pure functions: the page does the calls. */
import { addDays, isDate, dayOff, weekday, partsToText } from './planner.mjs';
import { lessonTitle } from './plannerview.mjs';

export const GOOGLE = 'Google Calendar';
export const GOOGLE_TOOLS = ['list_calendars', 'create_event', 'update_event', 'delete_event'];

const compact = (date) => date.replaceAll('-', '');
const esc = (s) => String(s ?? '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
/** Fold a content line at 75 octets (RFC 5545 §3.1), never splitting a character. */
function fold(line) {
  const enc = new TextEncoder();
  if (enc.encode(line).length <= 75) return line;
  const out = [];
  let cur = '', n = 0;
  for (const ch of line) {
    const b = enc.encode(ch).length;
    if (n + b > (out.length ? 74 : 75)) { out.push(cur); cur = ''; n = 0; }
    cur += ch; n += b;
  }
  out.push(cur);
  return out.join('\r\n ');
}

/** The event a lesson becomes: its title, and what it says, as plain text. */
export function lessonEvent(year, l, courses = []) {
  const cls = year.classes.find((c) => c.id === l.classId);
  const tpl = year.templates.find((t) => t.id === cls?.templateId) ?? year.templates[0];
  const code = l.section?.code ? `${l.section.code} ` : '';
  const title = lessonTitle(l, courses);
  const summary = `${cls?.name ?? 'Class'}: ${title.startsWith(code) ? title : code + title}`;
  const lines = [];
  for (const f of tpl?.fields ?? []) {
    if (f.kind === 'section' || f.id === 'topic' || f.kind === 'standards') continue;
    const v = f.kind === 'parts' ? partsToText(l.fields?.[f.id]) : String(l.fields?.[f.id] ?? '').trim();
    if (v) lines.push(`${f.label}:\n${v}`);
  }
  lines.push('From the Shull Content Factory planner.');
  return { date: l.date, summary, description: lines.join('\n\n') };
}

/** The lessons that go out: planned in the range, in the chosen classes, not removed. */
export function lessonsIn({ year, lessons, from, to, classIds = [] }) {
  return lessons.filter((l) => !l.removed && l.date && l.date >= from && l.date <= to && (!classIds.length || classIds.includes(l.classId)) && year.classes.some((c) => c.id === l.classId))
    .sort((a, b) => a.date.localeCompare(b.date) || a.classId.localeCompare(b.classId) || a.order - b.order);
}

/**
 * A calendar file of the plans in a range (all-day events), and the days off in it when asked.
 * @param stamp the time it is made, as an ISO string
 */
export function icsFile({ year, lessons, courses = [], from = year.start, to = year.end, classIds = [], daysOff = true, stamp = new Date().toISOString() }) {
  const dt = stamp.replace(/[-:]/g, '').replace(/\.\d+/, '').slice(0, 15) + 'Z';
  const out = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Shull Science//Content Factory Planner//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', `X-WR-CALNAME:${esc(`Lesson plans ${year.label}`)}`];
  const event = (uid, date, end, summary, description) => {
    out.push('BEGIN:VEVENT', `UID:${uid}`, `DTSTAMP:${dt}`, `DTSTART;VALUE=DATE:${compact(date)}`, `DTEND;VALUE=DATE:${compact(end)}`, `SUMMARY:${esc(summary)}`);
    if (description) out.push(`DESCRIPTION:${esc(description)}`);
    out.push('TRANSP:TRANSPARENT', 'END:VEVENT');
  };
  const ls = lessonsIn({ year, lessons, from, to, classIds });
  for (const l of ls) { const e = lessonEvent(year, l, courses); event(`${l.id}@planner.shull-content-factory`, l.date, addDays(l.date, 1), e.summary, e.description); }
  if (daysOff) for (const d of year.daysOff.filter((x) => x.to >= from && x.from <= to)) event(`off-${year.id}-${d.from}@planner.shull-content-factory`, d.from, addDays(d.to, 1), d.label, 'No school.');
  out.push('END:VCALENDAR');
  return { text: `${out.map(fold).join('\r\n')}\r\n`, lessons: ls.length };
}

/**
 * Days off in a district calendar file: its all-day events inside the school year, for Matt to tick.
 * Timed events (a game at 7 PM) aren't days off and are left out. `added` marks ones already on the
 * calendar. Nothing here changes the year.
 */
export function readIcsDaysOff(text, year) {
  const lines = String(text ?? '').replace(/\r?\n[ \t]/g, '').split(/\r?\n/);
  const events = [];
  let cur = null;
  const unesc = (v) => v.replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1').trim();
  // An all-day value is a bare date (20261209); a timed one (20261209T190000Z) is not a day off.
  const dateOf = (value) => {
    const m = /^(\d{4})(\d{2})(\d{2})$/.exec(value.trim());
    return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
  };
  for (const line of lines) {
    if (/^BEGIN:VEVENT/i.test(line)) { cur = {}; continue; }
    if (/^END:VEVENT/i.test(line)) { if (cur) events.push(cur); cur = null; continue; }
    if (!cur) continue;
    const i = line.indexOf(':');
    if (i < 0) continue;
    const prop = line.slice(0, i), value = line.slice(i + 1);
    const name = prop.split(';')[0].toUpperCase();
    if (name === 'SUMMARY') cur.label = unesc(value).slice(0, 80);
    else if (name === 'DTSTART') cur.from = dateOf(value);
    else if (name === 'DTEND') cur.end = dateOf(value);
    else if (name === 'RRULE') cur.repeats = true;
  }
  const out = [], seen = new Set();
  for (const e of events) {
    if (!e.from || !isDate(e.from)) continue;
    const to = e.end && isDate(e.end) && e.end > e.from ? addDays(e.end, -1) : e.from;
    if (to < year.start || e.from > year.end) continue;
    const id = `ics-${e.from}-${to}`;
    if (seen.has(id)) continue;
    seen.add(id);
    let added = true, weekdays = 0;
    for (let d = e.from; d <= to && weekdays < 400; d = addDays(d, 1)) {
      if (d < year.start || d > year.end || !year.weekdays.includes(weekday(d))) continue;
      weekdays++;
      if (!dayOff(year, d)) added = false;
    }
    if (!weekdays) continue; // only a weekend: nothing to take off
    out.push({ id, label: e.label || 'Day off', from: e.from, to, added, repeats: !!e.repeats });
  }
  return out.sort((a, b) => a.from.localeCompare(b.from));
}

/* ---------- Google Calendar ---------- */

const sig = (e) => JSON.stringify([e.date, e.summary, e.description]);

/**
 * What sending to Google Calendar would do. `links` is what was sent before:
 * {calendarId, events: {lessonId: {eventId, sig}}}. A lesson in the range that isn't linked yet is
 * created; a linked lesson whose date or text changed is updated (wherever it now is); a linked lesson
 * that was removed or unscheduled has its event deleted. Linked lessons in other classes than those
 * chosen are left alone.
 */
export function googlePlan({ year, lessons, courses = [], from, to, classIds = [], links = null }) {
  const linked = links?.events ?? {};
  const byId = new Map(lessons.map((l) => [l.id, l]));
  const create = [], update = [], remove = [];
  let same = 0;
  for (const l of lessonsIn({ year, lessons, from, to, classIds })) {
    if (linked[l.id]) continue;
    create.push({ lessonId: l.id, event: lessonEvent(year, l, courses) });
  }
  for (const [lessonId, link] of Object.entries(linked)) {
    const l = byId.get(lessonId);
    if (l && classIds.length && !classIds.includes(l.classId)) continue;
    if (!l || l.removed || !l.date || !year.classes.some((c) => c.id === l.classId)) { remove.push({ lessonId, eventId: link.eventId }); continue; }
    const e = lessonEvent(year, l, courses);
    if (sig(e) !== link.sig) update.push({ lessonId, eventId: link.eventId, event: e }); else same++;
  }
  return { create, update, remove, same };
}

/** The connector input for an event (all day: the end is the day after). */
export const eventInput = (calendarId, e) => ({
  ...(calendarId ? { calendarId } : {}), summary: e.summary, description: e.description,
  startTime: `${e.date}T00:00:00`, endTime: `${addDays(e.date, 1)}T00:00:00`, allDay: true,
  availability: 'AVAILABILITY_FREE', notificationLevel: 'NONE',
});

/** The event id in a create_event answer, whatever shape the connector gives it. */
export function eventIdOf(payload) {
  if (!payload) return null;
  if (typeof payload === 'string') { try { return eventIdOf(JSON.parse(payload)); } catch { return /\bid["']?\s*[:=]\s*["']?([\w-]{5,})/.exec(payload)?.[1] ?? null; } }
  return payload.id ?? payload.eventId ?? payload.event?.id ?? payload.event?.eventId ?? null;
}

/** The calendars in a list_calendars answer: [{id, name, primary}]. */
export function calendarsOf(payload) {
  let p = payload;
  if (typeof p === 'string') { try { p = JSON.parse(p); } catch { return []; } }
  const list = Array.isArray(p) ? p : p?.calendars ?? p?.items ?? [];
  return list.map((c) => ({ id: c.id ?? c.calendarId, name: c.summaryOverride ?? c.summary ?? c.name ?? c.id, primary: !!c.primary, writable: !c.accessRole || ['owner', 'writer'].includes(c.accessRole) }))
    .filter((c) => c.id && c.writable);
}

/**
 * Carry out a plan through `call(tool, input)` (the page's connector call), one event at a time, and
 * return the links to keep. A failure stops the run: what was done is kept, and the error is returned.
 * @returns {Promise<{links: object, done: {created: number, updated: number, removed: number}, error: object|null}>}
 */
export async function sendToGoogle(plan, { call, calendarId = null, links = null, onProgress = () => {} }) {
  const events = { ...(links?.calendarId === calendarId ? links?.events ?? {} : {}) };
  const done = { created: 0, updated: 0, removed: 0 };
  const total = plan.create.length + plan.update.length + plan.remove.length;
  let n = 0, error = null;
  const tick = () => onProgress(++n, total);
  try {
    for (const r of plan.remove) {
      try { await call('delete_event', { ...(calendarId ? { calendarId } : {}), eventId: r.eventId, notificationLevel: 'NONE' }); }
      catch (e) { if (e?.code !== 'tool_error') throw e; } // already gone in Google: nothing to remove
      delete events[r.lessonId]; done.removed++; tick();
    }
    for (const u of plan.update) {
      const { calendarId: _c, ...input } = eventInput(calendarId, u.event);
      try {
        await call('update_event', { ...(calendarId ? { calendarId } : {}), eventId: u.eventId, ...input });
        events[u.lessonId] = { eventId: u.eventId, sig: sig(u.event) }; done.updated++;
      } catch (e) {
        if (e?.code !== 'tool_error') throw e;
        // Deleted in Google by hand: make it again.
        const id = eventIdOf((await call('create_event', eventInput(calendarId, u.event)))?.payload);
        if (id) { events[u.lessonId] = { eventId: id, sig: sig(u.event) }; done.created++; } else delete events[u.lessonId];
      }
      tick();
    }
    for (const c of plan.create) {
      const id = eventIdOf((await call('create_event', eventInput(calendarId, c.event)))?.payload);
      if (id) events[c.lessonId] = { eventId: id, sig: sig(c.event) };
      done.created++; tick();
    }
  } catch (e) { error = e; }
  return { links: { v: 1, kind: 'planner-calendar', calendarId, events }, done, error };
}

/** A connector failure in plain words, with what fixes it. */
export function googleProblem(e) {
  const code = e?.code;
  if (code === 'needs_reauth') return 'Your Google Calendar connection has run out. Reconnect Google Calendar in Claude (Settings, Connectors), then send again.';
  if (code === 'server_not_connected' || code === 'selection_required') return "Google Calendar isn't connected to your Claude account. Connect it in Claude (Settings, Connectors), then send again.";
  if (code === 'not_in_manifest' || code === 'approval_required' || code === 'consent_required') return 'Content Factory needs your OK to use your Google Calendar. Send again and allow it when Claude asks.';
  if (code === 'blocked_by_policy') return "Google Calendar isn't available to Content Factory for your account.";
  if (code === 'server_unavailable' || code === 'upstream_error') return 'Google Calendar didn\'t answer just now. Some events may have gone out: send again in a minute and it carries on without making copies.';
  if (code === 'not_granted' || code === 'capability_disabled' || code === 'capability_removed' || code === 'held_export') return "This copy of Content Factory can't reach your connectors. Use Download a calendar file instead.";
  return `Google Calendar said: ${String(e?.message ?? e).slice(0, 200)}`;
}
