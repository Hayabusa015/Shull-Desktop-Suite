/* The one door to the Rust core. Inside Tauri every call is a typed `invoke`. Outside Tauri (a plain
 * browser, used for UI development and the Playwright tests) calls go to an in-memory preview backend
 * and the UI shows a "Preview data" banner, so preview content can never be mistaken for real files. */
import type {
  RulePackInfo, OutboxInfo, GenerationJob, JobFiling, FiledBadge, ShullScienceInfo,
  ActivityEvent, AppInfo, Catalog, DashboardStats, EngineEvent, Entry, FileTarget, InboxItem, IntakeStatus, IntegrityReport, Outcome,
  ProfileKind, ProfileSummary, Properties, Route, Thresholds, UserRule, WatchedFolder, OpResult, SearchHit, FolderSummary, NameInfo,
  ImportSource, ImportPlan, ImportReport, ImportProgress, ScanRoot, ExecuteRequest,
  FileHistory, RecentRevision, SweepStats, Duplicates,
  BackupView, BackupStatus, NewerInBackup, RebuildStats, OAuthInfo, RuleMatch, Sample, SampleResult,
  RenameMode, RenameRow, RenameItem, RenameResult, RenumberPlan, RenumberItem, RenumberResult, Preview, Preferences, RuleSuggestion,
  UpdateStatus, AvailableUpdate, UpdateProgress, GroupBy, InboxGroup, ManyTarget, ManyResult, ManyProgress,
  CleanupPlan, CleanupResult, KeepChoice,
  DriveCheck, DriveCopyRequest, DriveCopyOutcome, SetupHealth, LinkFolder,
} from '@shull/shared-types';

export const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

export type FilingCounts = [total: number, pc: number, drive: number];
type Call = <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;

let backend: Call | null = null;
async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (!backend) {
    if (isTauri) {
      const { invoke } = await import('@tauri-apps/api/core');
      backend = invoke as Call;
    } else {
      const { mockCall } = await import('./dev/mockBackend');
      backend = mockCall as Call;
    }
  }
  return backend<T>(cmd, args);
}

