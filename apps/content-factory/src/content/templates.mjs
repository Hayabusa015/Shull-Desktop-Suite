/* Which templates can make a job, and what each makes: WorkWork's own list when the clone has one,
 * otherwise the built-in table in catalog.mjs.
 *
 * WorkWork's list is `templates/content-factory.json` in the clone (format below; the WorkWork-side change is
 * written up in docs/architecture/workwork-proposals/03-content-factory-template-list.md). It is read once
 * with the course tree, checked, and then used everywhere through `templates()`. If the file is missing,
 * the built-in table is used exactly as before. If it is there but can't be used, the built-in table is used
 * and the reason is shown in Rules.
 *
 *   {
 *     "schema": "shull.templates/1",
 *     "templates": {
 *       "worksheet": { "type": "Practice_Set", "skill": "build-document", "formats": ["docx", "pdf"] },
 *       "notes":     { "type": "Guided_Notes", "skill": "build-document", "formats": ["docx", "pdf"], "split": "combined" },
 *       "slide":     { "type": "Slides", "skill": "build-presentation", "formats": ["pptx"], "noKey": true }
 *     }
 *   }
 *
 * Keys are the template families in WorkWork's preview catalog (app/public/previews/catalog.json).
 * `type` must be a Type in standards/NAMING.md (checked against the course tree, as canTicket does).
 * `descriptor` (optional) tells apart templates of the same type, such as "Multiple Choice", "Written" and
 * "Edulastic" tests: it goes into every planned file name, through WorkWork's documentName().
 * `pictures` (optional): `["codex"]` means WorkWork allows Codex to make the document's pictures when Matt
 * picks it. Only then does Create offer "Pictures: Codex makes them". A slide deck's pictures are in the
 * Studio look (SHULL-CHG-0188). Any other template also needs `pictureStyle`, the style Create starts on,
 * one of the styles in WorkWork's `templates/picture-styles.json` (SHULL-CHG-0190); Create then offers a
 * Picture style choice. Without the styles file, or with a style it doesn't have, that template is still
 * offered, without pictures, and Rules says why.
 * `look` (optional, Slides only): "studio" or "classic", the look a deck starts in (SHULL-CHG-0189). With it,
 * Create offers a Look choice; without it, decks are built as before, in the classic twelve layouts. */
import { TEMPLATES, OPTIONS, DEFAULT_OPTIONS, FORMS } from './catalog.mjs';
import { PICTURES_OPTION, LOOK_CHOICES, lookOption, STYLE_LIST, checkStyles, pictureStyleOption } from '../run/pictures.mjs';
import { APP } from '../core/name.mjs';

export const TEMPLATE_LIST = 'templates/content-factory.json';
export const TEMPLATE_SCHEMA = 'shull.templates/1';
export const FORMATS = ['docx', 'pdf', 'pptx', 'xlsx'];

let active = null;

/** The template table in use: WorkWork's list once one has been read, else the built-in one. */
export const templates = () => active?.table ?? TEMPLATES;
/** Where the table in use came from, and why WorkWork's wasn't used (for Rules). */
export const templateSource = () => ({ source: active?.source ?? 'built-in', problems: active?.problems ?? [] });
/** Use a list read by readTemplateList(); null goes back to the built-in table. */
export function useTemplates(list) { active = list?.source === 'workwork' ? list : list ? { ...list, table: null } : null; }

export const templateFor = (familyId) => templates()[familyId] ?? null;

/** The template family and WorkWork type a document of this type uses; null if there's none yet. */
export function familyOf(type) {
  const hit = Object.entries(templates()).find(([, t]) => t.type === type);
  return hit ? { id: hit[0], ...hit[1] } : null;
}

const wordsOf = (s) => String(s ?? '').toLowerCase().split(/\s+/).filter(Boolean);
/**
 * The template a filed document came from. Where several templates make its type (three kinds of test), the one
 * whose descriptor every file name carries; else the one without a descriptor; else the first.
 */
export function familyForResource(resource) {
  const all = Object.entries(templates()).filter(([, t]) => t.type === resource.type).map(([id, t]) => ({ id, ...t }));
  if (all.length < 2) return all[0] ?? null;
  const files = (resource.files ?? []).map((f) => new Set(wordsOf(f.topic ?? f.path)));
  const carries = (t) => files.length && files.every((w) => wordsOf(t.descriptor).every((d) => w.has(d)));
  const matched = all.filter((t) => t.descriptor && carries(t)).sort((a, b) => wordsOf(b.descriptor).length - wordsOf(a.descriptor).length);
  return matched[0] ?? all.find((t) => !t.descriptor) ?? all[0];
}

