/* Where these screens run, and how they reach the File Butler that does the work:
 *  - own: File Butler's own window;
 *  - joined: the Files tab of Content Factory's window, which passes everything on to the running File Butler
 *    (docs/architecture/ONE_APP_PLAN.md, stage 1);
 *  - preview: a plain browser, with made-up files, for building and testing the screens. */
export type Where = 'own' | 'joined' | 'preview';
export const where: Where = typeof window === 'undefined' ? 'preview'
  : '__TAURI_INTERNALS__' in window ? 'own'
  : window.parent !== window && window.name === 'shull-files' ? 'joined'
  : 'preview';

type Answer = { ok: (v: unknown) => void; err: (e: unknown) => void; progress?: (p: never) => void };
type Message = { id?: number; ok?: unknown; err?: unknown; progress?: unknown; event?: string; payload?: unknown };

let door: Promise<MessagePort> | null = null;
let last = 0;
const waiting = new Map<number, Answer>();
const listening = new Map<string, Set<(payload: never) => void>>();

/** Say to the window around this page that it is ready, and get a private line back. */
const open = () => (door ??= new Promise((ready) => {
  const onLine = (e: MessageEvent) => {
    if (e.source !== window.parent || e.data !== 'shull-files:line' || !e.ports[0]) return;
    window.removeEventListener('message', onLine);
    e.ports[0].onmessage = (m) => receive(m.data as Message);
    ready(e.ports[0]);
  };
  window.addEventListener('message', onLine);
  window.parent.postMessage('shull-files:ready', '*');
}));

function receive(m: Message) {
  if (m.event) {
    for (const f of listening.get(m.event) ?? []) f(m.payload as never);
    return;
  }
  const w = waiting.get(m.id!);
  if (!w) return;
  if ('progress' in m) return w.progress?.(m.progress as never);
  waiting.delete(m.id!);
  if ('err' in m) w.err(m.err);
  else w.ok(m.ok);
}

/** One request through Content Factory's window. `progress` hears about it until the answer comes. */
export async function ask<T>(cmd: string, args: Record<string, unknown> = {}, progress?: (p: never) => void): Promise<T> {
  const line = await open();
  return new Promise<T>((ok, err) => {
    const id = ++last;
    waiting.set(id, { ok: ok as (v: unknown) => void, err, progress });
    line.postMessage({ id, cmd, args });
  });
}

/** Something that happens in File Butler, or in the window around this page. */
export function hear<T>(event: string, cb: (payload: T) => void): () => void {
  void open();
  const all = listening.get(event) ?? new Set();
  listening.set(event, all.add(cb as (payload: never) => void));
  return () => { all.delete(cb as (payload: never) => void); };
}

// A file dropped where nothing takes it would otherwise open in place of these screens.
if (where === 'joined') for (const e of ['dragover', 'drop']) window.addEventListener(e, (x) => x.preventDefault());

/** Tell the window around this page something it shows itself. */
export function tell(what: string, payload: unknown) {
  if (where === 'joined') void open().then((line) => line.postMessage({ tell: what, payload }));
}

const TYPES: Record<string, string> = { svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', avif: 'image/avif', pdf: 'application/pdf' };
const MOST = 40 * 1024 * 1024;

/** A file of the open library, for a preview, or null when it is too big to be worth fetching. */
export async function fetchFile(path: string): Promise<Blob | null> {
  const pieces: Uint8Array[] = [];
  for (let got = 0, size = Infinity; got < size;) {
    const r = await ask<{ size: number; data: string }>('preview_piece', { path, from: got });
    size = r.size;
    if (size > MOST) return null;
    const piece = Uint8Array.from(atob(r.data), (c) => c.charCodeAt(0));
    if (!piece.length) break; // it became shorter while it was read
    pieces.push(piece);
    got += piece.length;
  }
  return new Blob(pieces as BlobPart[], { type: TYPES[path.split('.').pop()!.toLowerCase()] ?? '' });
}
