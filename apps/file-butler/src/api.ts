/* The one door to the Rust core. Inside Tauri every call is a typed `invoke`. Outside Tauri (a plain
 * browser, used for UI development and the Playwright tests) calls go to an in-memory preview backend
 * and the UI shows a "Preview data" banner, so preview content can never be mistaken for real files. */
import type {
  ActivityEvent, AppInfo, DashboardStats, Entry, IntegrityReport, ProfileKind, ProfileSummary, Properties,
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
};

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
