/* The template gallery's data: WorkWork's own preview catalog (app/public/previews/catalog.json, made by
 * WorkWork's scripts/build_template_previews.py) read from the clone. Nothing here lists templates
 * itself; a template WorkWork has no preview for is shown as such, never invented (plan §5, C2). */

export const CATALOG = 'app/public/previews/catalog.json';
const PREVIEWS = 'app/public/previews';

/** "templates/notes/README.md" -> "notes" */
const folderOf = (detail) => /^templates\/([^/]+)\//.exec(detail ?? '')?.[1] ?? null;

const humanize = (folder) => {
  const s = folder.replace(/[-_]+/g, ' ').trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
};

/** Student pages or the teacher's key. WorkWork names key items `…_key` or `…-key`. */
export const variantOf = (item) => (/(^|[-_])key$/.test(item.id) ? 'key' : 'student');

/**
 * @returns {{generated: boolean, families: Family[], unpreviewed: {folder: string, name: string}[], problem?: string}}
 * A Family adds `folder`, `built` and `variants` (which of student/key it has) to the catalog's entry.
 */
export async function loadGallery(sys, dir) {
  const file = sys.join(dir, ...CATALOG.split('/'));
  if (!(await sys.exists(file))) {
    return { generated: false, families: [], unpreviewed: [], problem: 'WorkWork has no rendered template previews on this computer. Update WorkWork (Settings), or run its scripts/build_template_previews.py.' };
  }
  let catalog;
  try { catalog = JSON.parse(await sys.readText(file)); } catch {
    return { generated: false, families: [], unpreviewed: [], problem: "WorkWork's preview catalog couldn't be read." };
  }
  const families = (catalog.families ?? []).map((f) => {
    const items = (f.items ?? []).filter((i) => i.images?.length);
    return {
      ...f, items, folder: folderOf(f.detail),
      built: f.status === 'built',
      variants: [...new Set(items.map(variantOf))],
    };
  });
  const covered = new Set(families.map((f) => f.folder).filter(Boolean));
  let names = [];
  try { names = await sys.readdir(sys.join(dir, 'templates')); } catch { /* no templates folder: nothing to list */ }
  // Folders have no dot in their name; files (README.md, shull_name.cjs) do. `_` and `__pycache__` are internals.
  const unpreviewed = names
    .filter((n) => !n.includes('.') && !n.startsWith('_') && !covered.has(n))
    .sort()
    .map((folder) => ({ folder, name: humanize(folder) }));
  return { generated: true, families, unpreviewed };
}

/**
 * Which preview to show for a family: the item for this course when there is one (else an
 * all-courses item, else another course's, said so), in the student or key variant when it has it.
 * @returns {{item: object, variant: 'student'|'key', otherCourse: boolean, noKey: boolean} | null}
 */
export function choosePreview(family, course, variant = 'student') {
  const items = family.items;
  if (!items.length) return null;
  const mine = items.filter((i) => i.course === course);
  const all = items.filter((i) => i.course === 'all');
  const pool = mine.length ? mine : all.length ? all : items;
  const otherCourse = !mine.length && !all.length;
  const want = pool.find((i) => variantOf(i) === variant);
  const item = want ?? pool.find((i) => variantOf(i) === 'student') ?? pool[0];
  return { item, variant: variantOf(item), otherCourse, noKey: variant === 'key' && variantOf(item) !== 'key' };
}

export const hasKeys = (families) => families.some((f) => f.variants.includes('key'));

/** A preview page as a data: URL (the page can't fetch the clone's files, but it can read them). */
export async function previewImage(sys, dir, name) {
  if (!/^[\w.-]+\.png$/.test(name)) throw new Error(`Not a preview image: ${name}`);
  return `data:image/png;base64,${await sys.readBase64(sys.join(dir, ...PREVIEWS.split('/'), name))}`;
}
