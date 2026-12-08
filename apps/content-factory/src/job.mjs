/* What a job is, before it runs: its options, the files it expects, its ticket and its prompt.
 *
 * Expected file names come only from WorkWork's own documentName() (pack.naming, loaded from the
 * clone); nothing is spelled out here. The ticket is the shull.generation/1 job ticket (schema in
 * packages/generation-schema, checked by check.mjs); notes and options go in the prompt, never the
 * ticket (ticket description, ADR-0022). Plan §5–§7, playbook C4. */

export const CF_VERSION = '0.1.0';

/**
 * Template family (catalog id) -> WorkWork Type (standards/NAMING.md §2), the skill that builds it, and
 * the files it makes. PROVISIONAL: read from NAMING.md, the template READMEs and the example tickets;
 * formats are confirmed against a real run in C5. A family not listed here can't make a ticket.
 */
export const TEMPLATES = {
  worksheet: { type: 'Practice_Set', skill: 'build-document', formats: ['docx', 'pdf'] },
  notes: { type: 'Guided_Notes', skill: 'build-document', formats: ['docx', 'pdf'] },
  lab: { type: 'Lab', skill: 'build-lab', formats: ['pdf'] },
  practice: { type: 'Activity', skill: 'build-document', formats: ['docx', 'pdf'] },
  slide: { type: 'Slides', skill: 'build-presentation', formats: ['pptx'], noKey: true },
  'study-guide': { type: 'Study_Guide', skill: 'build-document', formats: ['docx', 'pdf'] },
};

/** The extra forms Matt can ask for on every job, none ticked by default (plan §3). */
export const FORMS = [
  { id: 'key', label: 'Answer key', hint: 'A separate key file' },
  { id: 'ab', label: 'A and B versions', hint: 'Two parallel forms' },
  { id: 'modified', label: 'Modified', hint: 'A modified form for students who need support' },
  { id: 'challenge', label: 'Challenge', hint: 'A challenge form' },
];

const LEVEL = { id: 'level', label: 'Student level', kind: 'choice', choices: ['', 'Support', 'On level', 'Advanced'] };
const LENGTH = { id: 'length', label: 'Length', kind: 'choice', choices: ['', 'Short', 'Standard', 'Long'] };
/** Options that apply to each template, and no others (plan §5). They are requests in the prompt;
 *  WorkWork's own rules still decide what is allowed. */
export const OPTIONS = {
  worksheet: [{ id: 'difficulty', label: 'Difficulty', kind: 'choice', choices: ['', 'Easier', 'Standard', 'Harder'] }, LEVEL, LENGTH,
    { id: 'questions', label: 'Question types', kind: 'multi', choices: ['Calculations', 'Short answer', 'Multiple choice', 'Graph or diagram reading', 'Explain your reasoning'] }],
  notes: [LEVEL, { id: 'examples', label: 'Worked examples', kind: 'choice', choices: ['', 'Few', 'Several'] }],
  lab: [LEVEL, { id: 'time', label: 'Class time', kind: 'choice', choices: ['', 'One period', 'Two periods'] }, { id: 'equipment', label: 'Equipment on hand', kind: 'text', placeholder: 'e.g. 4 carts, ramps, stopwatches' }],
  practice: [LEVEL, LENGTH],
  slide: [LEVEL, LENGTH],
  'study-guide': [LEVEL, LENGTH],
};

export const optionsFor = (familyId) => OPTIONS[familyId] ?? [];
export const formsFor = (familyId) => FORMS.filter((f) => !(f.id === 'key' && TEMPLATES[familyId]?.noKey));

/** Is this template one a ticket can be made for? */
export const canTicket = (familyId, pack) => !!TEMPLATES[familyId] && !!pack?.types?.includes(TEMPLATES[familyId].type);

const sectionTopic = (s) => s.short || s.title;

/**
 * The documents a job makes and the files each is expected to leave, with names from WorkWork.
 * @returns {{resources: Resource[], problems: string[]}} A name WorkWork refuses (too long, unknown course)
 * is a problem, said in WorkWork's words, and its output carries `error`.
 */
export function planJob({ pack, course, unit, codes, split, familyId, forms = {}, libreoffice = false }) {
  const tpl = TEMPLATES[familyId];
  const problems = [];
  if (!tpl) return { resources: [], problems: [`There's no document type for this template yet, so a ticket can't be made.`] };
  if (!pack?.naming?.documentName) return { resources: [], problems: ["WorkWork's naming rules aren't loaded."] };
  const chosen = unit.sections.filter((s) => codes.includes(s.code));
  if (!chosen.length) return { resources: [], problems: ['No sections are chosen.'] };

  const groups = split === 'combined' && chosen.length > 1 ? [chosen] : chosen.map((s) => [s]);
  const variants = [];
  const bases = forms.ab ? [{ version: 'A' }, { version: 'B' }] : [{}];
  variants.push(...bases);
  if (forms.modified) variants.push({ differentiation: 'Modified' });
  if (forms.challenge) variants.push({ differentiation: 'Challenge' });
  const roles = forms.key && !tpl.noKey ? ['student', 'key'] : ['student'];

  const resources = groups.map((group, i) => {
    const outputs = [];
    for (const v of variants) for (const role of roles) for (const format of tpl.formats) {
      const o = { line: `r${i + 1}.o${outputs.length + 1}`, role, format, required: format !== 'pdf' || tpl.formats.length === 1 || libreoffice };
      if (v.version) o.version = v.version;
      if (v.differentiation) o.differentiation = v.differentiation;
      try {
        o.expectedName = pack.naming.documentName({
          course: course.slug, type: tpl.type, sections: group.map((s) => s.code), unit: unit.number,
          topic: sectionTopic(group[0]), unitTitle: unit.short || unit.title,
          version: v.version, key: role === 'key', extension: format, descriptor: v.differentiation,
        });
      } catch (e) {
        o.error = String(e?.message ?? e);
        problems.push(o.error);
      }
      outputs.push(o);
    }
    return { line: `r${i + 1}`, scope: group.length === 1 ? 'section' : 'unit', sections: group.map((s) => s.code), outputs };
  });
  return { resources, problems: [...new Set(problems)] };
}

