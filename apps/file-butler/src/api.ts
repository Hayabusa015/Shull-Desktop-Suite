/* The one door to the Rust core. Inside Tauri every call is a typed `invoke`. Outside Tauri (a plain
 * browser, used for UI development and the Playwright tests) calls go to an in-memory preview backend
 * and the UI shows a "Preview data" banner, so preview content can never be mistaken for real files. */
import type {
  ActivityEvent, AppInfo, Catalog, DashboardStats, EngineEvent, Entry, FileTarget, InboxItem, IntakeStatus, IntegrityReport, Outcome,
  ProfileKind, ProfileSummary, Properties, Route, Thresholds, UserRule, WatchedFolder,
} from '@shull/shared-types';

export const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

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

export const api = {
  appInfo: () => call<AppInfo>('app_info'),
  listProfiles: () => call<ProfileSummary[]>('list_profiles'),
  createProfile: (name: string, kind: ProfileKind, root: string) => call<ProfileSummary>('create_profile', { name, kind, root }),
  switchProfile: (id: string) => call<ProfileSummary[]>('switch_profile', { id }),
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
  rules: () => call<UserRule[]>('rules_list'),
  ruleSetEnabled: (id: string, enabled: boolean) => call<void>('rule_set_enabled', { id, enabled }),
  ruleRemove: (id: string) => call<void>('rule_remove', { id }),
  thresholds: () => call<Thresholds>('thresholds_get'),
  setThresholds: (auto: number, suggest: number) => call<void>('thresholds_set', { auto, suggest }),
  catalog: () => call<Catalog>('course_catalog'),
  intake: () => call<IntakeStatus>('intake_status'),
};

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

export async function onProfileChanged(cb: () => void): Promise<() => void> {
  if (!isTauri) return () => {};
  const { listen } = await import('@tauri-apps/api/event');
  return listen('profile-changed', cb);
}