/** A document in another place on the other linked PC (ingest::sync::Move). `both`: both PCs moved it. */
export type SyncMove = { fileId: string; from: string; to: string; seq: number; both: boolean };
export type FollowResult = { moved: number; failed: string[]; undo: SyncMove[] };
export type SyncInfo = { folder: string | null; report: { checked: string; sent: number; received: number; issues: string[]; moves?: SyncMove[] } | null };
export type LibraryMatches = [string, string, SearchHit[]];
export const api = {
  libraryLinks: () => call<[string, string[]][]>('library_links'),
  libraryFind: (query: string) => call<LibraryMatches[]>('library_find', { query }),
  syncStatus: () => call<SyncInfo>('sync_status'),
  syncNow: (id: string) => call<void>('sync_now', { id }),
  syncFollow: (id: string, moves: SyncMove[]) => call<FollowResult>('sync_follow', { id, moves }),
  syncKeep: (id: string, moves: SyncMove[]) => call<number>('sync_keep', { id, moves }),
  syncConnect: (id: string, path: string | null, create: boolean) => call<SyncInfo>('sync_connect', { id, path, create }),
  // Set up sync: one check across both apps and every library, and the Home and school folder helpers.
  setupHealth: () => call<SetupHealth>('setup_health'),
  syncFindFolders: () => call<LinkFolder[]>('sync_find_folders'),
  syncSuggestFolder: () => call<string | null>('sync_suggest_folder'),
  syncMakeFolder: (path: string) => call<string>('sync_make_folder', { path }),
  appInfo: () => call<AppInfo>('app_info'),
  rulesSetClone: (path: string | null) => call<RulePackInfo>('rules_set_clone', { path }),
  rulesReload: () => call<RulePackInfo>('rules_reload'),
  outboxCheck: () => call<string>('outbox_check'),
  outboxGet: () => call<OutboxInfo>('outbox_get'),
  outboxSet: (path: string | null) => call<OutboxInfo>('outbox_set', { path }),
  jobsList: () => call<GenerationJob[]>('jobs_list'),
  filedBadge: (path: string) => call<FiledBadge | null>('filed_badge', { path }),
  jobsFile: async (jobId: string, report: (counts: FilingCounts) => void = () => {}) => {
    if (!isTauri) return call<JobFiling>('jobs_file', { jobId, report });
    const { Channel } = await import('@tauri-apps/api/core');
    const onProgress = new Channel<FilingCounts>();
    onProgress.onmessage = report;
    return call<JobFiling>('jobs_file', { jobId, onProgress });
  },
  shullScienceGet: () => call<ShullScienceInfo>('shull_science_get'),
  shullScienceSet: (path: string | null) => call<ShullScienceInfo>('shull_science_set', { path }),
  searchRebuild: () => call<null>('search_rebuild'),
  updateStatus: () => call<UpdateStatus>('update_status'),
  updateCheck: () => call<UpdateStatus>('update_check'),
  updateInstall: () => call<null>('update_install'),
  diagnosticsSave: () => call<string>('diagnostics_save'),
  diagnosticsReveal: (path: string) => call<null>('diagnostics_reveal', { path }),
  listProfiles: () => call<ProfileSummary[]>('list_profiles'),
  createProfile: (name: string, kind: ProfileKind, root: string) => call<ProfileSummary>('create_profile', { name, kind, root }),
  switchProfile: (id: string) => call<ProfileSummary[]>('switch_profile', { id }),
  removeProfile: (id: string) => call<ProfileSummary[]>('remove_profile', { id }),
  defaultLibraryRoot: (kind: ProfileKind) => call<string>('default_library_root', { kind }),
  list: (path: string) => call<Entry[]>('library_list', { path }),
  tree: (path: string) => call<Entry[]>('library_tree', { path }),
  properties: (path: string, withHash = false) => call<Properties>('library_properties', { path, withHash }),
  createFolder: (parent: string, name: string) => call<Entry>('library_create_folder', { parent, name }),
  rename: (path: string, newName: string) => call<Entry>('library_rename', { path, newName }),
  recycle: (paths: string[]) => call<number>('library_recycle', { paths }),
  open: (path: string) => call<void>('open_entry', { path }),
  reveal: (path: string) => call<void>('reveal_entry', { path }),
  absolutePath: (path: string) => call<string>('absolute_path', { path }),
  integrity: () => call<IntegrityReport>('integrity_check'),
  dashboard: () => call<DashboardStats>('dashboard_stats'),
  activity: (limit = 100) => call<ActivityEvent[]>('recent_activity', { limit }),
  // Phase 2: intake
  watched: () => call<WatchedFolder[]>('watched_list'),
  defaultDownloads: () => call<string>('default_downloads'),
  addWatched: (path: string, kind: string, recursive: boolean, courseHint: string | null) => call<WatchedFolder>('watched_add', { path, kind, recursive, courseHint }),
  updateWatched: (id: string, enabled: boolean, recursive: boolean, courseHint: string | null) => call<void>('watched_update', { id, enabled, recursive, courseHint }),
  removeWatched: (id: string) => call<void>('watched_remove', { id }),
  inbox: () => call<InboxItem[]>('inbox_list'),
  inboxPreview: (id: string, target: FileTarget) => call<Route>('inbox_preview', { id, target }),
  inboxFile: (id: string, target: FileTarget) => call<Outcome>('inbox_file', { id, target }),
  inboxIgnore: (id: string) => call<void>('inbox_ignore', { id }),
  inboxGroups: (by: GroupBy) => call<InboxGroup[]>('inbox_groups', { by }),
  inboxFileMany: (ids: string[], target: ManyTarget) => call<ManyResult>('inbox_file_many', { ids, target }),
  inboxIgnoreMany: (ids: string[]) => call<ManyResult>('inbox_ignore_many', { ids }),
  rules: () => call<UserRule[]>('rules_list'),
  ruleSetEnabled: (id: string, enabled: boolean) => call<void>('rule_set_enabled', { id, enabled }),
  ruleRemove: (id: string) => call<void>('rule_remove', { id }),
  ruleSave: (id: string | null, name: string, matcher: RuleMatch, folder: string, mode: string, enabled: boolean) => call<UserRule>('rule_save', { id, name, matcher, folder, mode, enabled }),
  ruleReorder: (id: string, up: boolean) => call<void>('rule_reorder', { id, up }),
  ruleTest: (matcher: RuleMatch, editing: string | null, samples: Sample[]) => call<SampleResult[]>('rule_test', { matcher, editing, samples }),
  ruleSamples: () => call<Sample[]>('rule_samples'),
  ruleSuggestion: (itemId: string) => call<RuleSuggestion | null>('rule_suggestion', { itemId }),
  thresholds: () => call<Thresholds>('thresholds_get'),
  setThresholds: (auto: number, suggest: number) => call<void>('thresholds_set', { auto, suggest }),
  catalog: () => call<Catalog>('course_catalog'),
  intake: () => call<IntakeStatus>('intake_status'),
  // Redesign
  move: (paths: string[], dest: string) => call<OpResult[]>('library_move', { paths, dest }),
  importPaths: (paths: string[], dest: string) => call<OpResult[]>('library_import', { paths, dest }),
  search: (query: string) => call<SearchHit[]>('library_search', { query }),
  renamePlan: (paths: string[], mode: RenameMode) => call<RenameRow[]>('rename_plan', { paths, mode }),
  renameApply: (items: RenameItem[]) => call<RenameResult>('rename_apply', { items }),
  renumberCheck: () => call<RenumberPlan | null>('renumber_check'),
  renumberApply: (items: RenumberItem[], finish: boolean) => call<RenumberResult>('renumber_apply', { items, finish }),
  renumberDismiss: () => call<void>('renumber_dismiss'),
  thumbnail: (path: string) => call<string | null>('thumbnail', { path }),
  officePreview: (path: string, size: number) => call<Preview>('office_preview', { path, size }),
  prefs: () => call<Preferences>('prefs_get'),
  setPrefs: (value: Preferences) => call<Preferences>('prefs_set', { value }),
  summary: (path: string) => call<FolderSummary>('folder_summary', { path }),
  openRecycleBin: () => call<void>('open_recycle_bin'),
  describe: (name: string) => call<NameInfo>('describe_name', { name }),
  // Find & Import
  importSources: () => call<ImportSource[]>('import_sources'),
  importScan: (roots: ScanRoot[], includeImages: boolean) => call<ImportPlan>('import_scan', { roots, includeImages }),
  importExecute: (request: ExecuteRequest) => call<ImportReport>('import_execute', { request }),
  // Phase 3: revisions and duplicates
  history: (path: string) => call<FileHistory | null>('file_history', { path }),
  restoreRevision: (revisionId: string) => call<string>('revision_restore', { revisionId }),
  pinRevision: (revisionId: string, pinned: boolean) => call<void>('revision_pin', { revisionId, pinned }),
  revisionCounts: (folder: string) => call<Record<string, number>>('revision_counts', { folder }),
  recentRevisions: () => call<RecentRevision[]>('recent_revisions'),
  sweep: () => call<SweepStats>('library_sweep'),
  stamping: () => call<boolean>('stamping_get'),
  setStamping: (on: boolean) => call<void>('stamping_set', { on }),
  duplicates: () => call<Duplicates>('duplicates_list'),
  duplicatePutBack: (itemId: string) => call<string>('duplicate_put_back', { itemId }),
  duplicatesRecycle: (itemIds: string[]) => call<number>('duplicates_recycle', { itemIds }),
  duplicatesKeepOne: (sha256: string, keep: string) => call<number>('duplicates_keep_one', { sha256, keep }),
  cleanupPlan: () => call<CleanupPlan>('duplicates_cleanup_plan'),
  cleanup: (choices: KeepChoice[]) => call<CleanupResult>('duplicates_cleanup', { choices }),
  // The PC and Drive check
  driveCheck: () => call<DriveCheck>('drive_check'),
  driveCheckCopy: (requests: DriveCopyRequest[]) => call<DriveCopyOutcome[]>('drive_check_copy', { requests }),
  driveCheckReveal: (path: string) => call<void>('drive_check_reveal', { path }),
  // Phase 4: backup
  backupView: () => call<BackupView>('backup_view'),
  backupUseFolder: (root: string) => call<BackupStatus>('backup_use_folder', { root }),
  backupGoogleConnect: () => call<BackupStatus>('backup_google_connect'),
  backupOff: () => call<void>('backup_off'),
  backupNow: () => call<void>('backup_now'),
  backupFileStates: (folder: string) => call<Record<string, string>>('backup_file_states', { folder }),
  backupVerify: () => call<Record<string, number>>('backup_verify'),
  backupNewer: () => call<NewerInBackup[]>('backup_newer'),
  backupRefresh: (fileId: string) => call<string>('backup_refresh', { fileId }),
  backupRestoreFile: (path: string) => call<void>('backup_restore_file', { path }),
  backupRecover: () => call<RebuildStats>('backup_recover'),
  oauthGet: () => call<OAuthInfo>('oauth_client_get'),
  oauthSet: (clientId: string, clientSecret: string | null) => call<void>('oauth_client_set', { clientId, clientSecret }),
};

