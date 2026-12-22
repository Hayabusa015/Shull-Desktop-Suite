/* A PDF of the plans (plan §10, playbook D4): a day, a week, a month or a unit, for one class or all.
 *
 * Two parts, both pure:
 *   - printModel: which lessons go on the page and what each one says, in plain data.
 *   - pdfBytes: that model drawn as a small, self-contained PDF (letter paper, Helvetica, the course
 *     colors from WorkWork's brand tokens). No library: the fonts are PDF's own standard fonts, so
 *     nothing is downloaded and the same bytes come out at home, at work and in a test.
 * Lesson plans hold no student names or records (plan §10, Privacy). */
import { addDays, mondayOf, weekday, dayOff, isSchoolDay, daysBetween, sequence, partsToText } from './planner.mjs';
import { dayLabel, lessonTitle } from './plannerview.mjs';
import { APP } from '../core/name.mjs';

export const SCOPES = [['day', 'Day'], ['week', 'Week'], ['month', 'Month'], ['unit', 'Unit']];
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/* WorkWork brand/tokens.json course colors (deep shades, readable on white), as 0..1 RGB. */
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
export const COURSE_INK = { chemistry: hex('#B84100'), physics: hex('#896107'), geology: hex('#0E766A') };
const COURSE_BAR = { chemistry: hex('#FF6B1A'), physics: hex('#F5B82E'), geology: hex('#16B8A6') };
const INK = hex('#1F2328'), MUTED = hex('#5B636B'), RULE = hex('#D0D5DA');

/** The first and last day a scope covers around `date`. */
export function scopeRange(year, scope, date) {
  const d = date < year.start ? year.start : date > year.end ? year.end : date;
  if (scope === 'day') return { from: d, to: d };
  if (scope === 'week') { const m = mondayOf(d); return { from: m, to: addDays(m, 6) }; }
  if (scope === 'month') {
    const from = `${d.slice(0, 7)}-01`;
    const to = new Date(Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)), 0)).toISOString().slice(0, 10);
    return { from, to };
  }
  return { from: year.start, to: year.end };
}

/** One lesson's lines: the template's fields in order, as label and text, leaving out what's empty. */
function lessonLines(year, l, courses) {
  const cls = year.classes.find((c) => c.id === l.classId);
  const tpl = year.templates.find((t) => t.id === cls?.templateId) ?? year.templates[0];
  const out = [];
  for (const f of tpl?.fields ?? []) {
    if (f.kind === 'section' || f.id === 'topic') continue;
    if (f.kind === 'standards') { if (l.standards?.length) out.push([f.label, l.standards.join(', ')]); continue; }
    const v = f.kind === 'parts' ? partsToText(l.fields?.[f.id]) : String(l.fields?.[f.id] ?? '').trim();
    if (v) out.push([f.label + (f.kind === 'ican' && l.drafts?.includes(f.id) ? ' (draft)' : ''), v]);
  }
  if (l.status !== 'planned') out.push(['Status', l.status[0].toUpperCase() + l.status.slice(1)]);
  void courses;
  return out;
}

function sectionName(l, courses) {
  const s = l.section;
  if (!s) return '';
  const u = courses.find((c) => c.slug === s.course)?.units.find((x) => x.number === s.unit);
  const sec = s.code ? u?.sections.find((x) => x.code === s.code) : null;
  return s.code ? `${s.code}${sec ? ` ${sec.title}` : ''}` : `Unit ${s.unit}${u ? `: ${u.title}` : ''}`;
}

/**
 * What a PDF shows.
 * @param scope 'day' | 'week' | 'month' | 'unit'
 * @param classIds the classes to include (all when empty)
 * @param unit for the unit scope: {course, unit}
 * @returns {{title: string, subtitle: string, filename: string, blocks: object[], count: number}}
 */