/** Is this template one a ticket can be made for? */
export const canTicket = (familyId, pack) => !!templateFor(familyId) && !!pack?.types?.includes(templateFor(familyId).type);

const baseOptions = (familyId) => OPTIONS[familyId] ?? (templateFor(familyId) ? DEFAULT_OPTIONS : []);
/** Does WorkWork's list let Codex make this template's pictures (SHULL-CHG-0188, 0190)? Never from the built-in table. */
export const codexPictures = (familyId) => !!templateFor(familyId)?.pictures?.includes('codex');
/** Does any template in use let Codex make its pictures? (Settings shows the picture limit then.) */
export const anyCodexPictures = () => Object.keys(templates()).some(codexPictures);
/** WorkWork's picture styles in use ({id: {name, hint, text}}), or null. */
export const pictureStyles = () => active?.styles ?? null;
/** The picture style this template starts on, for a template that isn't a slide deck; null otherwise. */
export const startStyle = (familyId) => {
  const t = templateFor(familyId);
  return t?.type !== 'Slides' && codexPictures(familyId) && pictureStyles()?.[t.pictureStyle] ? t.pictureStyle : null;
};
/** The look WorkWork's list starts this template's decks in ('studio' or 'classic'), or null when it names none. */
export const defaultLook = (familyId) => (LOOK_CHOICES[templateFor(familyId)?.look] ? templateFor(familyId).look : null);
export function optionsFor(familyId) {
  const extra = [
    ...(defaultLook(familyId) ? [lookOption(defaultLook(familyId))] : []),
    ...(codexPictures(familyId) ? [PICTURES_OPTION] : []),
    ...(startStyle(familyId) ? [pictureStyleOption(startStyle(familyId), pictureStyles())] : []),
  ];
  return extra.length ? [...baseOptions(familyId), ...extra] : baseOptions(familyId);
}
export const formsFor = (familyId) => FORMS.filter((f) => !(f.id === 'key' && templateFor(familyId)?.noKey));

/** Forms that can't both be ticked: two versions or three. Ticking one unticks the other. */
const ONE_OF = [['ab', 'abc']];
/** The forms after ticking or unticking `id`. */
export function tickForm(forms, id, on) {
  const next = { ...forms, [id]: on };
  if (on) for (const group of ONE_OF) if (group.includes(id)) for (const other of group) if (other !== id) next[other] = false;
  return next;
}
/** The version letters the forms ask for: none, A and B, or A, B and C. */
export const versionLetters = (forms = {}) => (forms.abc ? ['A', 'B', 'C'] : forms.ab ? ['A', 'B'] : []);

/** One document per section is the default; a template can cover a group of sections in one document. */
export const defaultSplit = (familyId) => (templateFor(familyId)?.split === 'combined' ? 'combined' : 'each');

const SKILL = /^[a-z0-9][a-z0-9-]*$/;
const DESCRIPTOR = /^[A-Z][A-Za-z]*(?: [A-Z][A-Za-z]*)*$/;
const TYPE = /^[A-Z][A-Za-z0-9_]*$/;
const FAMILY = /^[a-z0-9][a-z0-9-]*$/;

/**
 * Check WorkWork's list. Entries that can't be used are left out and said why; the rest are kept.
 * @returns {{table: object|null, problems: string[]}} table is null when nothing in it can be used.
 */
