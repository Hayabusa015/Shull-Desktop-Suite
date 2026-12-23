/* The knock-on report for a board change (plan §11, CHANGE_CONTROL §1a step 1): what else the change
 * reaches, so Matt sees it before Apply and the change record carries it.
 *
 *   - codes that change, old → new, and sections added, removed or renamed
 *   - documents already filed under a changed code or unit (File Butler's library index)
 *   - lesson plans that point at one (the Planner)
 *   - lines elsewhere in DECISIONS.md that mention a changed code or unit, which the change leaves as
 *     they are (notes, the section count, phase ranges): listed for Matt and the Secretary, never edited
 *   - warnings: anything File Butler or the Planner can't follow by itself
 *
 * Pure: everything comes in as arguments. */
import { extraText, lineDiff } from './board.mjs';

const codeRe = (code) => new RegExp(`(?<![\\d.])${code.replace('.', '\\.')}(?![\\d])`);
const unitRe = (n) => new RegExp(`\\bU${n}(?!\\d)`);

/**
 * @param {object} o
 * @param {object} o.cur        WorkWork's app/curriculum.mjs
 * @param {string} o.course
 * @param {object} o.roadmap    readRoadmap()
 * @param {object} o.board      the edited board (startBoard + edits)
 * @param {object} o.proposal   proposedText(roadmap, board)
 * @param {string} o.oldText    DECISIONS.md as it is
 * @param {object[]} [o.library] File Butler's library-index resources
 * @param {object[]} [o.lessons] the Planner's lessons
 */