/**
 * The shull.generation/1 ticket. `jobId`, `createdAt` and `pulled` are filled in when the job is
 * generated (C5); the preview passes placeholders for them.
 */
export function buildTicket({ plan, pack, course, unit, familyId, jobId, createdAt, pulled, device }) {
  const tpl = TEMPLATES[familyId];
  const t = {
    schema: 'shull.generation/1', kind: 'ticket', jobId, createdAt,
    createdBy: { app: 'content-factory', version: CF_VERSION, device },
    workwork: { commit: pack.commit, pulled, dirty: !!pack.origin?.localChanges },
    course: course.slug, unit: unit.number, template: familyId, type: tpl.type, promptFile: 'prompt.md',
    resources: plan.resources.map((r) => ({
      line: r.line, intent: 'new', scope: r.scope, sections: r.sections,
      outputs: r.outputs.map(({ line, role, version, differentiation, format, expectedName, required }) => ({
        line, role, ...(version ? { version } : {}), ...(differentiation ? { differentiation } : {}), format, expectedName, ...(required === false ? { required: false } : {}),
      })),
    })),
  };
  return t;
}

/**
 * The prompt Claude Code is given: the job, pointers into WorkWork (never its rules pasted in), the
 * expected files and what done means. It starts at the Overseer, WorkWork's own rule for every
 * classroom deliverable (plan §7).
 */
/** The marker the run writes when it is finished, so the session can close on its own. A dot-file, so File Butler ignores it. */
export const DONE_FILE = '.done.json';

export function buildPrompt({ family, course, unit, plan, notes = {}, options = {}, optionDefs = [], jobFolder }) {
  const tpl = TEMPLATES[family.id];
  const L = [];
  L.push(`Start with the Overseer (\`.claude/agents/overseer.md\`). This is a classroom deliverable, so it routes through the Overseer from the start.`);
  L.push('');
  L.push('This is a Content Factory job. Its filing follows `standards/DRIVE_ARCHITECTURE.md` §8 item 8 (SHULL-CHG-0149): the files go in the job folder, Matt approves by pressing File in Content Factory, and File Butler files them. Do not wait in this session for approval to file, and do not route to the Librarian.');
  L.push('');
  L.push('## Job');
  L.push(`- Course: ${course.name}`);
  L.push(`- Unit ${unit.number}: ${unit.title}`);
  const sections = unit.sections.filter((s) => plan.resources.some((r) => r.sections.includes(s.code)));
  L.push(`- Sections: ${sections.map((s) => `${s.code} ${s.title}`).join('; ')}`);
  L.push(`- Template: ${family.name} (\`templates/${family.folder ?? family.id}/\`), built with the \`${tpl.skill}\` skill`);
  L.push(`- Type: ${tpl.type.replace(/_/g, ' ')}`);
  L.push(`- Documents: ${plan.resources.length === 1 ? 'one document' : `${plan.resources.length} documents`}${plan.resources.length > 1 ? ', one per section' : sections.length > 1 ? ' covering all the sections' : ''}`);
  const asked = optionDefs.map((d) => {
    const v = options[d.id];
    const text = Array.isArray(v) ? v.join(', ') : (v ?? '').toString().trim();
    return text ? `- ${d.label}: ${text}` : null;
  }).filter(Boolean);
  if (asked.length) { L.push(''); L.push('## Requests (WorkWork\'s rules still decide what is allowed)'); L.push(...asked); }
  const overall = (notes.overall ?? '').trim();
  const per = sections.map((s) => [s, (notes.sections?.[s.code] ?? '').trim()]).filter(([, n]) => n);
  if (overall || per.length) {
    L.push(''); L.push('## Teacher notes');
    if (overall) L.push(overall);
    for (const [s, n] of per) L.push(`- ${s.code} ${s.title}: ${n}`);
  }
  L.push(...promptTail({ course, skill: tpl.skill, folder: family.folder ?? family.id, plan, jobFolder }));
  return L.join('\n');
}

/** The end every prompt shares: where things are, the files to make, what done means and the last step. */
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
  L.push('- WorkWork\'s own QA gate has passed (`audit-deliverable`), and any problem it found is fixed or stated.');
  L.push('- Anything you could not confirm from the course decisions is labeled PROVISIONAL in the teacher notes, never on a student page.');
  L.push('- Do not file, move or rename anything yourself. File Butler files the job.');
  L.push(''); L.push('## Last step');
  L.push(`When everything above is done, write \`${DONE_FILE}\` in the job folder, containing \`{"done": true}\`, then give your final report. Content Factory sees that file and closes this session for you. Write it only when the work is finished, and not while you are waiting for an answer.`);
  return L;
}

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
/** A ULID: 10 characters of time then 16 of randomness. `random(n)` returns n random bytes. */
export function newJobId(now = Date.now(), random = (n) => crypto.getRandomValues(new Uint8Array(n))) {
  let t = now, time = '';
  for (let i = 0; i < 10; i++) { time = CROCKFORD[t % 32] + time; t = Math.floor(t / 32); }
  return time + Array.from(random(16), (b) => CROCKFORD[b % 32]).join('');
}
