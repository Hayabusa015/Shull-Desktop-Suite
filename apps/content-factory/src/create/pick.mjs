/* Choosing what to make: which sections, one document or several, and what already exists.
 * Pure functions over the course tree (workwork.mjs) and File Butler's library-index.json
 * (schema: packages/generation-schema/schema/library-index.schema.json). Plan §5, playbook C3. */

export const LIBRARY_INDEX = 'library-index.json';

// Share the envelope check with Setup so a broken index cannot look connected.
export function parseLibraryIndex(text) {
  const j = JSON.parse(text.replace(/^\uFEFF/, ''));
  if (j?.schema !== 'shull.generation/1' || j.kind !== 'library-index' ||
      !Array.isArray(j.resources) || !j.resources.every(r => Array.isArray(r?.files) && Array.isArray(r.sections))) {
    throw new Error('Invalid library index');
  }
  return j;
}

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
    const j = parseLibraryIndex(await sys.readText(file));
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

import { defaultSplit } from '../content/templates.mjs';
/** One document per section is the default; notes cover a group of sections in one document (the catalog's `split`). */
export { defaultSplit };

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
  if (!template || !course || unit == null) return null; // Unit 0 is a unit
  const n = codes.length;
  const docs = documentCount(split, n);
  return { sections: n, documents: docs, text: n ? `${template} · ${course} Unit ${unit} · ${codes.join(', ')} → ${docs} document${docs === 1 ? '' : 's'}` : `${template} · ${course} Unit ${unit} · no sections chosen` };
};

// A path or title as File Butler writes it, for comparing: one separator, any letter case.
const plainName = (s) => String(s ?? '').replace(/\\/g, '/').trim().toLowerCase();

/**
 * Which of File Butler's sync problems stop a revision of `resource`. Each line is "<path or title>: <what>".
 * A line about this document stops it. So does a line naming nothing Content Factory recognises (a problem
 * with the whole library, like "Couldn't share renumbering status"). A line about another file, by its path
 * or another document's title, does not.
 */
export function blockingIssues(issues, resource, resources = []) {
  const own = new Set([resource?.title, ...(resource?.files ?? []).map((f) => f.path)].filter(Boolean).map(plainName));
  const others = new Set(resources.filter((r) => r && r.resourceId !== resource?.resourceId).map((r) => plainName(r.title)).filter(Boolean));
  return issues.filter((line) => {
    const text = plainName(line);
    const cut = text.indexOf(': ');
    const about = cut > 0 ? text.slice(0, cut) : '';
    if (!about || own.has(about) || [...own].some((name) => text.startsWith(`${name}: `))) return true;
    if (about.includes('/') || others.has(about)) return false;
    return true;
  });
}

// The outbox is local. Only File Butler has access to the linked Drive folder.
// With `resource` (and the library's `resources`), only problems with that document stop the revision; a
// File Butler that sends only the count (before 0.8.6) stops it for any problem, as before.
export async function checkLinkedLibrary(sys, dir, attempts = 60, { resource = null, resources = [] } = {}) {
  const status = sys.join(dir, 'sync-status.json');
  if (!(await sys.exists(status))) return;
  const read = async () => JSON.parse(await sys.readText(status));
  if (!(await read()).enabled) return;
  const nonce = crypto.randomUUID();
  await sys.writeText(sys.join(dir, 'sync-request.txt'), nonce);
  for (let i = 0; i < attempts; i++) {
    await new Promise(resolve => setTimeout(resolve, 500));
    const result = await read();
    if (result.nonce !== nonce) continue;
    if (!result.issues) return;
    const list = Array.isArray(result.issueList) ? result.issueList.map(String) : null;
    if (!list || !resource) throw new Error('Check Storage & sync in File Butler before revising. Some files need attention.');
    const stop = blockingIssues(list, resource, resources);
    if (stop.length) throw new Error(`Check Storage & sync in File Butler before revising this document: ${stop[0]}`);
    return;
  }
  throw new Error('Waiting for File Butler. Open it, check Storage & sync, then try again.');
}