export function knockOn({ cur, course, roadmap, board, proposal, oldText, library = [], lessons = [] }) {
  const before = new Map(roadmap.units.flatMap((u) => u.sections.map((s) => [s.code, { ...s, unit: u.number }])));
  const codeChanges = [], removed = [], added = [], renamed = [];
  for (const [from, to] of proposal.codes) {
    const s = before.get(from);
    if (to == null) removed.push({ code: from, title: s.title });
    else if (to !== from) codeChanges.push({ from, to, title: s.title });
  }
  const now = proposal.units.flatMap((u) => u.sections.map((s) => ({ ...s, unit: u.number })));
  for (const s of now) {
    if (!s.from) added.push({ code: s.code, title: s.title });
    else if (before.get(s.from).title !== s.title) renamed.push({ code: s.code, from: s.from, was: before.get(s.from).title, title: s.title });
  }
  const unitChanges = [], unitsRemoved = [], unitsRenamed = [];
  const oldUnits = new Map(roadmap.units.map((u) => [u.number, u]));
  for (const [from, to] of proposal.unitsMoved) {
    if (to == null) unitsRemoved.push({ number: from, title: oldUnits.get(from).title });
    else if (to !== from) unitChanges.push({ from, to, title: oldUnits.get(from).title });
  }
  for (const u of proposal.units) if (u.from != null && oldUnits.get(u.from).title !== u.title) unitsRenamed.push({ number: u.number, was: oldUnits.get(u.from).title, title: u.title });
  const unitsAdded = proposal.units.filter((u) => u.from == null).map((u) => ({ number: u.number, title: u.title }));

  const codeMove = new Map([...codeChanges.map((c) => [c.from, c.to]), ...removed.map((r) => [r.code, null])]);
  const unitMove = new Map([...unitChanges.map((c) => [c.from, c.to]), ...unitsRemoved.map((r) => [r.number, null])]);
  const renamedFrom = new Map(renamed.map((r) => [r.from, r]));
  const touchedUnits = new Set([...unitMove.keys(), ...unitsRenamed.map((u) => u.number)]);

  // Filed documents.
  const documents = [];
  for (const r of library.filter((x) => x.course === course)) {
    const codes = (r.sections ?? []).filter((c) => codeMove.has(c) || renamedFrom.has(c));
    const unitMoved = r.unit != null && (unitMove.has(r.unit) || touchedUnits.has(r.unit));
    if (!codes.length && !(r.scope === 'unit' && unitMoved)) continue;
    documents.push({
      resourceId: r.resourceId, title: r.title, type: r.type ?? null, scope: r.scope, unit: r.unit,
      changes: codes.length ? codes.map((c) => ({ from: c, to: codeMove.has(c) ? codeMove.get(c) : c })) : [{ from: `U${r.unit}`, to: unitMove.get(r.unit) == null ? (unitMove.has(r.unit) ? null : `U${r.unit}`) : `U${unitMove.get(r.unit)}` }],
      paths: [...new Set((r.files ?? []).map((f) => f.path))],
    });
  }

  // Lesson plans.
  const plans = [];
  for (const l of lessons) {
    const s = l.section;
    if (!s || s.course !== course) continue;
    if (s.code && codeMove.has(s.code)) plans.push({ id: l.id, date: l.date ?? null, classId: l.classId, from: s.code, to: codeMove.get(s.code) });
    else if (!s.code && unitMove.has(s.unit)) plans.push({ id: l.id, date: l.date ?? null, classId: l.classId, from: `U${s.unit}`, to: unitMove.get(s.unit) == null ? null : `U${unitMove.get(s.unit)}` });
  }

  // Lines the change leaves alone that mention what changed (outside the decision log, which is history).
  const newLines = proposal.lines;
  // The lines the change writes are the change itself.
  const changedLines = new Set(lineDiff(roadmap.lines, newLines).flatMap((h) => h.lines.filter((l) => l.kind === '+').map((l) => l.text)));
  const logAt = newLines.findIndex((l) => /^##\s+Decision log/i.test(l));
  const tests = [
    ...[...codeMove.keys()].map((c) => ({ re: codeRe(c), what: c })),
    ...[...unitMove.keys()].map((n) => ({ re: unitRe(n), what: `U${n}` })),
  ];
  const staleLines = [];
  newLines.forEach((text, i) => {
    if (logAt >= 0 && i >= logAt) return;
    if (changedLines.has(text)) return;
    if (/^\|\s*(U\d{1,2}|\d{1,2}\.\d)\s*\|/.test(text)) return; // the short-titles table is re-keyed by the change
    const hits = tests.filter((t) => t.re.test(text)).map((t) => t.what);
    if (hits.length) staleLines.push({ line: i + 1, text, mentions: [...new Set(hits)] });
  });
  // The section count and phase ranges, when counts or unit numbers changed.
  const counts = roadmap.units.map((u) => u.sections.length).join(',') !== proposal.units.map((u) => u.sections.length).join(',');
  newLines.forEach((text, i) => {
    if (logAt >= 0 && i >= logAt) return;
    if (counts && /^\*\*Section count/i.test(text) && !staleLines.some((s) => s.line === i + 1)) staleLines.push({ line: i + 1, text, mentions: ['section count'] });
  });
  staleLines.sort((a, b) => a.line - b.line);

  // What File Butler and the Planner can't follow by themselves.
  const warnings = [];
  for (const r of renamed) if (codeMove.has(r.from)) warnings.push(`${r.from} "${r.was}" is renamed and moved to ${r.code} in the same change. Filed documents and lesson plans follow a moved section by its exact title, so they won't follow this one. Rename it in a separate change.`);
  const titles = new Map();
  for (const s of now) titles.set(s.title, [...(titles.get(s.title) ?? []), s.code]);
  for (const [t, codes] of titles) if (codes.length > 1 && codes.some((c) => now.find((x) => x.code === c)?.from && codeMove.has(now.find((x) => x.code === c).from))) warnings.push(`"${t}" is the title of ${codes.join(' and ')}. A moved section is followed by its title, so these can't be told apart.`);
  for (const x of extraText(cur, course, oldText, proposal.text, proposal.units)) {
    if (x.gained) warnings.push(`The parser in app/curriculum.mjs would read the text after ${x.code} "${x.title}" into its title (it's now the last section of its unit). Filed documents and lesson plans won't follow it by title until that parser is fixed.`);
  }
  for (const u of proposal.units) {
    const o = u.from != null ? oldUnits.get(u.from) : null;
    if (o && o.suffix && u.number !== o.number) warnings.push(`U${u.number}'s heading keeps its note "${o.suffix.replace(/^\s*[—–-]\s*/, '').trim()}". Check it still holds.`);
  }

  return {
    course, policy: board.policy,
    codeChanges, removed, added, renamed,
    unitChanges, unitsRemoved, unitsAdded, unitsRenamed,
    documents, plans, staleLines, warnings,
    empty: !codeChanges.length && !removed.length && !added.length && !renamed.length && !unitChanges.length && !unitsRemoved.length && !unitsAdded.length && !unitsRenamed.length,
  };
}

/** The report as plain Markdown, for the change record and the Secretary's prompt. */
export function knockOnText(k, { libraryKnown = true, plannerKnown = true } = {}) {
  const out = [];
  const list = (title, rows) => { if (rows.length) { out.push(`**${title}**`, ...rows.map((r) => `- ${r}`), ''); } };
  list('Section codes that change', k.codeChanges.map((c) => `${c.from} → ${c.to} (${c.title})`));
  list('Sections removed', k.removed.map((r) => `${r.code} ${r.title} (${k.policy === 'retire' ? 'code retired, never reused' : 'gap closed'})`));
  list('Sections added', k.added.map((a) => `${a.code} ${a.title}`));
  list('Sections renamed', k.renamed.map((r) => `${r.code}: "${r.was}" → "${r.title}"`));
  list('Units that change number', k.unitChanges.map((u) => `U${u.from} → U${u.to} (${u.title})`));
  list('Units renamed', k.unitsRenamed.map((u) => `U${u.number}: "${u.was}" → "${u.title}"`));
  list('Units added', k.unitsAdded.map((u) => `U${u.number} ${u.title}`));
  list('Units removed', k.unitsRemoved.map((u) => `U${u.number} ${u.title}`));
  if (libraryKnown) list(`Documents already filed under a changed code (${k.documents.length}, from File Butler's library index)`, k.documents.map((d) => `${d.title}: ${d.changes.map((c) => `${c.from} → ${c.to ?? 'no new home'}`).join(', ')}`));
  else out.push("**Documents already filed:** not known. File Butler's library index wasn't available.", '');
  if (plannerKnown) list(`Lesson plans that refer to a changed code (${k.plans.length})`, k.plans.map((p) => `${p.date ?? 'unscheduled'}: ${p.from} → ${p.to ?? 'no new home'}`));
  else out.push('**Lesson plans:** not known. The Planner wasn\'t open.', '');
  list('Lines in DECISIONS.md this change leaves as they are, which mention what changes', k.staleLines.map((s) => `line ${s.line} (${s.mentions.join(', ')}): ${s.text.trim()}`));
  list('Warnings', k.warnings);
  if (!out.length) out.push('Nothing else changes.');
  return out.join('\n').trim();
}