export function checkTemplateList(json, { types = null, styles = null } = {}) {
  const problems = [];
  if (!json || typeof json !== 'object' || json.schema !== TEMPLATE_SCHEMA || !json.templates || typeof json.templates !== 'object' || Array.isArray(json.templates)) {
    return { table: null, problems: [`${TEMPLATE_LIST} isn't a ${TEMPLATE_SCHEMA} template list.`] };
  }
  const table = {};
  for (const [id, t] of Object.entries(json.templates)) {
    const why = !FAMILY.test(id) ? 'its name has characters a template family name never has'
      : !t || typeof t !== 'object' ? 'it has no details'
      : !TYPE.test(String(t.type ?? '')) ? 'it has no type'
      : types && !types.includes(t.type) ? `${t.type} isn't a type in standards/NAMING.md`
      : !SKILL.test(String(t.skill ?? '')) ? 'it has no skill'
      : !Array.isArray(t.formats) || !t.formats.length || t.formats.some((f) => !FORMATS.includes(f)) ? `its formats must be some of ${FORMATS.join(', ')}`
      : t.split != null && !['each', 'combined'].includes(t.split) ? 'split must be "each" or "combined"'
      : t.noKey != null && typeof t.noKey !== 'boolean' ? 'noKey must be true or false'
      : t.descriptor != null && (typeof t.descriptor !== 'string' || !DESCRIPTOR.test(t.descriptor) || t.descriptor.length > 30) ? 'descriptor must be one to a few capitalised words, like "Multiple Choice"'
      : t.look != null && (!['studio', 'classic'].includes(t.look) || t.type !== 'Slides') ? 'look must be "studio" or "classic", and only on a Slides template'
      : null;
    if (why) { problems.push(`${TEMPLATE_LIST}: "${id}" is left out because ${why}.`); continue; }
    // Pictures: a problem here only takes Codex pictures off the template, never the template itself.
    let pictures = false;
    if (t.pictures != null) {
      const no = !Array.isArray(t.pictures) || t.pictures.some((x) => x !== 'codex') ? 'pictures must be ["codex"]'
        : t.type === 'Slides' ? (t.pictureStyle != null && t.pictureStyle !== 'studio' ? 'a slide deck\'s pictures are in the studio style' : null)
        : !styles ? `${STYLE_LIST} couldn't be used`
        : typeof t.pictureStyle !== 'string' || t.pictureStyle === 'studio' || !styles[t.pictureStyle] ? `its pictureStyle isn't one of the styles in ${STYLE_LIST}`
        : null;
      if (no) problems.push(`${TEMPLATE_LIST}: "${id}" is offered without Codex pictures because ${no}.`);
      else pictures = true;
    }
    table[id] = { type: t.type, skill: t.skill, formats: [...new Set(t.formats)], ...(t.split === 'combined' ? { split: 'combined' } : {}), ...(t.noKey ? { noKey: true } : {}), ...(t.descriptor ? { descriptor: t.descriptor } : {}), ...(pictures ? { pictures: ['codex'], ...(t.type !== 'Slides' ? { pictureStyle: t.pictureStyle } : {}) } : {}), ...(t.look ? { look: t.look } : {}) };
  }
  if (!Object.keys(table).length) return { table: null, problems: [...problems, `${TEMPLATE_LIST} lists no template ${APP} can use, so the built-in list is used.`] };
  return { table, problems };
}

/**
 * Read WorkWork's list from the clone at `dir`. Never throws.
 * @returns {{source: 'workwork'|'built-in', table: object|null, problems: string[]}}
 */
export async function readTemplateList(sys, dir, { types = null } = {}) {
  const file = sys.join(dir, ...TEMPLATE_LIST.split('/'));
  if (!(await Promise.resolve().then(() => sys.exists(file)).catch(() => false))) return { source: 'built-in', table: null, problems: [] };
  let json;
  try { json = JSON.parse(await sys.readText(file)); } catch {
    return { source: 'built-in', table: null, problems: [`${TEMPLATE_LIST} couldn't be read, so the built-in list is used.`] };
  }
  // The picture styles (SHULL-CHG-0190), only when the list gives a template that isn't a deck its pictures.
  const wantsStyles = Object.values(json?.templates ?? {}).some((t) => t?.pictures != null && t?.type !== 'Slides');
  let styles = null;
  const styleProblems = [];
  if (wantsStyles) {
    const sf = sys.join(dir, ...STYLE_LIST.split('/'));
    let sj = null;
    try { if (await sys.exists(sf)) sj = JSON.parse((await sys.readText(sf)).replace(/^\uFEFF/, '')); } catch { /* unreadable */ }
    const c = sj ? checkStyles(sj) : { styles: null, problems: [`${STYLE_LIST} couldn't be read, so Codex pictures are offered on slides only.`] };
    styles = c.styles; styleProblems.push(...c.problems);
  }
  const { table, problems } = checkTemplateList(json, { types, styles });
  return table ? { source: 'workwork', table, styles, problems: [...styleProblems, ...problems] } : { source: 'built-in', table: null, problems };
}
