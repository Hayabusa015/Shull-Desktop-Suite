/* PREVIEW BACKEND, used only outside Tauri (browser development and UI tests). It holds invented
 * sample entries in memory and never touches the filesystem. The UI labels this mode "Preview data". */
import type { GenerationJob, JobLine, FiledBadge, JobFiling, RuleMatch, Duplicates, DriveCheckGroup, DriveCheckItem, DriveCopyRequest, DriveCopyOutcome, FileHistory, RecentRevision, RevisionInfo, ImportPlan, ImportProgress, PlanItem, ActivityEvent, EngineEvent, Entry, EntryKind, FileTarget, InboxItem, ProfileSummary, Route, UserRule, WatchedFolder } from '@shull/shared-types';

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
    d('Geology', [d('Unit 02 - Geologic Time', [f('2.3 Activity.docx', 9), f('2.4 Activity (2).docx', 1), f('2.3 Activity - Copy.docx', 2)])]),
  ]),
  personal: d('', [d('Coaching', [f('Practice plan.docx', 3)]), d('Gaming', [f('build notes.txt', 8, 900)])]),
};

/** `?fresh` in the URL: a first run with no profile yet (for the setup assistant). */
const FRESH = typeof location !== 'undefined' && location.search.includes('fresh');
let renumberDone = false;
let renumberUndoPending = false;
let renumberUndoFailed = false;
let renumberUndo: { path: string; to: string; dest?: string }[] = [];
/** `?matt` in the URL: the setup Matt had on 12 Dec 2026. A second teaching library named Personal is
 *  the SHULL Science folder itself and is open; Teaching (in Documents) watches the outbox. */
const MATT = typeof location !== 'undefined' && location.search.includes('matt');
let profiles: ProfileSummary[] = FRESH ? [] : MATT ? [
  { id: 'p-teaching', name: 'Teaching', kind: 'teaching', rootPath: 'C:\\Users\\Preview\\Documents\\Shull File Butler\\Teaching', active: false },
  { id: 'p-personal', name: 'Personal', kind: 'teaching', rootPath: 'G:\\My Drive\\SHULL Science', active: true },
] : [
  { id: 'p-teaching', name: 'Teaching', kind: 'teaching', rootPath: 'C:\\Users\\Preview\\Documents\\Shull File Butler\\Teaching', active: true },
  { id: 'p-personal', name: 'Personal', kind: 'personal', rootPath: 'C:\\Users\\Preview\\Documents\\Shull File Butler\\Personal', active: false },
];
const activity: ActivityEvent[] = [{ id: 'a1', at: new Date(now - DAY).toISOString(), kind: 'profile.created', summary: 'Profile "Teaching" created' }];

