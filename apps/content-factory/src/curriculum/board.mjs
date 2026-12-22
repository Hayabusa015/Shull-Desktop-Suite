/* The curriculum editor's logic (plan §11, playbook E1): a board per course, the edits Matt makes on it,
 * and the exact DECISIONS.md change those edits mean.
 *
 * Nothing here keeps a unit list. The board is read from the course's DECISIONS.md text with WorkWork's
 * own parser (app/curriculum.mjs, handed in as `cur`), and the new text it proposes is checked by running
 * that same parser over it: Apply is refused unless WorkWork reads back exactly what the board shows.
 *
 * Only the lines that list units and sections are rewritten, in the course's own format (each course's
 * roadmap is written differently, and each is kept as it is). Everything else in the file stays byte for
 * byte; lines elsewhere that mention a code that changes are listed in the knock-on report, never edited.
 *
 * Codes follow position. A section dropped at position 3 of Unit 4 becomes 4.3, and the sections after it
 * move up one. When a section leaves a unit (moved or removed), its old code is either retired ("never
 * reused", as Chemistry already does) or the gap is closed, as Matt chooses on the board. A retired code
 * is never given to another section. */
import { APP } from '../core/name.mjs';

const lf = (t) => String(t).replace(/\r\n?/g, '\n');

/* ---------- reading the roadmap ---------- */

