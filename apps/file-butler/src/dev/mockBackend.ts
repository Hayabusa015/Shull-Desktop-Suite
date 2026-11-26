/* PREVIEW BACKEND, used only outside Tauri (browser development and UI tests). It holds invented
 * sample entries in memory and never touches the filesystem. The UI labels this mode "Preview data". */
import type { ActivityEvent, Entry, EntryKind, ProfileSummary } from '@shull/shared-types';

const DAY = 86_400_000;
const now = Date.now();
type Node = { name: string; dir: boolean; size: number; modified: number; children?: Node[] };
const f = (name: string, daysAgo: number, size = 48_000): Node => ({ name, dir: false, size, modified: now - daysAgo * DAY });
const d = (name: string, children: Node[]): Node => ({ name, dir: true, size: 0, modified: now - 3 * DAY, children });

const trees: Record<string, Node> = {
  teaching: d('', [
    d('Chemistry', [
      d('Unit 02 - Electrons & Atomic Theory', [
        d('Presentations + Guided Notes', [f('Unit 2 Guided Notes.docx', 2), f('2.1 Slides.pptx', 4, 2_400_000)]),
        d('Worksheets', [f('2.3 Practice Set.docx', 1), f('2.3 Practice Set Key.docx', 1), f('2.3 Practice Set.pdf', 0)]),
        d('Section 02.5 - Atomic & Electron Spectra', [f('2.5 Lab.pdf', 6), f('chem_u02_s2.5_spectra.png', 6, 310_000)]),
      ]),
      d('Reference', [f('Reference - Polyatomic Ions.pdf', 12)]),
    ]),
    d('Physics', [d('Unit 04 - Work & Energy', [f('Unit 4 Reading - Work & Energy.pdf', 0), f('Unit 4 Reading Key - Work & Energy.pdf', 0)])]),
    d('Geology', [d('Unit 02 - Geologic Time', [f('2.3 Activity.docx', 9)])]),
  ]),
  personal: d('', [d('Coaching', [f('Practice plan.docx', 3)]), d('Gaming', [f('build notes.txt', 8, 900)])]),
};

let profiles: ProfileSummary[] = [
  { id: 'p-teaching', name: 'Teaching', kind: 'teaching', rootPath: 'C:\\Users\\Preview\\Documents\\Shull File Butler\\Teaching', active: true },
  { id: 'p-personal', name: 'Personal', kind: 'personal', rootPath: 'C:\\Users\\Preview\\Documents\\Shull File Butler\\Personal', active: false },
];
const activity: ActivityEvent[] = [{ id: 'a1', at: new Date(now - DAY).toISOString(), kind: 'profile.created', summary: 'Profile "Teaching" created' }];

const KIND: Record<string, EntryKind> = { docx: 'document', pptx: 'presentation', pdf: 'pdf', png: 'image', txt: 'text', xlsx: 'spreadsheet' };
const active = () => profiles.find((p) => p.active)!;
const root = () => trees[active().kind];
const COURSES: Record<string, string> = { chemistry: 'chemistry', physics: 'physics', geology: 'geology' };

function find(path: string): Node {
  let n = root();
  for (const part of path.split('/').filter(Boolean)) {
    const next = n.children?.find((c) => c.name === part);
    if (!next) throw new Error(`not found: ${path}`);
    n = next;
  }
  return n;
}
function entry(n: Node, path: string): Entry {
  const ext = n.dir ? '' : (n.name.split('.').pop() ?? '').toLowerCase();
  const course = active().kind === 'teaching' ? COURSES[path.split('/')[0].toLowerCase()] ?? null : null;
  return {
    name: n.name, path, kind: n.dir ? 'folder' : KIND[ext] ?? 'other', extension: ext, size: n.size, modified: n.modified,
    course, hasChildren: !!n.children?.some((c) => c.dir),
  };
}
const join = (a: string, b: string) => (a ? `${a}/${b}` : b);
function list(path: string): Entry[] {
  const n = find(path);
  return [...(n.children ?? [])]
    .sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name))
    .map((c) => entry(c, join(path, c.name)));
}
function walk(n: Node, path: string, out: Entry[]) {
  for (const c of n.children ?? []) {
    const p = join(path, c.name);
    out.push(entry(c, p));
    if (c.dir) walk(c, p, out);
  }
}
const log = (kind: string, summary: string) => activity.unshift({ id: String(Math.random()), at: new Date().toISOString(), kind, summary });

