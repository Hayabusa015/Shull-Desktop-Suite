/* A template Matt laid out himself: what is on a worksheet, how much of it and how long it may run. Never what it
 * says or how it looks: Ember (WorkWork) writes the words and keeps the design rules.
 *
 * A template is a list of pieces. It starts from a page he already likes: WorkWork's own worksheet builder makes every
 * page from a spec file, and `startFrom` reads the pieces out of one. `planLines` puts them into a job's prompt in that
 * builder's own terms, `planFile` is the same as data for the document check (run/doccheck.mjs), and `layout` says how
 * the pieces fall on the paper, for the drawing on the screen (views/maker.mjs). Pure: no files, no page. */

/** The template a layout is for: WorkWork's worksheet, which practice sets are made from. */
export const WORKSHEET = 'worksheet';
export const PLAN_FILE = '.page-plan.json';
/** The spec a worksheet was built from, kept in its job folder: one for each document (r1, r2, …). */
export const specFile = (line) => `.page-spec.${line}.json`;

/**
 * The pieces. Those with `top` open a sheet, once each and in this order: WorkWork's builder prints them so. The rest go
 * anywhere below, as often as he likes.
 */
export const KINDS = {
  remember: { name: 'Remember box', top: 1, n: 2, word: ['bullet', 'bullets'], step: 'Bullets', min: 0, max: 5 },
  recall: { name: 'What they already know', top: 2, n: 2, word: ['reminder', 'reminders'], step: 'Reminders', min: 1, max: 5 },
  equations: { name: 'Equations', top: 3, n: 4, word: ['equation', 'equations'], step: 'Room for', min: 1, max: 12 },
  directions: { name: 'Directions', top: 4 },
  questions: { name: 'Problems', top: 5, n: 6, word: ['problem', 'problems'], step: 'How many', min: 1, max: 14 },
  table: { name: 'Fill-in table', n: 5, word: ['row', 'rows'], step: 'Rows', min: 1, max: 25, many: 'fill-in tables' },
  match: { name: 'Match', n: 5, word: ['pair', 'pairs'], step: 'Pairs', min: 3, max: 8, many: 'matches' },
  order: { name: 'Put in order', n: 5, word: ['item', 'items'], step: 'Items', min: 3, max: 8, many: 'put-in-orders' },
  label: { name: 'Picture to label', n: 5, word: ['label', 'labels'], step: 'Labels', min: 2, max: 9, many: 'pictures to label' },
  picture: { name: 'Picture to look at', many: 'pictures to look at' },
  blanks: { name: 'Fill in the blanks', n: 3, word: ['line', 'lines'], step: 'Lines', min: 1, max: 12, many: 'sets of blanks' },
  mc: { name: 'Multiple choice', n: 5, word: ['question', 'questions'], step: 'Questions', min: 2, max: 12, many: 'multiple choice sets' },
  lines: { name: 'Lines to write on', n: 1, word: ['question', 'questions'], step: 'Questions', min: 1, max: 4, many: 'sets of lines' },
};

/** The choices a piece can have beside its count, the first one its default. */
export const CHOICES = {
  work: [['medium', 'Medium box'], ['large', 'Large box'], ['small', 'Small box'], ['lines', 'Lines'], ['none', 'None']],
  room: [['medium', 'Medium'], ['small', 'Small'], ['large', 'Large'], ['draw', 'To draw in']],
  size: [['medium', 'Medium'], ['small', 'Small'], ['large', 'Large']],
};
export const COLS = { min: 2, max: 9 }, EACH = { min: 1, max: 6 }, NAME_MAX = 40, SAY_MAX = 240;

/** What each course's sheets must have and can't have: the checks in WorkWork's worksheet builder (check_profile), in Matt's words. */
export const COURSES = {
  physics: { name: 'Physics', must: ['recall', 'equations'], no: ['lines'],
    rule: 'Physics works in the lab notebook, so a sheet has no work boxes and no lines to write on. Every Physics sheet opens with what they already know and its equations.' },
  chemistry: { name: 'Chemistry', must: [], no: [], rule: 'Chemistry can use every piece. Problems run from easy to hard, as they do now.' },
  geology: { name: 'Geology', must: [], no: ['equations', 'questions'], one: ['label', 'match', 'order', 'table'],
    rule: 'Geology has no math, so there are no equations and no problems to solve. A sheet needs something to look at, label, order or match.' },
};

export const count = (n, w) => `${n} ${n === 1 ? w[0] : w[1]}`;
const PAGES = ['page', 'pages'], PROBLEMS = KINDS.questions.word;
const clamp = (v, { min, max }) => Math.max(min, Math.min(max, Math.round(Number(v)) || min));
const oneOf = (v, list) => (list.some(([id]) => id === v) ? v : list[0][0]);

