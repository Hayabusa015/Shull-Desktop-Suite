/* Midterm and final exams: a study guide or a test covering two or more units of one course.
 *
 * WorkWork decides the rest. Names come from its documentName() exam form and the folder from
 * standards/DRIVE_ARCHITECTURE.md (both SHULL-CHG-0166). The test format is in each course's
 * DECISIONS.md (SHULL-CHG-0169), chosen per exam since SHULL-CHG-0171 (count, difficulty, versions, written),
 * and the study guide is built from templates/study-guide/ (SHULL-CHG-0165).
 * The prompt points at those rules and does not copy them. */

import { referenceLines } from './refs.mjs';
import { EXAM_KINDS, EXAM_LABEL, EXAM_SCOPES, DIFFICULTY, PHYSICS_WRITTEN_FIT } from '../content/catalog.mjs';
import { ticketHead, ticketOutput } from '../content/ticket.mjs';
import { promptHead, promptTail, typeWords } from '../content/prompt.mjs';

// The exam kinds and limits live in the catalog; exported here under the names this module has always had.
export { EXAM_SCOPES, EXAM_LABEL, EXAM_KINDS, TEST_KINDS, DIFFICULTY, PHYSICS_WRITTEN_FIT } from '../content/catalog.mjs';

/** The options an exam starts with: multiple choice ticked everywhere, written ticked for Physics (its DECISIONS format). */
export function examDefaults(course) {
  return {
    study: false, studyKey: true,
    mc: { on: true, count: EXAM_KINDS.mc.count.def, difficulty: 3, versions: 1 },
    written: { on: course?.slug === 'physics', count: EXAM_KINDS.written.count.def, difficulty: 3, versions: EXAM_KINDS.written.versions.def },
  };
}

const clamp = (n, { min, max }, def) => (Number.isFinite(Number(n)) ? Math.min(max, Math.max(min, Math.round(Number(n)))) : def);
/** Saved options, made whole and kept inside the limits. */
export function examOptions(course, saved = {}) {
  const d = examDefaults(course);
  const t = (k) => {
    const s = { ...d[k], ...(saved[k] ?? {}) }, K = EXAM_KINDS[k];
    return { on: !!s.on, count: clamp(s.count, K.count, K.count.def), difficulty: clamp(s.difficulty, { min: 1, max: 5 }, 3), versions: clamp(s.versions, K.versions, K.versions.def) };
  };
  return { study: !!(saved.study ?? d.study), studyKey: saved.studyKey ?? d.studyKey, mc: t('mc'), written: t('written') };
}
/** The kinds ticked, in order. */
export const tickedKinds = (o) => ['study-guide', 'mc', 'written'].filter((k) => (k === 'study-guide' ? o.study : o[k].on));