export function printModel({ year, lessons, courses = [], scope = 'week', date, classIds = [], unit = null }) {
  const classes = year.classes.filter((c) => !classIds.length || classIds.includes(c.id));
  const live = lessons.filter((l) => !l.removed && classes.some((c) => c.id === l.classId));
  const who = classes.length === 1 ? classes[0].name : classes.length === year.classes.length ? 'All classes' : classes.map((c) => c.name).join(', ');
  const blocks = [];
  let title, file, count = 0;
  const lessonBlock = (l, head) => {
    count++;
    const cls = year.classes.find((c) => c.id === l.classId);
    return { kind: 'lesson', course: cls?.course ?? '', head, title: lessonTitle(l, courses), section: sectionName(l, courses), lines: lessonLines(year, l, courses) };
  };
  if (scope === 'unit') {
    if (!unit) throw new Error('Pick a unit to print.');
    const course = courses.find((c) => c.slug === unit.course);
    const u = course?.units.find((x) => x.number === Number(unit.unit));
    title = `${course?.name ?? unit.course} Unit ${unit.unit}${u ? `: ${u.title}` : ''}`;
    file = `${course?.name ?? unit.course} Unit ${unit.unit} plans`;
    for (const cls of classes.filter((c) => c.course === unit.course)) {
      const seq = sequence(live, cls.id).filter((l) => l.section?.course === unit.course && l.section?.unit === Number(unit.unit));
      if (!seq.length) continue;
      blocks.push({ kind: 'heading', text: cls.name, course: cls.course });
      for (const l of seq) blocks.push(lessonBlock(l, l.date ? dayLabel(l.date) : 'Unscheduled'));
    }
  } else {
    const { from, to } = scopeRange(year, scope, date);
    title = scope === 'day' ? dayLabel(from) : scope === 'week' ? `Week of ${dayLabel(from)}` : `${MONTHS_LONG[Number(from.slice(5, 7)) - 1]} ${from.slice(0, 4)}`;
    file = scope === 'day' ? `Plans ${from}` : scope === 'week' ? `Plans week of ${from}` : `Plans ${from.slice(0, 7)}`;
    for (const day of daysBetween(from, to)) {
      if (!year.weekdays.includes(weekday(day))) continue;
      const off = dayOff(year, day);
      if (off) { if (scope !== 'month' || off.from === day) blocks.push({ kind: 'note', text: `${dayLabel(day)}: ${off.label}` }); continue; }
      if (!isSchoolDay(year, day)) continue;
      const short = year.shortDays.find((s) => s.date === day);
      const todays = classes.flatMap((cls) => sequence(live, cls.id).filter((l) => l.date === day));
      if (!todays.length) continue;
      if (scope !== 'day') blocks.push({ kind: 'heading', text: `${dayLabel(day)}${short ? ` · ${short.label}` : ''}` });
      for (const l of todays) blocks.push(lessonBlock(l, year.classes.find((c) => c.id === l.classId)?.name ?? ''));
    }
  }
  if (!count) blocks.push({ kind: 'note', text: 'No lessons are planned here yet.' });
  const safe = (s) => s.replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim();
  return { title, subtitle: `${who} · ${year.label}`, filename: `${safe(file)}${classes.length === 1 ? ` - ${safe(classes[0].name)}` : ''}.pdf`, blocks, count };
}

/* ---------- drawing ---------- */

/* Helvetica and Helvetica-Bold advance widths (1/1000 em) for ASCII 32..126, from the standard AFM
 * metrics, and for the WinAnsi characters below. */
const W = {
  F1: [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584],
  F2: [278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584],
};
const EXTRA_W = {
  F1: { 133: 1000, 145: 222, 146: 222, 147: 333, 148: 333, 149: 350, 150: 556, 151: 1000, 176: 400, 177: 584, 178: 333, 179: 333, 181: 556, 183: 278, 215: 584, 233: 556 },
  F2: { 133: 1000, 145: 278, 146: 278, 147: 500, 148: 500, 149: 350, 150: 556, 151: 1000, 176: 400, 177: 584, 178: 333, 179: 333, 181: 611, 183: 278, 215: 584, 233: 556 },
};
/* Unicode -> WinAnsi code for the characters WinAnsi has outside Latin-1, and plain stand-ins for a few it lacks. */
const WIN = { '…': 133, '‘': 145, '’': 146, '“': 147, '”': 148, '•': 149, '–': 150, '—': 151, 'μ': 181 };
const STAND_IN = { '→': '->', '←': '<-', '⇒': '=>', '≥': '>=', '≤': '<=', '≈': '~', '≠': '!=', 'Δ': 'Delta ', '∆': 'Delta ', '\t': ' ', ' ': ' ' };