export async function mockCall(cmd: string, a: Record<string, any> = {}): Promise<unknown> {
  await new Promise((r) => setTimeout(r, 30));
  switch (cmd) {
    case 'app_info':
      return {
        version: '0.1.0-preview', deviceId: 'PREVIEW', dataDir: '(preview: in memory)',
        rulePack: {
          source: 'Hayabusa015/WorkWork', commit: '28497f7d68b6265c7382d0491f7d3d2f0c0efc49', committedAt: '2026-11-26T00:00:00Z',
          types: ['Slides', 'Guided_Notes', 'Practice_Set', 'Quiz', 'Test', 'Lab', 'Study_Guide', 'Reference', 'Key', 'Rubric', 'Activity', 'Organizer', 'Roadmap', 'Reading'],
          courses: [
            { slug: 'chemistry', name: 'Chemistry', units: 12, sections: 66, unmappedCodes: ['1.1', '1.2'] },
            { slug: 'geology', name: 'Geology', units: 10, sections: 54, unmappedCodes: [] },
            { slug: 'physics', name: 'Physics', units: 11, sections: 47, unmappedCodes: [] },
          ],
        },
      };
    case 'list_profiles': return profiles;
    case 'switch_profile': profiles = profiles.map((p) => ({ ...p, active: p.id === a.id })); return profiles;
    case 'create_profile': {
      if (profiles.some((p) => p.name.toLowerCase() === String(a.name).toLowerCase())) throw new Error(`a profile named "${a.name}" already exists`);
      const p: ProfileSummary = { id: `p-${Date.now()}`, name: a.name, kind: a.kind, rootPath: a.root, active: false };
      profiles = [...profiles, p];
      return p;
    }
    case 'default_library_root': return `C:\\Users\\Preview\\Documents\\Shull File Butler\\${a.kind === 'teaching' ? 'Teaching' : 'Personal'}`;
    case 'library_list': return list(a.path);
    case 'library_tree': return list(a.path).filter((e) => e.kind === 'folder');
    case 'library_properties': {
      const n = find(a.path);
      return { entry: entry(n, a.path), absolutePath: `${active().rootPath}\\${a.path.replaceAll('/', '\\')}`, created: n.modified - DAY, readOnly: false, sha256: a.withHash && !n.dir ? 'preview-hash-not-computed' : null, itemCount: n.children?.length ?? 0 };
    }
    case 'library_create_folder': {
      const parent = find(a.parent);
      if (/[:/\\*?"<>|]/.test(a.name)) throw new Error(`invalid name "${a.name}": not allowed in Windows names`);
      if (parent.children!.some((c) => c.name.toLowerCase() === a.name.toLowerCase())) throw new Error(`already exists: ${join(a.parent, a.name)}`);
      const n = d(a.name, []); parent.children!.push(n); log('library.folder-created', `Folder created: ${join(a.parent, a.name)}`);
      return entry(n, join(a.parent, a.name));
    }
    case 'library_rename': {
      if (/[:/\\*?"<>|]/.test(a.newName)) throw new Error(`invalid name "${a.newName}": not allowed in Windows names`);
      const parts = a.path.split('/'); const parentPath = parts.slice(0, -1).join('/');
      const parent = find(parentPath); const n = find(a.path);
      if (parent.children!.some((c) => c !== n && c.name.toLowerCase() === a.newName.toLowerCase())) throw new Error(`already exists: ${join(parentPath, a.newName)}`);
      n.name = a.newName; log('library.renamed', `Renamed ${a.path} → ${join(parentPath, a.newName)}`);
      return entry(n, join(parentPath, a.newName));
    }
    case 'library_recycle': {
      for (const p of a.paths as string[]) {
        const parts = p.split('/'); const parent = find(parts.slice(0, -1).join('/'));
        parent.children = parent.children!.filter((c) => c.name !== parts[parts.length - 1]); log('library.recycled', `Moved to Recycle Bin: ${p}`);
      }
      return (a.paths as string[]).length;
    }
    case 'open_entry': case 'reveal_entry': return null;
    case 'absolute_path': return `${active().rootPath}\\${a.path.replaceAll('/', '\\')}`;
    case 'integrity_check': return { ok: true, schemaVersion: 1, integrity: [], foreignKeys: [], pendingJournal: 0, checkedAt: new Date().toISOString() };
    case 'dashboard_stats': {
      const all: Entry[] = []; walk(root(), '', all);
      const files = all.filter((e) => e.kind !== 'folder');
      const perDay = Array(14).fill(0);
      for (const e of files) { const age = Math.floor((now - (e.modified ?? 0)) / DAY); if (age >= 0 && age < 14) perDay[13 - age]++; }
      const by = (k: (e: Entry) => string | null) => files.reduce<Record<string, number>>((m, e) => { const v = k(e); if (v) m[v] = (m[v] ?? 0) + 1; return m; }, {});
      return { files: files.length, folders: all.length - files.length, bytes: files.reduce((s, e) => s + e.size, 0), byKind: by((e) => e.kind), byCourse: by((e) => e.course), modifiedPerDay: perDay, truncated: false, resources: 0, backupConfigured: false };
    }
    case 'recent_activity': return activity.slice(0, a.limit ?? 100);
    default: throw new Error(`preview backend: unknown command ${cmd}`);
  }
}
