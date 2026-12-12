/* Folder listings, cached so navigation paints instantly and revalidates behind the scenes.
 * Hovering a folder prefetches it. Any change to the library clears the cache. */
import type { Entry } from '@shull/shared-types';
import { api } from '../api';

const cache = new Map<string, Entry[]>();
const inflight = new Map<string, Promise<Entry[]>>();
const listeners = new Set<() => void>();

export function cached(path: string): Entry[] | undefined {
  return cache.get(path);
}

export function load(path: string): Promise<Entry[]> {
  const cur = inflight.get(path);
  if (cur) return cur;
  const p = api.list(path).then((e) => { if (inflight.get(path) === p) { cache.set(path, e); inflight.delete(path); } return e; }, (err) => { if (inflight.get(path) === p) inflight.delete(path); throw err; });
  inflight.set(path, p);
  return p;
}

let hoverTimer: number | undefined;
export function prefetch(path: string) {
  window.clearTimeout(hoverTimer);
  if (cache.has(path)) return;
  hoverTimer = window.setTimeout(() => { load(path).catch(() => {}); }, 120);
}

/** The library changed: forget everything and tell views to reload. */
export function invalidate() {
  window.clearTimeout(hoverTimer);
  inflight.clear();
  cache.clear();
  listeners.forEach((l) => l());
}
export function onInvalidate(cb: () => void) {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}
