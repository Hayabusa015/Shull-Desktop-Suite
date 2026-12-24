/* What a job is, before it runs: its options, the files it expects, its ticket and its prompt.
 *
 * Expected file names come only from WorkWork's own documentName() (pack.naming, loaded from the
 * clone); nothing is spelled out here. The ticket is the shull.generation/1 job ticket (schema in
 * packages/generation-schema, checked by check.mjs); notes and options go in the prompt, never the
 * ticket (ticket description, ADR-0022). Plan §5–§7, playbook C4. */

import { templateFor, versionLetters } from '../content/templates.mjs';
import { ticketHead, ticketOutput } from '../content/ticket.mjs';
import { promptHead, promptTail, typeWords } from '../content/prompt.mjs';
import { referenceLines } from './refs.mjs';
import { earlierLines } from './earlier.mjs';
import { wantsPictures, pictureJobLines, docPictureJobLines, studioJobLines, deckLook, pickedStyle } from '../run/pictures.mjs';
import { defaultLook, startStyle, pictureStyles } from '../content/templates.mjs';
import { WORKSHEET, planLines, specLines } from './pageplan.mjs';

/**
 * The picture style a job's Codex pictures are made in (SHULL-CHG-0190): {id, name, hint, text} for a document
 * that isn't a deck, when WorkWork offers pictures for its template; null for a deck or a template without them.
 */
export const jobPictureStyle = (familyId, options = {}) => (startStyle(familyId) ? pickedStyle(options, startStyle(familyId), pictureStyles()) : null);

// The catalog, the shared ticket and prompt parts, and the template helpers, under the names this module
// has always had (main.mjs, phone mode and the tests import them from here).
export { TEMPLATES, FORMS, OPTIONS } from '../content/catalog.mjs';
export { canTicket, optionsFor, formsFor, tickForm, versionLetters } from '../content/templates.mjs';
export { CF_VERSION, newJobId } from '../content/ticket.mjs';
export { DONE_FILE, promptTail } from '../content/prompt.mjs';

const sectionTopic = (s) => s.short || s.title;

/**
 * The documents a job makes and the files each is expected to leave, with names from WorkWork.
 * @returns {{resources: Resource[], problems: string[]}} A name WorkWork refuses (too long, unknown course)
 * is a problem, said in WorkWork's words, and its output carries `error`.
 */
export function planJob({ pack, course, unit, codes, split, familyId, forms = {}, libreoffice = false }) {
  const tpl = templateFor(familyId);
  const problems = [];
  if (!tpl) return { resources: [], problems: [`There's no document type for this template yet, so a ticket can't be made.`] };
  if (!pack?.naming?.documentName) return { resources: [], problems: ["Ember's naming rules aren't loaded."] };
  const chosen = unit.sections.filter((s) => codes.includes(s.code));
  if (!chosen.length) return { resources: [], problems: ['No sections are chosen.'] };

  const groups = split === 'combined' && chosen.length > 1 ? [chosen] : chosen.map((s) => [s]);
  const variants = [];
  const letters = versionLetters(forms);
  const bases = letters.length ? letters.map((version) => ({ version })) : [{}];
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
          version: v.version, key: role === 'key', extension: format, descriptor: [tpl.descriptor, v.differentiation].filter(Boolean).join(' ') || undefined,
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
  const tpl = templateFor(familyId);
  return {
    ...ticketHead({ jobId, createdAt, device, pack, pulled }),
    course: course.slug, unit: unit.number, template: familyId, type: tpl.type, promptFile: 'prompt.md',
    resources: plan.resources.map((r) => ({
      line: r.line, intent: 'new', scope: r.scope, sections: r.sections,
      outputs: r.outputs.map(ticketOutput),
    })),
  };
}

/**
 * The prompt Claude Code is given: the job, pointers into WorkWork (never its rules pasted in), the
 * expected files and what done means. It starts at the Overseer, WorkWork's own rule for every
 * classroom deliverable (plan §7). `more` is extra lines before the tail (a whole unit says where the job sits).
 * `earlier` are the filed documents it builds on (create/earlier.mjs).
 * `layout` is a template Matt laid out himself (create/pageplan.mjs), for a worksheet.
 * `refs` are the reference documents Matt attached ({name}); a study guide is built from the test it prepares for.
 */
export function buildPrompt({ family, course, unit, plan, notes = {}, options = {}, optionDefs = [], jobFolder, more = [], refs = [], earlier = [], sep = '/', pictureCap = null, layout = null }) {
  const tpl = templateFor(family.id);
  // A slide deck's look (SHULL-CHG-0189): WorkWork's default look, or Matt's pick when it offers one. Read from
  // WorkWork's list, not from optionDefs, so a whole unit's deck (which passes no options) gets it too.
  const codexOffered = optionDefs.some((d) => d.id === 'pictures');
  const codex = codexOffered && wantsPictures(options);
  const deck = tpl.type === 'Slides';
  // Any other document's pictures are in the picture style Matt picked (SHULL-CHG-0190), never the Studio look.
  const docStyle = codex && !deck ? jobPictureStyle(family.id, options) : null;
  const studio = deck && deckLook(options, defaultLook(family.id), { codexOffered }) === 'studio';
  const folder = `${family.folder ?? family.id}${studio ? '/studio' : ''}`;
  const L = [...promptHead()];
  L.push('## Job');
  L.push(`- Course: ${course.name}`);
  L.push(`- Unit ${unit.number}: ${unit.title}`);
  const sections = unit.sections.filter((s) => plan.resources.some((r) => r.sections.includes(s.code)));
  L.push(`- Sections: ${sections.map((s) => `${s.code} ${s.title}`).join('; ')}`);
  L.push(`- Template: ${family.name}${studio ? ', Studio look' : ''} (\`templates/${folder}/\`), built with the \`${tpl.skill}\` skill`);
  L.push(`- Type: ${typeWords(tpl.type)}${tpl.descriptor ? ` (${tpl.descriptor})` : ''}`);
  L.push(`- Documents: ${plan.resources.length === 1 ? 'one document' : `${plan.resources.length} documents`}${plan.resources.length > 1 ? ', one per section' : sections.length > 1 ? ' covering all the sections' : ''}`);
  const asked = optionDefs.map((d) => {
    // The look is said in the Template line; Codex pictures always use Studio, so a Classic pick isn't repeated.
    if (d.id === 'look' && (codex || !d.choices.includes(options.look))) return null;
    // The picture style is said in the pictures section, and means nothing without Codex pictures.
    if (d.id === 'pictureStyle') return null;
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
  L.push(...referenceLines({ refs, use: tpl.type === 'Study_Guide' ? 'study-guide' : 'other', jobFolder, sep }));
  L.push(...earlierLines({ docs: earlier, jobFolder, sep }));
  // Pictures by Codex (SHULL-CHG-0188): only when WorkWork's list allows it for this template and Matt picked it.
  if (codex && deck) L.push(...pictureJobLines({ jobFolder, sep, cap: pictureCap }));
  else if (docStyle) L.push(...docPictureJobLines({ jobFolder, sep, cap: pictureCap, style: docStyle }));
  else if (studio) L.push(...studioJobLines({ jobFolder, sep }));
  if (layout) L.push(...planLines(layout));
  if (family.id === WORKSHEET) L.push(...specLines(plan.resources.map((r) => r.line)));
  L.push(...more);
  L.push(...promptTail({ course, skill: tpl.skill, folder, plan, jobFolder }));
  return L.join('\n');
}
