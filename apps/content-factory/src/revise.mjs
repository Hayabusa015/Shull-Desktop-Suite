/* Revision mode: start from a document File Butler has filed, say what to change, and make a ticket
 * that changes that same resource (plan §5, playbook C7).
 *
 * A revision keeps the resource ID and asks for the same files again, under the names the library
 * already holds, so File Butler stores each as a new version of the same document. The ticket's
 * existing.revisionId is the version Content Factory started from; if the document moves on before
 * the job is filed, File Butler refuses it instead of overwriting newer work.
 *
 * "Make a companion worksheet" is not offered yet: a companion is a new resource of another type
 * with its own name, and WorkWork has no rule here for which type goes with which. It is listed,
 * switched off, and says so. Nothing is guessed. */
import { TEMPLATES } from './job.mjs';
import { typeLabel } from './pick.mjs';
import { EXAM_KINDS, EXAM_SCOPES } from './exam.mjs';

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

const base = (p) => String(p ?? '').split(/[\\/]/).pop();
const words = (s) => String(s ?? '').toLowerCase().split(/\s+/).filter(Boolean);

/** The template family and WorkWork type a revision of this resource uses; null if there's none yet. */
export function familyOf(type) {
  const hit = Object.entries(TEMPLATES).find(([, t]) => t.type === type);
  return hit ? { id: hit[0], ...hit[1] } : null;
}

/** The template family for a resource: its type's, or for a midterm or final the exam kind's (a Test
 *  is only ever an exam here, so it has no unit template). null if there's none yet. */
export function familyFor(resource) {
  if (EXAM_SCOPES.includes(resource?.scope)) {
    const kind = Object.values(EXAM_KINDS).find((k) => k.type === resource.type);
    return kind ? { id: kind.folder, type: kind.type, skill: kind.skill, formats: kind.formats } : null;
  }
  return familyOf(resource?.type);
}

/**
 * A filed midterm or final, read back from where File Butler filed it: the scope from the library,
 * the school year from its `Exams/<year> Midterm|Final` folder, and the units from its name
 * ("Units 1-3", "Units 1, 3, 5"). null when it isn't an exam or any of that can't be read.
 */
export function examOf(resource) {
  if (!EXAM_SCOPES.includes(resource?.scope)) return null;
  const f = resource.files?.[0];
  const parts = String(f?.path ?? '').split(/[\\/]/);
  const folder = parts[parts.length - 2] ?? '';
  const y = folder.match(/^(\d{4}-\d{2}) (Midterm|Final)$/i);
  if (!y || y[2].toLowerCase() !== resource.scope) return null;
  const u = base(f.path).match(/\bUnits\s+(\d+(?:\s*(?:-|–|,|and)\s*\d+)*)/i);
  if (!u) return null;
  const units = new Set();
  for (const piece of u[1].split(/\s*(?:,|and)\s*/)) {
    const [a, b] = piece.split(/\s*[-–]\s*/).map(Number);
    if (b === undefined) units.add(a);
    else for (let n = Math.min(a, b); n <= Math.max(a, b); n++) units.add(n);
  }
  const list = [...units].filter(Number.isInteger).sort((a, b) => a - b);
  return list.length >= 2 ? { scope: resource.scope, schoolYear: y[1], units: list } : null;
}

/** Library resources as a flat list for the Library tab: newest-first order is File Butler's; filter by course and text. */
export function listResources(resources, { course = '', text = '' } = {}) {
  const q = words(text);
  return resources
    .filter((r) => !course || r.course === course)
    .filter((r) => {
      const hay = `${r.title} ${typeLabel(r.type)} ${r.sections?.join(' ')} unit ${r.unit}`.toLowerCase();
      return q.every((w) => hay.includes(w));
    })
    .map((r) => ({
      resourceId: r.resourceId, title: r.title, course: r.course, unit: r.unit, scope: r.scope,
      sections: r.sections ?? [], type: r.type, typeLabel: typeLabel(r.type),
      files: r.files, canRevise: !!familyFor(r) && r.files.every((f) => !!f.revisionId),
    }))
    .sort((a, b) => a.course.localeCompare(b.course) || (a.unit ?? 0) - (b.unit ?? 0) || String(a.sections[0] ?? '').localeCompare(String(b.sections[0] ?? ''), undefined, { numeric: true }) || a.title.localeCompare(b.title));
}