/** One piece with everything it needs and nothing else, or null for a kind there is none of (or not in this course). */
export function cleanBlock(b, course) {
  const k = KINDS[b?.kind];
  if (!k || !COURSES[course] || COURSES[course].no.includes(b.kind)) return null;
  const out = { id: String(b.id ?? ''), kind: b.kind };
  if (k.n !== undefined) out.n = clamp(b.n ?? k.n, k);
  if (b.kind === 'directions') { const say = String(b.say ?? '').replace(/\s+/g, ' ').trim().slice(0, SAY_MAX); if (say) out.say = say; }
  if (b.kind === 'questions' && course === 'chemistry') out.work = oneOf(b.work, CHOICES.work);
  if (b.kind === 'table') { out.cols = clamp(b.cols ?? 3, COLS); out.room = oneOf(b.room, CHOICES.room); if (course !== 'geology') out.example = b.example === true; }
  if (b.kind === 'label' || b.kind === 'picture') out.size = oneOf(b.size, CHOICES.size);
  if (b.kind === 'lines') out.each = clamp(b.each ?? 3, EACH);
  if (!k.top && b.brk === true) out.brk = true;
  return out;
}

/** The pieces of a sheet as the course has them: its fixed ones first and in order, one of each, none it can't have. */
export function cleanBlocks(blocks, course) {
  const C = COURSES[course], list = (Array.isArray(blocks) ? blocks : []).map((b) => cleanBlock(b, course)).filter(Boolean);
  for (const kind of C.must) if (!list.some((b) => b.kind === kind)) list.push(cleanBlock({ kind }, course));
  const top = Object.keys(KINDS).filter((kind) => KINDS[kind].top).map((kind) => list.find((b) => b.kind === kind)).filter(Boolean);
  const all = [...top, ...list.filter((b) => !KINDS[b.kind].top)], ids = new Set();
  let n = 0;
  const free = () => { do n++; while (all.some((b) => b.id === `p${n}`)); return `p${n}`; };
  return all.map((b) => { const id = b.id && !ids.has(b.id) ? b.id : free(); ids.add(id); return { ...b, id }; });
}

/** A saved template, whatever wrote it, or null when it isn't one. */
export function cleanTemplate(t) {
  if (!t || typeof t.id !== 'string' || !/^[\w-]{1,64}$/.test(t.id) || !Object.hasOwn(COURSES, t.course ?? '') || !String(t.name ?? '').trim()) return null;
  return {
    v: 1, kind: 'template', id: t.id, course: t.course, name: String(t.name).replace(/\s+/g, ' ').trim().slice(0, NAME_MAX), pages: [0, 1, 2].includes(t.pages) ? t.pages : 0,
    blocks: cleanBlocks(t.blocks, t.course), from: t.from?.key ? { key: String(t.from.key).slice(0, 200), title: String(t.from.title ?? '').slice(0, 120) } : null,
    updatedAt: String(t.updatedAt ?? ''), ...(t.removed === true ? { removed: true } : {}),
  };
}

/* ---------- a worksheet's spec, read as pieces ---------- */

const arr = (v) => (Array.isArray(v) ? v : []);
const num = (v, d) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : d);
/** Words as they print: no tags, bold marks or HTML spaces. Subscripts stay as _{…} for the drawing. */
const say = (v) => String(v ?? '').replace(/<\/?[a-z][^>]*>/gi, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\*\*/g, '').replace(/\[([^\]|[]+)\|([^\]]+)\]/g, '$1/$2').replace(/[ \t]+/g, ' ').trim();
const cell = (v) => say(typeof v === 'string' ? v : v?.head ?? v?.text ?? '').replace(/\s*\n\s*/g, ' ');
/** The documents that are worksheets. Quizzes, tests and study guides are built the same way but aren't pages to start from. */
export const isSheet = (spec) => !!COURSES[spec?.course] && /^(Practice[_ ]Set|Worksheet|Activity)$/.test(spec.docType ?? 'Worksheet') && arr(spec.sectionsContent).length > 0;

const roomOf = (h) => (h <= 0.34 ? 'small' : h <= 0.5 ? 'medium' : h < 0.9 ? 'large' : 'draw');

