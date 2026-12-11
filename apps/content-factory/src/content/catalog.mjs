/* Content Factory's own content, in one place: what each template makes, the options and extra forms a job
 * can ask for, the exam kinds, the revision objectives, the unit map's statuses and the names of WorkWork's
 * agents. Everything else (courses, units, sections, names, template previews, how to build each
 * document) is WorkWork's, read live from the clone and never copied here (plan §3).
 *
 * The template table below is the built-in list. When the WorkWork clone has its own list
 * (templates/content-factory.json, see templates.mjs), that list is used instead. */

/**
 * Template family (catalog id) -> WorkWork Type (standards/NAMING.md §2), the skill that builds it, and
 * the files it makes. PROVISIONAL: read from NAMING.md, the template READMEs and the example tickets;
 * formats are confirmed against a real run in C5. A family not listed here can't make a ticket.
 * `split` is how several sections are made by default: one document per section (`each`) or one
 * document covering them all (`combined`). `noKey` means the document never has an answer key.
 */
export const TEMPLATES = {
  worksheet: { type: 'Practice_Set', skill: 'build-document', formats: ['docx', 'pdf'] },
  notes: { type: 'Guided_Notes', skill: 'build-document', formats: ['docx', 'pdf'], split: 'combined' },
  lab: { type: 'Lab', skill: 'build-lab', formats: ['pdf'] },
  practice: { type: 'Activity', skill: 'build-document', formats: ['docx', 'pdf'] },
  slide: { type: 'Slides', skill: 'build-presentation', formats: ['pptx'], noKey: true },
  'study-guide': { type: 'Study_Guide', skill: 'build-document', formats: ['docx', 'pdf'] },
};

/** The extra forms Matt can ask for on every job, none ticked by default (plan §3). */
export const FORMS = [
  { id: 'key', label: 'Answer key', hint: 'A separate key file' },
  { id: 'ab', label: 'A and B versions', hint: 'Two parallel forms' },
  { id: 'abc', label: 'A, B and C versions', hint: 'Three parallel forms' },
  { id: 'modified', label: 'Modified', hint: 'A modified form for students who need support' },
  { id: 'challenge', label: 'Challenge', hint: 'A challenge form' },
];

const LEVEL = { id: 'level', label: 'Student level', kind: 'choice', choices: ['', 'Support', 'On level', 'Advanced'] };
const LENGTH = { id: 'length', label: 'Length', kind: 'choice', choices: ['', 'Short', 'Standard', 'Long'] };
/** Options that apply to each template, and no others (plan §5). They are requests in the prompt;
 *  WorkWork's own rules still decide what is allowed. A template with no entry gets Student level and Length. */
export const OPTIONS = {
  worksheet: [{ id: 'difficulty', label: 'Difficulty', kind: 'choice', choices: ['', 'Easier', 'Standard', 'Harder'] }, LEVEL, LENGTH,
    { id: 'questions', label: 'Question types', kind: 'multi', choices: ['Calculations', 'Short answer', 'Multiple choice', 'Graph or diagram reading', 'Explain your reasoning'] }],
  notes: [LEVEL, { id: 'examples', label: 'Worked examples', kind: 'choice', choices: ['', 'Few', 'Several'] }],
  lab: [LEVEL, { id: 'time', label: 'Class time', kind: 'choice', choices: ['', 'One period', 'Two periods'] }, { id: 'equipment', label: 'Equipment on hand', kind: 'text', placeholder: 'e.g. 4 carts, ramps, stopwatches' }],
  practice: [LEVEL, LENGTH],
  slide: [LEVEL, LENGTH],
  'study-guide': [LEVEL, LENGTH],
};
/** What a template WorkWork lists, but this file has no options for, offers. */
export const DEFAULT_OPTIONS = [LEVEL, LENGTH];

/* ---------- midterm and final exams (WorkWork SHULL-CHG-0165, 0166, 0169, 0171) ---------- */

export const EXAM_SCOPES = ['midterm', 'final'];
export const EXAM_LABEL = { midterm: 'Midterm', final: 'Final' };

