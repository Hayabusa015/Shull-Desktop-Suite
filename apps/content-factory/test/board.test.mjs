/* The curriculum editor's logic (playbook E1): the board read from DECISIONS.md with WorkWork's parser,
 * edits, codes, the exact new text, WorkWork reading it back, and the knock-on report. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';
import { readRoadmap, startBoard, edit, replay, resolve, proposedText, readsBack, lineDiff, recordParts, sameTitle } from '../src/curriculum/board.mjs';
import { knockOn, knockOnText } from '../src/curriculum/knockon.mjs';
import { workworkDir } from './helpers.mjs';

const ww = workworkDir();
const skip = ww ? false : 'no WorkWork checkout (set WORKWORK_DIR)';
const cur = ww ? await import(pathToFileURL(join(ww, 'app/curriculum.mjs')).href) : null;
const real = (c) => readFileSync(join(ww, `courses/${c}/DECISIONS.md`), 'utf8');

// Small roadmaps in each of the three formats the courses use.
const PHYS = `# PHYSICS — Course Decisions

## Curriculum map — CONFIRMED (Units 0–2, 7 sections)

### Phase 1 — Foundations (U0–U2)

**U0 · Math Review** — 2 sections
\`0.1\` Scientific Notation · \`0.2\` Significant Figures

**U1 · Motion** — 3 sections
\`1.1\` Velocity · \`1.2\` Acceleration ·
\`1.3\` Free Fall

> \`1.3\` uses g = 9.81.

**U2 · Forces** — 2 sections
\`2.1\` Newton's Laws · \`2.2\` Friction

**Section count:** 2+3+2 = 7

## Short titles

| Code | Short title |
|---|---|
| U1 | Motion |
| 1.3 | Free Fall |
| 2.2 | Friction |

## Decision log

### 2026-01-01 — 1.3 was added
`;

const CHEM = `## Curriculum map — CONFIRMED (Units 0–1, full year)

**U0 Foundations** (2 sections)
0.1 Lab Equipment · 0.2 Lab Safety

**U1 Atoms** (4 section codes, 3 taught) — *1.3 retired*
1.1 Matter · 1.2 Atomic Models · 1.3 — RETIRED, never reused · 1.4 Isotopes

## Next
`;

const GEO = `## Curriculum map — CONFIRMED (Units 1–2, 4 sections)

### U1 · Space — 2 sections
\`1.1\` The Big Bang · \`1.2\` Stars

### U2 · Rocks — 2 sections
\`2.1\` Minerals · \`2.2\` Igneous Rocks

## Next
`;

const make = (text, course, edits = []) => {
  const roadmap = readRoadmap(cur, course, text);
  let board = startBoard(roadmap);
  for (const e of edits) board = edit(board, e);
  const proposal = proposedText(roadmap, board);
  return { roadmap, board, proposal };
};

test('each course reads as a board, and an untouched board writes the file back byte for byte', { skip }, () => {
  for (const c of ['chemistry', 'physics', 'geology']) {
    const text = real(c);
    const { roadmap, proposal } = make(text, c);
    assert.equal(roadmap.problem, null);
    assert.ok(roadmap.units.length >= 10, `${c} units`);
    assert.equal(proposal.text, text, `${c} unchanged`);
    assert.deepEqual(readsBack(cur, c, proposal.text, proposal.units), []);
    // The board shows what WorkWork offers: same units, codes and titles.
    const official = cur.curriculum(text, c).units;
    assert.deepEqual(roadmap.units.filter((u) => u.sections.length).map((u) => u.number), official.map((u) => u.unit));
    for (const u of official) {
      const mine = roadmap.units.find((x) => x.number === u.unit);
      assert.deepEqual(mine.sections.map((s) => s.code), u.sections.map((s) => s.code));
      u.sections.forEach((s, k) => assert.ok(sameTitle(s.title, mine.sections[k].title, k === u.sections.length - 1), `${s.code}`));
    }
  }
});

test('the three heading formats are kept as they are written', { skip }, () => {
  const p = make(PHYS, 'physics', [{ op: 'rename-unit', key: 'u2', title: 'Forces & Friction' }]);
  assert.match(p.proposal.text, /^\*\*U2 · Forces & Friction\*\* — 2 sections$/m);
  const c = make(CHEM, 'chemistry', [{ op: 'add-section', to: 'u1', title: 'Average Atomic Mass', key: 'n1' }]);
  assert.match(c.proposal.text, /^\*\*U1 Atoms\*\* \(5 section codes, 4 taught\) — \*1\.3 retired\*$/m);
  assert.match(c.proposal.text, /1\.4 Isotopes ·\s1\.5 Average Atomic Mass/);
  const g = make(GEO, 'geology', [{ op: 'rename-section', key: 's2.2', title: 'Igneous Rock' }]);
  assert.match(g.proposal.text, /^### U2 · Rocks — 2 sections\n`2\.1` Minerals · `2\.2` Igneous Rock$/m);
  for (const x of [p, c, g]) assert.deepEqual(readsBack(cur, x.roadmap.course, x.proposal.text, x.proposal.units), []);
});

test('moving a section: codes follow position, and the code it leaves is retired (never reused)', { skip }, () => {
  const { proposal } = make(PHYS, 'physics', [{ op: 'move-section', key: 's2.2', to: 'u1', index: 1 }]);
  assert.deepEqual(Object.fromEntries([...proposal.codes].filter(([a, b]) => a !== b)), { '2.2': '1.2', '1.2': '1.3', '1.3': '1.4' });
  assert.match(proposal.text, /`1\.1` Velocity · `1\.2` Friction · `1\.3` Acceleration · `1\.4` Free Fall/);
  assert.match(proposal.text, /^\*\*U2 · Forces\*\* — 1 section\n`2\.1` Newton's Laws · `2\.2` — RETIRED, never reused$/m);
  assert.deepEqual(readsBack(cur, 'physics', proposal.text, proposal.units), []);
  // Short titles follow their codes; the map heading's total stays right.
  assert.match(proposal.text, /^\| 1\.2 \| Friction \|$/m);
  assert.match(proposal.text, /^\| 1\.4 \| Free Fall \|$/m);
  assert.match(proposal.text, /^## Curriculum map — CONFIRMED \(Units 0–2, 7 sections\)$/m);
  // The block quote and the decision log are left exactly as they were.
  assert.match(proposal.text, /^> `1\.3` uses g = 9\.81\.$/m);
  assert.match(proposal.text, /^### 2026-01-01 — 1\.3 was added$/m);
});

test('closing the gap instead renumbers the sections after it; a retired code is never given out again', { skip }, () => {
  const close = make(PHYS, 'physics', [{ op: 'policy', value: 'close' }, { op: 'move-section', key: 's1.1', to: 'u2' }]).proposal;
  assert.equal(close.codes.get('1.2'), '1.1');
  assert.equal(close.codes.get('1.1'), '2.3');
  const chem = make(CHEM, 'chemistry', [{ op: 'policy', value: 'close' }, { op: 'remove-section', key: 's1.1' }]).proposal;
  // 1.3 stays retired: 1.2 → 1.1, 1.4 → 1.2, and nothing becomes 1.3.
  assert.deepEqual(chem.units[1].sections.map((s) => s.code), ['1.1', '1.2']);
  assert.deepEqual(chem.units[1].retired.map((r) => r.slot), [3]);
  const added = make(CHEM, 'chemistry', [{ op: 'add-section', to: 'u0', title: 'Measurement', key: 'n' }, { op: 'move-section', key: 'n', to: 'u1', index: 2 }]).proposal;
  assert.deepEqual(added.units[1].sections.map((s) => `${s.code} ${s.title}`), ['1.1 Matter', '1.2 Atomic Models', '1.4 Measurement', '1.5 Isotopes']);
  assert.deepEqual(readsBack(cur, 'chemistry', added.text, added.units), []);
});

test('reordering units renumbers them and their sections, with retired codes following the unit', { skip }, () => {
  const { proposal } = make(CHEM, 'chemistry', [{ op: 'move-unit', key: 'u1', index: 0 }]);
  assert.deepEqual([...proposal.unitsMoved], [[0, 1], [1, 0]]);
  assert.match(proposal.text, /^\*\*U0 Atoms\*\* \(4 section codes, 3 taught\)/m);
  assert.match(proposal.text, /0\.3 — RETIRED, never reused/);
  assert.match(proposal.text, /^\*\*U1 Foundations\*\* \(2 sections\)\n1\.1 Lab Equipment · 1\.2 Lab Safety$/m);
  assert.deepEqual(readsBack(cur, 'chemistry', proposal.text, proposal.units), []);
});

test('adding and removing units', { skip }, () => {
  const add = make(GEO, 'geology', [{ op: 'add-unit', title: 'Volcanoes', key: 'nu' }, { op: 'add-section', to: 'nu', title: 'Magma', key: 'm' }]).proposal;
  assert.match(add.text, /### U2 · Rocks — 2 sections\n`2\.1` Minerals · `2\.2` Igneous Rocks\n\n### U3 · Volcanoes — 1 section\n`3\.1` Magma\n\n## Next/);
  assert.match(add.text, /\(Units 1–3, 5 sections\)/);
  assert.deepEqual(readsBack(cur, 'geology', add.text, add.units), []);
  const r = readRoadmap(cur, 'geology', GEO);
  assert.throws(() => edit(startBoard(r), { op: 'remove-unit', key: 'u2' }), /sections out first/);
  const chem = startBoard(readRoadmap(cur, 'chemistry', CHEM));
  assert.throws(() => edit(edit(edit(edit(chem, { op: 'remove-section', key: 's1.1' }), { op: 'remove-section', key: 's1.2' }), { op: 'remove-section', key: 's1.4' }), { op: 'remove-unit', key: 'u1' }), /retired codes/);
});

test('a unit Content Factory reads differently from WorkWork is locked', { skip }, () => {
  const odd = GEO.replace('### U2 · Rocks — 2 sections', '### U2 · Rocks — 3 sections');
  const r = readRoadmap(cur, 'geology', odd);
  const u2 = r.units.find((u) => u.number === 2);
  assert.equal(u2.locked, true);
  assert.throws(() => edit(startBoard(r), { op: 'rename-unit', key: 'u2', title: 'X' }), /locked/);
  assert.throws(() => edit(startBoard(r), { op: 'move-section', key: 's1.1', to: 'u2' }), /locked/);
  // Its number can't change either.
  assert.throws(() => edit(startBoard(r), { op: 'move-unit', key: 'u2', index: 0 }), /locked/);
});

test('saved edits replay on a fresh board; ones that no longer fit are dropped and counted', { skip }, () => {
  const b = startBoard(readRoadmap(cur, 'physics', PHYS));
  const r = replay(b, [{ op: 'move-section', key: 's2.2', to: 'u1' }, { op: 'move-section', key: 's9.9', to: 'u1' }]);
  assert.equal(r.dropped, 1);
  assert.equal(r.edits.length, 1);
  assert.equal(resolve(r.board).codes.get('2.2'), '1.4');
});

test('the line diff shows only the changed lines, in record form', { skip }, () => {
  const { roadmap, proposal } = make(PHYS, 'physics', [{ op: 'rename-section', key: 's1.1', title: 'Speed and Velocity' }]);
  const hunks = lineDiff(roadmap.lines, proposal.lines);
  assert.equal(hunks.length, 1);
  const parts = recordParts(hunks)[0];
  assert.ok(parts.current.includes('`1.1` Velocity · `1.2` Acceleration ·'));
  assert.ok(parts.proposed.includes('`1.1` Speed and Velocity · `1.2` Acceleration · `1.3` Free Fall'));
  assert.deepEqual(hunks[0].lines.filter((l) => l.kind === '-').map((l) => l.text), ['`1.1` Velocity · `1.2` Acceleration ·', '`1.3` Free Fall']);
});

test('CRLF files keep their line endings', { skip }, () => {
  const crlf = GEO.replace(/\n/g, '\r\n');
  const { proposal } = make(crlf, 'geology', [{ op: 'rename-section', key: 's1.2', title: 'Our Star' }]);
  assert.ok(proposal.text.includes('`1.1` The Big Bang · `1.2` Our Star\r\n'));
  assert.ok(!/[^\r]\n/.test(proposal.text));
});

test('the knock-on report: codes, filed documents, lesson plans and lines left as they are', { skip }, () => {
  const { roadmap, board, proposal } = make(PHYS, 'physics', [{ op: 'move-section', key: 's1.3', to: 'u2', index: 0 }]);
  const library = [
    { resourceId: '01JAAAAAAAAAAAAAAAAAAAAAAA', title: 'P1.3 Practice Set - Free Fall', course: 'physics', scope: 'section', unit: 1, sections: ['1.3'], type: 'Practice_Set', files: [{ path: 'Physics/Unit 01/a.docx', role: 'student' }] },
    { resourceId: '01JBBBBBBBBBBBBBBBBBBBBBBB', title: 'P1.1 Notes', course: 'physics', scope: 'section', unit: 1, sections: ['1.1'], type: 'Guided_Notes', files: [{ path: 'b.docx', role: 'student' }] },
  ];
  const lessons = [{ id: 'l1', classId: 'c1', date: '2026-12-14', section: { course: 'physics', unit: 1, code: '1.3' } }, { id: 'l2', classId: 'c1', date: '2026-12-15', section: { course: 'physics', unit: 1, code: '1.1' } }];
  const k = knockOn({ cur, course: 'physics', roadmap, board, proposal, oldText: PHYS, library, lessons });
  assert.deepEqual(k.codeChanges.map((c) => `${c.from}>${c.to}`), ['1.3>2.1', '2.1>2.2', '2.2>2.3']);
  assert.deepEqual(k.documents.map((d) => d.title), ['P1.3 Practice Set - Free Fall']);
  assert.deepEqual(k.plans.map((p) => p.id), ['l1']);
  assert.ok(k.staleLines.some((s) => s.text.startsWith('> `1.3` uses g')));
  assert.ok(k.staleLines.some((s) => /Section count/.test(s.text)));
  assert.ok(!k.staleLines.some((s) => /2026-01-01/.test(s.text)), 'the decision log is history, never listed');
  const text = knockOnText(k);
  assert.match(text, /1\.3 → 2\.1 \(Free Fall\)/);
  assert.match(text, /P1\.3 Practice Set - Free Fall: 1\.3 → 2\.1/);
  assert.match(text, /2026-12-14: 1\.3 → 2\.1/);
});

test('renaming and moving a section in one change is warned about: the other tools follow by title', { skip }, () => {
  const { roadmap, board, proposal } = make(PHYS, 'physics', [{ op: 'rename-section', key: 's2.2', title: 'Friction Forces' }, { op: 'move-section', key: 's2.2', to: 'u1' }]);
  const k = knockOn({ cur, course: 'physics', roadmap, board, proposal, oldText: PHYS });
  assert.ok(k.warnings.some((w) => /separate change/.test(w)));
});

test('a real change: Physics 3.5 Friction moved into Unit 4', { skip }, () => {
  const text = real('physics');
  const { roadmap, board, proposal } = make(text, 'physics', [{ op: 'move-section', key: 's3.5', to: 'u4', index: 1 }]);
  assert.deepEqual(readsBack(cur, 'physics', proposal.text, proposal.units), []);
  assert.equal(proposal.codes.get('3.5'), '4.2');
  const hunks = lineDiff(roadmap.lines, proposal.lines);
  const changed = hunks.flatMap((h) => h.lines.filter((l) => l.kind !== ' ').map((l) => l.text));
  // A section move also renumbers its rows in WorkWork's short-title table.
  const titles = changed.filter((line) => line.startsWith('|'));
  assert.ok(changed.every((line) => /U[34] ·|`[34]\.\d`|^\| 4\.[2-5] \|/.test(line)), changed.join('\n'));
  for (const row of titles) {
    const [, code, title] = row.split('|').map((cell) => cell.trim());
    const shifted = proposal.codes.get(code);
    assert.ok(titles.some((other) => {
      const [, otherCode, otherTitle] = other.split('|').map((cell) => cell.trim());
      return title === otherTitle && code !== otherCode && (shifted === otherCode || proposal.codes.get(otherCode) === code);
    }), row);
  }
  assert.ok(knockOn({ cur, course: 'physics', roadmap, board, proposal, oldText: text }).staleLines.length > 0);
});