/** The pieces and the words of one block of a spec; null when it is one a template can't have (cut-and-glue, a rubric). */
function readBlock(b, course) {
  if (b.kind === 'table') {
    const heads = arr(b.headers).length ? b.headers : arr(b.columns), rows = Array.isArray(b.rows) ? b.rows : [];
    const n = rows.length || num(b.rows, 0);
    if (!n || heads.length < 2) return null;
    const blank = arr(b.blankCols), shown = rows.map((r) => arr(r).map((c, i) => (blank.includes(i) ? '' : cell(c))));
    if (!rows.length) shown.push(...arr(b.rowLabels).map((l) => [cell(l)]));
    const given = course !== 'geology' && n === 1 && Array.isArray(b.blankCols) && !blank.length;
    return { kind: 'table', n, cols: heads.length, room: roomOf(num(b.rowHeightIn, num(b.minRowHeightIn, 0.4))), given,
      words: { label: say(b.label), lead: say(b.lead ?? b.instruction), headers: heads.map(cell), widths: arr(b.widths).map(Number), rows: shown } };
  }
  if (b.kind === 'match') return { kind: 'match', n: arr(b.terms).length, words: { label: say(b.label), text: say(b.instruction), terms: arr(b.terms).map(cell), desc: arr(b.descriptions).map(cell) } };
  if (b.kind === 'sort') return { kind: 'order', n: arr(b.items).length, words: { label: say(b.label), text: say(b.instruction), items: arr(b.items).map(cell) } };
  if (b.kind === 'diagram' || b.kind === 'figure') {
    const n = num(b.labelSlots, 0), h = num(b.heightIn, 2.2), size = h <= 1.2 ? 'small' : h <= 2.6 ? 'medium' : 'large';
    return { ...(n >= 2 ? { kind: 'label', n } : { kind: 'picture' }), size, words: { label: say(b.label), text: say(b.caption), note: say(b.figureNote).replace(/^\[\s*|\s*\]$/g, '') } };
  }
  if (b.kind === 'reference') return { kind: 'picture', size: 'large', words: { label: say(b.label), text: '', note: 'REFERENCE' } };
  if (b.kind === 'plan') return { kind: 'blanks', n: arr(b.rows).length, words: { label: say(b.label), rows: arr(b.rows).map((r) => arr(r).map((c) => [cell(c?.[0]), num(c?.[1], 0)])) } };
  if (b.kind === 'reflection') return { kind: 'lines', n: arr(b.prompts).length, each: num(b.linesEach, 3), words: { label: say(b.label) || 'REFLECTION', items: arr(b.prompts).map(cell) } };
  if (b.kind === 'mc') return { kind: 'mc', n: arr(b.items).length, words: { label: say(b.label), items: arr(b.items).map((q) => cell(q?.stem ?? q?.prompt ?? q?.question)) } };
  return null;
}

/**
 * One document of a worksheet's spec as a page to start from: its pieces, and its words for the drawing (they are never
 * kept with a template). Null when a template can't have that layout.
 * @returns {{course: string, code: string, title: string, pages: 0|1|2, blocks: object[], words: object} | null}
 */
