/* PREVIEW BACKEND, used only outside Tauri (browser development and UI tests). It holds invented
 * sample entries in memory and never touches the filesystem. The UI labels this mode "Preview data". */
import type { ImportPlan, ImportProgress, PlanItem, ActivityEvent, EngineEvent, Entry, EntryKind, FileTarget, InboxItem, ProfileSummary, Route, UserRule, WatchedFolder } from '@shull/shared-types';

const DAY = 86_400_000;
const now = Date.now();
type Node = { name: string; dir: boolean; size: number; modified: number; children?: Node[] };
const f = (name: string, daysAgo: number, size = 48_000): Node => ({ name, dir: false, size, modified: now - daysAgo * DAY });
const d = (name: string, children: Node[]): Node => ({ name, dir: true, size: 0, modified: now - 3 * DAY, children });

const trees: Record<string, Node> = {
  teaching: d('', [
    d('Chemistry', [
      d('Unit 05 - Gases', [f('5.1 Slides.pptx', 30, 3_100_000), f('5.2 Practice Set.docx', 29)]),
      d('Unit 06 - Nomenclature', [f('6.1 Practice Set.docx', 12)]),
      d('Unit 07 - The Mole & Chemical Quantities', [
        d('Presentations + Guided Notes', [f('7.1 Slides.pptx', 4, 8_400_000), f('Unit 7 Guided Notes - The Mole.docx', 2, 1_900_000)]),
        d('Worksheets', [f('7.2 Practice Set.docx', 0, 1_100_000), f('7.2 Practice Set Key.docx', 0, 1_000_000)]),
        d('Quiz', [f('7.3 Quiz A.docx', 6), f('7.3 Quiz A Key.docx', 6)]),
        d('Section 07.4 - Section 7.4', [d('Labs-Case Studies-Projects', [f('7.4 Lab - Molar Mass.pdf', 8, 3_600_000)])]),
        f('Unit 7 Reading - The Mole.pdf', 0, 2_800_000),
        f('chem_u07_s7.1_avogadro.png', 9, 410_000),
      ]),
      d('Reference', [f('Reference - Polyatomic Ions.pdf', 40)]),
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

/* ---- Phase 2 preview state ---- */
const listeners = new Set<(e: EngineEvent) => void>();
export function onMockIngest(cb: (e: EngineEvent) => void) { listeners.add(cb); return () => { listeners.delete(cb); }; }
const emit = (kind: string, summary: string) => listeners.forEach((l) => l({ profileId: active().id, kind, summary }));

const DL = 'C:\\Users\\Preview\\Downloads';
let watched: Record<string, WatchedFolder[]> = {
  teaching: [{ id: 'w-dl', path: DL, kind: 'downloads', enabled: true, recursive: false, stabilityMs: 3000, courseHint: null }],
  personal: [],
};
let rules: Record<string, UserRule[]> = { teaching: [], personal: [] };
let thresholds = { auto: 0.9, suggest: 0.6 };
const ev = (signal: string, detail: string) => ({ signal, detail });
function inboxSeed(): Record<string, InboxItem[]> {
  return {
    teaching: [
      { id: 'i1', srcPath: `${DL}\\2.3 Lab.pdf`, fileName: '2.3 Lab.pdf', size: 182_000, arrivedAt: new Date(now - 3_600_000).toISOString(), watchedFolderId: 'w-dl', present: true,
        proposal: { classification: { status: 'suggest', confidence: 0.55, course: null, unit: null, section: '2.3', scope: 'section', docType: 'Lab', version: null, key: false, proposedName: null,
          evidence: [ev('filename', 'WorkWork name, type Lab'), ev('course decisions', 'Chemistry, Geology, Physics all have this code')], reason: 'Could be Chemistry or Geology or Physics. Nothing in the file says which course.' },
          route: null, rule: null, reason: 'Could be Chemistry or Geology or Physics. Nothing in the file says which course.' } },
      { id: 'i2', srcPath: `${DL}\\SHULL_GEO_U02_S2.3_Activity.docx`, fileName: 'SHULL_GEO_U02_S2.3_Activity.docx', size: 96_000, arrivedAt: new Date(now - 7_200_000).toISOString(), watchedFolderId: 'w-dl', present: true,
        proposal: { classification: { status: 'suggest', confidence: 0.85, course: 'geology', unit: 2, section: '2.3', scope: 'section', docType: 'Activity', version: null, key: false, proposedName: '2.3 Activity.docx',
          evidence: [ev('filename', 'legacy SHULL name, type Activity'), ev('legacy prefix', 'name starts with the GEO prefix')], reason: 'Legacy SHULL name: check the suggestion before filing.' },
          route: { outcome: 'place', folder: 'Geology/Unit 02 - Geologic Time/Worksheets', fileName: '2.3 Activity.docx', create: ['Geology/Unit 02 - Geologic Time/Worksheets'], layout: 'new', layoutStep: 6, rule: 'New-layout unit: Activity → Worksheets' },
          rule: null, reason: 'Legacy SHULL name: check the suggestion before filing.' } },
      { id: 'i3', srcPath: `${DL}\\scan0001.pdf`, fileName: 'scan0001.pdf', size: 1_400_000, arrivedAt: new Date(now - 9_000_000).toISOString(), watchedFolderId: 'w-dl', present: true,
        proposal: { classification: null, route: null, rule: null, reason: "The name doesn't say what this is. Choose where it goes." } },
    ],
    personal: [
      { id: 'i9', srcPath: `${DL}\\benchy.gcode`, fileName: 'benchy.gcode', size: 2_100_000, arrivedAt: new Date(now - 600_000).toISOString(), watchedFolderId: null, present: true,
        proposal: { classification: null, route: null, rule: null, reason: 'No rule matches this file yet. Choose a folder (and optionally make it a rule).' } },
    ],
  };
}
let inbox = inboxSeed();
const kindOf = () => active().kind;
function mockRoute(item: InboxItem, t: FileTarget): Route {
  if (t.kind === 'suggested') {
    const r = item.proposal?.route;
    if (!r) throw new Error('There\'s no suggestion for this file. Choose where it goes.');
    return r;
  }
  if (t.kind === 'folder') return { outcome: 'place', folder: t.folder, fileName: t.newName || item.fileName, create: [], layout: null, layoutStep: null, rule: 'You chose the folder' };
  const course = t.course[0].toUpperCase() + t.course.slice(1);
  if (t.scope === 'section' && !t.section) throw new Error('Choose a section');
  const ext = item.fileName.split('.').pop();
  const label = `${t.docType.replace('_', ' ')}${t.version ? ` ${t.version}` : ''}${t.key ? ' Key' : ''}`;
  const name = t.scope === 'section' ? `${t.section} ${label}.${ext}` : `Unit ${t.unit} ${label}.${ext}`;
  const unit = t.scope === 'section' ? Number(t.section!.split('.')[0]) : t.unit;
  return { outcome: 'place', folder: `${course}/Unit ${String(unit).padStart(2, '0')}`, fileName: name, create: [], layout: 'new', layoutStep: 6, rule: 'You identified it' };
}

/* ---- Find & Import preview ---- */
const importListeners = new Set<(p: ImportProgress) => void>();
export function onMockImport(cb: (p: ImportProgress) => void) { importListeners.add(cb); return () => { importListeners.delete(cb); }; }
const importEmit = (p: ImportProgress) => importListeners.forEach((l) => l(p));
let mockPlan: ImportPlan | null = null;
function makePlan(roots: { path: string; kind: string }[]): ImportPlan {
  const items: PlanItem[] = [];
  const add = (fileName: string, bucket: PlanItem['bucket'], extra: Partial<PlanItem> = {}) =>
    items.push({ id: items.length, source: `${DL}\\${fileName}`, fileName, size: 120_000 + items.length * 1000, modified: now - items.length * 3_600_000, bucket, destFolder: null, destName: null, reason: '', course: null, keptAs: null, ...extra } as PlanItem);
  add('1.3 Lab - Motion Graphs (3).pdf', 'ready', { destFolder: 'Physics/Unit 01 - Motion in One Dimension/Section 01.3 - Motion Graphs', destName: '1.3 Lab - Motion Graphs.pdf', reason: 'New-layout unit: Lab → loose in the section', course: 'physics' });
  add('Unit 7 Reading - The Mole (1).pdf', 'ready', { destFolder: 'Chemistry/Unit 07 - The Mole & Chemical Quantities', destName: 'Unit 7 Reading - The Mole.pdf', reason: 'No row in the new-layout table → loose in the unit', course: 'chemistry' });
  add('2.3 Lab.pdf', 'needs', { reason: 'Could be Chemistry or Geology or Physics. Nothing in the file says which course.' });
  add('lesson ideas.docx', 'needs', { reason: "The name doesn't say what this is. Choose where it goes." });
  add('1.3 Lab - Motion Graphs (1).pdf', 'duplicate', { reason: 'Exact copy (same content)', keptAs: `${DL}\\1.3 Lab - Motion Graphs.pdf` });
  add('1.3 Lab - Motion Graphs (2).pdf', 'duplicate', { reason: 'Exact copy (same content)', keptAs: `${DL}\\1.3 Lab - Motion Graphs.pdf` });
  add('1.3 Lab - Motion Graphs.pdf', 'older', { reason: 'Older version: a newer copy in the same folder is imported instead', keptAs: `${DL}\\1.3 Lab - Motion Graphs (3).pdf` });
  add('Reference - Polyatomic Ions.pdf', 'in-library', { reason: 'Already in your library', keptAs: 'Chemistry/Reference/Reference - Polyatomic Ions.pdf' });
  return { roots, items, scanned: items.length, truncated: false, hasDownloads: roots.some((r) => r.kind === 'downloads') };
}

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
    case 'import_sources': return [
      { path: DL, label: 'Downloads', kind: 'downloads' },
      { path: 'E:\\', label: 'Drive E: (flash drive or disk)', kind: 'drive' },
      { path: 'G:\\My Drive', label: 'Google Drive (My Drive)', kind: 'google-drive' },
    ];
    case 'import_scan': {
      for (let i = 1; i <= 8; i++) { importEmit({ phase: 'scan', done: i, total: 0, current: `file ${i}` }); await new Promise((r) => setTimeout(r, 25)); }
      mockPlan = makePlan(a.roots); return mockPlan;
    }
    case 'import_execute': {
      if (!mockPlan) throw new Error('The scan expired. Scan again.');
      const ids = new Set<number>(a.request.ids);
      const chosenItems = mockPlan.items.filter((i) => ids.has(i.id));
      for (let i = 1; i <= chosenItems.length; i++) { importEmit({ phase: 'import', done: i, total: chosenItems.length, current: '' }); await new Promise((r) => setTimeout(r, 30)); }
      const asIs = a.request.mode === 'as-is';
      const filed = asIs ? 0 : chosenItems.filter((i) => i.bucket === 'ready').length;
      const toSort = asIs ? 0 : chosenItems.filter((i) => i.bucket === 'needs').length;
      const report = { filed, toSort, copiedAsIs: asIs ? chosenItems.length : 0, skipped: mockPlan.items.length - chosenItems.length, cleaned: a.request.cleanupDownloads ? mockPlan.items.length - 1 : 0, errors: [] };
      log('import.done', `Imported ${filed} filed, ${toSort} to sort`); mockPlan = null; return report;
    }
    case 'library_move': {
      const dest = find(a.dest);
      return (a.paths as string[]).map((src) => {
        const parts = src.split('/'); const parentPath = parts.slice(0, -1).join('/');
        if (parentPath === a.dest) return { source: src, dest: null, error: 'already in that folder', renamed: false };
        if ((a.dest + '/').startsWith(src + '/')) return { source: src, dest: null, error: "a folder can't be moved into itself", renamed: false };
        const parent = find(parentPath); const n = find(src);
        parent.children = parent.children!.filter((c) => c !== n);
        let name = n.name, k = 2, renamed = false;
        while (dest.children!.some((c) => c.name === name)) { const i = n.name.lastIndexOf('.'); name = n.dir || i < 1 ? `${n.name} (${k})` : `${n.name.slice(0, i)} (${k})${n.name.slice(i)}`; k++; renamed = true; }
        n.name = name; dest.children!.push(n);
        log('library.moved', `Moved ${src} → ${join(a.dest, name)}`);
        return { source: src, dest: join(a.dest, name), error: null, renamed };
      });
    }
    case 'library_import': return (a.paths as string[]).map((p) => ({ source: p, dest: null, error: 'importing needs the desktop app', renamed: false }));
    case 'library_search': {
      const all: Entry[] = []; walk(root(), '', all);
      const words = String(a.query).toLowerCase().split(/\s+/).filter(Boolean);
      return all.filter((e) => words.every((w) => e.name.toLowerCase().includes(w))).slice(0, 40).map((e) => ({ path: e.path, name: e.name, isFolder: e.kind === 'folder' }));
    }
    case 'thumbnail': return null;
    case 'open_recycle_bin': return null;
    case 'describe_name': {
      const m = /^(?:(\d{1,2}\.\d)|Unit (\d+))\s+(Slides|Guided Notes|Practice Set|Quiz|Test|Lab|Reading|Activity|Reference)(?:\s+([A-D]))?(\s+Key)?/i.exec(a.name);
      return m ? { docType: m[3], section: m[1] ?? null, unit: m[2] ? Number(m[2]) : null, key: !!m[5], version: m[4] ?? null } : { docType: null, section: null, unit: null, key: false, version: null };
    }
    case 'folder_summary': {
      const n = find(a.path); const all: Entry[] = []; walk(n, a.path, all);
      const files = all.filter((e) => e.kind !== 'folder');
      const parts = String(a.path).split('/').filter(Boolean);
      const course = active().kind === 'teaching' && parts[0] ? COURSES[parts[0].toLowerCase()] ?? null : null;
      const um = parts.length === 2 && course ? /^unit\s+0*(\d+)/i.exec(parts[1]) : null;
      const base = { kind: parts.length === 0 ? 'root' : 'folder', title: parts[parts.length - 1] ?? 'Library', course, unit: null as number | null, files: files.length, folders: all.length - files.length, bytes: files.reduce((t, e) => t + e.size, 0), sections: [] as { code: string; title: string; files: number }[], unitLevelFiles: 0, unitsTotal: 0, unitsPresent: 0, truncated: false };
      if (course && parts.length === 1) return { ...base, kind: 'course', unitsTotal: course === 'chemistry' ? 16 : 10, unitsPresent: n.children!.filter((c) => /^unit/i.test(c.name)).length };
      if (um) {
        const u = Number(um[1]);
        const codes = [1, 2, 3, 4, 5].map((i) => `${u}.${i}`);
        return { ...base, kind: 'unit', unit: u, sections: codes.map((c) => ({ code: c, title: `Section ${c} (title from DECISIONS.md)`, files: files.filter((e) => e.name.startsWith(c + ' ')).length })), unitLevelFiles: files.filter((e) => e.name.startsWith(`Unit ${u} `)).length };
      }
      return base;
    }
    case 'watched_list': return watched[kindOf()];
    case 'default_downloads': return DL;
    case 'watched_add': {
      const all = Object.values(watched).flat();
      if (all.some((w) => w.path.toLowerCase() === String(a.path).toLowerCase())) throw new Error(`${a.path} is already watched.`);
      const w: WatchedFolder = { id: `w-${Date.now()}`, path: a.path, kind: a.kind, enabled: true, recursive: a.recursive, stabilityMs: 3000, courseHint: a.courseHint };
      watched[kindOf()] = [...watched[kindOf()], w]; log('watch.added', `Watching ${a.path}`); return w;
    }
    case 'watched_update': watched[kindOf()] = watched[kindOf()].map((w) => (w.id === a.id ? { ...w, enabled: a.enabled, recursive: a.recursive, courseHint: a.courseHint } : w)); return null;
    case 'watched_remove': watched[kindOf()] = watched[kindOf()].filter((w) => w.id !== a.id); return null;
    case 'inbox_list': return inbox[kindOf()];
    case 'inbox_preview': { const it = inbox[kindOf()].find((i) => i.id === a.id)!; return mockRoute(it, a.target); }
    case 'inbox_file': {
      const it = inbox[kindOf()].find((i) => i.id === a.id);
      if (!it) throw new Error('That Inbox item is gone or already handled.');
      const r = mockRoute(it, a.target);
      if (r.outcome !== 'place') throw new Error(r.reason);
      inbox[kindOf()] = inbox[kindOf()].filter((i) => i.id !== a.id);
      if (a.target.kind === 'folder' && a.target.rememberExtension) {
        const ext = it.fileName.split('.').pop()!.toLowerCase();
        rules[kindOf()] = [...rules[kindOf()], { id: `r-${Date.now()}`, name: `.${ext} files → ${a.target.folder}`, enabled: true, matcher: { extension: ext, nameContains: null, watchedFolderId: it.watchedFolderId }, folder: a.target.folder }];
      }
      const msg = `Filed ${it.fileName}${r.fileName !== it.fileName ? ` as ${r.fileName}` : ''} → ${r.folder}`;
      log('ingest.filed', msg); emit('filed', msg);
      return { outcome: 'filed', item_id: it.id, dest: `${r.folder}/${r.fileName}` };
    }
    case 'inbox_ignore': inbox[kindOf()] = inbox[kindOf()].filter((i) => i.id !== a.id); log('ingest.ignored', 'Left a file in its download folder (ignored)'); return null;
    case 'rules_list': return rules[kindOf()];
    case 'rule_set_enabled': rules[kindOf()] = rules[kindOf()].map((r) => (r.id === a.id ? { ...r, enabled: a.enabled } : r)); return null;
    case 'rule_remove': rules[kindOf()] = rules[kindOf()].filter((r) => r.id !== a.id); return null;
    case 'thresholds_get': return thresholds;
    case 'thresholds_set': if (a.suggest > a.auto || a.auto < 0.5) throw new Error('Auto-file must be between 0.50 and 1.00, and at or above the suggestion level.'); thresholds = { auto: a.auto, suggest: a.suggest }; return null;
    case 'course_catalog': return {
      types: ['Slides', 'Guided_Notes', 'Practice_Set', 'Quiz', 'Test', 'Lab', 'Study_Guide', 'Reference', 'Key', 'Rubric', 'Activity', 'Organizer', 'Roadmap', 'Reading'],
      courses: [
        { slug: 'chemistry', name: 'Chemistry', referenceTitles: ['Polyatomic Ions'], units: [{ number: 2, title: 'Electrons & Atomic Theory', sections: [{ code: '2.3', title: 'Electron Configurations' }, { code: '2.5', title: 'Atomic & Electron Spectra' }] }] },
        { slug: 'geology', name: 'Geology', referenceTitles: [], units: [{ number: 2, title: 'Geologic Time', sections: [{ code: '2.3', title: 'Relative Dating' }] }] },
        { slug: 'physics', name: 'Physics', referenceTitles: [], units: [{ number: 1, title: 'Motion in One Dimension', sections: [{ code: '1.3', title: 'Motion Graphs' }] }] },
      ],
    };
    case 'intake_status': return { inbox: inbox[kindOf()].length, watched: watched[kindOf()].filter((w) => w.enabled).length, running: watched[kindOf()].some((w) => w.enabled), filedToday: 2 };
    default: throw new Error(`preview backend: unknown command ${cmd}`);
  }
}
