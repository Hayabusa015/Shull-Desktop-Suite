/* Whole units: everything a unit needs, in WorkWork's build order, queued as one job per document group
 * (playbook F, plan §12 phase 9).
 *
 * The documents come from the template list in use (WorkWork's templates/content-factory.json when the clone
 * has one); the order from UNIT_STAGES, which repeats WorkWork's build order; what already exists from File
 * Butler's library index and the job folders. Each job is an ordinary Create job (planJob, buildTicket,
 * buildPrompt), so naming, tickets and filing work exactly as they do for one template. A template that makes
 * one document per section is queued as one job per section, so a stopped run is retried a section at a time.
 * A checkpoint is a stage the queue pauses before, so Matt can check what came earlier. */

import { UNIT_STAGES, UNIT_DEFAULTS, UNIT_SPLIT, UNIT_CHECKPOINTS } from '../content/catalog.mjs';
import { templates, templateFor, familyForResource, defaultSplit, canTicket, versionLetters } from '../content/templates.mjs';
import { planJob } from './job.mjs';

const OTHER = UNIT_STAGES.length - 1;

/** The stage a WorkWork type is built in (its index in UNIT_STAGES); a type in no stage goes in Other. */
export function stageOf(type) {
  const i = UNIT_STAGES.findIndex((s) => s.types.includes(type));
  return i < 0 ? OTHER : i;
}

/** How a template is split in a whole unit: one document per section, or one for the unit. */
export const unitSplit = (familyId) => UNIT_SPLIT[familyId] ?? defaultSplit(familyId);

/**
 * Every template a whole unit can have, in build order: by stage, then by the stage's own type order, then in
 * the order the template list gives. A template whose type isn't in WorkWork's naming rules is left out.
 * @returns {{familyId, type, stage: number, split: 'each'|'combined', descriptor?: string}[]}
 */
export function unitTemplates(pack) {
  return Object.entries(templates())
    .filter(([id]) => !pack || canTicket(id, pack))
    .map(([id, t], at) => ({ familyId: id, type: t.type, stage: stageOf(t.type), split: unitSplit(id), at, ...(t.descriptor ? { descriptor: t.descriptor } : {}) }))
    .sort((a, b) => a.stage - b.stage || UNIT_STAGES[a.stage].types.indexOf(a.type) - UNIT_STAGES[b.stage].types.indexOf(b.type) || a.at - b.at)
    .map(({ at, ...rest }) => rest);
}

/**
 * Which sections of a unit already have a document from this template, made or on its way: a job for it that
 * wasn't cancelled, or a filed document File Butler's library index has. A unit-wide document counts for every
 * section it covers.
 * @param {{ticket: object, statusKey: string}[]} jobs
 * @param {object[]} library  File Butler's library index resources
 * @returns {Set<string>}
 */
export function madeSections({ course, unit, familyId, jobs = [], library = [] }) {
  const codes = new Set();
  const inUnit = new Set(unit.sections.map((s) => s.code));
  for (const j of jobs) {
    const t = j.ticket;
    if (t.course !== course.slug || t.unit !== unit.number || t.template !== familyId || j.statusKey === 'cancelled') continue;
    for (const r of t.resources ?? []) for (const c of r.sections ?? []) if (inUnit.has(c)) codes.add(c);
  }
  for (const r of library) {
    if (r.course !== course.slug || r.unit !== unit.number) continue;
    if (familyForResource(r)?.id !== familyId) continue;
    for (const c of r.sections ?? []) if (inUnit.has(c)) codes.add(c);
  }
  return codes;
}

/** The extra forms a template starts with in a whole unit. */
export function unitForms(familyId) {
  const f = { ...(UNIT_DEFAULTS[familyId] ?? { key: true }) };
  if (templateFor(familyId)?.noKey) delete f.key;
  return f;
}

/**
 * What a whole unit starts with: the usual templates ticked for the sections that don't have them yet, the
 * usual forms, and a checkpoint before the quiz. A one-document-per-unit template that already has a document
 * starts unticked, with every section, so ticking it makes a fresh one.
 * @returns {{items: Record<string, {on: boolean, codes: string[], forms: object}>, checkpoints: string[]}}
 */
export function unitDefaults({ pack, course, unit, jobs, library }) {
  const all = unit.sections.map((s) => s.code);
  const items = {};
  for (const t of unitTemplates(pack)) {
    const made = madeSections({ course, unit, familyId: t.familyId, jobs, library });
    const missing = all.filter((c) => !made.has(c));
    const usual = t.familyId in UNIT_DEFAULTS;
    items[t.familyId] = t.split === 'each'
      ? { on: usual && missing.length > 0, codes: missing.length ? missing : all, forms: unitForms(t.familyId) }
      : { on: usual && made.size === 0, codes: all, forms: unitForms(t.familyId) };
  }
  return { items, checkpoints: [...UNIT_CHECKPOINTS] };
}

/**
 * The choices in use: what was saved for this unit over the defaults, with sections the unit no longer has
 * dropped and templates no longer listed left out.
 */