export function startFrom(spec, i = 0) {
  if (!isSheet(spec)) return null;
  const sec = spec.sectionsContent[i], course = spec.course, blocks = [], words = {};
  if (!sec || sec.proseOnly || sec.layout) return null;
  const add = (b, w) => { const id = `p${blocks.length + 1}`; blocks.push({ id, ...b }); if (w) words[id] = w; };
  if (sec.concept) add({ kind: 'remember', n: arr(sec.concept.keyIdeas).length }, { text: say(sec.concept.summary), items: arr(sec.concept.keyIdeas).map(cell) });
  const prior = sec.priorKnowledge ?? spec.priorKnowledge;
  if (prior) add({ kind: 'recall', n: arr(prior.items).length }, { items: arr(prior.items).map(cell) });
  const apart = (v) => say(String(v).replace(/(?: |&nbsp;){2,}/g, '\u2003')); // two equations on one line stay apart
  const eqs = arr(sec.equations ?? spec.equations).map((e) => [cell(e?.note), apart(typeof e === 'string' ? e : e?.plain ?? (e?.lhs ? `${e.lhs} = ${e.num ?? ''}${e.den ? ` / ${e.den}` : ''}` : ''))]);
  eqs.push(...arr(sec.equationGroups).flatMap((g) => arr(g.eqs).map((e, k) => [k ? '' : cell(g.label), cell(e)])));
  if (eqs.length) add({ kind: 'equations', n: eqs.length }, { items: eqs });
  if (sec.directions) add({ kind: 'directions' }, { text: say(sec.directions) });
  const qs = arr(sec.questions);
  if (qs.some((q) => q.draw)) return null; // a grid of drawings: the builder's own layout
  if (qs.length) {
    const box = qs.find((q) => q.math), h = num(box?.workHeightIn, 1.4);
    add({ kind: 'questions', n: qs.length, work: box ? (h < 1.2 ? 'small' : h < 1.8 ? 'medium' : 'large') : qs.some((q) => q.answerLines) ? 'lines' : 'none' },
      { items: qs.map((q) => ({ text: say(q.prompt), parts: arr(q.parts).map(cell), answer: say(q.selfCheck), points: num(q.points, 0), tier: String(q.tier ?? '').toUpperCase(), lines: num(q.answerLines, 0), box: !!q.math })) });
  }
  let given = null; // a worked example goes with the table under it
  for (const b of arr(sec.blocks)) {
    const r = readBlock(b, course);
    if (!r) return null;
    const { words: w, given: isGiven, ...piece } = r;
    if (isGiven) { if (given) return null; given = { ...w, brk: !!b.pageBreakBefore, cols: piece.cols }; continue; }
    if (given) { if (piece.kind !== 'table' || piece.cols !== given.cols) return null; piece.example = true; w.exLabel = given.label; w.ex = given.rows[0]; }
    if (b.pageBreakBefore || given?.brk) piece.brk = true;
    given = null;
    add(piece, w);
  }
  if (given) return null;
  // What a template can't hold is not quietly made smaller: that page isn't one to start from.
  const clean = cleanBlocks(blocks, course);
  if (!clean.length || blocks.some((b) => { const c = clean.find((x) => x.id === b.id); return !c || (b.n !== undefined && c.n !== b.n) || (b.cols && c.cols !== b.cols); })) return null;
  const pages = num(sec.pagesPerSection ?? spec.pagesPerSection, 1), unit = num(spec.unit, 0), code = String(sec.code ?? '');
  return { course, code, unit, title: say(sec.title), pages: pages === 1 || pages === 2 ? pages : 0, blocks: clean, words };
}

/** What two pages have in common when a template made from one is the template made from the other. */
export const sameLayout = (s) => JSON.stringify([s.course, s.pages, s.blocks.map(({ id: _id, ...b }) => b)]);

/** "7 problems", "Tables to fill in": what a template made from this page is called until he names it. */
export function firstName(s) {
  const q = s.blocks.find((b) => b.kind === 'questions');
  if (q) return count(q.n, PROBLEMS);
  const names = { table: 'Tables', match: 'match', order: 'order', label: 'label', picture: 'picture', blanks: 'blanks', mc: 'multiple choice', lines: 'lines' };
  const kinds = [...new Set(s.blocks.filter((b) => !KINDS[b.kind].top && b.kind !== 'lines').map((b) => names[b.kind]))].slice(0, 3).join(', ');
  return kinds ? kinds.charAt(0).toUpperCase() + kinds.slice(1) : 'My template';
}

/* ---------- changing one ---------- */

export const blankBlocks = (course) => cleanBlocks([], course);
export const canAdd = (t) => Object.keys(KINDS).filter((k) => !COURSES[t.course].no.includes(k) && !(KINDS[k].top && t.blocks.some((b) => b.kind === k)));
export const topCount = (blocks) => blocks.filter((b) => KINDS[b.kind].top).length;

/** The pieces with one more of `kind`: a fixed one in its own place, any other at the end. */
export function addPiece(t, kind, id) {
  const b = cleanBlock({ id, kind }, t.course), top = KINDS[kind].top;
  const at = top ? t.blocks.findIndex((x) => !KINDS[x.kind].top || KINDS[x.kind].top > top) : -1;
  return at < 0 ? [...t.blocks, b] : [...t.blocks.slice(0, at), b, ...t.blocks.slice(at)];
}
/** The pieces with this one at place `to`; the fixed ones stay where they are. */
export function movePiece(blocks, id, to) {
  const from = blocks.findIndex((b) => b.id === id), lo = topCount(blocks);
  if (from < lo) return blocks;
  const out = [...blocks], [b] = out.splice(from, 1);
  out.splice(Math.max(lo, Math.min(out.length, to)), 0, b);
  return out;
}

/** `base`, or `base 2`, `base 3`… when the course has one called that already. */
export function freeName(base, course, others) {
  const taken = (n) => others.some((t) => t.course === course && t.name.trim().toLowerCase() === n.toLowerCase());
  let name = base;
  for (let i = 2; base && taken(name); i++) name = `${base} ${i}`;
  return name;
}

/* ---------- how it falls on the paper: 100 is the width of the page. Measured from his real sheets ---------- */

