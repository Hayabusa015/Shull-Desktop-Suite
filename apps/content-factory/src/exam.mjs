/* Midterm and final exams: a study guide or a test covering two or more units of one course.
 *
 * WorkWork decides the rest. Names come from its documentName() exam form and the folder from
 * standards/DRIVE_ARCHITECTURE.md (both SHULL-CHG-0166). The test format is in each course's
 * DECISIONS.md (SHULL-CHG-0169), and the study guide is built from templates/study-guide/ (SHULL-CHG-0165).
 * The prompt points at those rules and does not copy them. */

import { CF_VERSION, promptTail } from './job.mjs';

export const EXAM_SCOPES = ['midterm', 'final'];
export const EXAM_LABEL = { midterm: 'Midterm', final: 'Final' };

/** The two documents an exam can have. A test is version A: Edulastic scrambles the order (SHULL-CHG-0169). */
export const EXAM_KINDS = {
  'study-guide': { name: 'Study guide', type: 'Study_Guide', skill: 'build-document', folder: 'study-guide', formats: ['docx', 'pdf'],
    blurb: 'One guide to the big ideas of every unit the exam covers.' },
  test: { name: 'Test', type: 'Test', skill: 'build-assessment', folder: 'test', formats: ['docx', 'pdf'], version: 'A',
    blurb: '50 multiple-choice questions, version A, ready for Edulastic.' },
};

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
 * The exam's one document and the files it is expected to leave.
 * @returns {{resources: object[], problems: string[], selection: object}}
 */
export function planExam({ pack, course, scope, picks, kindId, forms = {}, libreoffice = false }) {
  const kind = EXAM_KINDS[kindId];
  const selection = examSelection(course, picks);
  const problems = [];
  if (!EXAM_SCOPES.includes(scope)) problems.push('Choose Midterm or Final.');
  if (!kind) problems.push('Choose a study guide or a test.');
  if (selection.numbers.length < 2) problems.push('An exam covers two or more units. Choose sections from at least two.');
  if (!pack?.naming?.documentName) problems.push("WorkWork's naming rules aren't loaded.");
  if (problems.length) return { resources: [], problems, selection };

  const roles = forms.key ? ['student', 'key'] : ['student'];
  const outputs = [];
  for (const role of roles) for (const format of kind.formats) {
    const o = { line: `r1.o${outputs.length + 1}`, role, format, required: format !== 'pdf' || libreoffice };
    if (kind.version) o.version = kind.version;
    try {
      o.expectedName = pack.naming.documentName({
        course: course.slug, type: kind.type, scope, units: selection.numbers,
        version: kind.version, key: role === 'key', extension: format,
      });
    } catch (e) {
      o.error = String(e?.message ?? e);
      problems.push(o.error);
    }
    outputs.push(o);
  }
  return { resources: [{ line: 'r1', scope, sections: selection.codes, outputs }], problems: [...new Set(problems)], selection };
}

/** The shull.generation/1 ticket for an exam: no unit, an exam block instead. */
export function buildExamTicket({ plan, pack, course, scope, year, kindId, jobId, createdAt, pulled, device }) {
  const kind = EXAM_KINDS[kindId];
  return {
    schema: 'shull.generation/1', kind: 'ticket', jobId, createdAt,
    createdBy: { app: 'content-factory', version: CF_VERSION, device },
    workwork: { commit: pack.commit, pulled, dirty: !!pack.origin?.localChanges },
    course: course.slug, exam: { scope, schoolYear: year, units: plan.selection.numbers },
    template: kind.folder, type: kind.type, promptFile: 'prompt.md',
    resources: plan.resources.map((r) => ({
      line: r.line, intent: 'new', scope: r.scope, sections: r.sections,
      outputs: r.outputs.map(({ line, role, version, format, expectedName, required }) => ({
        line, role, ...(version ? { version } : {}), format, expectedName, ...(required === false ? { required: false } : {}),
      })),
    })),
  };
}

/** The prompt for an exam job. Like a unit job's, it starts at the Overseer and points at WorkWork's rules. */
export function buildExamPrompt({ course, scope, year, kindId, plan, notes = '', jobFolder }) {
  const kind = EXAM_KINDS[kindId];
  const L = [];
  L.push('Start with the Overseer (`.claude/agents/overseer.md`). This is a classroom deliverable, so it routes through the Overseer from the start.');
  L.push('');
  L.push('This is a Content Factory job. Its filing follows `standards/DRIVE_ARCHITECTURE.md` §8 item 8 (SHULL-CHG-0149): the files go in the job folder, Matt approves by pressing File in Content Factory, and File Butler files them. Do not wait in this session for approval to file, and do not route to the Librarian.');
  L.push('');
  L.push('## Job');
  L.push(`- Course: ${course.name}`);
  L.push(`- Exam: ${scope === 'final' ? 'Final' : 'Midterm'}, ${year} school year (an exam-level document, SHULL-CHG-0166)`);
  L.push(`- Document: ${kind.name.toLowerCase()} (${kind.type.replace(/_/g, ' ')}), one document covering everything below`);
  L.push(`- Template: \`templates/${kind.folder}/\`, built with the \`${kind.skill}\` skill`);
  L.push('- Units and sections it covers:');
  for (const { unit, codes } of plan.selection.units) {
    const all = codes.length === unit.sections.length;
    L.push(`  - Unit ${unit.number}: ${unit.title}${all ? ' (every section)' : ''}`);
    for (const s of unit.sections.filter((x) => codes.includes(x.code))) L.push(`    - ${s.code} ${s.title}`);
  }
  L.push('');
  L.push('## What it is');
  if (kindId === 'test') {
    L.push(`- Follow the midterm and final test entry in \`courses/${course.slug}/DECISIONS.md\` (SHULL-CHG-0169) for the format, the question count and the versions. Multiple-choice construction follows \`build-assessment\`.`);
    L.push('- It tests the broad, important ideas of these units, not small details.');
    if (course.slug === 'physics') {
      L.push('- That entry also calls for a separate written-problems sheet in versions A and B. Its file name is not settled in `standards/NAMING.md` yet, so do not make it in this job. Say so in your final report.');
    }
  } else {
    L.push('- Build it from `templates/study-guide/` (SHULL-CHG-0165; see its README). What goes in follows the "Study guides" section of `.claude/skills/build-assessment/SKILL.md`.');
    L.push('- It covers the broad, important ideas of these units, so students know what to practise. Do not promise that every listed detail will be on the exam.');
  }
  const note = notes.trim();
  if (note) { L.push(''); L.push('## Teacher notes'); L.push(note); }
  L.push(...promptTail({
    course, skill: kind.skill, folder: kind.folder, plan, jobFolder,
    extra: [`- Exam names and folder: \`standards/NAMING.md\` §2 (exam-level) and \`standards/DRIVE_ARCHITECTURE.md\` §1 (\`Exams/\`). File Butler files this in \`${examFolder(scope, year)}/\`.`],
  }));
  return L.join('\n');
}