/** A string as WinAnsi codes (an array of 0..255). Characters it can't show become "?". */
export function winAnsi(text) {
  const out = [];
  for (const ch of String(text ?? '').replace(/[→←⇒≥≤≈≠Δ∆\t ]/g, (c) => STAND_IN[c])) {
    const c = ch.codePointAt(0);
    if (c >= 32 && c <= 126) out.push(c);
    else if (WIN[ch]) out.push(WIN[ch]);
    else if (c >= 160 && c <= 255) out.push(c);
    else if (ch === '\n' || ch === '\r') out.push(32);
    else out.push(63);
  }
  return out;
}
const width = (codes, font, size) => codes.reduce((s, c) => s + (c >= 32 && c <= 126 ? W[font][c - 32] : EXTRA_W[font][c] ?? 556), 0) * size / 1000;
const pdfStr = (codes) => `(${codes.map((c) => (c === 40 || c === 41 || c === 92 ? `\\${String.fromCharCode(c)}` : c < 32 || c > 126 ? `\\${c.toString(8).padStart(3, '0')}` : String.fromCharCode(c))).join('')})`;

/** Break text into lines no wider than `max` points (whole words; a word too long is cut). */
export function wrap(text, font, size, max) {
  const lines = [];
  for (const para of String(text ?? '').split(/\r?\n/)) {
    let line = [];
    for (const word of para.split(/\s+/).filter(Boolean)) {
      let w = winAnsi(word);
      const tryLine = line.length ? [...line, 32, ...w] : w;
      if (width(tryLine, font, size) <= max) { line = tryLine; continue; }
      if (line.length) lines.push(line);
      while (width(w, font, size) > max) { let n = w.length; while (n > 1 && width(w.slice(0, n), font, size) > max) n--; lines.push(w.slice(0, n)); w = w.slice(n); }
      line = w;
    }
    lines.push(line);
  }
  return lines;
}

const PAGE = { w: 612, h: 792, m: 54 };
const n2 = (x) => (Math.round(x * 100) / 100).toString();

/**
 * The model drawn as a PDF.
 * @param made the date printed in the footer
 * @returns {Uint8Array} ASCII bytes
 */