export function unitChoices({ pack, course, unit, jobs, library, saved = null }) {
  const d = unitDefaults({ pack, course, unit, jobs, library });
  if (!saved) return d;
  const order = unit.sections.map((s) => s.code);
  const items = {};
  for (const [id, def] of Object.entries(d.items)) {
    const s = saved.items?.[id];
    if (!s) { items[id] = def; continue; }
    const codes = order.filter((c) => (Array.isArray(s.codes) ? s.codes : def.codes).includes(c));
    items[id] = { on: !!s.on, codes: codes.length ? codes : def.codes, forms: s.forms && typeof s.forms === 'object' ? { ...s.forms } : def.forms };
  }
  const stages = new Set(UNIT_STAGES.map((s) => s.id));
  const checkpoints = Array.isArray(saved.checkpoints) ? saved.checkpoints.filter((c) => stages.has(c)) : d.checkpoints;
  return { items, checkpoints };
}

/**
 * The run: one job per document group, in build order, each planned with WorkWork's names exactly as Create
 * plans one. `hold` marks the first job of a checkpoint stage (never the first job of the run).
 * @returns {{jobs: object[], problems: string[], files: number, holds: number}}
 */
export function planUnit({ pack, course, unit, choices, libreoffice = false }) {
  const jobs = [];
  const problems = [];
  const order = unit.sections.map((s) => s.code);
  const held = new Set(choices.checkpoints ?? []);
  let lastStage = null;
  for (const t of unitTemplates(pack)) {
    const c = choices.items[t.familyId];
    if (!c?.on) continue;
    const codes = order.filter((x) => c.codes.includes(x));
    if (!codes.length) { problems.push(`Choose at least one section for ${templateLabel(t.familyId)}.`); continue; }
    const groups = t.split === 'each' ? codes.map((x) => [x]) : [codes];
    for (const g of groups) {
      const plan = planJob({ pack, course, unit, codes: g, split: g.length > 1 ? 'combined' : 'each', familyId: t.familyId, forms: c.forms, libreoffice });
      const stage = UNIT_STAGES[t.stage];
      const hold = jobs.length > 0 && stage.id !== lastStage && held.has(stage.id);
      lastStage = stage.id;
      problems.push(...plan.problems.map((x) => `${templateLabel(t.familyId)} (${g.length === 1 ? g[0] : `${g[0]} to ${g[g.length - 1]}`}): ${x}`));
      jobs.push({ n: jobs.length + 1, familyId: t.familyId, type: t.type, stage: stage.id, codes: g, forms: c.forms, plan, hold });
    }
  }
  return {
    jobs,
    problems: [...new Set(problems)],
    files: jobs.reduce((a, j) => a + j.plan.resources.reduce((b, r) => b + r.outputs.length, 0), 0),
    holds: jobs.filter((j) => j.hold).length,
  };
}

/** A template's everyday name when the gallery has none: its type, and its descriptor if it has one. */
export function templateLabel(familyId, galleryName = null) {
  if (galleryName) return galleryName;
  const t = templateFor(familyId);
  if (!t) return familyId;
  return [String(t.type).replace(/_/g, ' '), t.descriptor].filter(Boolean).join(' · ');
}

/** "Practice set · 6.2", "Guided notes · 6.1 to 6.4", "Quiz · versions A, B and C" — what a job in the run is, in a line. */
export function jobLine(job, unit, name) {
  const secs = job.codes.length === unit.sections.length && job.codes.length > 1 ? 'the whole unit'
    : job.codes.length === 1 ? job.codes[0] : `${job.codes[0]} to ${job.codes[job.codes.length - 1]}`;
  const v = versionLetters(job.forms);
  return `${name} · ${secs}${v.length ? ` · versions ${v.slice(0, -1).join(', ')} and ${v[v.length - 1]}` : ''}`;
}

/**
 * The lines a whole-unit job's prompt adds: where it sits in the run, and the documents made before it, so it
 * builds on their vocabulary and examples. Earlier documents may still be in their job folders, not filed.
 * @param {{step: number, of: number, before: {line: string, dir: string}[]}} run
 */
export function unitPromptLines({ unit, run }) {
  const L = ['', '## Part of a whole unit'];
  L.push(`- This is job ${run.step} of ${run.of} for Unit ${unit.number}, made in WorkWork's build order (\`workflows/build-deliverable.md\`, "Build order within a section, and why").`);
  if (run.before?.length) {
    L.push('- Made earlier in this run, so build on their vocabulary and worked examples, and introduce no term they do not have. Each is in its own job folder until it is filed:');
    for (const b of run.before.slice(-12)) L.push(`  - ${b.line}: \`${b.dir}\``);
    if (run.before.length > 12) L.push(`  - and ${run.before.length - 12} more earlier in the run`);
    L.push('- If an earlier document is missing or not finished, keep to the course decisions and say so in your final report. Do not make it yourself.');
  }
  return L;
}
