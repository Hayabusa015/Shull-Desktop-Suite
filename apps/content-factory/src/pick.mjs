/* Choosing what to make: which sections, one document or several, and what already exists.
 * Pure functions over the course tree (workwork.mjs) and File Butler's library-index.json
 * (schema: packages/generation-schema/schema/library-index.schema.json). Plan §5, playbook C3. */

export const LIBRARY_INDEX = 'library-index.json';

/**
 * File Butler's index of what is filed, read from the outbox. It never throws: no file just means
 * File Butler hasn't written one yet.
 * @returns {{ok: true, writtenAt: string, resources: object[]} | {ok: false, problem: string}}
 */
export async function loadLibrary(sys, outboxDir) {
  if (!outboxDir) return { ok: false, problem: 'No outbox is set up yet.' };
  const file = sys.join(outboxDir, LIBRARY_INDEX);
  if (!(await sys.exists(file))) {
    return { ok: false, problem: "File Butler hasn't written its library index yet. Open File Butler with your Teaching profile; sections will show what already exists." };
  }
  try {
    const j = JSON.parse(await sys.readText(file));
    if (j?.kind !== 'library-index' || !Array.isArray(j.resources)) throw new Error('not an index');
    return { ok: true, writtenAt: j.writtenAt, libraryRoot: typeof j.libraryRoot === 'string' && j.libraryRoot ? j.libraryRoot : null, resources: j.resources };
  } catch {
    return { ok: false, problem: "File Butler's library index couldn't be read." };
  }
}

/** "Practice_Set" -> "Practice Set" (WorkWork's type names use underscores). */
export const typeLabel = (type) => String(type ?? 'Document').replace(/_/g, ' ');

/**
 * What exists, by unit and section. A resource covering several sections shows under each. A
 * unit-wide one shows on the unit. Files are counted per role so a tile can say "student + key".
 * @returns {{section: Map<string, Existing[]>, unit: Map<string, Existing[]>}} keys `course:unit:code` / `course:unit`
 * An Existing is {id, title, type, roles: string[]}.
 */
export function indexLibrary(resources) {
  const section = new Map(), unit = new Map();
  const add = (map, key, r) => {
    const list = map.get(key) ?? [];
    list.push({ id: r.resourceId, title: r.title, type: typeLabel(r.type), roles: [...new Set((r.files ?? []).map((f) => f.role))].sort() });
    map.set(key, list);
  };
  for (const r of resources) {
    if (r.unit == null) continue;
    if (r.scope === 'section') for (const code of r.sections ?? []) add(section, `${r.course}:${r.unit}:${code}`, r);
    else if (r.scope === 'unit') add(unit, `${r.course}:${r.unit}`, r);
  }
  return { section, unit };
}

/** One document per section is the default; notes cover a group of sections in one document (plan §3). */
const COMBINED = new Set(['notes']);
export const defaultSplit = (familyId) => (COMBINED.has(familyId) ? 'combined' : 'each');

/** The user's choice, or the template's default. */
export const splitFor = (familyId, chosen) => chosen ?? defaultSplit(familyId);

/** Keep codes in the unit's own order, drop any the unit doesn't have, never duplicate. */
export function toggleCode(unit, codes, code) {
  const have = new Set(unit.sections.map((s) => s.code));
  if (!have.has(code)) return codes;
  const next = new Set(codes);
  next.has(code) ? next.delete(code) : next.add(code);
  return unit.sections.map((s) => s.code).filter((c) => next.has(c));
}

export const allCodes = (unit) => unit.sections.map((s) => s.code);

/** Codes that are still in the unit (the decisions file may have changed since they were saved). */
export const validCodes = (unit, codes) => allCodes(unit).filter((c) => (codes ?? []).includes(c));

/** How many documents a job makes: one covering all chosen sections, or one per section. */
export const documentCount = (split, n) => (n === 0 ? 0 : split === 'combined' ? 1 : n);

export const summary = ({ template, course, unit, codes, split }) => {
  if (!template || !course || !unit) return null;
  const n = codes.length;
  const docs = documentCount(split, n);
  return { sections: n, documents: docs, text: n ? `${template} · ${course} Unit ${unit} · ${codes.join(', ')} → ${docs} document${docs === 1 ? '' : 's'}` : `${template} · ${course} Unit ${unit} · no sections chosen` };
};