export async function onImportProgress(cb: (p: ImportProgress) => void): Promise<() => void> {
  if (!isTauri) {
    const { onMockImport } = await import('./dev/mockBackend');
    return onMockImport(cb);
  }
  const { listen } = await import('@tauri-apps/api/event');
  return listen<ImportProgress>('import-progress', (e) => cb(e.payload));
}

export async function pickFiles(): Promise<string[]> {
  if (!isTauri) return [];
  const { open } = await import('@tauri-apps/plugin-dialog');
  const r = await open({ multiple: true, directory: false });
  return Array.isArray(r) ? r : typeof r === 'string' ? [r] : [];
}

/* Window controls for the custom title bar. */
export async function windowAction(a: 'minimize' | 'toggleMaximize' | 'close') {
  if (!isTauri) return;
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  const w = getCurrentWindow();
  if (a === 'minimize') await w.minimize();
  else if (a === 'toggleMaximize') await w.toggleMaximize();
  else await w.close(); // hides to the tray (Rust CloseRequested handler)
}

export type ExternalDrop = { type: 'over'; x: number; y: number } | { type: 'drop'; x: number; y: number; paths: string[] } | { type: 'leave' };
/** Files dragged in from Explorer (Tauri's native drop; HTML5 drop of OS files is not used). */
export async function onExternalDrop(cb: (e: ExternalDrop) => void): Promise<() => void> {
  if (!isTauri) return () => {};
  const { getCurrentWebview } = await import('@tauri-apps/api/webview');
  return getCurrentWebview().onDragDropEvent((ev) => {
    const p = ev.payload as { type: string; position?: { x: number; y: number }; paths?: string[] };
    const dpr = window.devicePixelRatio || 1;
    const x = (p.position?.x ?? 0) / dpr, y = (p.position?.y ?? 0) / dpr;
    if (p.type === 'enter' || p.type === 'over') cb({ type: 'over', x, y });
    else if (p.type === 'drop') cb({ type: 'drop', x, y, paths: p.paths ?? [] });
    else cb({ type: 'leave' });
  });
}