/** The school year a date falls in, as the exam folder names it: July 2026 to June 2027 is "2026-27". */
export function schoolYear(date = new Date()) {
  const start = date.getMonth() >= 6 ? date.getFullYear() : date.getFullYear() - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

/** Where File Butler files an exam, relative to the course folder (DRIVE_ARCHITECTURE §1, SHULL-CHG-0166). */
export const examFolder = (scope, year) => `Exams/${year} ${EXAM_LABEL[scope]}`;

/**
 * The units and sections chosen, in course order.
 * @param {object} course  a course from the pack
 * @param {Record<string, string[]>} picks  unit number -> chosen section codes
 */
export function examSelection(course, picks = {}) {
  const units = course.units
    .map((u) => ({ unit: u, codes: u.sections.map((s) => s.code).filter((c) => (picks[u.number] ?? []).includes(c)) }))
    .filter((x) => x.codes.length);
  return { units, numbers: units.map((x) => x.unit.number), codes: units.flatMap((x) => x.codes) };
}

/**
 * One exam document (one job) and the files it is expected to leave.
 * @param {object} o  examOptions() for this exam
 * @returns {{resources: object[], problems: string[], warnings: string[], selection: object}}
 */
export function planExam({ pack, course, scope, picks, kindId, opts, libreoffice = false }) {
  const kind = EXAM_KINDS[kindId];
  const o = opts ?? examOptions(course);
  const selection = examSelection(course, picks);
  const problems = [], warnings = [];
  if (!EXAM_SCOPES.includes(scope)) problems.push('Choose Midterm or Final.');
  if (!kind) problems.push('Choose a study guide or a test.');
  if (selection.numbers.length < 2) problems.push('An exam covers two or more units. Choose sections from at least two.');
  if (!pack?.naming?.documentName) problems.push("WorkWork's naming rules aren't loaded.");
  if (problems.length) return { resources: [], problems, warnings, selection };

  const t = o[kindId];
  if (kindId === 'written' && course.slug === 'physics' && t.count > PHYSICS_WRITTEN_FIT) {
    warnings.push(`${t.count} written problems may not fit the Physics 2-page limit. Claude Code is told to keep to 2 pages, so it may ask to use fewer.`);
  }
  const letters = t ? 'ABC'.slice(0, t.versions).split('') : [undefined];
  const roles = kindId === 'study-guide' && !o.studyKey ? ['student'] : ['student', 'key'];
  const outputs = [];
  for (const version of letters) for (const role of roles) for (const format of kind.formats) {
    const out = { line: `r1.o${outputs.length + 1}`, role, format, required: format !== 'pdf' || libreoffice };
    if (version) out.version = version;
    if (kind.descriptor) out.differentiation = kind.descriptor;
    try {
      out.expectedName = pack.naming.documentName({
        course: course.slug, type: kind.type, scope, units: selection.numbers,
        version, key: role === 'key', extension: format, descriptor: kind.descriptor,
      });
    } catch (e) {
      out.error = String(e?.message ?? e);
      problems.push(out.error);
    }
    outputs.push(out);
  }
  return { resources: [{ line: 'r1', scope, sections: selection.codes, outputs }], problems: [...new Set(problems)], warnings, selection, options: t ?? null };
}

/** The shull.generation/1 ticket for an exam: no unit, an exam block instead. */
export function buildExamTicket({ plan, pack, course, scope, year, kindId, jobId, createdAt, pulled, device }) {
  const t = plan.options;
  const kind = EXAM_KINDS[kindId];
  return {
    ...ticketHead({ jobId, createdAt, device, pack, pulled }),
    course: course.slug,
    exam: { scope, schoolYear: year, units: plan.selection.numbers, ...(t ? { test: { format: kind.format, count: t.count, difficulty: t.difficulty, versions: t.versions } } : {}) },
    template: kind.folder, type: kind.type, promptFile: 'prompt.md',
    resources: plan.resources.map((r) => ({
      line: r.line, intent: 'new', scope: r.scope, sections: r.sections,
      outputs: r.outputs.map(ticketOutput),
    })),
  };
}

/**
 * The prompt for an exam job. Like a unit job's, it starts at the Overseer and points at WorkWork's rules.
 * `refs` are the reference documents Matt attached ({name}): the study guide is built from the test.
 */
export function buildExamPrompt({ course, scope, year, kindId, plan, notes = '', jobFolder, refs = [], sep = '/' }) {
  const kind = EXAM_KINDS[kindId];
  const L = [...promptHead()];
  L.push('## Job');
  L.push(`- Course: ${course.name}`);
  L.push(`- Exam: ${EXAM_LABEL[scope === 'final' ? 'final' : 'midterm']}, ${year} school year (an exam-level document, SHULL-CHG-0166)`);
  L.push(`- Document: ${kind.name.toLowerCase()} (${typeWords(kind.type)}), one document covering everything below`);
  L.push(`- Template: \`templates/${kind.folder}/\`, built with the \`${kind.skill}\` skill`);
  L.push('- Units and sections it covers:');
  for (const { unit, codes } of plan.selection.units) {
    const all = codes.length === unit.sections.length;
    L.push(`  - Unit ${unit.number}: ${unit.title}${all ? ' (every section)' : ''}`);
    for (const s of unit.sections.filter((x) => codes.includes(x.code))) L.push(`    - ${s.code} ${s.title}`);
  }
  L.push('');
  L.push('## What it is');
  const t = plan.options;
  if (t) {
    const letters = 'ABC'.slice(0, t.versions).split('').join(', ');
    L.push(`- Format: ${kindId === 'mc' ? `multiple choice, ${t.count} questions, version A only (Matt imports it into Edulastic)` : `written problems, ${t.count} problem${t.count === 1 ? '' : 's'}, version${t.versions === 1 ? '' : 's'} ${letters}, each version a parallel form with its own separate key`}.`);
    L.push(`- Difficulty: ${t.difficulty} of 5 (${DIFFICULTY[t.difficulty]}), where 1 is recall and 5 is the hardest multi-step questions. Aim the whole test at that level.`);
    L.push(`- These options were chosen for this exam (SHULL-CHG-0171); the rest of the format is the midterm and final test entry in \`courses/${course.slug}/DECISIONS.md\`. Construction follows \`build-assessment\`.`);
    if (kindId === 'written' && course.slug === 'physics') L.push('- The Physics written sheet keeps to its 2-page limit. If the problems will not fit, say so in your final report instead of going over.');
    L.push('- It tests the broad, important ideas of these units, not small details.');
  } else {
    L.push('- Build it from `templates/study-guide/` (SHULL-CHG-0165; see its README). What goes in follows the "Study guides" section of `.claude/skills/build-assessment/SKILL.md`.');
    L.push('- It covers the broad, important ideas of these units, so students know what to practise. Do not promise that every listed detail will be on the exam.');
  }
  const note = notes.trim();
  if (note) { L.push(''); L.push('## Teacher notes'); L.push(note); }
  L.push(...referenceLines({ refs, use: kindId === 'study-guide' ? 'study-guide' : 'other', jobFolder, sep }));
  L.push(...promptTail({
    course, skill: kind.skill, folder: kind.folder, plan, jobFolder,
    extra: [`- Exam names and folder: \`standards/NAMING.md\` §2 (exam-level) and \`standards/DRIVE_ARCHITECTURE.md\` §1 (\`Exams/\`). File Butler files this in \`${examFolder(scope, year)}/\`.`],
  }));
  return L.join('\n');
}