const END = 122.3, GAP = 0.6, FIRST = 16.4, NEXT = 5.2, LETTERS = 'abcdefghi';
const rowsOf = (t, wide = 126) => String(t || '').split('\n').reduce((a, l) => a + Math.max(1, Math.ceil(l.length / wide)), 0);
const each = (n, f) => Array.from({ length: n }, (_, i) => f(i));
const bar = (i) => 46 + ((i * 17) % 29); // a grey bar where words will go
const ROOM = { small: 3.1, medium: 4.7, large: 6.8, draw: 11.8 }, BOX = { small: 11.8, medium: 16.5, large: 23.5 };

function questionCards(b, w, course) {
  const real = arr(w?.items);
  return each(b.n, (i) => {
    const last = i === b.n - 1 && b.n > 1;
    const src = last && real.length ? real.at(-1) : i < real.length - 1 ? real[i] : null; // the last problem stays the last one
    const work = course === 'chemistry' && BOX[b.work] && src?.box !== false ? BOX[b.work] : 0;
    const rules = course === 'chemistry' && b.work === 'lines' ? src?.lines || (src ? 0 : 2) : 0;
    const answer = last ? '' : src ? src.answer : course === 'physics' || work ? '[ answer ]' : '';
    const text = src?.text ?? '', parts = src?.parts ?? [];
    return { n: i + 1, text, parts, work, rules, answer, tier: course === 'chemistry' ? src?.tier || (last ? 'MULTI-TOPIC' : i < b.n / 3 ? 'WARM-UP' : i < (2 * b.n) / 3 ? 'PRACTICE' : 'CHALLENGE') : '',
      points: src ? src.points : 3, h: 3.4 + 2.05 * (src ? rowsOf(text) : 2) + parts.reduce((a, p) => a + 0.25 + 2.05 * rowsOf(p), 0) + rules * 3 + (work ? work + 0.4 : answer ? 2.1 : 0) };
  });
}