const cap = (w) => w.charAt(0).toUpperCase() + w.slice(1);

/**
 * The files a revision asks for: every file the resource has, under its existing name, with the role,
 * version and differentiation its name says; plus new keys when the answer-key objective is chosen.
 * @returns {{outputs: object[], problems: string[]}}
 */
export function planRevision({ resource, pack, course, unit, exam = null, objectives = [], libreoffice = false }) {
  const problems = [];
  const fam = familyFor(resource);
  if (!fam) return { outputs: [], problems: [`There's no document type for ${typeLabel(resource.type)} yet, so it can't be revised here.`] };
  const sections = unit ? unit.sections.filter((s) => resource.sections.includes(s.code)) : [];
  const topic = resource.scope === 'unit' ? (unit?.short || unit?.title) : (sections[0]?.short || sections[0]?.title);
  const baseWords = new Set(words(topic));
  const outputs = [];
  const add = (o) => outputs.push({ line: `r1.o${outputs.length + 1}`, ...o });
  const kinds = [];
  for (const f of resource.files) {
    const extra = words(f.topic).filter((w) => !baseWords.has(w));
    let differentiation;
    if (extra.length === 1) differentiation = cap(extra[0]);
    else if (extra.length > 1) { problems.push(`${base(f.path)}: I can't tell which form "${extra.join(' ')}" is, so it can't be revised here yet.`); continue; }
    const name = base(f.path);
    const format = String(f.format).toLowerCase();
    add({
      role: f.role, ...(f.version ? { version: f.version } : {}), ...(differentiation ? { differentiation } : {}), format, expectedName: name,
      required: format !== 'pdf' || fam.formats.length === 1 || libreoffice, existing: true,
    });
    kinds.push({ role: f.role, version: f.version || '', differentiation: differentiation ?? '', format });
  }
  if (objectives.includes('make-answer-key') && !fam.noKey) {
    if (!pack?.naming?.documentName) problems.push("WorkWork's naming rules aren't loaded.");
    else {
      const students = kinds.filter((k) => k.role === 'student');
      for (const s of students) {
        if (kinds.some((k) => k.role === 'key' && k.version === s.version && k.differentiation === s.differentiation && k.format === s.format)) continue;
        try {
          const name = pack.naming.documentName(exam
            ? { course: resource.course, type: resource.type, scope: exam.scope, units: exam.units, version: s.version || undefined, key: true, extension: s.format, descriptor: s.differentiation || undefined }
            : {
              course: resource.course, type: resource.type, sections: resource.sections, unit: unit?.number ?? resource.unit,
              topic: topic, unitTitle: topic, version: s.version || undefined, key: true, extension: s.format, descriptor: s.differentiation || undefined,
            });
          add({ role: 'key', ...(s.version ? { version: s.version } : {}), ...(s.differentiation ? { differentiation: s.differentiation } : {}), format: s.format, expectedName: name, required: s.format !== 'pdf' || fam.formats.length === 1 || libreoffice });
        } catch (e) { problems.push(String(e?.message ?? e)); }
      }
    }
  }
  if (!outputs.length && !problems.length) problems.push('This document has no files to revise.');
  return { outputs, problems: [...new Set(problems)] };
}

