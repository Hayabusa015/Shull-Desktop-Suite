/* The parts every Claude Code prompt shares. A prompt starts at the Overseer, WorkWork's own rule for every
 * classroom deliverable, and points at WorkWork's rules instead of pasting them in (plan §7). New jobs,
 * exams and revisions each write their own "Job" section between the opening and the tail. */

/** The marker the run writes when it is finished, so the session can close on its own. A dot-file, so File Butler ignores it. */
export const DONE_FILE = '.done.json';

/** The first line of every prompt. `what` is what is being made: "a classroom deliverable" or "a revision of a classroom deliverable". */
export const overseerLine = (what = 'a classroom deliverable') =>
  `Start with the Overseer (\`.claude/agents/overseer.md\`). This is ${what}, so it routes through the Overseer from the start.`;

/** How a Content Factory job is filed (WorkWork SHULL-CHG-0149), said to every new job and exam. */
export const FILING_LINE = 'This is a Content Factory job. Its filing follows `standards/DRIVE_ARCHITECTURE.md` §8 item 8 (SHULL-CHG-0149): the files go in the job folder, Matt approves by pressing File in Content Factory, and File Butler files them. Do not wait in this session for approval to file, and do not route to the Librarian.';

/** The opening of a new job's or an exam's prompt: the Overseer, then how it is filed. */
export const promptHead = () => [overseerLine(), '', FILING_LINE, ''];

/** "Practice_Set" -> "Practice Set" */
export const typeWords = (type) => String(type).replace(/_/g, ' ');

/** The end every new job and exam prompt shares: where things are, the files to make, what done means and the last step. */
export function promptTail({ course, skill, folder, plan, jobFolder, extra = [] }) {
  const L = [];
  L.push(''); L.push('## Where things are');
  L.push('Paths are in the WorkWork clone, the folder this session started in. Open these directly; there is no need to search for them.');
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
  L.push(''); L.push('## Last step');
  L.push(`When everything above is done, write \`${DONE_FILE}\` in the job folder, containing \`{"done": true}\`, then give your final report. Content Factory sees that file and closes this session for you. Write it only when the work is finished, and not while you are waiting for an answer.`);
  return L;
}

/** "Done when" lines every prompt has, revisions included. */
export const QA_DONE = "- WorkWork's own QA gate has passed (`audit-deliverable`), and any problem it found is fixed or stated.";
export const PROVISIONAL_DONE = '- Anything you could not confirm from the course decisions is labeled PROVISIONAL in the teacher notes, never on a student page.';