/** One piece as what stands on the paper: parts that each stay whole, every one with its height. */
function draw(b, w, course) {
  const items = arr(w?.items), line = (i, k = 0) => (items[i] ? { t: items[i] } : { t: '', bar: bar(i + k) });
  if (b.kind === 'remember') return [{ is: b.kind, h: 3.1 + 1.95 * (w ? rowsOf(w.text) : 2) + each(b.n, (i) => 0.2 + 2 * rowsOf(items[i], 120)).reduce((a, x) => a + x, 0), text: w?.text ?? '', items: each(b.n, (i) => line(i)) }];
  if (b.kind === 'recall') return [{ is: b.kind, h: 2.85 + each(b.n, (i) => 0.2 + 1.95 * rowsOf(items[i], 120)).reduce((a, x) => a + x, 0), items: each(b.n, (i) => line(i, 1)) }];
  if (b.kind === 'equations') {
    const cols = items.slice(0, b.n).some(([, eq]) => eq.length > 52) || b.n < 2 ? 1 : 2;
    return [{ is: b.kind, h: 2.3 + Math.ceil(b.n / cols) * 2.3, cols, items: each(b.n, (i) => (items[i] ? { note: items[i][0], t: items[i][1] } : { note: 'what it is for', t: '', bar: 13 + ((i * 5) % 8) })) }];
  }
  if (b.kind === 'directions') { const text = b.say || w?.text || ''; return [{ is: b.kind, h: 2.1 + 1.95 * rowsOf(text), text }]; }
  if (b.kind === 'questions') return questionCards(b, w, course).map((q) => ({ is: b.kind, ...q }));
  if (b.kind === 'mc') return each(b.n, (i) => ({ is: b.kind, h: 7.6, n: i + 1, points: 1, ...line(i) }));
  if (b.kind === 'table') {
    const heads = arr(w?.headers), geo = course === 'geology', big = b.cols > 5 || heads.some((t) => t.length > 90 / b.cols);
    const wide = each(b.cols, (i) => (w?.widths?.[i] > 0 ? w.widths[i] : i ? 0.2 : 0.14)), sum = wide.reduce((a, x) => a + x, 0);
    const cols = wide.map((x) => `minmax(0,${Math.round((x / sum) * 1000) / 10}fr)`).join(' ');
    const head = { is: 'thead', h: big ? 4 : 2.5, cols, geo, cells: each(b.cols, (i) => (heads[i] ? { t: heads[i] } : { t: '', bar: true })) };
    const title = (label, lead = '') => ({ is: 'title', h: 2.1 + (lead ? 1.95 * rowsOf(lead) : 0), label, lead });
    const row = (real, h) => ({ is: 'trow', h, cols, geo, cells: each(b.cols, (i) => (real ? { t: real[i] ?? '' } : i ? { t: '' } : { t: '', bar: true })) });
    const out = [];
    if (b.example) out.push({ is: 'group', items: [title(w?.exLabel || 'WORKED EXAMPLE'), head, { ...row(w?.ex, 3.5), cells: each(b.cols, (i) => (w?.ex ? { t: w.ex[i] ?? '' } : { t: '', bar: true })) }] });
    // A long table goes on over the page, under its headings again. The first row never leaves the title alone.
    const rows = each(b.n, (i) => ({ ...row(w?.rows?.[i], ROOM[b.room]), points: geo ? b.cols - 1 : 1, head }));
    out.push({ is: 'group', items: [title(w?.label || (geo ? 'FILL IN THE CHART' : 'FILL IN THE TABLE'), w?.lead), head, rows[0]] }, ...rows.slice(1).map((r) => ({ is: 'group', tight: true, items: [r], head })));
    return out.map((g) => ({ ...g, h: g.items.reduce((a, x) => a + x.h, 0), points: g.items.reduce((a, x) => a + (x.points ?? 0), 0) }));
  }
  if (b.kind === 'match') return [{ is: b.kind, h: 4.9 + 3.1 * b.n, points: b.n, label: w?.label || 'MATCH', text: w?.text || 'Write the letter of the matching description in the blank.',
    rows: each(b.n, (i) => ({ l: `${LETTERS[i]}.`, term: w?.terms?.[i] ?? '', tb: 9 + ((i * 5) % 8), desc: w?.desc?.[i] ?? '', db: 26 + ((i * 7) % 15) })) }];
  if (b.kind === 'order') { const own = w && b.n === items.length; return [{ is: b.kind, h: 5 + 3.05 * b.n, points: b.n, label: (own && w.label) || 'PUT THEM IN ORDER', text: (own && w.text) || `Number these 1 to ${b.n}. Write the number in the box.`, items: each(b.n, (i) => (items[i] ? { t: items[i] } : { t: '', bar: 14 + ((i * 7) % 12) })) }]; }
  if (b.kind === 'label') return [{ is: b.kind, h: Math.max({ small: 21, medium: 28.6, large: 42 }[b.size], 2 + 4.3 * b.n), points: b.n, label: w?.label || 'LABEL THE PICTURE', text: w?.text ?? '', note: w?.note || 'PICTURE', n: b.n }];
  if (b.kind === 'picture') return [{ is: b.kind, h: { small: 22, medium: 36, large: 54 }[b.size], label: w?.label || 'LOOK AT THE PICTURE', note: w?.note || 'PICTURE' }];
  if (b.kind === 'blanks') {
    const rows = each(b.n, (i) => (w?.rows?.[i] ? w.rows[i].map(([t, f]) => ({ t, f })) : [{ t: '', bar: 11, f: 1 }, { t: '', bar: 8, f: 1 }]));
    return [{ is: b.kind, h: 2 + 3.6 * b.n, points: rows.flat().filter((c) => c.f).length, label: w?.label || 'FILL IN THE BLANKS', rows }];
  }
  return [{ is: b.kind, h: 2 + b.n * (2.1 + 3.6 * b.each), points: b.n * 3, label: w?.label || 'REFLECTION', each: b.each, items: each(b.n, (i) => line(i)) }];
}

/**
 * The pages a sheet comes to.
 * @param {{course: string, blocks: object[]}} t
 * @param {object} [words] a start's `words`; without them grey bars stand where words will go
 * @returns {{pages: {n: number, groups: {id: string, kind: string, parts: object[]}[]}[], points: number}}
 */
export function layout(t, words = {}) {
  const pages = []; let page, y, points = 0;
  const open = () => { page = { n: pages.length + 1, groups: [] }; y = pages.length ? NEXT : FIRST; pages.push(page); };
  open();
  for (const b of t.blocks) {
    if (b.brk && page.groups.length) open();
    let run = null;
    for (const p of draw(b, words[b.id], t.course)) {
      if (y + p.h > END && page.groups.length) { open(); run = null; }
      if (!run) {
        page.groups.push(run = { id: b.id, kind: b.kind, parts: [] });
        if (p.tight) { run.parts.push(p.head); y += p.head.h; }
      }
      const flat = p.is === 'group' ? p.items : [p];
      run.parts.push(...flat);
      y += p.h + (p.tight ? 0 : GAP); points += p.points ?? 0;
    }
  }
  return { pages, points };
}

/* ---------- in words ---------- */

const choice = (key, v) => CHOICES[key].find(([id]) => id === v)?.[1].toLowerCase() ?? '';