const { type: sgType, skill: sgSkill, formats: sgFormats } = TEMPLATES['study-guide'];
/** What an exam can have: a study guide, a multiple-choice test (version A, for Edulastic), a written test
 * (1 to 3 versions). Each one ticked becomes its own job (SHULL-CHG-0171). */
export const EXAM_KINDS = {
  'study-guide': { name: 'Study guide', type: sgType, skill: sgSkill, folder: 'study-guide', formats: [...sgFormats],
    blurb: 'One guide to the big ideas of every unit the exam covers.' },
  mc: { name: 'Multiple-choice test', type: 'Test', skill: 'build-assessment', folder: 'test', formats: ['docx', 'pdf'], format: 'multiple-choice',
    blurb: 'Version A only, ready for Edulastic.', count: { min: 10, max: 100, def: 50, noun: 'questions' }, versions: { min: 1, max: 1, def: 1 } },
  written: { name: 'Written test', type: 'Test', skill: 'build-assessment', folder: 'test', formats: ['docx', 'pdf'], format: 'written', descriptor: 'Written',
    blurb: 'Worked problems, each version with its own key.', count: { min: 1, max: 20, def: 3, noun: 'problems' }, versions: { min: 1, max: 3, def: 2 } },
};
export const TEST_KINDS = ['mc', 'written'];
export const DIFFICULTY = { 1: 'Recall', 2: 'Mostly recall', 3: 'Mixed', 4: 'Mostly multi-step', 5: 'Hardest multi-step' };
/** Physics keeps its written sheet to 2 pages (courses/physics/DECISIONS.md); past this many problems it may not fit. An estimate. */
export const PHYSICS_WRITTEN_FIT = 8;

/* ---------- Revision mode ---------- */

/** The ticket's objective ids (schema), as Matt reads them (plan §5). */
export const OBJECTIVES = [
  { id: 'correct-errors', label: 'Correct errors', hint: 'Fix wrong answers, typos, bad units' },
  { id: 'improve-explanations', label: 'Improve explanations', hint: 'Clearer wording, better worked examples' },
  { id: 'update-branding', label: 'Update branding', hint: 'Bring it up to the current brand' },
  { id: 'improve-visual-design', label: 'Improve visual design', hint: 'Layout, spacing, figures' },
  { id: 'differentiate', label: 'Differentiate', hint: 'Adjust for different learners' },
  { id: 'adjust-difficulty', label: 'Adjust difficulty', hint: 'Easier or harder' },
  { id: 'add-imagery', label: 'Add imagery', hint: 'Diagrams, photos, graphs' },
  { id: 'make-answer-key', label: 'Make an answer key', hint: 'Adds the key files the document lacks' },
  { id: 'update-outdated', label: 'Update outdated material', hint: 'Out-of-date examples or facts' },
  { id: 'make-companion', label: 'Make a companion worksheet', hint: 'A new linked document', off: "Not available yet: WorkWork doesn't say which document type goes with which." },
];

/* ---------- the unit map ---------- */

/** Status of a square, in the order they read left to right in the legend. `done` counts as finished work. */
export const STATUSES = [
  { key: 'not-started', label: 'Not started', tone: 'off' },
  { key: 'generating', label: 'Generating', tone: 'run' },
  { key: 'generated', label: 'Generated', tone: 'wait' },
  { key: 'attention', label: 'Needs attention', tone: 'bad' },
  { key: 'needs-review', label: 'Needs review', tone: 'wait' },
  { key: 'needs-revision', label: 'Needs revision', tone: 'bad' },
  { key: 'filed', label: 'Filed', tone: 'ok' },
  { key: 'approved', label: 'Approved', tone: 'ok', done: true },
  { key: 'ready-for-class', label: 'Ready for class', tone: 'ok', done: true },
];

/* ---------- the crew panel ---------- */

/** WorkWork's agents (and Claude Code's own helpers) by the name Matt knows them by. */
export const ROLE_NAMES = { overseer: 'Overseer', designer: 'Designer', auditor: 'Auditor', researcher: 'Researcher', librarian: 'Librarian', secretary: 'Secretary', janitor: 'Janitor', 'textbook-page-designer': 'Textbook designer', 'general-purpose': 'Helper', Explore: 'Explorer', Plan: 'Planner' };