const KIND: Record<string, EntryKind> = { docx: 'document', pptx: 'presentation', pdf: 'pdf', png: 'image', txt: 'text', xlsx: 'spreadsheet' };
const linked = new Map<string,string>();
/** `?sync-moves` in the URL: the other linked PC renamed two documents (one of them on both PCs). */
let syncMoves = typeof location !== 'undefined' && location.search.includes('sync-moves') ? [
  { fileId: 'f1', from: 'Physics/Unit 03 - Forces and Motion/P3.5 Quiz - Friction.docx', to: 'Physics/Unit 04 - Work, Energy & Power/P4.2 Quiz - Friction.docx', seq: 2, both: false },
  { fileId: 'f2', from: 'Chemistry/Unit 06 - Nomenclature/C6.1 Notes.docx', to: 'Chemistry/Unit 06 - Nomenclature/C6.1 Notes - Ionic Names.docx', seq: 1, both: true },
] : [];
if (syncMoves.length) linked.set('p-teaching', 'G:\\My Drive\\Butler Link Teaching');
const mockSync = () => ({ folder: linked.get(active().id) ?? null, report: linked.has(active().id) ? { sent: 1, received: 2, issues: [], checked: new Date().toISOString(), moves: syncMoves } : null });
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
          route: null, rule: null, reason: 'Could be Chemistry or Geology or Physics. Nothing in the file says which course.', revisionOf: null } },
      { id: 'i2', srcPath: `${DL}\\SHULL_GEO_U02_S2.3_Activity.docx`, fileName: 'SHULL_GEO_U02_S2.3_Activity.docx', size: 96_000, arrivedAt: new Date(now - 7_200_000).toISOString(), watchedFolderId: 'w-dl', present: true,
        proposal: { classification: { status: 'suggest', confidence: 0.85, course: 'geology', unit: 2, section: '2.3', scope: 'section', docType: 'Activity', version: null, key: false, proposedName: '2.3 Activity.docx',
          evidence: [ev('filename', 'legacy SHULL name, type Activity'), ev('legacy prefix', 'name starts with the GEO prefix')], reason: 'Legacy SHULL name: check the suggestion before filing.' },
          route: { outcome: 'place', folder: 'Geology/Unit 02 - Geologic Time/Worksheets', fileName: '2.3 Activity.docx', create: ['Geology/Unit 02 - Geologic Time/Worksheets'], layout: 'new', layoutStep: 6, rule: 'New-layout unit: Activity → Worksheets' },
          rule: null, reason: 'Legacy SHULL name: check the suggestion before filing.', revisionOf: null } },
      { id: 'i3', srcPath: `${DL}\\scan0001.pdf`, fileName: 'scan0001.pdf', size: 1_400_000, arrivedAt: new Date(now - 9_000_000).toISOString(), watchedFolderId: 'w-dl', present: true,
        proposal: { classification: null, route: null, rule: null, reason: "The name doesn't say what this is. Choose where it goes.", revisionOf: null } },
    ],
    personal: [
      { id: 'i9', srcPath: `${DL}\\benchy.gcode`, fileName: 'benchy.gcode', size: 2_100_000, arrivedAt: new Date(now - 600_000).toISOString(), watchedFolderId: null, present: true,
        proposal: { classification: null, route: null, rule: null, reason: 'No rule matches this file yet. Choose a folder (and optionally make it a rule).', revisionOf: null } },
      { id: 'i10', srcPath: `${DL}\\Practice plan.docx`, fileName: 'Practice plan.docx', size: 64_000, arrivedAt: new Date(now - 300_000).toISOString(), watchedFolderId: null, present: true,
        proposal: { classification: null, route: null, rule: null, reason: 'A different file named like this is already at Coaching/Practice plan.docx. Is this a new version of it?', revisionOf: 'Coaching/Practice plan.docx' } },
    ],
  };
}
let inbox = inboxSeed();
// Preview: ?bulk adds a big Find & Import (36 files from three folders) to the teaching Inbox.
const BULK = typeof location !== 'undefined' && new URLSearchParams(location.search).has('bulk');
if (BULK) {
  const origins = ['C:\\Users\\Teacher\\Google Drive\\Old Chemistry\\Unit 3', 'C:\\Users\\Teacher\\Desktop\\Physics labs', 'C:\\Users\\Teacher\\Downloads'];
  const names = [['Lab_3.docx', 'Lab_3 key.docx', 'moles notes.pdf', 'Unit 3 review.docx', 'stoich practice.docx', 'Lab_4.docx', 'moles quiz.docx', 'Copy of Lab_3.docx', 'mole map.pptx', 'Avogadro.pptx', 'percent comp.docx', 'empirical formula.docx', 'Lab_5.docx', 'Lab_5 key.docx', 'moles warmup.docx', 'unit3 test.docx', 'unit3 test key.docx', 'conversions.pdf', 'molar mass.docx', 'Lab_6.docx'],
    ['Projectile lab.docx', 'Projectile lab key.docx', 'Pendulum lab.docx', 'Ramp lab.docx', 'Cart lab.docx', 'Spring lab.docx', 'Friction lab.docx', 'Momentum lab.docx', 'Lab rubric.pdf', 'Lab safety.pdf'],
    ['IMG_2041.jpg', 'IMG_2042.jpg', 'document (3).pdf', 'scan0007.pdf', 'Untitled.docx', 'random.zip']];
  names.forEach((list, o) => list.forEach((n, k) => inbox.teaching.push({
    id: `b${o}-${k}`, srcPath: `C:\\Library\\Imported - To Sort\\2026-12-01\\${n}`, fileName: n, size: 40_000 + k * 1000, arrivedAt: new Date(now - k * 60_000).toISOString(), watchedFolderId: null, present: true,
    proposal: { classification: null, route: o === 0 && k % 3 === 0 ? { outcome: 'place', folder: 'Chemistry/Unit 03 - Stoichiometry', fileName: n, create: [], layout: null, layoutStep: null, rule: 'rule' } : null, rule: null,
      reason: `Imported from ${origins[o]}. The name doesn't say what this is.`, revisionOf: null, origin: origins[o] },
  })));
}
const manySubs = new Set<(p: { done: number; total: number }) => void>();
export function onMockInboxMany(cb: (p: { done: number; total: number }) => void) { manySubs.add(cb); return () => manySubs.delete(cb); }
function mockGroups(by: string) {
  const items = inbox[kindOf()];
  const ext = (n: string) => (n.includes('.') ? n.split('.').pop()!.toLowerCase() : '');
  const fam = (e: string) => (['doc', 'docx'].includes(e) ? 'Word documents' : ['ppt', 'pptx'].includes(e) ? 'PowerPoint presentations' : e === 'pdf' ? 'PDFs' : ['jpg', 'jpeg', 'png'].includes(e) ? 'Pictures' : 'Other files');
  const nameKey = (n: string) => n.replace(/\.[^.]+$/, '').toLowerCase().split(/[^a-z]+/).find((w) => w.length >= 3 && !['copy', 'the', 'and', 'final', 'new'].includes(w)) ?? '';
  const origin = (i: InboxItem) => (i.proposal as { origin?: string } | null)?.origin ?? i.srcPath.replace(/[\\/][^\\/]*$/, '');
  const m = new Map<string, InboxItem[]>();
  for (const i of items) { const k = by === 'folder' ? origin(i) : by === 'name' ? nameKey(i.fileName) : fam(ext(i.fileName)); m.set(k, [...(m.get(k) ?? []), i]); }
  const out: unknown[] = []; const rest: InboxItem[] = [];
  const build = (key: string, label: string, detail: string | null, v: InboxItem[]) => {
    const sugg = v.map((i) => (i.proposal?.route?.outcome === 'place' ? i.proposal.route.folder : null));
    const counts = new Map<string, number>(); sugg.forEach((f) => f && counts.set(f, (counts.get(f) ?? 0) + 1));
    const best = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
    return { key, label, detail, count: v.length, types: [...new Set(v.map((i) => ext(i.fileName)).filter(Boolean))], suggestedFolder: best, withSuggestion: sugg.filter(Boolean).length,
      items: v.map((i, n) => ({ id: i.id, fileName: i.fileName, suggestedFolder: sugg[n], present: i.present })).sort((a, b) => a.fileName.localeCompare(b.fileName)) };
  };
  for (const [k, v] of m) {
    if ((v.length < 2 && by !== 'type') || (by === 'name' && !k)) { rest.push(...v); continue; }
    const label = by === 'folder' ? k.split(/[\\/]/).filter(Boolean).slice(-3).join(' › ') : by === 'name' ? `Names starting “${k}”` : k;
    out.push(build(`${by}:${k}`, label, by === 'folder' ? k : null, v));
  }
  (out as { count: number }[]).sort((a, b) => b.count - a.count);
  if (rest.length) out.push(build('rest', 'Everything else', "Files that don't share a folder or name with any other", rest));
  return out;
}
const kindOf = () => active().kind;
function mockRoute(item: InboxItem, t: FileTarget): Route {
  if (t.kind === 'suggested') {
    const r = item.proposal?.route;
    if (!r) throw new Error('There\'s no suggestion for this file. Choose where it goes.');
    return r;
  }
  if (t.kind === 'newVersion') {
    const i = t.path.lastIndexOf('/');
    return { outcome: 'place', folder: t.path.slice(0, i), fileName: t.path.slice(i + 1), create: [], layout: null, layoutStep: null, rule: 'New version' };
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
  return { roots, items, scanned: items.length, truncated: false, hasDownloads: roots.some((r) => r.kind === 'downloads'), onlineOnly: roots.some((r) => r.kind === 'google-drive') ? 12 : 0 };
}

let stamping = true;
let lastFolderFiling: { name: string; folder: string } | null = null;
let prefs = { launchAtStartup: false, startHidden: true, notifyReview: true, notifyFiled: false, notifyBackup: true, setupDone: !FRESH, checkUpdates: true, readScans: true };
// Preview: ?update shows a newer version waiting.
const UPDATE = typeof location !== 'undefined' && new URLSearchParams(location.search).has('update');
let updateState: { current: string; available: { version: string; notes: string | null; date: string | null } | null; checkedAt: string | null; error: string | null } = { current: '0.6.0', available: UPDATE ? { version: '0.6.1', notes: 'Faster search.\nFixes a rare backup retry.', date: '2026-12-01' } : null, checkedAt: UPDATE ? new Date().toISOString() : null, error: null };
const progressSubs = new Set<(p: { downloaded: number; total: number | null }) => void>();
export function onMockUpdateProgress(cb: (p: { downloaded: number; total: number | null }) => void) { progressSubs.add(cb); return () => progressSubs.delete(cb); }
/* ---- Phase 4 preview state: backup ---- */
type BDest = { kind: 'drive-desktop' | 'drive-api'; location: string; label: string; since: number };
let bdest: BDest | null = null;
let oauth: { clientId: string | null; hasSecret: boolean } = { clientId: null, hasSecret: false };
let newerGone = false;
const allFiles = () => { const out: Entry[] = []; walk(root(), '', out); return out.filter((e) => e.kind !== 'folder'); };
const bReady = () => !!bdest && Date.now() - bdest.since > 1200;
function bStatus() {
  const tracked = allFiles().length;
  if (!bdest) return { destination: null, tracked, verified: 0, written: 0, queued: 0, retrying: 0, paused: 0, failed: 0, lastBackupAt: null, lastError: null };
  const ready = bReady();
  const api = bdest.kind === 'drive-api';
  return {
    destination: { id: 'd1', providerId: 'p1', kind: bdest.kind, location: bdest.location, label: bdest.label, claimedAt: new Date(bdest.since).toISOString() },
    tracked, verified: ready && api ? tracked : 0, written: ready && !api ? tracked : 0, queued: ready ? 0 : tracked, retrying: 0, paused: 0, failed: 0,
    lastBackupAt: ready ? new Date().toISOString() : null, lastError: null,
  };
}
/* ---- Phase 3 preview state: version history and duplicates ---- */
const W72 = 'Chemistry/Unit 07 - The Mole & Chemical Quantities/Worksheets/7.2 Practice Set.docx';
const R7 = 'Chemistry/Unit 07 - The Mole & Chemical Quantities/Unit 7 Reading - The Mole.pdf';
const iso = (daysAgo: number, h = 0) => new Date(now - daysAgo * DAY - h * 3_600_000).toISOString();
const rev = (id: string, daysAgo: number, provenance: string, state: string, size: number, extra: Partial<RevisionInfo> = {}): RevisionInfo => ({
  id, observedAt: iso(daysAgo, 2), docModifiedAt: iso(daysAgo, 3), size, provenance, state, pinned: false, fileName: null, restorable: state === 'archived', thisDevice: true, origin: null, ...extra,
});
const histories: Record<string, RevisionInfo[]> = {
  [W72]: [
    rev('r4', 0, 'ingest', 'current', 1_100_000, { fileName: '7.2 Practice Set (3).docx' }),
    rev('r3', 2, 'in-place', 'archived', 1_080_000),
    rev('r2', 6, 'ingest', 'archived', 1_020_000, { fileName: '7.2 Practice Set (1).docx', pinned: true }),
    rev('r1', 9, 'ingest', 'archived', 990_000),
  ],
  [R7]: [rev('q2', 0, 'ingest', 'current', 2_800_000), rev('q1', 3, 'ingest', 'archived', 2_750_000)],
};

/* ---- Content Factory jobs (preview): two ready, one that fails once, one filed, one waiting ---- */
const mins = (m: number) => new Date(now - m * 60_000).toISOString();
function jline(_job: string, line: string, o: Partial<JobLine>): JobLine {
  return { line, resourceLine: 'r1', intent: 'new', sections: ['7.2'], role: 'student', version: null, differentiation: null, format: 'docx',
    expectedName: '', required: true, status: 'matched', pcVerified: false, shullScienceVerified: false, filedAt: null, error: null, ...o };
}
let jobs: GenerationJob[] = [
  { jobId: '9EER30', folder: 'jobs/9EER30', state: 'ready', course: 'chemistry', unit: 7, docType: 'Practice Set', createdAt: mins(6), finishedAt: mins(5), problems: [], outputs: 4, matched: 4,
    lines: [
      jline('9EER30', 'o1', { version: 'A', expectedName: '7.2 Practice Set A.docx' }), jline('9EER30', 'o2', { version: 'A', role: 'key', expectedName: '7.2 Practice Set A Key.docx' }),
      jline('9EER30', 'o3', { version: 'B', resourceLine: 'r2', expectedName: '7.2 Practice Set B.docx' }), jline('9EER30', 'o4', { version: 'B', resourceLine: 'r2', role: 'key', expectedName: '7.2 Practice Set B Key.docx' }),
    ] },
  { jobId: '4KQ7M2', folder: 'jobs/4KQ7M2', state: 'ready', course: 'physics', unit: 4, docType: 'Quiz', createdAt: mins(22), finishedAt: mins(21), problems: [], outputs: 2, matched: 2,
    lines: [jline('4KQ7M2', 'o1', { sections: ['4.3'], expectedName: '4.3 Quiz.docx' }), jline('4KQ7M2', 'o2', { sections: ['4.3'], role: 'key', expectedName: '4.3 Quiz Key.docx' })] },
  { jobId: 'B71XTD', folder: 'jobs/B71XTD', state: 'filed', course: 'chemistry', unit: 7, docType: 'Practice Set', createdAt: mins(1500), finishedAt: mins(1499), problems: [], outputs: 2, matched: 2,
    lines: [jline('B71XTD', 'o1', { expectedName: '7.2 Practice Set.docx', status: 'filed', pcVerified: true, shullScienceVerified: true, filedAt: mins(1490) }),
            jline('B71XTD', 'o2', { role: 'key', expectedName: '7.2 Practice Set Key.docx', status: 'filed', pcVerified: true, shullScienceVerified: true, filedAt: mins(1490) })] },
  { jobId: 'M1SM4T', folder: 'jobs/M1SM4T', state: 'mismatch', course: 'geology', unit: 2, docType: 'Lab', createdAt: mins(40), finishedAt: mins(39), outputs: 1, matched: 0,
    problems: [{ code: 'name-mismatch', message: "2.4 Lab.docx doesn't have the name the ticket asked for (2.4 Lab - Rock Cycle.docx)." }],
    lines: [jline('M1SM4T', 'o1', { sections: ['2.4'], expectedName: '2.4 Lab - Rock Cycle.docx', status: 'missing' })] },
  { jobId: 'W0N5CC', folder: 'jobs/W0N5CC', state: 'waiting', course: 'geology', unit: 2, docType: 'Activity', createdAt: mins(2), finishedAt: null, problems: [], outputs: 1, matched: 0,
    lines: [jline('W0N5CC', 'o1', { sections: ['2.3'], expectedName: '2.3 Activity.docx', status: 'missing' })] },
];
let flaky = true; // the Physics quiz fails once (Drive for Desktop isn't running), then Try again works
function fileMock(jobId: string): JobFiling {
  const j = jobs.find((x) => x.jobId === jobId);
  if (!j) throw new Error("File Butler hasn't read this job.");
  if (j.jobId === '4KQ7M2' && flaky) {
    flaky = false;
    j.state = 'partly-filed';
    j.lines.forEach((l, i) => {
      if (i === 0) Object.assign(l, { status: 'filed', pcVerified: true, shullScienceVerified: false, filedAt: mins(0), error: { code: 'drive-folder-missing', message: "Google Drive for Desktop isn't running, so SHULL Science couldn't be reached.", retryable: true } });
      else Object.assign(l, { status: 'failed', error: { code: 'drive-folder-missing', message: "Google Drive for Desktop isn't running, so SHULL Science couldn't be reached.", retryable: true } });
    });
  } else {
    j.state = 'filed';
    j.lines.forEach((l) => Object.assign(l, { status: 'filed', pcVerified: true, shullScienceVerified: true, filedAt: mins(0), error: null }));
  }
  const ok = j.state === 'filed';
  return { jobId, state: j.state, outputs: j.lines.map((l) => ({ line: l.line, file: l.expectedName, status: l.status, pcPath: `C:\\Preview\\${l.expectedName}`, pcVerified: l.pcVerified, shullSciencePath: ok ? `G:\\My Drive\\SHULL Science\\${l.expectedName}` : null, shullScienceVerified: l.shullScienceVerified, error: l.error })) } as JobFiling;
}
function badgeMock(path: string): FiledBadge | null {
  if (path !== W72) return null;
  return { jobId: 'B71XTD', filedAt: mins(1490), pcVerified: true, shullScienceVerified: true, shullSciencePath: 'G:\\My Drive\\SHULL Science\\Chemistry\\Unit 07\\7.2 Practice Set.docx', upload: 'in-drive-folder', jobState: 'filed', error: null };
}
const histFor = (path: string): FileHistory | null => {
  const n = (() => { try { return find(path); } catch { return null; } })();
  if (!n || n.dir) return null;
  const revisions = histories[path] ?? [rev(`c-${path}`, 1, 'manual', 'current', n.size)];
  const isW = path === W72;
  return {
    resourceId: 'res-' + path, fileId: 'file-' + path, title: n.name.replace(/\.[^.]+$/, ''),
    variant: /Key\b/.test(n.name) ? 'Answer key' : '',
    formats: [], siblings: isW ? [{ path: path.replace('Practice Set.docx', 'Practice Set Key.docx'), formatRole: 'source', extension: 'docx' }] : [],
    revisions, keep: 5,
  };
};
let dupes: Duplicates = {
  quarantined: [
    { itemId: 'dq1', fileName: '7.2 Practice Set (4).docx', cameFrom: 'C:\\Users\\Preview\\Downloads', copyOf: W72, at: iso(0, 1), size: 1_100_000 },
    { itemId: 'dq2', fileName: '1.3 Lab - Motion Graphs (2).pdf', cameFrom: 'C:\\Users\\Preview\\Downloads', copyOf: 'Physics/Unit 01 - Motion/1.3 Lab - Motion Graphs.pdf', at: iso(1), size: 640_000 },
  ],
  groups: [
    { sha256: 'aa11', size: 2_800_000, paths: ['Chemistry/Unit 07 - The Mole & Chemical Quantities/Unit 7 Reading - The Mole.pdf', 'Physics/Unit 04 - Work & Energy/Unit 4 Reading - Work & Energy.pdf'] },
    { sha256: 'bb22', size: 450_000, paths: ['Chemistry/Unit 06 - Naming/Section 06.4 - Naming Acids/6.4 Notes.docx', 'Chemistry/Unit 06 - Naming/Section 06.4 - Naming Acids (2)/6.4 Notes.docx', 'Chemistry/Unit 06 - Naming/Section 06.4 - Naming Acids (3)/6.4 Notes.docx'] },
    { sha256: 'cc33', size: 1_200_000, paths: ['Imported/Downloads/2.1 Lab - Density.docx', 'Chemistry/Unit 02 - Matter/2.1 Lab - Density.docx'] },
  ],
};

/* ---- PC and Drive check preview state: one of each kind of difference ---- */
const dcItem = (x: Partial<DriveCheckItem> & Pick<DriveCheckItem, 'name' | 'status'>): DriveCheckItem => ({
  pcPath: null, drivePath: null, copyTo: null, pcSize: null, driveSize: null, pcModified: null, driveModified: null, onlineOnly: false, ...x,
});
const U6 = 'Chemistry/Unit 06 - Nomenclature', U6D = 'Chemistry/Unit 6 - Nomenclature';
const U7 = 'Chemistry/Unit 07 - The Mole & Chemical Quantities';
let dcGroups: DriveCheckGroup[] = [
  { course: 'Chemistry', unit: 6, label: 'Unit 06 - Nomenclature', items: [
    dcItem({ name: '6.1 Practice Set.docx', status: 'pc-only', pcPath: `${U6}/6.1 Practice Set.docx`, copyTo: `${U6D}/6.1 Practice Set.docx`, pcSize: 48_000, pcModified: now - 12 * DAY }),
    dcItem({ name: 'Unit 6 Reading - Nomenclature.pdf', status: 'drive-only', drivePath: `${U6D}/Unit 6 Reading - Nomenclature.pdf`, copyTo: `${U6}/Unit 6 Reading - Nomenclature.pdf`, driveSize: 2_400_000, driveModified: now - DAY, onlineOnly: true }),
    dcItem({ name: 'Unit 6 Roadmap - Nomenclature.pdf', status: 'drive-only', drivePath: `${U6D}/Unit 6 Roadmap - Nomenclature.pdf`, copyTo: `${U6}/Unit 6 Roadmap - Nomenclature.pdf`, driveSize: 820_000, driveModified: now - DAY }),
  ] },
  { course: 'Chemistry', unit: 7, label: 'Unit 07 - The Mole & Chemical Quantities', items: [
    dcItem({ name: '7.2 Practice Set.docx', status: 'differs', pcPath: W72, drivePath: W72, pcSize: 1_100_000, driveSize: 1_060_000, pcModified: now, driveModified: now - 6 * DAY }),
    dcItem({ name: '7.3 Quiz A.docx', status: 'elsewhere', pcPath: `${U7}/Quiz/7.3 Quiz A.docx`, drivePath: `${U7}/7.3 Quiz A.docx`, pcSize: 48_000, driveSize: 48_000, pcModified: now - 6 * DAY, driveModified: now - 6 * DAY }),
  ] },
  { course: 'Chemistry', unit: 8, label: 'Unit 08 - Chemical Reactions', items: [
    dcItem({ name: 'S8.3 POGIL - Reaction Types.gdoc', status: 'google', drivePath: 'Chemistry/Unit 08 - Chemical Reactions/S8.3 POGIL - Reaction Types.gdoc', driveSize: 180, driveModified: now - 5 * DAY }),
  ] },
  { course: 'Physics', unit: 4, label: 'Unit 04 - Work & Energy', items: [
    dcItem({ name: 'Unit 4 Reading Key - Work & Energy.pdf', status: 'pc-only', pcPath: 'Physics/Unit 04 - Work & Energy/Unit 4 Reading Key - Work & Energy.pdf', copyTo: 'Physics/Unit 04 - Work & Energy/Unit 4 Reading Key - Work & Energy.pdf', pcSize: 48_000, pcModified: now }),
  ] },
];

const COPY = /( \(\d+\)|^copy of | - copy| copy)$/i;
const score = (p: string): [number, number, number] => {
  const parts = p.split('/');
  return [parts.filter((c) => COPY.test(c.replace(/\.[a-z0-9]{1,5}$/i, '')) || /^copy of /i.test(c)).length, parts.some((c) => /^(imported|downloads|to sort|imported - to sort|inbox)$/i.test(c)) ? 1 : 0, p.length];
};
function mockCleanupPlan() {
  const groups = dupes.groups.map((g) => {
    const sorted = [...g.paths].sort((a, b) => { const x = score(a), y = score(b); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; });
    const [keep, ...remove] = sorted;
    const why = score(keep)[0] === 0 && remove.some((r) => score(r)[0] > 0) ? 'the copies are named like “(2)” or “Copy of”'
      : score(keep)[1] === 0 && remove.some((r) => score(r)[1] > 0) ? "it's in a course folder; the others are in Downloads or Imported" : 'shortest path';
    return { sha256: g.sha256, size: g.size, keep, remove, why };
  });
  const files = groups.reduce((n, g) => n + g.remove.length, 0);
  const bytes = groups.reduce((n, g) => n + g.size * g.remove.length, 0);
  const emptyFolders = [...new Set(groups.flatMap((g) => g.remove.map((r) => r.split('/').slice(0, -1).join('/'))))]
    .filter((f) => /\(\d+\)$/.test(f) || f === 'Imported/Downloads').map((f) => (f === 'Imported/Downloads' ? 'Imported' : f)).sort();
  return { groups, files, bytes, emptyFolders };
}

function glob(p: string, t: string): boolean {
  const re = new RegExp('^' + p.toLowerCase().replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$');
  return re.test(t.toLowerCase());
}
function explain(m: RuleMatch, name: string, wf: string): string | null {
  const l = name.toLowerCase();
  const n = (x: string | null | undefined) => (x ?? '').trim().toLowerCase();
  if (!n(m.extension) && !n(m.nameContains) && !n(m.namePattern)) return 'The rule needs an extension, a name pattern or text the name contains';
  if (n(m.extension)) {
    const exts = n(m.extension).split(/[,;\s]+/).map((e) => e.replace(/^\./, '')).filter(Boolean);
    if (!exts.includes(l.split('.').pop() ?? '')) return `Not a .${exts.join(' / .')} file`;
  }
  if (n(m.nameContains) && !l.includes(n(m.nameContains))) return `The name doesn't contain "${n(m.nameContains)}"`;
  if (n(m.nameExcludes) && l.includes(n(m.nameExcludes))) return `The name contains "${n(m.nameExcludes)}", which this rule skips`;
  if (n(m.namePattern) && !glob(n(m.namePattern), name)) return `The name doesn't fit the pattern "${n(m.namePattern)}"`;
  if (m.watchedFolderId && m.watchedFolderId !== wf) return 'It arrives in a different watched folder';
  return null;
}

let outbox: string | null = 'C:\\Users\\Preview\\Documents\\Shull\\Content Factory Outbox';
/** The library that watches `outbox` (one owner per folder, as in the app). */
let outboxOwner = 'p-teaching';
const CF_OUTBOX = 'C:\\Users\\Preview\\Documents\\Shull\\Content Factory Outbox';
/** `?second-pc` in the URL: a Home and school folder made on the other PC is in My Drive. */
const SECOND_PC = typeof location !== 'undefined' && location.search.includes('second-pc');
const LINK_DIR = 'G:\\My Drive\\Shull Home and School';
const sameish = (a: string, b: string) => a.toLowerCase().replace(/[\\/]+$/, '') === b.toLowerCase().replace(/[\\/]+$/, '');
const inside = (p: string, dir: string) => sameish(p, dir) || p.toLowerCase().startsWith(dir.toLowerCase().replace(/[\\/]+$/, '') + '\\');
/** The preview's setup check (the app's is setup_health.rs::diagnose). */
function setupHealthMock() {
  const ss = shullScience ?? SHULL_SCIENCE_FOUND;
  const libs = profiles.map((p) => ({
    id: p.id, name: p.name, kind: p.kind, root: p.rootPath, active: p.active, link: linked.get(p.id) ?? null,
    outbox: p.kind === 'teaching' && outbox && p.id === outboxOwner ? outbox : null,
    backup: p.active && bdest ? bdest.label : null, backupKnown: p.active,
    isShullScience: inside(p.rootPath, ss) || inside(ss, p.rootPath), inDrive: inside(p.rootPath, 'G:\\My Drive'),
  }));
  const usable = libs.filter((l) => l.kind === 'teaching' && !l.isShullScience);
  const watcher = libs.find((l) => l.outbox && sameish(l.outbox, CF_OUTBOX));
  const cf = watcher ?? usable.find((l) => l.name === 'Teaching') ?? usable[0];
  const issues: { code: string; severity: string; title: string; detail: string; library: string | null; step: string }[] = [];
  const add = (code: string, severity: string, title: string, detail: string, library: string | null, step: string) => issues.push({ code, severity, title, detail, library, step });
  for (const l of libs) {
    if (l.isShullScience) add('library-is-shull-science', 'problem', `The ${l.name} library is the SHULL Science folder`, `${l.root} is your shared SHULL Science folder. Nothing has been moved.`, l.id, 'library');
    else if (l.inDrive) add('library-in-drive', 'advice', `The ${l.name} library is inside Google Drive`, 'A library in Documents with Home and school sync is safer.', l.id, 'library');
  }
  const open = libs.find((l) => l.active);
  if (cf && open && cf.id !== open.id) add('other-library-open', 'advice', `You're looking at the ${open.name} library`, `Content Factory files into the ${cf.name} library.`, cf.id, 'library');
  if (!watcher && cf) add(cf.outbox ? 'outbox-mismatch' : 'outbox-unwatched', 'problem', "File Butler isn't watching Content Factory's outbox", `Content Factory leaves finished documents in ${CF_OUTBOX}.`, cf.id, 'outbox');
  if (cf && !cf.link) add('not-synced', 'advice', `Home and school isn't set up for ${cf.name}`, 'Your other PC connects to the same Drive folder.', cf.id, 'sync');
  if (cf && cf.backupKnown && !cf.backup) add('no-backup', 'advice', `${cf.name} isn't backed up`, 'A backup keeps a separate recovery copy.', cf.id, 'backup');
  return {
    libraries: libs, contentFactory: { outbox: CF_OUTBOX, installed: true, outboxExists: true, indexLibrary: watcher?.root ?? null, watchedBy: watcher?.id ?? null },
    driveRoots: ['G:\\My Drive'], shullScience: ss, shullScienceProblem: null, cfLibrary: cf?.id ?? null, issues,
  };
}
let clonePath = 'C:\\Users\\Preview\\Documents\\Shull\\WorkWork';
let shullScience: string | null = null;
const SHULL_SCIENCE_FOUND = 'G:\\My Drive\\SHULL Science';
function shullScienceInfo() {
  return { path: shullScience, detected: SHULL_SCIENCE_FOUND, problem: null, teaching: active().kind === 'teaching' };
}
function rulePack() {
  return {
    source: 'Hayabusa015/WorkWork', commit: 'bfad000c5e2f4a1b9d8e7f6a5b4c3d2e1f0a9b8c', committedAt: '2026-12-03T00:00:00Z',
    types: ['Slides', 'Guided_Notes', 'Practice_Set', 'Quiz', 'Test', 'Lab', 'Study_Guide', 'Reference', 'Key', 'Rubric', 'Activity', 'Organizer', 'Roadmap', 'Reading'],
    courses: [
      { slug: 'chemistry', name: 'Chemistry', letter: 'C', units: 12, sections: 66, unmappedCodes: ['1.1', '1.2'] },
      { slug: 'geology', name: 'Geology', letter: 'G', units: 10, sections: 54, unmappedCodes: [] },
      { slug: 'physics', name: 'Physics', letter: 'P', units: 11, sections: 47, unmappedCodes: [] },
    ],
    origin: { live: true, clonePath, localChanges: false, fallbackReason: null, namingDrift: null },
  };
}

export async function mockCall(cmd: string, a: Record<string, any> = {}): Promise<unknown> {
  await new Promise((r) => setTimeout(r, 30));
  switch (cmd) {
    case 'app_info':
      return { version: '0.1.0-preview', deviceId: 'PREVIEW', dataDir: '(preview: in memory)', rulePack: rulePack() };
    case 'rules_reload': return rulePack();
    case 'outbox_check':
      if (new URLSearchParams(location.search).has('wrongLibrary')) throw new Error('This outbox points to a different library.');
      return '2026-12-01T12:00:00Z';
    case 'setup_health': return setupHealthMock();
    case 'sync_find_folders': return SECOND_PC ? [{ path: 'G:\\My Drive\\Butler Link Teaching', teaching: true }] : [];
    case 'sync_suggest_folder': return `${LINK_DIR}\\${active().name}`;
    case 'sync_make_folder':
      if (/shull science/i.test(a.path)) throw new Error("Home and school can't use a folder inside SHULL Science. Choose a new empty folder elsewhere in My Drive.");
      if ([...linked.values()].some((l) => sameish(l, a.path))) throw new Error(`${a.path} isn't empty. Home and school on your first PC needs a new empty folder.`);
      return a.path;
    case 'outbox_get': return { path: MATT && outboxOwner !== active().id ? null : outbox, defaultPath: 'C:\\Users\\Preview\\Documents\\Shull\\Content Factory Outbox', teaching: active().kind === 'teaching' };
    case 'outbox_set': outbox = a.path ?? null; outboxOwner = active().id; return { path: outbox, defaultPath: 'C:\\Users\\Preview\\Documents\\Shull\\Content Factory Outbox', teaching: true };
    case 'jobs_list': return JSON.parse(JSON.stringify(jobs));
    case 'filed_badge': return badgeMock(a.path);
    case 'jobs_file': {
      await new Promise(r => setTimeout(r, 220));
      const result = fileMock(a.jobId);
      const pc = result.outputs.filter(o => o.pcVerified).length;
      const drive = result.outputs.filter(o => o.shullScienceVerified).length;
      a.report([result.outputs.length, pc, 0]);
      await new Promise(r => setTimeout(r, 360));
      a.report([result.outputs.length, pc, drive]);
      return result;
    }
    case 'shull_science_get': return shullScienceInfo();
    case 'shull_science_set': {
      if (a.path && !/shull science/i.test(a.path)) throw new Error(`${a.path} doesn't look like SHULL Science: it has no _Brand, Chemistry, Geology, Physics folder.`);
      shullScience = a.path ?? null;
      return shullScienceInfo();
    }
    case 'rules_set_clone': {
      if (a.path && !/workwork/i.test(a.path)) throw new Error(`${a.path} isn't a WorkWork clone: app/curriculum.mjs, templates/shull_name.cjs missing.`);
      clonePath = a.path ?? 'C:\\Users\\Preview\\Documents\\Shull\\WorkWork';
      return rulePack();
    }
    case 'list_profiles': return profiles;
    case 'switch_profile': profiles = profiles.map((p) => ({ ...p, active: p.id === a.id })); return profiles;
    case 'remove_profile': {
      const p = profiles.find((x) => x.id === a.id);
      if (!p) throw new Error("That library isn't on the list any more.");
      if (p.active) throw new Error('This is the open library. Switch to another library first, then remove it.');
      profiles = profiles.filter((x) => x.id !== a.id);
      return profiles;
    }
    case 'create_profile': {
      if (profiles.some((p) => p.name.toLowerCase() === String(a.name).toLowerCase())) throw new Error(`a profile named "${a.name}" already exists`);
      const p: ProfileSummary = { id: `p-${Date.now()}`, name: a.name, kind: a.kind, rootPath: a.root, active: !profiles.some((x) => x.active) };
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
    case 'diagnostics_save': return 'C:\\Users\\Teacher\\Desktop\\File Butler diagnostics 2026-11-27 10-00.txt';
    case 'diagnostics_reveal': return null;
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
        if (parentPath === a.dest) return { source: src, dest: null, error: 'already in that folder', renamed: false, alreadyThere: false };
        if ((a.dest + '/').startsWith(src + '/')) return { source: src, dest: null, error: "a folder can't be moved into itself", renamed: false, alreadyThere: false };
        const parent = find(parentPath); const n = find(src);
        parent.children = parent.children!.filter((c) => c !== n);
        let name = n.name, k = 2, renamed = false;
        while (dest.children!.some((c) => c.name === name)) { const i = n.name.lastIndexOf('.'); name = n.dir || i < 1 ? `${n.name} (${k})` : `${n.name.slice(0, i)} (${k})${n.name.slice(i)}`; k++; renamed = true; }
        n.name = name; dest.children!.push(n);
        log('library.moved', `Moved ${src} → ${join(a.dest, name)}`);
        return { source: src, dest: join(a.dest, name), error: null, renamed, alreadyThere: false };
      });
    }
    case 'library_import': return (a.paths as string[]).map((p) => ({ source: p, dest: null, error: 'importing needs the desktop app', renamed: false, alreadyThere: false }));
    case 'sync_status': return mockSync();
    case 'sync_now': return;
    case 'sync_follow': {
      const moves = a.moves as typeof syncMoves;
      const undoing = moves.some((m) => !syncMoves.some((x) => x.fileId === m.fileId));
      syncMoves = undoing ? [...syncMoves, ...moves.map((m) => ({ ...m, from: m.to, to: m.from }))] : syncMoves.filter((x) => !moves.some((m) => m.fileId === x.fileId));
      log('sync.moved', `Moved ${moves.length} documents to match the other PC`);
      return { moved: moves.length, failed: [], undo: undoing ? [] : moves.map((m) => ({ ...m, from: m.to, to: m.from, seq: m.seq - 1, both: false })) };
    }
    case 'sync_keep': {
      const moves = a.moves as typeof syncMoves;
      syncMoves = syncMoves.filter((x) => !moves.some((m) => m.fileId === x.fileId));
      return moves.length;
    }
    case 'sync_connect':
      if (a.id !== active().id) throw new Error('Library changed');
      if (a.path) linked.set(a.id, a.path); else linked.delete(a.id);
      return mockSync();
    case 'library_links': return profiles.filter(p => !p.active).map(p => [p.id, trees[p.kind].children?.filter(c=>c.dir).map(c=>c.name) ?? []]);
    case 'library_find': return profiles.filter(p => !p.active).map(p => {
      const all: Entry[] = []; walk(trees[p.kind], '', all);
      const hits = all.filter(e => e.name.toLowerCase().includes(a.query.toLowerCase()));
      return [p.name, p.id, hits.map(e => ({ name:e.name, path:e.path, isFolder:e.kind==='folder', inText:false, snippet:null }))];
    });
    case 'search_unread': return new URLSearchParams(location.search).has('reading') ? 214 : 0;
    case 'library_search': {
      const all: Entry[] = []; walk(root(), '', all);
      const words = String(a.query).toLowerCase().split(/\s+/).filter(Boolean);
      const hits = all.filter((e) => words.every((w) => e.name.toLowerCase().includes(w))).slice(0, 40).map((e) => ({ path: e.path, name: e.name, isFolder: e.kind === 'folder', snippet: null as string | null, inText: false }));
      // Preview "document text" for a few files, so the palette's content results can be seen.
      const text: Record<string, string> = {
        'Chemistry/Unit 07 - The Mole & Chemical Quantities/Presentations + Guided Notes/7.1 Slides.pptx': "Avogadro's number: 6.022 × 10²³ particles in one mole of any substance",
        'Chemistry/Unit 07 - The Mole & Chemical Quantities/Worksheets/7.2 Practice Set.docx': 'Convert grams to moles using the molar mass from the periodic table',
      };
      for (const [path, body] of Object.entries(text)) {
        const l = body.toLowerCase();
        if (!words.every((w) => l.includes(w)) || active().kind !== 'teaching') continue;
        const snippet = body.replace(new RegExp(`(${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi'), '«$1»');
        const h = hits.find((x) => x.path === path);
        if (h) h.snippet = snippet; else hits.push({ path, name: path.split('/').pop()!, isFolder: false, snippet, inText: true });
      }
      return hits;
    }
    case 'rename_plan': {
      const rows = (a.paths as string[]).filter((p) => { try { return !find(p).dir; } catch { return false; } }).map((p) => {
        const from = p.split('/').pop()!;
        let to = from; let reason: string | null = null;
        if (a.mode.kind === 'workwork') {
          const m = from.match(/^(.*?)(?: \(\d+\)| - Copy)+(\.[^.]+)$/);
          if (m) to = m[1] + m[2]; else if (/^(\d+\.\d+|Unit \d+) [A-Z]/.test(from)) to = from; else reason = "File Butler can't tell what this is from its name";
        } else {
          const i = from.lastIndexOf('.'); const stem = i > 0 ? from.slice(0, i) : from; const ext = i > 0 ? from.slice(i) : '';
          to = (a.mode.find ? stem.split(a.mode.matchCase ? a.mode.find : new RegExp(a.mode.find.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i')).join(a.mode.replace) : stem).trim() + ext;
        }
        const dir = p.split('/').slice(0, -1).join('/');
        const taken = to.toLowerCase() !== from.toLowerCase() && list(dir).some((e) => e.name.toLowerCase() === to.toLowerCase());
        const status = to === from ? (reason ? 'unknown' : 'same') : /[:\/*?"<>|]/.test(to) ? 'invalid' : taken ? 'conflict' : 'rename';
        return { path: p, from, to, status, reason: taken ? `${to} is already taken in this folder` : reason };
      });
      return rows;
    }
    // No renumbering in the preview library unless a test asks for one (?renumber in the URL).
    case 'renumber_check': {
      if (renumberUndoPending) return {
        fromCommit: '', toCommit: '7f78ed3', moves: [], sections: [],
        rows: renumberUndo.map((i) => ({ ...i, from: i.path.split('/').pop()!, kind: 'folder', status: 'rename', reason: null })),
      };
      if (typeof location === 'undefined' || !location.search.includes('renumber') || renumberDone) return null;
      // ?renumber-move: Physics Friction moved from Unit 3 to Unit 4 on the Curriculum board.
      if (location.search.includes('renumber-move')) return {
        fromCommit: 'be482f8', toCommit: '7f78ed3', moves: [],
        sections: [{ course: 'physics', courseName: 'Physics', from: '3.5', to: '4.2', title: 'Friction' }],
        rows: [
          { path: 'Physics/Unit 03 - Forces and Motion/Section 03.5 - Friction/P3.5 Practice Set - Friction.docx', from: 'P3.5 Practice Set - Friction.docx', to: 'P4.2 Practice Set - Friction.docx', kind: 'file', status: 'rename', reason: null },
          { path: 'Physics/Unit 03 - Forces and Motion/Section 03.5 - Friction', from: 'Section 03.5 - Friction', to: 'Section 04.2 - Friction', kind: 'folder', status: 'move', reason: null, dest: 'Physics/Unit 04 - Work, Energy & Power' },
        ],
      };
      return {
        fromCommit: 'be482f8', toCommit: '7f78ed3',
        moves: [
          { course: 'chemistry', courseName: 'Chemistry', from: 7, to: 8, title: 'The Mole & Chemical Quantities', sections: { '7.1': '8.1' } },
          { course: 'chemistry', courseName: 'Chemistry', from: 8, to: 7, title: 'Chemical Reactions', sections: { '8.1': '7.1' } },
        ],
        sections: [],
        rows: [
          { path: 'Chemistry/Unit 07 - The Mole & Chemical Quantities/C Unit 7 Reading - The Mole.pdf', from: 'C Unit 7 Reading - The Mole.pdf', to: 'C Unit 8 Reading - The Mole.pdf', kind: 'file', status: 'rename', reason: null },
          { path: 'Chemistry/Unit 07 - The Mole & Chemical Quantities', from: 'Unit 07 - The Mole & Chemical Quantities', to: 'Unit 08 - The Mole & Chemical Quantities', kind: 'folder', status: 'rename', reason: null },
          { path: 'Chemistry/Unit 08 - Chemical Reactions', from: 'Unit 08 - Chemical Reactions', to: 'Unit 07 - Chemical Reactions', kind: 'folder', status: 'rename', reason: null },
        ],
      };
    }
    case 'renumber_apply': {
      const items = a.items as { path: string; to: string; dest?: string }[];
      if (!a.finish || renumberUndoPending) {
        if (!a.finish && location.search.includes('undo-failure') && !renumberUndoFailed) {
          renumberUndoFailed = true;
          renumberUndoPending = true;
          renumberUndo = items.slice(-1);
          return { renamed: items.length - 1, failed: ['A file is open in Word.'], undo: renumberUndo };
        }
        renumberDone = false;
        renumberUndoPending = false;
        renumberUndo = [];
        return { renamed: items.length, failed: [], undo: [] };
      }
      renumberDone = true;
      renumberUndo = items.map((i) => ({ path: [...(i.dest ? i.dest.split('/') : i.path.split('/').slice(0, -1)), i.to].join('/'), to: i.path.split('/').pop()!, ...(i.dest ? { dest: i.path.split('/').slice(0, -1).join('/') } : {}) }));
      log('library.renumbered', `Renumbered ${items.length} files and folders to follow WorkWork`);
      return { renamed: items.length, failed: [], undo: renumberUndo };
    }
    case 'renumber_dismiss': { renumberDone = true; return null; }
    case 'rename_apply': {
      const undo: { path: string; to: string }[] = [];
      for (const it of a.items as { path: string; to: string }[]) {
        const dir = it.path.split('/').slice(0, -1).join('/');
        const n = find(it.path); const from = n.name; n.name = it.to;
        undo.push({ path: dir ? `${dir}/${it.to}` : it.to, to: from });
      }
      log('library.renamed', `Renamed ${undo.length} files`);
      return { renamed: undo.length, failed: [], undo };
    }
    case 'thumbnail': return null;
    case 'office_preview': return { kind: 'none' };
    case 'update_status': return updateState;
    case 'update_check':
      updateState = { ...updateState, checkedAt: new Date().toISOString(), available: UPDATE ? { version: '0.6.1', notes: 'Faster search.\nFixes a rare backup retry.', date: '2026-12-01' } : null };
      return updateState;
    case 'update_install':
      for (let i = 1; i <= 4; i++) { await new Promise((r) => setTimeout(r, 60)); progressSubs.forEach((cb) => cb({ downloaded: i * 1600000, total: 6400000 })); }
      return null;
    case 'prefs_get': return prefs;
    case 'prefs_set': prefs = { ...a.value }; return prefs;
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
        return { ...base, kind: 'unit', unit: u, sections: codes.map((c, i) => ({ code: c, title: course === 'chemistry' && u === 7
          ? ['Mathematical Tools', 'The Mole & Molar Mass', 'Mole Conversions', 'Percent Composition & Empirical Formulas', 'Molecular Formulas'][i]
          : `Section ${c}`, files: files.filter((e) => e.name.startsWith(c + ' ')).length })), unitLevelFiles: files.filter((e) => e.name.startsWith(`Unit ${u} `)).length };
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
      if (a.target.kind === 'folder' && !a.target.rememberExtension) lastFolderFiling = { name: it.fileName, folder: a.target.folder };
      if (a.target.kind === 'folder' && a.target.rememberExtension) {
        const ext = it.fileName.split('.').pop()!.toLowerCase();
        rules[kindOf()] = [...rules[kindOf()], { id: `r-${Date.now()}`, name: `.${ext} files → ${a.target.folder}`, enabled: true, matcher: { extension: ext, nameContains: null, namePattern: null, nameExcludes: null, watchedFolderId: it.watchedFolderId }, folder: a.target.folder, mode: 'file', priority: (rules[kindOf()].length + 1) * 10, version: 1 }];
      }
      if (a.target.kind === 'newVersion') {
        const m = `You saved ${it.fileName} as a new version of ${a.target.path}; the previous version is kept`;
        log('revision.new', m); emit('revised', m);
        return { outcome: 'revised', item_id: it.id, dest: a.target.path, older: false };
      }
      const msg = `Filed ${it.fileName}${r.fileName !== it.fileName ? ` as ${r.fileName}` : ''} → ${r.folder}`;
      log('ingest.filed', msg); emit('filed', msg);
      return { outcome: 'filed', item_id: it.id, dest: `${r.folder}/${r.fileName}` };
    }
    case 'inbox_groups': return mockGroups(a.by);
    case 'inbox_file_many':
    case 'inbox_ignore_many': {
      const ids = a.ids as string[]; let filed = 0, skipped = 0;
      for (let n = 0; n < ids.length; n++) {
        const it = inbox[kindOf()].find((i) => i.id === ids[n]);
        if (it && cmd === 'inbox_file_many' && a.target.kind === 'suggested' && it.proposal?.route?.outcome !== 'place') { skipped++; continue; }
        if (it) { inbox[kindOf()] = inbox[kindOf()].filter((i) => i.id !== it.id); filed++; }
        if (n % 5 === 0) { await new Promise((r) => setTimeout(r, 20)); manySubs.forEach((cb) => cb({ done: n + 1, total: ids.length })); }
      }
      log(cmd === 'inbox_file_many' ? 'ingest.filed_many' : 'ingest.ignored', cmd === 'inbox_file_many' ? `Filed ${filed} waiting files in one go` : `Left ${filed} files where they are`);
      return { filed, skipped, failed: [] };
    }
    case 'inbox_ignore': inbox[kindOf()] = inbox[kindOf()].filter((i) => i.id !== a.id); log('ingest.ignored', 'Left a file in its download folder (ignored)'); return null;
    case 'rules_list': return rules[kindOf()];
    case 'rule_set_enabled': rules[kindOf()] = rules[kindOf()].map((r) => (r.id === a.id ? { ...r, enabled: a.enabled } : r)); return null;
    case 'rule_remove': rules[kindOf()] = rules[kindOf()].filter((r) => r.id !== a.id); return null;
    case 'rule_save': {
      const m = a.matcher as RuleMatch;
      if (!String(a.name).trim()) throw new Error('Give the rule a name');
      if (!(m.extension?.trim() || m.nameContains?.trim() || m.namePattern?.trim())) throw new Error("A rule needs an extension, a name pattern or text the name contains, so it can't catch everything");
      if (!a.folder) throw new Error('Choose a folder in your library for this rule');
      const list = rules[kindOf()];
      const old = list.find((r) => r.id === a.id);
      const r: UserRule = { id: old?.id ?? `r-${Date.now()}`, name: String(a.name).trim(), enabled: !!a.enabled, matcher: m, folder: a.folder, mode: a.mode, priority: old?.priority ?? (list.length + 1) * 10, version: (old?.version ?? 0) + 1 };
      rules[kindOf()] = old ? list.map((x) => (x.id === r.id ? r : x)) : [...list, r];
      return r;
    }
    case 'rule_reorder': {
      const list = [...rules[kindOf()]];
      const i = list.findIndex((r) => r.id === a.id);
      const j = a.up ? i - 1 : i + 1;
      if (i >= 0 && j >= 0 && j < list.length) [list[i], list[j]] = [list[j], list[i]];
      rules[kindOf()] = list.map((r, n) => ({ ...r, priority: (n + 1) * 10 }));
      return null;
    }
    case 'rule_suggestion': {
      if (!lastFolderFiling) return null;
      const ext = lastFolderFiling.name.split('.').pop()!.toLowerCase();
      const s = { name: `.${ext} files → ${lastFolderFiling.folder.split('/').pop()}`, matcher: { extension: ext, nameContains: null, namePattern: null, nameExcludes: null, watchedFolderId: null }, folder: lastFolderFiling.folder, count: 2, examples: [`earlier.${ext}`, lastFolderFiling.name] };
      lastFolderFiling = null;
      return s;
    }
    case 'rule_samples': return [
      ...inbox[kindOf()].map((i) => ({ name: i.fileName, watchedFolderId: i.watchedFolderId, source: 'inbox' })),
      { name: 'Costco receipt.pdf', watchedFolderId: 'w-dl', source: 'recent' },
      { name: 'scan0002.pdf', watchedFolderId: 'w-dl', source: 'recent' },
      { name: 'IMG_2041.jpg', watchedFolderId: 'w-dl', source: 'recent' },
    ];
    case 'rule_test': {
      const list = rules[kindOf()];
      const idx = a.editing ? list.findIndex((r) => r.id === a.editing) : list.length;
      const ahead = list.slice(0, idx < 0 ? list.length : idx).filter((r) => r.enabled);
      return (a.samples as { name: string; watchedFolderId: string | null; source: string }[]).map((smp) => {
        const why = explain(a.matcher, smp.name, smp.watchedFolderId ?? '');
        const sh = why ? null : ahead.find((r) => !explain(r.matcher, smp.name, smp.watchedFolderId ?? ''))?.name ?? null;
        return { name: smp.name, source: smp.source, matches: !why, whyNot: why, shadowedBy: sh };
      });
    }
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
    case 'backup_view': return { status: bStatus(), driveRoots: ['G:\\My Drive'], folderName: `Shull File Butler/${active().name}`, googleAvailable: !!oauth.clientId || true, signedIn: bdest?.kind === 'drive-api' };
    case 'backup_use_folder': {
      if (/shull science/i.test(a.root)) throw new Error('Backups never go into "SHULL Science": that\'s WorkWork\'s library.');
      const loc = `${String(a.root).replace(/[\\/]$/, '')}\\Shull File Butler\\${active().name}`;
      bdest = { kind: 'drive-desktop', location: loc, label: loc, since: Date.now() };
      log('backup.destination', `Backup destination set: ${loc}`);
      return bStatus();
    }
    case 'backup_google_connect': {
      await new Promise((r) => setTimeout(r, 400));
      const label = `Google Drive › Shull File Butler › ${active().name}`;
      bdest = { kind: 'drive-api', location: 'folder-1', label, since: Date.now() };
      log('backup.destination', `Backup destination set: ${label}`);
      return bStatus();
    }
    case 'backup_off': bdest = null; log('backup.destination', 'Backup turned off (nothing in the backup was deleted)'); return null;
    case 'backup_now': return null;
    case 'backup_file_states': {
      const out: Record<string, string> = {};
      if (!bdest) return out;
      for (const e of list(a.folder)) if (e.kind !== 'folder') out[e.path] = bReady() ? (bdest.kind === 'drive-api' ? 'verified' : 'written') : 'queued';
      return out;
    }
    case 'backup_verify': { const n = allFiles().length; return bdest?.kind === 'drive-api' ? { verified: n } : { written: n }; }
    case 'backup_newer': return bdest && !newerGone ? [{ path: W72, fileId: 'file-' + W72, revisionId: 'r9', deviceId: 'HOME-PC', thisDevice: false, observedAt: iso(0, 1), diverged: false }] : [];
    case 'backup_refresh': newerGone = true; log('backup.refreshed', `Refreshed ${W72} with the newer version from the backup`); return 'r9';
    case 'backup_restore_file': return null;
    case 'backup_recover': return { resources: 14, files: 16, revisions: 21, missingLocally: 0 };
    case 'oauth_client_get': return { clientId: oauth.clientId, hasSecret: oauth.hasSecret, builtIn: false };
    case 'oauth_client_set': {
      if (a.clientId && !String(a.clientId).endsWith('.apps.googleusercontent.com')) throw new Error("That doesn't look like a Google OAuth client ID (it ends in .apps.googleusercontent.com).");
      oauth = { clientId: a.clientId || null, hasSecret: !!a.clientSecret };
      return null;
    }
    case 'file_history': return histFor(a.path);
    case 'revision_pin': {
      for (const list of Object.values(histories)) for (const r of list) if (r.id === a.revisionId) r.pinned = a.pinned;
      return null;
    }
    case 'revision_restore': {
      for (const [path, list] of Object.entries(histories)) {
        const r = list.find((x) => x.id === a.revisionId);
        if (!r) continue;
        if (r.state === 'current') throw new Error('That version is already the current one');
        list.forEach((x) => { if (x.state === 'current') { x.state = 'archived'; x.restorable = true; } });
        const id = `r-${Date.now()}`;
        list.unshift({ ...r, id, state: 'current', provenance: 'restore', observedAt: new Date().toISOString(), restorable: false, pinned: false });
        const n = find(path); n.size = r.size; n.modified = Date.now();
        log('revision.restored', `Restored an earlier version of ${path}`);
        return id;
      }
      throw new Error("That version doesn't exist");
    }
    case 'revision_counts': {
      const out: Record<string, number> = {};
      for (const e of list(a.folder)) if (e.kind !== 'folder') out[e.path] = (histories[e.path] ?? [1]).filter((r: any) => r === 1 || r.state !== 'pruned').length;
      return out;
    }
    case 'recent_revisions': {
      const out: RecentRevision[] = [];
      for (const [path, list] of Object.entries(histories)) for (const r of list) if (r.provenance !== 'manual' && list.indexOf(r) < list.length - 1)
        out.push({ path, title: path.split('/').pop()!.replace(/\.[^.]+$/, ''), revisionId: r.id, observedAt: r.observedAt, provenance: r.provenance, versions: list.length });
      return out.sort((x, y) => y.observedAt.localeCompare(x.observedAt));
    }
    case 'library_sweep': return { adopted: 0, inPlace: 0, moved: 0, missing: 0 };
    case 'stamping_get': return stamping;
    case 'stamping_set': stamping = !!a.on; return null;
    case 'drive_check': {
      if (active().kind !== 'teaching') throw new Error("The PC and Drive check compares a teaching library with SHULL Science, so it's only in a teaching profile.");
      return { shullScience: shullScience ?? SHULL_SCIENCE_FOUND, problem: null, checkedAt: new Date().toISOString(), pcFiles: 16, driveFiles: 15, same: 11, groups: dcGroups, truncated: false };
    }
    case 'drive_check_copy': {
      return (a.requests as DriveCopyRequest[]).map((q): DriveCopyOutcome => {
        const it = dcGroups.flatMap((g) => g.items).find((i) => i.copyTo === q.to && (q.direction === 'to-drive' ? i.pcPath : i.drivePath) === q.from);
        if (!it) return { from: q.from, to: q.to, ok: false, message: `${q.to} is already there, so nothing was copied.` };
        dcGroups = dcGroups.map((g) => ({ ...g, items: g.items.filter((i) => i !== it) })).filter((g) => g.items.length);
        log(q.direction === 'to-drive' ? 'drive.write' : 'drive.copy-in', q.direction === 'to-drive' ? `Copying ${q.from} from this PC into SHULL Science/${q.to} (PC and Drive check)` : `Copying SHULL Science/${q.from} onto this PC at ${q.to} (PC and Drive check)`);
        return { from: q.from, to: q.to, ok: true, message: q.direction === 'to-drive' ? `Copied to SHULL Science/${q.to}` : `Copied to ${q.to} on this PC` };
      });
    }
    case 'drive_check_reveal': return null;
    case 'duplicates_list': return dupes;
    case 'duplicate_put_back': {
      const q = dupes.quarantined.find((x) => x.itemId === a.itemId);
      if (!q) throw new Error('That copy is no longer in quarantine');
      dupes = { ...dupes, quarantined: dupes.quarantined.filter((x) => x !== q) };
      log('duplicate.restored', `Put a quarantined copy back: ${q.fileName}`);
      return `${q.cameFrom}\\${q.fileName}`;
    }
    case 'duplicates_recycle': {
      const ids = new Set(a.itemIds as string[]);
      const n = dupes.quarantined.filter((x) => ids.has(x.itemId)).length;
      dupes = { ...dupes, quarantined: dupes.quarantined.filter((x) => !ids.has(x.itemId)) };
      return n;
    }
    case 'duplicates_keep_one': {
      const g = dupes.groups.find((x) => x.sha256 === a.sha256);
      if (!g || !g.paths.includes(a.keep)) throw new Error("The file to keep isn't one of these copies");
      dupes = { ...dupes, groups: dupes.groups.filter((x) => x !== g) };
      return g.paths.length - 1;
    }
    case 'duplicates_cleanup_plan': return mockCleanupPlan();
    case 'duplicates_cleanup': {
      const choices = a.choices as { sha256: string; keep: string }[];
      const plan = mockCleanupPlan();
      let removed = 0, bytes = 0;
      for (let n = 0; n < choices.length; n++) {
        const g = dupes.groups.find((x) => x.sha256 === choices[n].sha256);
        if (g && g.paths.includes(choices[n].keep)) { removed += g.paths.length - 1; bytes += g.size * (g.paths.length - 1); dupes = { ...dupes, groups: dupes.groups.filter((x) => x !== g) }; }
        await new Promise((r) => setTimeout(r, 120));
        manySubs.forEach((cb) => cb({ done: n + 1, total: choices.length }));
      }
      log('duplicate.cleanup', `Cleaned up duplicates: ${removed} identical copies and ${plan.emptyFolders.length} empty folders moved to the Recycle Bin`);
      return { removed, bytes, folders: plan.emptyFolders.length, keptBack: [] };
    }
    default: throw new Error(`preview backend: unknown command ${cmd}`);
  }
}