/** What a piece is set to, under its name in the list. */
export function sum(b, course) {
  const k = KINDS[b.kind];
  if (b.kind === 'remember') return b.n ? `The idea, and ${count(b.n, k.word)}` : 'The idea in a line or two';
  if (b.kind === 'directions') return b.say ? 'Your own words' : 'Written to fit each sheet';
  if (b.kind === 'questions') return `${count(b.n, k.word)}${course === 'chemistry' && b.work !== 'none' ? (b.work === 'lines' ? ', lines to answer on' : `, ${b.work} work boxes`) : ''}`;
  if (b.kind === 'table') return `${count(b.n, k.word)}, ${b.cols} columns${b.example ? ', worked example first' : ''}${b.room === 'draw' ? ', room to draw' : ''}`;
  if (b.kind === 'label') return `${count(b.n, k.word)}, ${choice('size', b.size)} picture`;
  if (b.kind === 'picture') return CHOICES.size.find(([id]) => id === b.size)[1];
  if (b.kind === 'lines') return `${count(b.n, k.word)}, ${count(b.each, ['line', 'lines'])} each`;
  return count(b.n, k.word);
}

/** What is on it, in a line, for its card. */
export function about(t) {
  const parts = [], seen = {};
  for (const b of t.blocks) seen[b.kind] = (seen[b.kind] ?? 0) + 1;
  const q = t.blocks.find((b) => b.kind === 'questions');
  if (q) parts.push(count(q.n, PROBLEMS) + (BOX[q.work] ? ' with work boxes' : ''));
  for (const k of Object.keys(seen)) if (KINDS[k].many) parts.push(seen[k] > 1 ? `${seen[k]} ${KINDS[k].many}` : KINDS[k].name.toLowerCase());
  for (const k of ['remember', 'recall', 'equations']) if (seen[k]) parts.push(KINDS[k].name.toLowerCase());
  const line = parts.join(', ');
  return line ? `${line.charAt(0).toUpperCase()}${line.slice(1)}.` : 'Nothing on it yet.';
}

/** What would bring it back to the length he asked for. */
export function advice(t, words) {
  const fits = (blocks) => layout({ ...t, blocks }, words).pages.length <= t.pages;
  const brk = t.blocks.find((b) => b.brk);
  if (brk && fits(t.blocks.map(({ brk: _b, ...b }) => b))) return `${KINDS[brk.kind].name} starts a new page. Turn that off, or allow more pages.`;
  const q = t.blocks.find((b) => b.kind === 'questions');
  for (let k = 1; q && k < q.n; k++) if (fits(t.blocks.map((b) => (b === q ? { ...b, n: b.n - k } : b)))) return `Take out ${count(k, PROBLEMS)} to stay on ${count(t.pages, PAGES)}, or allow more.`;
  return 'Take something off or make it smaller, or allow more pages.';
}

/**
 * How a template stands: how long it runs, whether that is what he asked for, and why it can't be saved, if it can't.
 * @returns {{pages: object[], points: number, ok: boolean, fit: string, more: string, stop: string}}
 */
export function standing(t, words = {}, others = []) {
  const { pages, points } = layout(t, words), n = pages.length, over = t.pages && n > t.pages, C = COURSES[t.course], name = String(t.name ?? '').trim();
  const idle = !!C.one && t.blocks.length > 0 && !t.blocks.some((b) => C.one.includes(b.kind));
  const [ok, fit, more] = !t.blocks.length ? [false, 'Nothing on the page yet.', 'Add a piece to begin.']
    : idle ? [false, `${C.name} needs something to do.`, 'Add a picture to label, a match, an order or a table.']
      : over ? [false, `This runs to ${count(n, PAGES)}.`, advice(t, words)] : [true, `Fits on ${count(n, PAGES)}.`, t.pages && n < t.pages ? `You allowed ${t.pages}.` : ''];
  const stop = !t.blocks.length ? 'Add a piece first.' : idle ? 'Add something to do first.' : !name ? 'Give it a name to save it.'
    : freeName(name, t.course, others.filter((x) => x.id !== t.id)) !== name ? `You already have a ${C.name} template with this name.` : '';
  return { pages, points, ok, fit, more, stop, over: !!over };
}

/* ---------- what a job is told, and what its document is held to ---------- */

/** WorkWork's worksheet builder, and what each piece is called in its spec. */
const BUILDER = 'templates/worksheet/build_worksheet_docx.py';
const IN = { small: 0.26, medium: 0.4, large: 0.58, draw: 1 }, LABEL_IN = { small: 1.1, medium: 1.6, large: 3.2 }, FIGURE_IN = { small: 1.8, medium: 3, large: 4.5 }, BOX_IN = { small: 1, medium: 1.4, large: 2 };

