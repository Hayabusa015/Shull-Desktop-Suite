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
  { id: 'make-companion', label: 'Make a companion worksheet', hint: 'A new linked document', off: "Not available yet: Ember doesn't say which document type goes with which." },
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
  { key: 'filed', label: 'Saved', tone: 'ok' },
  { key: 'approved', label: 'Approved', tone: 'ok', done: true },
  { key: 'ready-for-class', label: 'Ready for class', tone: 'ok', done: true },
];

/* ---------- the crew panel ---------- */

/** WorkWork's agents (and Claude Code's own helpers) by the name Matt knows them by. */
export const ROLE_NAMES = { overseer: 'Overseer', designer: 'Designer', auditor: 'Auditor', researcher: 'Researcher', librarian: 'Librarian', secretary: 'Secretary', janitor: 'Janitor', 'textbook-page-designer': 'Textbook designer', 'general-purpose': 'Helper', Explore: 'Explorer', Plan: 'Planner' };

/* ---------- whole units (playbook F) ---------- */

/**
 * The order a whole unit is built in, by WorkWork type. It repeats WorkWork's own order so the queue can be put
 * in it: `workflows/build-deliverable.md`, "Build order within a section, and why" (deck, guided notes, practice
 * set, lab or activity, quiz, study guide, unit test), with the unit roadmap and reading first because
 * `workflows/unit-textbook.md` has students start the unit with the reading. If either workflow changes, change this.
 * A type in no stage (a template WorkWork adds later) goes in the last stage, Other, so it can still be queued.
 */
export const UNIT_STAGES = [
  { id: 'start', label: 'Start of the unit', types: ['Roadmap', 'Reading'], why: 'Students start the unit with the reading.' },
  { id: 'slides', label: 'Slides', types: ['Slides'], why: 'The deck sets the vocabulary and the worked examples.' },
  { id: 'notes', label: 'Guided notes', types: ['Guided_Notes'], why: 'Keyed one to one to the deck.' },
  { id: 'practice', label: 'Practice sets', types: ['Practice_Set'], why: "Reuses the deck's worked examples at a higher difficulty." },
  { id: 'labs', label: 'Labs and activities', types: ['Lab', 'Activity'], why: "Where a section's content supports one." },
  { id: 'quiz', label: 'Quiz', types: ['Quiz'], why: 'Draws only on what the deck and the practice sets covered.' },
  { id: 'study', label: 'Study guide', types: ['Study_Guide'], why: 'After the last section of the unit.' },
  { id: 'test', label: 'Unit test', types: ['Test'], why: 'Last.' },
  { id: 'other', label: 'Other', types: [], why: 'Templates Ember lists that have no place in the build order yet.' },
];

/**
 * What a whole unit starts with ticked, and the extra forms each starts with. Read from Matt's filed units
 * (Chemistry Unit 2: guided notes for the whole unit, a practice set per section, Quiz A, B and C, a study guide,
 * an Edulastic test and a written test in versions A, B and C, every one with a key; Chemistry Unit 6: the roadmap
 * and the reading with its key). A template not listed starts unticked, with a key where it can have one.
 * How many test days and versions a course uses is its own DECISIONS.md fact; the Overseer checks it in each job.
 */
export const UNIT_DEFAULTS = {
  'unit-roadmap': {},
  reading: { key: true },
  slide: {},
  notes: { key: true },
  worksheet: { key: true },
  'quiz-versions': { key: true, abc: true },
  'study-guide': { key: true },
  'test-bank': { key: true },
  'test-written': { key: true, abc: true },
};

/**
 * The filed documents each type builds on, in WorkWork's build order (same source as UNIT_STAGES). A quiz draws
 * only on the deck and the practice sets. A type not listed starts from the course decisions alone.
 */
export const BUILDS_ON = {
  Guided_Notes: ['Slides'],
  Practice_Set: ['Slides', 'Guided_Notes'],
  Lab: ['Slides', 'Guided_Notes'],
  Activity: ['Slides', 'Guided_Notes'],
  Quiz: ['Slides', 'Practice_Set'],
  Study_Guide: ['Slides', 'Guided_Notes', 'Practice_Set'],
  Test: ['Slides', 'Guided_Notes', 'Practice_Set', 'Study_Guide'],
};

/** In a whole unit these make one document for the unit, whatever they make on their own ("after the last section of the unit"). */
export const UNIT_SPLIT = { 'study-guide': 'combined' };

/** The stages the queue stops before, so Matt can check what came earlier: the quiz and test draw only on what the teaching documents covered. */
export const UNIT_CHECKPOINTS = ['quiz'];

/* ---------- the model a job runs with ---------- */