/** Background intake events (filed, needs a decision, duplicate...). */
export async function onIngest(cb: (e: EngineEvent) => void): Promise<() => void> {
  if (!isTauri) {
    const { onMockIngest } = await import('./dev/mockBackend');
    return onMockIngest(cb);
  }
  const { listen } = await import('@tauri-apps/api/event');
  return listen<EngineEvent>('ingest', (e) => cb(e.payload));
}

/** A URL for an image inside the active library (asset protocol, scoped to that root by Rust). */
export async function imageUrl(absPath: string): Promise<string | null> {
  if (!isTauri) return null;
  const { convertFileSrc } = await import('@tauri-apps/api/core');
  return convertFileSrc(absPath);
}

export async function pickFolder(): Promise<string | null> {
  if (!isTauri) return null;
  const { open } = await import('@tauri-apps/plugin-dialog');
  const r = await open({ directory: true, multiple: false });
  return typeof r === 'string' ? r : null;
}

/** The rules were reloaded from the WorkWork clone (an edit, a new commit, or Settings). */
export async function onRules(cb: (r: RulePackInfo) => void): Promise<() => void> {
  if (!isTauri) return () => {};
  const { listen } = await import('@tauri-apps/api/event');
  return listen<RulePackInfo>('rules', (e) => cb(e.payload));
}