// The heading shapes Content Factory can rewrite, one per course format. WorkWork's parser decides what
// a heading is and what it says; these only find the parts around the title and count so the line can be
// written back the same way. A heading WorkWork reads that none of these fit is shown locked.
const SHAPES = {
  hash: { re: /^###\s+U(\d{1,2})\s*·\s*(.+?)\s*—\s*(\d+)\s+sections?\b(.*)$/, write: (n, t, live) => `### U${n} · ${t} — ${live} section${live === 1 ? '' : 's'}` },
  dot: { re: /^\*\*U(\d{1,2})\s*·\s*([^*]+?)\*\*\s*—\s*(\d+)\s+sections?\b(.*)$/, write: (n, t, live) => `**U${n} · ${t}** — ${live} section${live === 1 ? '' : 's'}` },
  paren: {
    re: /^\*\*U(\d{1,2})\s+([^*]+?)\*\*\s*\((\d+)\s+sections?(?:\s+codes?,\s*\d+\s+taught)?\)(.*)$/,
    write: (n, t, live, all) => `**U${n} ${t}** (${all > live ? `${all} section codes, ${live} taught` : `${live} section${live === 1 ? '' : 's'}`})`,
  },
};
// Sections are backticked in the hash and dot formats, plain in the paren format.
const TICKS = { hash: true, dot: true, paren: false };

const CODE_PIECE = /^\s*`?(\d{1,2})\.(\d)`?\s+(.+?)\s*$/;
const RETIRED = /(?:^\s*[—–-]\s*retired\b|[—–-]\s*(?:retired|folded|dropped)\b)/i;

/** Lines that end a unit's block: the next unit, a phase heading, the section count, the end of the map. */
const isPhase = (l) => /^###\s+Phase\b/.test(l);
const isCount = (l) => /^\*\*Section count/i.test(l);
/** A unit's section list is the run of lines under its heading up to a blank line, a quote or a note. */
const isListLine = (l) => l.trim() !== '' && !/^\s*[>*#]/.test(l);

/**
 * WorkWork's parser reads the text after a unit's last section (a note, the section count, the next part of
 * the file) into that section's title. The board compares titles allowing for that, so those units can be
 * edited, and the knock-on report says where WorkWork's reading carries extra text.
 */
export const sameTitle = (ww, title, last) => ww === title || (last && ww.startsWith(`${title} `) && !ww.slice(title.length).includes('·'));

/** WorkWork's own reading of one line: a unit heading, or null. */
function headingOf(cur, course, line) {
  if (!/^(###|\*\*)\s*U\d/.test(line)) return null;
  const u = cur.parseCurriculum(line, course).units;
  return u.length === 1 ? u[0] : null;
}

/** The map region's line range [start, end): from its "## Curriculum map" heading to the next "## ". */
function mapRange(lines) {
  const start = lines.findIndex((l) => /^##\s+Curriculum map/.test(l));
  if (start < 0) return null;
  let end = lines.findIndex((l, i) => i > start && /^##\s(?!#)/.test(l));
  if (end < 0) end = lines.length;
  return { start, end };
}

/** One piece of a unit's section list. */
function readPiece(raw, unit) {
  const m = raw.match(CODE_PIECE);
  if (!m || Number(m[1]) !== unit) return null;
  const slot = Number(m[2]);
  if (RETIRED.test(m[3])) {
    // Keep what follows the code ("— RETIRED, never reused", "Isotopes — FOLDED into 1.3, …") to write back.
    return { kind: 'retired', slot, tail: m[3].replace(/`EXT`/g, '').trim() };
  }
  const ext = /`EXT`/.test(m[3]);
  const title = m[3].replace(/`EXT`/g, '').replace(/\s{2,}/g, ' ').trim();
  return { kind: 'live', slot, title, ext };
}

/**
 * Read one course's roadmap for the board.
 * @returns {{course, eol, lines: string[], range, blocks: object[], units: object[], problem: string|null}}
 * A unit is {number, title, sections:[{code,title,ext}], retired:[{slot, tail}], shape, suffix, extra:[], locked, why}.
 */
export function readRoadmap(cur, course, text) {
  const eol = /\r\n/.test(text) ? '\r\n' : '\n';
  const lines = lf(text).split('\n');
  const range = mapRange(lines);
  if (!range) return { course, eol, lines, range: null, blocks: [], units: [], problem: `courses/${course}/DECISIONS.md has no "## Curriculum map" section.` };
  const official = new Map(cur.curriculum(text, course).units.map((u) => [u.unit, u]));
  const parsed = new Map(cur.parseCurriculum(text, course).units.map((u) => [u.unit, u]));
  const heads = [];
  for (let i = range.start + 1; i < range.end; i++) {
    const h = headingOf(cur, course, lines[i]);
    if (h) heads.push({ i, h });
  }
  const blocks = heads.map(({ i, h }, k) => {
    let end = k + 1 < heads.length ? heads[k + 1].i : range.end;
    for (let j = i + 1; j < end; j++) if (isPhase(lines[j]) || isCount(lines[j])) { end = j; break; }
    let listEnd = i + 1;
    while (listEnd < end && isListLine(lines[listEnd])) listEnd++;
    return { head: i, listEnd, end, number: h.unit };
  });
  const units = blocks.map((b) => {
    const line = lines[b.head];
    const shapeName = Object.keys(SHAPES).find((s) => SHAPES[s].re.test(line)) ?? null;
    const m = shapeName ? line.match(SHAPES[shapeName].re) : null;
    const pieces = lines.slice(b.head + 1, b.listEnd).join(' ').split('·').map((p) => readPiece(p, b.number)).filter(Boolean);
    const live = pieces.filter((p) => p.kind === 'live');
    const off = official.get(b.number), raw = parsed.get(b.number);
    const unit = {
      number: b.number,
      title: raw?.title ?? (m ? m[2].trim() : ''),
      sections: live.map((p) => ({ code: `${b.number}.${p.slot}`, title: p.title, ext: p.ext })),
      retired: pieces.filter((p) => p.kind === 'retired').map((p) => ({ slot: p.slot, tail: p.tail })),
      shape: shapeName,
      suffix: m ? m[4] : '',
      extra: lines.slice(b.listEnd, b.end),
      locked: false,
      why: null,
    };
    // The board edits a unit only when its own reading agrees with WorkWork's, piece for piece.
    const same = off && raw && !off.warning && !raw.warning
      && live.length === off.sections.length
      && live.every((p, k) => `${b.number}.${p.slot}` === off.sections[k].code && sameTitle(off.sections[k].title, p.title, k === live.length - 1) && p.ext === !!off.sections[k].ext);
    if (!shapeName) { unit.locked = true; unit.why = `Its heading is written in a way ${APP} can't rewrite yet.`; }
    else if (!same) { unit.locked = true; unit.why = off?.warning ?? raw?.warning ?? `${APP} reads this unit's list differently from WorkWork, so it won't rewrite it.`; }
    return unit;
  });
  return { course, eol, lines, range, blocks, units, problem: null };
}

/* ---------- the board's model and the edits on it ---------- */

let seq = 0;
const newKey = (p) => `${p}${Date.now().toString(36)}${(seq++).toString(36)}`;

/** The board as read: units and sections keyed by what they were, so codes can be worked out afresh. */
export function boardFrom(roadmap) {
  return {
    course: roadmap.course,
    first: roadmap.units.length ? roadmap.units[0].number : 1,
    policy: 'retire',
    units: roadmap.units.map((u) => ({
      key: `u${u.number}`, from: u.number, title: u.title, locked: u.locked, why: u.why,
      retired: u.retired.map((r) => ({ ...r })),
      sections: u.sections.map((s) => ({ key: `s${s.code}`, from: s.code, title: s.title, ext: s.ext })),
    })),
  };
}

const findSection = (board, key) => {
  for (const u of board.units) {
    const i = u.sections.findIndex((s) => s.key === key);
    if (i >= 0) return { unit: u, index: i, section: u.sections[i] };
  }
  return null;
};
const unitOf = (board, key) => board.units.find((u) => u.key === key) ?? null;
const clone = (b) => JSON.parse(JSON.stringify(b));
const cleanTitle = (t) => String(t ?? '').replace(/[`*·|]/g, '').replace(/\s+/g, ' ').trim();

function guard(u, what) { if (u.locked) throw new Error(`U${u.from} is locked: ${u.why}`); if (!what) throw new Error('Nothing to change.'); }

/**
 * Apply one edit and return the new board (the old one is left as it was). Edits:
 * {op:'move-section', key, to, index} · {op:'move-unit', key, index} · {op:'rename-unit', key, title}
 * {op:'rename-section', key, title} · {op:'add-section', to, title, key?} · {op:'add-unit', title, key?}
 * {op:'remove-section', key} · {op:'remove-unit', key} · {op:'policy', value:'retire'|'close'}
 */
export function edit(board, e) {
  const b = clone(board);
  switch (e.op) {
    case 'move-section': {
      const at = findSection(b, e.key), to = unitOf(b, e.to);
      if (!at || !to) throw new Error('That section or unit is no longer on the board.');
      guard(at.unit, true); guard(to, true);
      at.unit.sections.splice(at.index, 1);
      const i = Math.max(0, Math.min(Number.isInteger(e.index) ? e.index : to.sections.length, to.sections.length));
      to.sections.splice(i, 0, at.section);
      return b;
    }
    case 'move-unit': {
      const i = b.units.findIndex((u) => u.key === e.key);
      if (i < 0) throw new Error('That unit is no longer on the board.');
      const [u] = b.units.splice(i, 1);
      b.units.splice(Math.max(0, Math.min(e.index, b.units.length)), 0, u);
      // A locked unit can't be rewritten, so its number can't change either.
      const moved = numbered(b).filter((x) => x.locked && x.number !== x.from);
      if (moved.length) throw new Error(`U${moved[0].from} is locked, so its number can't change: ${moved[0].why}`);
      return b;
    }
    case 'rename-unit': {
      const u = unitOf(b, e.key), t = cleanTitle(e.title);
      if (!u) throw new Error('That unit is no longer on the board.');
      guard(u, t);
      u.title = t;
      return b;
    }
    case 'rename-section': {
      const at = findSection(b, e.key), t = cleanTitle(e.title);
      if (!at) throw new Error('That section is no longer on the board.');
      guard(at.unit, t);
      at.section.title = t;
      return b;
    }
    case 'add-section': {
      const to = unitOf(b, e.to), t = cleanTitle(e.title);
      if (!to) throw new Error('That unit is no longer on the board.');
      guard(to, t);
      to.sections.push({ key: e.key ?? newKey('n'), from: null, title: t, ext: false });
      return b;
    }
    case 'add-unit': {
      const t = cleanTitle(e.title);
      if (!t) throw new Error('Give the unit a title.');
      b.units.push({ key: e.key ?? newKey('nu'), from: null, title: t, locked: false, why: null, retired: [], sections: [] });
      return b;
    }
    case 'remove-section': {
      const at = findSection(b, e.key);
      if (!at) throw new Error('That section is no longer on the board.');
      guard(at.unit, true);
      at.unit.sections.splice(at.index, 1);
      return b;
    }
    case 'remove-unit': {
      const i = b.units.findIndex((u) => u.key === e.key);
      if (i < 0) throw new Error('That unit is no longer on the board.');
      const u = b.units[i];
      guard(u, true);
      if (u.sections.length) throw new Error(`Move ${u.title}'s sections out first.`);
      if (u.retired.length) throw new Error(`${u.title} has retired codes, which are never reused, so it stays.`);
      b.units.splice(i, 1);
      const moved = numbered(b).filter((x) => x.locked && x.number !== x.from);
      if (moved.length) throw new Error(`U${moved[0].from} is locked, so its number can't change: ${moved[0].why}`);
      return b;
    }
    case 'policy':
      if (!['retire', 'close'].includes(e.value)) throw new Error(`Not a choice: ${e.value}`);
      b.policy = e.value;
      return b;
    default:
      throw new Error(`Not an edit: ${e.op}`);
  }
}

/** Replay saved edits on a fresh board. Edits that no longer fit (WorkWork changed) are dropped and counted. */
export function replay(board, edits) {
  let b = board, dropped = 0;
  const kept = [];
  for (const e of edits ?? []) {
    try { b = edit(b, e); kept.push(e); } catch { dropped++; }
  }
  return { board: b, edits: kept, dropped };
}

/** Unit numbers by position, from the course's first number. */
function numbered(board) {
  return board.units.map((u, i) => ({ ...u, number: board.first + i }));
}

/**
 * Work out every number and code: units by position; within a unit, retired slots stay where they are and
 * the live sections fill the other slots in order. A section that left its unit retires its old slot when
 * the policy is "retire".
 * @returns {{units: object[], codes: Map<string,string|null>, unitsMoved: Map<number,number|null>}}
 *   each unit {key, from, number, title, locked, why, retired:[{slot, tail}], sections:[{key, from, code, title, ext}]}
 */
export function resolve(board) {
  const where = new Map(); // section key -> unit key now
  for (const u of board.units) for (const s of u.sections) where.set(s.key, u.key);
  const units = numbered(board).map((u) => {
    const retired = u.retired.map((r) => ({ ...r }));
    if (board.policy === 'retire' && u.from != null) {
      // The unit's own sections, as first read, that are no longer in it.
      const original = board.original?.[u.key] ?? [];
      for (const o of original) {
        if (where.get(o.key) === u.key) continue;
        const slot = Number(o.from.split('.')[1]);
        if (!retired.some((r) => r.slot === slot)) retired.push({ slot, tail: '— RETIRED, never reused' });
      }
    }
    retired.sort((a, b) => a.slot - b.slot);
    const taken = new Set(retired.map((r) => r.slot));
    let slot = 0;
    const sections = u.sections.map((s) => {
      do slot++; while (taken.has(slot));
      return { ...s, code: `${u.number}.${slot}` };
    });
    return { key: u.key, from: u.from, number: u.number, title: u.title, locked: u.locked, why: u.why, retired, sections };
  });
  const codes = new Map(), unitsMoved = new Map();
  const now = new Map();
  for (const u of units) for (const s of u.sections) if (s.from) now.set(s.from, s.code);
  for (const key of Object.keys(board.original ?? {})) {
    for (const o of board.original[key]) codes.set(o.from, now.get(o.from) ?? null);
  }
  for (const n of board.originalUnits ?? []) unitsMoved.set(n, null);
  for (const u of units) if (u.from != null) unitsMoved.set(u.from, u.number);
  return { units, codes, unitsMoved };
}

/** A board that remembers what it started from, so resolve() can tell which sections left which unit. */
export function startBoard(roadmap) {
  const b = boardFrom(roadmap);
  b.original = Object.fromEntries(b.units.map((u) => [u.key, u.sections.map((s) => ({ key: s.key, from: s.from }))]));
  b.originalUnits = b.units.map((u) => u.from);
  return b;
}

/* ---------- writing the change ---------- */

/**
 * Lay a unit's pieces out on lines of about `width`, whole pieces where they fit (a line ends with " ·"),
 * breaking inside a piece only when it can't fit on a line of its own. A line never starts like a quote,
 * a note or a heading, so WorkWork reads it as part of the list.
 */
function wrap(pieces, width = 100) {
  const out = [];
  let line = '';
  const words = (t) => t.split(' ');
  for (let k = 0; k < pieces.length; k++) {
    const text = pieces[k] + (k < pieces.length - 1 ? ' ·' : '');
    const next = line ? `${line} ${text}` : text;
    if (next.length <= width) { line = next; continue; }
    if (line) { out.push(line); line = ''; }
    if (text.length <= width) { line = text; continue; }
    for (const w of words(text)) {
      const n = line ? `${line} ${w}` : w;
      if (line && n.length > width && !/^[>*#]/.test(w)) { out.push(line); line = w; } else line = n;
    }
  }
  if (line) out.push(line);
  return out;
}

/** A unit's heading and section list, in its course's format. */
export function writeUnit(u, shape, suffix = '') {
  const s = SHAPES[shape];
  const tick = TICKS[shape];
  const code = (c) => (tick ? `\`${c}\`` : c);
  const pieces = [
    ...u.sections.map((x) => ({ slot: Number(x.code.split('.')[1]), text: `${code(x.code)} ${x.title}${x.ext ? ' `EXT`' : ''}` })),
    ...u.retired.map((r) => ({ slot: r.slot, text: `${code(`${u.number}.${r.slot}`)} ${r.tail}` })),
  ].sort((a, b) => a.slot - b.slot);
  const all = pieces.length ? Math.max(...pieces.map((p) => p.slot)) : 0;
  const head = s.write(u.number, u.title, u.sections.length, u.retired.length ? all : u.sections.length) + suffix;
  return { head, list: pieces.length ? wrap(pieces.map((p) => p.text)) : [] };
}

/** Did this unit change in any way that shows in its lines? */
function changed(orig, u) {
  if (!orig) return true;
  if (orig.number !== u.number || orig.title !== u.title) return true;
  if (orig.retired.length !== u.retired.length || orig.retired.some((r, i) => r.slot !== u.retired[i].slot)) return true;
  if (orig.sections.length !== u.sections.length) return true;
  return orig.sections.some((s, i) => s.code !== u.sections[i].code || s.title !== u.sections[i].title || s.ext !== u.sections[i].ext);
}

/**
 * The new DECISIONS.md text for a board, with the lines it changes.
 * @returns {{text: string, lines: string[], units: object[], codes, unitsMoved}}
 */
export function proposedText(roadmap, board) {
  const r = resolve(board);
  const byNumber = new Map(roadmap.units.map((u, i) => [u.number, { u, block: roadmap.blocks[i] }]));
  const { lines, blocks } = roadmap;
  const out = [];
  const shapeOf = (u) => (u.from != null ? byNumber.get(u.from).u.shape : roadmap.units.at(-1)?.shape ?? 'dot');
  const emit = (u) => {
    const orig = u.from != null ? byNumber.get(u.from) : null;
    if (orig && !changed(orig.u, u)) return lines.slice(orig.block.head, orig.block.end);
    const { head, list } = writeUnit(u, shapeOf(u), orig ? orig.u.suffix : '');
    return orig ? [head, ...list, ...orig.u.extra] : [head, ...list, ''];
  };
  if (!blocks.length) throw new Error('The roadmap has no units to change.');
  let cursor = 0;
  blocks.forEach((b, i) => {
    out.push(...lines.slice(cursor, b.head));
    if (i < r.units.length) out.push(...emit(r.units[i]));
    cursor = b.end;
    // Units added beyond the last original one go straight after it, before whatever ends the map.
    if (i === blocks.length - 1) for (const u of r.units.slice(blocks.length)) {
      if (out.length && out.at(-1).trim() !== '') out.push('');
      out.push(...emit(u));
    }
  });
  out.push(...lines.slice(cursor));
  retitleMap(out, r.units);
  rekeyShortTitles(out, r);
  return { text: out.join(roadmap.eol), lines: out, ...r };
}

/** "## Curriculum map — CONFIRMED (Units 0–10, 47 sections)": the range and total, where the heading has them. */
function retitleMap(lines, units) {
  const i = lines.findIndex((l) => /^##\s+Curriculum map/.test(l));
  if (i < 0 || !units.length) return;
  const lo = units[0].number, hi = units.at(-1).number, total = units.reduce((n, u) => n + u.sections.length, 0);
  lines[i] = lines[i]
    .replace(/\(Units\s+\d+\s*[–-]\s*\d+/, (m) => m.replace(/\d+\s*[–-]\s*\d+/, `${lo}–${hi}`))
    .replace(/(\(Units[^)]*?,\s*)\d+(\s+sections\))/, `$1${total}$2`);
}

/** The "## Short titles" table follows its codes: a moved section keeps its short title under the new code. */
function rekeyShortTitles(lines, r) {
  const start = lines.findIndex((l) => /^##\s+Short titles/.test(l));
  if (start < 0) return;
  for (let i = start + 1; i < lines.length && !/^##\s(?!#)/.test(lines[i]); i++) {
    const m = lines[i].match(/^\|\s*(U\d{1,2}|\d{1,2}\.\d)\s*\|(.*)$/);
    if (!m) continue;
    if (m[1].startsWith('U')) {
      const n = Number(m[1].slice(1));
      if (!r.unitsMoved.has(n)) continue;
      const to = r.unitsMoved.get(n);
      if (to == null) { lines.splice(i, 1); i--; continue; }
      if (to !== n) lines[i] = `| U${to} |${m[2]}`;
    } else if (r.codes.has(m[1])) {
      const to = r.codes.get(m[1]);
      if (to == null) { lines.splice(i, 1); i--; continue; }
      if (to !== m[1]) lines[i] = `| ${to} |${m[2]}`;
    }
  }
}

/**
 * Does WorkWork read the new text back as exactly the board? The one test Apply depends on.
 * @returns {string[]} what differs, in plain words (empty when it matches)
 */
export function readsBack(cur, course, text, units) {
  const got = cur.curriculum(text, course).units;
  const bad = [];
  const want = units.filter((u) => u.sections.length);
  for (const u of cur.parseCurriculum(text, course).units) if (u.warning) bad.push(u.warning);
  if (got.length !== want.length) bad.push(`WorkWork would read ${got.length} units with sections; the board has ${want.length}.`);
  for (const w of want) {
    const g = got.find((x) => x.unit === w.number);
    if (!g) { bad.push(`WorkWork wouldn't find U${w.number}.`); continue; }
    if (g.title !== w.title) bad.push(`WorkWork would read U${w.number}'s title as "${g.title}".`);
    const ok = g.sections.length === w.sections.length && g.sections.every((s, k) => s.code === w.sections[k].code && sameTitle(s.title, w.sections[k].title, k === w.sections.length - 1));
    if (!ok) bad.push(`WorkWork would read U${w.number}'s sections as ${g.sections.map((s) => `${s.code} ${s.title}`).join(' | ') || 'none'}.`);
  }
  const known = cur.knownSections(text);
  for (const w of want) for (const s of w.sections) if (!known.has(s.code)) bad.push(`${s.code} wouldn't be a known code.`);
  return bad;
}

/**
 * The sections whose title WorkWork would read with extra text after it in the new text (see sameTitle).
 * File Butler and the Planner follow a moved section by its exact title, so a section that gains extra
 * text (because it became the last of its unit) won't be followed by title.
 * @returns {{code, title, read, gained: boolean}[]}
 */
export function extraText(cur, course, oldText, newText, units) {
  const read = (t) => new Map(cur.curriculum(t, course).units.flatMap((u) => u.sections.map((s) => [s.code, s.title])));
  const before = read(oldText), after = read(newText);
  const out = [];
  for (const u of units) for (const s of u.sections) {
    const r = after.get(s.code);
    if (r == null || r === s.title) continue;
    out.push({ code: s.code, title: s.title, read: r, gained: !s.from || before.get(s.from) === s.title });
  }
  return out;
}

/* ---------- showing the change ---------- */

/**
 * The line changes between two texts, as hunks with a little context.
 * @returns {{at: number, lines: {kind: ' '|'-'|'+', text: string}[]}[]} `at` is the 1-based old line number
 */
export function lineDiff(oldLines, newLines, context = 2) {
  let pre = 0;
  while (pre < oldLines.length && pre < newLines.length && oldLines[pre] === newLines[pre]) pre++;
  let post = 0;
  while (post < oldLines.length - pre && post < newLines.length - pre && oldLines[oldLines.length - 1 - post] === newLines[newLines.length - 1 - post]) post++;
  const a = oldLines.slice(pre, oldLines.length - post), b = newLines.slice(pre, newLines.length - post);
  // Longest common subsequence on what's left (the map region: small).
  const n = a.length, m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const ops = [];
  let i = 0, j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) { ops.push({ kind: ' ', text: a[i], o: pre + i }); i++; j++; }
    else if (i < n && (j >= m || dp[i + 1][j] >= dp[i][j + 1])) { ops.push({ kind: '-', text: a[i], o: pre + i }); i++; }
    else { ops.push({ kind: '+', text: b[j], o: pre + i }); j++; }
  }
  const all = [...oldLines.slice(Math.max(0, pre - context), pre).map((t, k) => ({ kind: ' ', text: t, o: Math.max(0, pre - context) + k })), ...ops,
    ...oldLines.slice(oldLines.length - post, oldLines.length - post + context).map((t, k) => ({ kind: ' ', text: t, o: oldLines.length - post + k }))];
  // Split into hunks wherever more than 2×context unchanged lines sit between changes.
  const hunks = [];
  let cur = null, quiet = 0;
  for (const op of all) {
    if (op.kind === ' ') {
      quiet++;
      if (cur && quiet > context * 2) { trimTail(cur, context); hunks.push(cur); cur = null; }
      if (cur) cur.lines.push(op);
      continue;
    }
    if (!cur) {
      cur = { at: 0, lines: [] };
      const back = all.slice(0, all.indexOf(op)).filter((x) => x.kind === ' ').slice(-Math.min(context, quiet));
      cur.lines.push(...back);
    }
    quiet = 0;
    cur.lines.push(op);
  }
  if (cur) { trimTail(cur, context); hunks.push(cur); }
  for (const h of hunks) h.at = (h.lines[0]?.o ?? 0) + 1;
  return hunks.map((h) => ({ at: h.at, lines: h.lines.map(({ kind, text }) => ({ kind, text })) }));
}
function trimTail(h, context) {
  let quiet = 0;
  for (let k = h.lines.length - 1; k >= 0 && h.lines[k].kind === ' '; k--) quiet++;
  if (quiet > context) h.lines.splice(h.lines.length - (quiet - context));
}

/** Old lines replaced and the new lines, exactly, for the change record (Current Rule / Proposed Rule). */
export function recordParts(hunks) {
  return hunks.map((h) => ({
    at: h.at,
    current: h.lines.filter((l) => l.kind !== '+').map((l) => l.text),
    proposed: h.lines.filter((l) => l.kind !== '-').map((l) => l.text),
  }));
}