function pieceLine(b, course, t) {
  const k = KINDS[b.kind], n = k.n === undefined ? '' : count(b.n, k.word), page = b.brk ? ' Starts a new page (`pageBreakBefore`).' : '';
  const text = {
    remember: () => `(\`concept\`): the idea in a line or two${b.n ? `, then exactly ${n} (\`keyIdeas\`)` : ', and no bullets (`keyIdeas` empty)'}.`,
    recall: () => `(\`priorKnowledge\`): ${n}.`,
    equations: () => `(\`equations\`): ${b.n > 1 ? `at most ${b.n}, only the ones this section needs` : 'the one this section needs'}.`,
    directions: () => (b.say ? `(\`directions\`), in exactly these words: "${b.say}"` : '(`directions`), written to fit this sheet.'),
    questions: () => `(\`questions\`): exactly ${n}, easy to hard, the last one multi-topic${course === 'physics' ? ' (set `ramp` to the counts you use)' : ''}.${
      course !== 'chemistry' ? '' : b.work === 'none' ? ' No work boxes and no answer lines.' : b.work === 'lines' ? ' Lines to answer on (`answerLines`), no work boxes.' : ` A work box each (\`math\`, \`workHeightIn\` about ${BOX_IN[b.work]}).${t.blocks.some((x) => x.kind === 'equations') ? '' : ' No equations on this sheet, so set `noEquationBar`.'}`}`,
    table: () => `(\`table\`): ${n} to fill in and ${b.cols} columns, each row about ${IN[b.room]} in high${b.room === 'draw' ? ', room to draw in' : ''}.${b.example ? ' Above it a worked example: a `table` of its own with the same columns, one row, nothing blank (`blankCols` empty).' : ''}`,
    match: () => `(\`match\`): ${n}.`, order: () => `(\`sort\`): ${n}.`,
    label: () => `(\`diagram\`): ${n} (\`labelSlots\`), about ${LABEL_IN[b.size]} in high (\`heightIn\`).`,
    picture: () => `(\`figure\`, not \`diagram\`: nothing to label), about ${FIGURE_IN[b.size]} in high (by its \`widthIn\`).`,
    blanks: () => `(\`plan\`): ${n}.`, mc: () => `(\`mc\`): ${n}.`,
    lines: () => `(\`reflection\`): ${n}, ${count(b.each, ['line', 'lines'])} each (\`linesEach\`).`,
  }[b.kind]();
  return `${k.name} ${text}${page}`;
}

/** The section a job's prompt gets for a template of his. */
export const PLAN_HEAD = '## Page plan';
export function planLines(t) {
  return ['', PLAN_HEAD,
    `Matt laid this page out: the template "${t.name}". Build each student document in this job with \`${BUILDER}\` from exactly these pieces, in this order, and no others (the title, name line, score and footer are always there):`,
    ...t.blocks.map((b, i) => `${i + 1}. ${pieceLine(b, t.course, t)}`),
    t.pages ? `- Length: ${t.pages === 1 ? 'one page' : `at most ${t.pages} pages`} (\`pagesPerSection\`: ${t.pages}), without smaller type or tighter spacing than the builder's own.` : '- Length: as long as these pieces need.',
    "- The counts are Matt's, so they win over the usual ones. WorkWork's other rules still decide everything else, the look included.",
    `- The job folder has the same plan in \`${PLAN_FILE}\`, and the finished documents are counted against it. If a piece can't be filled honestly for a section, leave it as it is asked for and say so in the report.`];
}

/** Every worksheet job is asked for this, so that its layout can be started from later. */
export const specLines = (lines) => ['', '## Keep the spec',
  `Copy the spec file each student document is built from into the job folder, exactly as it was used: ${lines.map((l) => `\`${specFile(l)}\``).join(', ')}${lines.length > 1 ? ', in the order of the documents below' : ''}. It keeps the layout for later, and Nest never files it.`];

/** The plan as data, for the document check, which reads the same pieces out of the spec ("plan_pieces" there). */
export function planFile(t) {
  const pieces = t.blocks.flatMap((b) => {
    const one = { kind: b.kind, name: KINDS[b.kind].name, ...(b.n === undefined ? {} : { n: b.n, word: KINDS[b.kind].word }), ...(b.cols ? { cols: b.cols } : {}) };
    return b.example ? [{ ...one, name: 'Worked example', n: 1 }, one] : [one];
  });
  return { schema: 'shull.page-plan/1', name: t.name, course: t.course, pages: t.pages, names: Object.fromEntries(Object.entries(KINDS).map(([k, v]) => [k, v.name])), pieces };
}
