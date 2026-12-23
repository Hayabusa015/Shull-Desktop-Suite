/* The parts every Claude Code prompt shares. A prompt starts at the Overseer, WorkWork's own rule for every
 * classroom deliverable, and points at WorkWork's rules instead of pasting them in (plan §7). New jobs,
 * exams and revisions each write their own "Job" section between the opening and the tail. */

import { HELPER_STEPS } from './catalog.mjs';
import { PARTS } from '../core/name.mjs';

/** The marker the run writes when it is finished, so the session can close on its own. A dot-file, so File Butler ignores it. */
export const DONE_FILE = '.done.json';

/** The first line of every prompt. `what` is what is being made: "a classroom deliverable" or "a revision of a classroom deliverable". */
export const overseerLine = (what = 'a classroom deliverable') =>
  `Start with the Overseer (\`.claude/agents/overseer.md\`). This is ${what}, so it routes through the Overseer from the start.`;

/** How a Content Factory job is filed (WorkWork SHULL-CHG-0149 and 0203), said to every new job and exam. */
export const FILING_LINE = 'This is a Content Factory job. Its filing follows `standards/DRIVE_ARCHITECTURE.md` §8 item 8 (SHULL-CHG-0149, SHULL-CHG-0203): the files go in the job folder, Matt approves by pressing Approve & Save in the app, and File Butler saves them in SHULL Science. Do not wait in this session for approval to file, and do not route to the Librarian.';

/** The opening of a new job's or an exam's prompt: the Overseer, then how it is filed. */
export const promptHead = () => [overseerLine(), '', FILING_LINE, ''];

/** "Practice_Set" -> "Practice Set" */
export const typeWords = (type) => String(type).replace(/_/g, ' ');

/** The end every new job and exam prompt shares: where things are, the files to make, what done means and the last step. */
export function promptTail({ course, skill, folder, plan, jobFolder, extra = [] }) {
  const L = [];
  L.push(''); L.push('## Where things are');
  L.push('Paths are in the WorkWork clone, the folder this session started in. They are what the helpers you hand work to need: each opens the ones its own step names, so there is no need to search for them.');
  L.push('This session does not need to read them all first. The course, unit, sections, template and file names above were read from WorkWork when the job was made. To confirm a unit or section code, search the course decisions file for it rather than reading the whole file, and leave the standards to the helper whose step uses them.');
  L.push(`- Course decisions (units, sections, pacing): \`courses/${course.slug}/DECISIONS.md\``);
  L.push(`- Build skill: \`.claude/skills/${skill}/SKILL.md\``);
  L.push(`- Template: \`templates/${folder}/\``);
  L.push('- Design system: `brand/SHULL_DESIGN_SYSTEM.md`');
  L.push('- QA gate: `standards/QA_GATE.md`; answer keys: `standards/ANSWER_KEYS.md`; voice: `standards/VOICE.md`');
  L.push(...extra);
  L.push('- File names: already worked out below with `templates/shull_name.cjs` and `standards/NAMING.md`. Use them as given.');
  L.push(''); L.push('## Files to make');
  L.push(`Save every file into the job folder, with exactly these names:`);
  L.push(`\`${jobFolder}\``);
  for (const r of plan.resources) for (const o of r.outputs) {
    L.push(`- ${o.expectedName ?? '(name not available)'}${o.required === false ? ' (optional)' : ''}`);
  }
  L.push(''); L.push('## Done when');
  L.push('- Every file above exists in the job folder with exactly that name.');
  L.push(QA_DONE);
  L.push(PROVISIONAL_DONE);
  L.push('- Do not file, move or rename anything yourself. File Butler files the job.');
  L.push(...lastStep());
  return L;
}

/** The last step every prompt has, revisions included: without the marker the session can't close by itself. */
export const LAST_STEP = '## Last step';
export const lastStep = () => ['', LAST_STEP,
  `When everything above is done, write \`${DONE_FILE}\` in the job folder, containing \`{"done": true}\`, then give your final report. Content Factory sees that file and closes this session for you. Write it only when the work is finished, and not while you are waiting for an answer.`];

/** "Done when" lines every prompt has, revisions included. */
export const QA_DONE = "- WorkWork's own QA gate has passed (`audit-deliverable`), and any problem it found is fixed or stated.";
export const PROVISIONAL_DONE = '- Anything you could not confirm from the course decisions is labeled PROVISIONAL in the teacher notes, never on a student page.';

/**
 * The prompt section that says which model to pass when starting each helper (catalog HELPER_STEPS). Helpers
 * set to WorkWork's choice are left out. Empty when none is named.
 * @param {Record<string, string>} picks role -> alias ('' for WorkWork's choice), from catalog `helperModels`
 */
export function helperModelLines(picks = {}) {
  const named = HELPER_STEPS.filter((s) => picks[s.role]);
  if (!named.length) return [];
  const L = ['', '## Helper models'];
  L.push("When you start one of these helpers with the Agent tool, pass this `model`. It is Matt's choice in Content Factory, and it wins over the helper's own `model:` line. A helper not listed runs on its own setting.");
  for (const s of named) L.push(`- \`${s.role}\`: \`${picks[s.role]}\``);
  L.push('If you do the Overseer\'s step yourself in this session rather than starting it as a helper, that is fine: this session already runs on the model Matt picked for the job.');
  return L;
}

/** Put a section (its lines, the first one empty) into a finished prompt, before "## Done when" (or at the end if it has none). */
export function beforeDone(prompt, lines) {
  const at = prompt.indexOf('\n\n## Done when');
  return at < 0 ? `${prompt}\n${lines.join('\n')}` : `${prompt.slice(0, at)}\n${lines.join('\n')}${prompt.slice(at)}`;
}

/** Put the helper models into a finished prompt. */
export function withHelperModels(prompt, picks = {}) {
  const add = helperModelLines(picks);
  return !add.length || prompt.includes('\n## Helper models\n') ? prompt : beforeDone(prompt, add);
}

/**
 * On screen WorkWork is called Ember and File Butler Nest (core/name.mjs), so Matt may write that in a note. A prompt that
 * has one of the two says once which it is; every other prompt stays as it was. Plume is left out: no job uses the design
 * library, and Geology has plumes of its own.
 */
export const NAMES = '## Names in the notes';
export function withNames(prompt) {
  const used = PARTS.filter((p) => p.name !== 'Plume' && new RegExp(`\\b${p.name}\\b`).test(prompt));
  return !used.length || prompt.includes(`\n${NAMES}\n`) ? prompt : beforeDone(prompt, ['', NAMES, ...used.map((p) => `- ${p.name} is what the app calls ${p.real}.`)]);
}