export async function onProfileChanged(cb: () => void): Promise<() => void> {
  if (!isTauri) return () => {};
  const { listen } = await import('@tauri-apps/api/event');
  return listen('profile-changed', cb);
}

/** A newer version was found by the daily check (announced once per version). */
export async function onUpdateAvailable(cb: (u: AvailableUpdate) => void): Promise<() => void> {
  if (!isTauri) return () => {};
  const { listen } = await import('@tauri-apps/api/event');
  return listen<AvailableUpdate>('update-available', (e) => cb(e.payload));
}

/** Download progress while "Update now" runs. */
export async function onUpdateProgress(cb: (p: UpdateProgress) => void): Promise<() => void> {
  if (!isTauri) {
    const { onMockUpdateProgress } = await import('./dev/mockBackend');
    return onMockUpdateProgress(cb);
  }
  const { listen } = await import('@tauri-apps/api/event');
  return listen<UpdateProgress>('update-progress', (e) => cb(e.payload));
}

/** Progress while many Inbox files are filed at once. */
export async function onCleanupProgress(cb: (p: ManyProgress) => void): Promise<() => void> {
  if (!isTauri) {
    const { onMockInboxMany } = await import('./dev/mockBackend');
    return onMockInboxMany(cb);
  }
  const { listen } = await import('@tauri-apps/api/event');
  return listen<ManyProgress>('dup-cleanup', (e) => cb(e.payload));
}

export async function onInboxMany(cb: (p: ManyProgress) => void): Promise<() => void> {
  if (!isTauri) {
    const { onMockInboxMany } = await import('./dev/mockBackend');
    return onMockInboxMany(cb);
  }
  const { listen } = await import('@tauri-apps/api/event');
  return listen<ManyProgress>('inbox-many', (e) => cb(e.payload));
}

/** Listen to an app event from a React effect: `useEffect(() => subscribe(onX(cb)), deps)`.
 *  Event listeners are set up asynchronously; when the effect is cleaned up before setup finishes,
 *  this still removes the listener the moment it exists. Without it each re-render could leave
 *  another listener behind, and one Explorer drop was copied once per leaked listener (0.6.1). */
export function subscribe(listening: Promise<() => void>): () => void {
  let off: (() => void) | null = null;
  let gone = false;
  listening.then((f) => { if (gone) f(); else off = f; }).catch(() => {});
  return () => { gone = true; off?.(); off = null; };
}

/** True when every problem the database check found is in the search index, which is rebuilt
 *  from the library and loses nothing (files, history and backups are separate). */
export function onlySearchIndex(r: IntegrityReport): boolean {
  const all = [...r.integrity, ...r.foreignKeys];
  return all.length > 0 && all.every((l) => /fts5|fts_(docs|private|state)/i.test(l));
}