export function pdfBytes(model, { made = '' } = {}) {
  const pages = [];
  let ops = [], y = 0;
  const text = (codes, x, yy, font, size, rgb = INK) => ops.push(`${rgb.map(n2).join(' ')} rg BT /${font} ${size} Tf ${n2(x)} ${n2(yy)} Td ${pdfStr(codes)} Tj ET`);
  const rect = (x, yy, w, h, rgb) => ops.push(`${rgb.map(n2).join(' ')} rg ${n2(x)} ${n2(yy)} ${n2(w)} ${n2(h)} re f`);
  const line = (x1, y1, x2, rgb) => ops.push(`${rgb.map(n2).join(' ')} RG 0.6 w ${n2(x1)} ${n2(y1)} m ${n2(x2)} ${n2(y1)} l S`);
  const inner = PAGE.w - 2 * PAGE.m;
  const newPage = () => {
    if (ops.length) pages.push(ops);
    ops = []; y = PAGE.h - PAGE.m;
    text(winAnsi('SHULL SCIENCE · LESSON PLANS'), PAGE.m, y - 8, 'F2', 8, MUTED);
    y -= 26;
    text(winAnsi(model.title), PAGE.m, y - 16, 'F2', 18);
    y -= 24;
    text(winAnsi(model.subtitle), PAGE.m, y - 10, 'F1', 10, MUTED);
    y -= 18;
    line(PAGE.m, y, PAGE.w - PAGE.m, RULE);
    y -= 14;
  };
  const room = (h) => { if (y - h < PAGE.m + 24) newPage(); };
  newPage();
  for (const b of model.blocks) {
    if (b.kind === 'heading') {
      room(40);
      y -= 6;
      text(winAnsi(b.text), PAGE.m, y - 12, 'F2', 12, COURSE_INK[b.course] ?? INK);
      y -= 20;
    } else if (b.kind === 'note') {
      const ls = wrap(b.text, 'F1', 10, inner);
      room(ls.length * 13 + 6);
      for (const l of ls) { text(l, PAGE.m, y - 10, 'F1', 10, MUTED); y -= 13; }
      y -= 6;
    } else if (b.kind === 'lesson') {
      const x = PAGE.m + 10, w = inner - 10;
      const head = wrap(b.head, 'F1', 8.5, w), title = wrap(b.title, 'F2', 11.5, w);
      const sec = b.section ? wrap(b.section, 'F1', 9, w) : [];
      const rows = b.lines.map(([label, v]) => ({ label: winAnsi(label), lines: wrap(v, 'F1', 9.5, w - 92) }));
      const first = head.length * 11 + title.length * 14 + sec.length * 12 + (rows[0] ? rows[0].lines.length * 12.5 : 0) + 8;
      room(first);
      let top = y;
      const bar = () => rect(PAGE.m, y, 3, top - y, COURSE_BAR[b.course] ?? RULE);
      for (const l of head) { text(l, x, y - 8.5, 'F1', 8.5, MUTED); y -= 11; }
      for (const l of title) { text(l, x, y - 11.5, 'F2', 11.5); y -= 14; }
      for (const l of sec) { text(l, x, y - 9, 'F1', 9, COURSE_INK[b.course] ?? MUTED); y -= 12; }
      y -= 2;
      for (const r of rows) {
        if (y - r.lines.length * 12.5 < PAGE.m + 24) { bar(); newPage(); top = y; }
        text(r.label, x, y - 9.5, 'F2', 9, MUTED);
        r.lines.forEach((l, i) => text(l, x + 92, y - 9.5 - i * 12.5, 'F1', 9.5));
        y -= r.lines.length * 12.5 + 2;
      }
      bar();
      y -= 12;
    }
  }
  pages.push(ops);
  // Footers, now the page count is known.
  pages.forEach((p, i) => {
    const foot = winAnsi(`Page ${i + 1} of ${pages.length}`);
    p.push(`${MUTED.map(n2).join(' ')} rg BT /F1 8 Tf ${n2(PAGE.w - PAGE.m - width(foot, 'F1', 8))} ${n2(PAGE.m - 18)} Td ${pdfStr(foot)} Tj ET`);
    if (made) p.push(`${MUTED.map(n2).join(' ')} rg BT /F1 8 Tf ${n2(PAGE.m)} ${n2(PAGE.m - 18)} Td ${pdfStr(winAnsi(`Made with ${APP} · ${made}`))} Tj ET`);
  });

  // Objects: 1 catalog, 2 pages, 3 Helvetica, 4 Helvetica-Bold, 5 info, then a page and its content each.
  const objs = [];
  const kids = pages.map((_, i) => `${6 + i * 2} 0 R`).join(' ');
  objs[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objs[2] = `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`;
  objs[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  objs[4] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>';
  objs[5] = `<< /Title ${pdfStr(winAnsi(model.title))} /Creator (${APP}) >>`;
  pages.forEach((p, i) => {
    const content = p.join('\n');
    objs[6 + i * 2] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE.w} ${PAGE.h}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${7 + i * 2} 0 R >>`;
    objs[7 + i * 2] = `<< /Length ${content.length} >>\nstream\n${content}\nendstream`;
  });
  // Plain ASCII throughout (other characters are escaped in the strings), so the file can be written as text.
  let out = '%PDF-1.4\n';
  const offsets = [];
  for (let i = 1; i < objs.length; i++) { offsets[i] = out.length; out += `${i} 0 obj\n${objs[i]}\nendobj\n`; }
  const xref = out.length;
  out += `xref\n0 ${objs.length}\n0000000000 65535 f \n${offsets.slice(1).map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  const bytes = new Uint8Array(out.length);
  for (let i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i) & 0xff;
  return bytes;
}