/**
 * The Claude models a job can run with, in the order the picker shows them. `id` is what Content Factory passes
 * to Claude Code as `--model`: an alias from Claude Code's model docs (code.claude.com/docs/en/model-config,
 * "Model aliases"), so each always means the newest model of that kind and nothing here goes out of date when a
 * new version ships. Every start names one. Left to its own setting, Claude Code starts in what /model saved on that
 * computer, which can be an exact version that never moves on (2026-12-23: Matt's jobs still ran on the last version
 * after a new one was out). To offer another model, add a line: any alias that `claude --model` takes works, such as 'fable'.
 */
export const MODELS = [
  { id: 'opus', label: 'Opus', note: 'Always the newest Opus, for the hardest builds.' },
  { id: 'sonnet', label: 'Sonnet', note: 'Always the newest Sonnet, for everyday builds.' },
  { id: 'haiku', label: 'Haiku', note: 'Always the newest Haiku: fast and light, for small jobs.' },
];

/** A model's exact version in words: claude-opus-9-2 would be Opus 9.2. Anything else stays as it is. */
export function versionName(id) {
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?(?:\[\w+\])?$/.exec(String(id ?? ''));
  return m ? `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}${m[3] ? `.${m[3]}` : ''}` : String(id ?? '');
}

/** Claude Code's names for its default and its mixture, as the kind a job would run on; nothing saved is its default. */
const RUNS_ON = { '': 'opus', default: 'opus', best: 'opus', opusplan: 'sonnet' };
/** The kind a model is of, as the alias that always means the newest of it: claude-opus-9-1 is opus. */
export function modelKind(m) {
  const id = String(m ?? '').trim().replace(/\[\w+\]$/, '');
  return RUNS_ON[id] ?? /\bclaude-[\d-]*(opus|sonnet|haiku|fable)\b/.exec(id)?.[1] ?? id;
}

/** The picker's entry for a model id. A model that isn't listed still shows, by its own name, so a queued job keeps it. */
export const modelEntry = (id) => MODELS.find((m) => m.id === id) ?? { id, label: versionName(id), note: 'Not in the list; passed to Claude Code as it is.' };

/* ---------- the model each helper runs with ---------- */

/**
 * WorkWork's helpers a job hands work to, with the model Content Factory recommends for each. A job's prompt
 * tells the session to pass the picked model when it starts that helper. Claude Code's Agent tool takes it as
 * the per-invocation `model`, which wins over the `model:` line in the helper's own WorkWork file
 * (code.claude.com/docs/en/sub-agents, "Choose a model"). That parameter takes an alias only, so these are
 * aliases (opus, sonnet, haiku): each means the latest model of that kind, so nothing here goes out of date
 * when a new version ships. '' passes none, and the helper runs on the model its WorkWork file names.
 * `recommended` is the pick when Matt hasn't changed it, and what "Use recommended" puts back. The Overseer is
 * the one change from WorkWork's own files (Opus there): a Content Factory job arrives already scoped (course,
 * unit, sections, template and file names worked out), so the Overseer only checks and routes.
 */
export const HELPER_STEPS = [
  { role: 'overseer', label: 'Overseer', does: 'Checks the job and hands the work out', recommended: 'sonnet' },
  { role: 'researcher', label: 'Researcher', does: 'Checks the science where a document needs it', recommended: 'opus' },
  { role: 'designer', label: 'Designer', does: 'Builds the document', recommended: 'sonnet' },
  { role: 'textbook-page-designer', label: 'Textbook designer', does: 'Writes and lays out unit readings', recommended: 'sonnet' },
  { role: 'auditor', label: 'Auditor', does: 'Checks the finished document on its own', recommended: 'sonnet' },
];

/** The models a helper can be given: WorkWork's own choice, or an alias. */
export const HELPER_MODELS = [
  { id: '', label: "Ember's choice", note: "No model passed: the helper runs on the model its Ember file names." },
  ...MODELS,
];

/** An alias a helper's model can be: letters only (Claude Code's Agent tool takes an alias, not a full name). */
export const cleanAlias = (m) => (typeof m === 'string' && /^[a-z]+$/.test(m.trim()) ? m.trim() : '');

/**
 * The model each helper runs with, from this computer's settings (`stepModels`, role -> alias or ''). A role
 * Matt hasn't changed gets its recommended model. Returns role -> alias, '' for WorkWork's choice.
 */
export function helperModels(stepModels = {}) {
  const out = {};
  for (const s of HELPER_STEPS) {
    const has = stepModels && Object.prototype.hasOwnProperty.call(stepModels, s.role);
    out[s.role] = has ? cleanAlias(stepModels[s.role]) : s.recommended;
  }
  return out;
}