/** The shull.generation/1 revision ticket. The student file's current revision is the one it starts from. */
export function buildRevisionTicket({ resource, plan, pack, course, unit, exam = null, objectives, jobId, createdAt, pulled, device, version }) {
  const fam = familyFor(resource);
  const from = resource.files.find((f) => f.role === 'student') ?? resource.files[0];
  return {
    schema: 'shull.generation/1', kind: 'ticket', jobId, createdAt,
    createdBy: { app: 'content-factory', version, device },
    workwork: { commit: pack.commit, pulled, dirty: !!pack.origin?.localChanges },
    course: course.slug, ...(exam ? { exam } : { unit: unit.number }), template: fam.id, type: resource.type, promptFile: 'prompt.md',
    resources: [{
      line: 'r1', intent: 'revision', scope: resource.scope, sections: resource.sections,
      existing: { resourceId: resource.resourceId, revisionId: from.revisionId, path: from.path },
      objectives: OBJECTIVES.filter((o) => objectives.includes(o.id) && !o.off).map((o) => o.id),
      outputs: plan.outputs.map(({ line, role, version: v, differentiation, format, expectedName, required }) => ({
        line, role, ...(v ? { version: v } : {}), ...(differentiation ? { differentiation } : {}), format, expectedName, ...(required === false ? { required: false } : {}),
      })),
    }],
  };
}

/**
 * The prompt for a revision: the document, what to change, the teacher's notes, and what done means.
 * It points at WorkWork's rules rather than copying them, and at the Overseer first (plan §7).
 */
export function buildRevisionPrompt({ resource, course, unit, exam = null, plan, objectives, notes = '', jobFolder, fromJob = null }) {
  const fam = familyFor(resource);
  const L = [];
  L.push('Start with the Overseer (`.claude/agents/overseer.md`). This is a revision of a classroom deliverable, so it routes through the Overseer from the start.');
  L.push('');
  L.push('## Job');
  L.push(`- Revise an existing document: ${resource.title}`);
  L.push(`- Course: ${course.name}`);
  if (exam) {
    const names = exam.units.map((n) => { const u = course.units.find((x) => x.number === n); return u ? `${n} ${u.title}` : String(n); });
    L.push(`- Exam: ${exam.scope === 'final' ? 'Final' : 'Midterm'}, ${exam.schoolYear} school year (an exam-level document, SHULL-CHG-0166), covering Units ${names.join('; ')}`);
  } else L.push(`- Unit ${unit.number}: ${unit.title}`);
  const secs = unit ? unit.sections.filter((s) => resource.sections.includes(s.code)) : [];
  if (secs.length) L.push(`- Sections: ${secs.map((s) => `${s.code} ${s.title}`).join('; ')}`);
  L.push(`- Type: ${typeLabel(resource.type)}, built with the \`${fam.skill}\` skill`);
  L.push('- It keeps the same identity. File Butler files each result as a new version of this document, and keeps the old version in History.');
  const chosen = OBJECTIVES.filter((o) => objectives.includes(o.id) && !o.off);
  if (chosen.length) { L.push(''); L.push('## What to change'); for (const o of chosen) L.push(`- ${o.label}: ${o.hint}`); }
  if (fromJob) { L.push(''); L.push(`## Why`); L.push(`The last version was made by job ${fromJob} and sent back with Needs revision.`); }
  if (notes.trim()) { L.push(''); L.push('## Teacher notes'); L.push(notes.trim()); }
  L.push(''); L.push('## The current files');
  L.push('Start from these copies of the filed documents. Read them before changing anything; keep what is already right.');
  L.push("They are copies: the filed originals stay where they are and are never opened, changed or replaced. Leave the `current` folder as it is.");
  const sep = jobFolder.includes('\\') ? '\\' : '/';
  for (const f of resource.files) L.push(`- ${jobFolder}${sep}current${sep}${base(f.path)}`);
  L.push(''); L.push('## Files to make');
  L.push('Save every file into the job folder itself (not into `current`), with exactly these names (the same names the document already has):');
  L.push(`\`${jobFolder}\``);
  for (const o of plan.outputs) L.push(`- ${o.expectedName}${o.required === false ? ' (optional)' : ''}${o.existing ? '' : ' (new)'}`);
  L.push(''); L.push('## Done when');
  L.push('- Every file above exists in the job folder with exactly that name.');
  L.push("- WorkWork's own QA gate has passed (`audit-deliverable`), and any problem it found is fixed or stated.");
  L.push('- Anything you could not confirm from the course decisions is labeled PROVISIONAL in the teacher notes, never on a student page.');
  L.push('- Do not file, move, rename or overwrite anything outside the job folder. File Butler files the job.');
  return L.join('\n');
}
