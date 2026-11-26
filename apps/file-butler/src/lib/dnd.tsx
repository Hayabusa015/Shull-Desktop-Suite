/* Pointer-based drag and drop.
 *
 * Why not HTML5 drag and drop: in Tauri on Windows the native file-drop handler swallows HTML5 drag
 * events inside the window, and the HTML5 ghost image is static. This engine works everywhere and feels
 * physical: a drag starts after a small movement (so clicks stay instant), the ghost follows the
 * pointer with a light spring, drop targets light up, scroll areas auto-scroll at their edges, hovering
 * a collapsed tree folder opens it, and Escape cancels.
 *
 * Drop targets are any element with data-drop="<library-relative folder path>" (empty string = root).
 * Files dragged in from Explorer use the same targets (see App's onExternalDrop wiring). */
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { FileStack, FolderInput, Inbox } from 'lucide-react';
import { nudgeScroll } from './smooth';

export type DragPayload =
  | { kind: 'entries'; paths: string[]; label: string }
  | { kind: 'inbox'; id: string; label: string };

type Ctx = {
  begin: (e: React.PointerEvent, payload: () => DragPayload | null) => void;
  active: boolean;
  /** Set by external (Explorer) drags so targets highlight the same way. */
  setExternalOver: (x: number, y: number) => string | null;
  clearExternal: () => void;
  suppressClick: () => boolean;
};
const DndContext = createContext<Ctx | null>(null);
export const useDnd = () => useContext(DndContext)!;

export function targetAt(x: number, y: number): HTMLElement | null {
  const el = document.elementFromPoint(x, y) as HTMLElement | null;
  return el?.closest<HTMLElement>('[data-drop]') ?? null;
}

const THRESHOLD = 5;

export function DndProvider({ children, onDrop }: { children: ReactNode; onDrop: (p: DragPayload, target: string) => void }) {
  const [drag, setDrag] = useState<{ payload: DragPayload; target: string | null; valid: boolean } | null>(null);
  const ghost = useRef<HTMLDivElement>(null);
  const pos = useRef({ x: 0, y: 0, gx: 0, gy: 0 });
  const overEl = useRef<HTMLElement | null>(null);
  const suppress = useRef(false);
  const expandTimer = useRef<number>();
  const raf = useRef(0);

  const mark = (el: HTMLElement | null, valid: boolean) => {
    if (overEl.current && overEl.current !== el) overEl.current.classList.remove('drop-over', 'drop-bad');
    overEl.current = el;
    if (el) { el.classList.toggle('drop-over', valid); el.classList.toggle('drop-bad', !valid); }
  };

  const validFor = (p: DragPayload, target: string) => {
    if (p.kind === 'inbox') return true;
    return p.paths.every((src) => {
      const parent = src.split('/').slice(0, -1).join('/');
      return src !== target && parent !== target && !(target + '/').startsWith(src + '/');
    });
  };

  const begin = useCallback((e: React.PointerEvent, getPayload: () => DragPayload | null) => {
    if (e.button !== 0) return;
    const start = { x: e.clientX, y: e.clientY };
    let payload: DragPayload | null = null;
    let started = false;
    const scrollers = () => [...document.querySelectorAll<HTMLElement>('[data-autoscroll]')];

    const move = (ev: PointerEvent) => {
      pos.current.x = ev.clientX; pos.current.y = ev.clientY;
      if (!started) {
        if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < THRESHOLD) return;
        payload = getPayload();
        if (!payload) return cleanup();
        started = true;
        pos.current.gx = ev.clientX; pos.current.gy = ev.clientY;
        document.body.classList.add('dragging');
        setDrag({ payload, target: null, valid: false });
        const loop = () => {
          // The ghost trails the pointer slightly: weight without lag.
          const p = pos.current;
          p.gx += (p.x - p.gx) * 0.35; p.gy += (p.y - p.gy) * 0.35;
          if (ghost.current) ghost.current.style.transform = `translate(${p.gx + 14}px, ${p.gy + 12}px) rotate(-1.5deg)`;
          for (const s of scrollers()) {
            const r = s.getBoundingClientRect();
            if (p.x < r.left || p.x > r.right) continue;
            if (p.y < r.top + 48 && p.y > r.top - 10) nudgeScroll(s, -Math.ceil((r.top + 48 - p.y) / 4));
            else if (p.y > r.bottom - 48 && p.y < r.bottom + 10) nudgeScroll(s, Math.ceil((p.y - (r.bottom - 48)) / 4));
          }
          raf.current = requestAnimationFrame(loop);
        };
        raf.current = requestAnimationFrame(loop);
      }
      const el = targetAt(ev.clientX, ev.clientY);
      const target = el?.dataset.drop ?? null;
      const valid = target !== null && !!payload && validFor(payload, target);
      if (el !== overEl.current) {
        window.clearTimeout(expandTimer.current);
        if (el?.dataset.expand) {
          const node = el;
          expandTimer.current = window.setTimeout(() => node.dispatchEvent(new CustomEvent('dnd-expand', { bubbles: true })), 650);
        }
      }
      mark(el, valid);
      setDrag((d) => (d && (d.target !== target || d.valid !== valid) ? { ...d, target, valid } : d));
    };
    const up = (ev: PointerEvent) => {
      if (started && payload) {
        suppress.current = true; // the click that follows a drop is not a click
        const el = targetAt(ev.clientX, ev.clientY);
        const target = el?.dataset.drop;
        if (el && target !== undefined && validFor(payload, target)) {
          el.classList.add('landed');
          window.setTimeout(() => el.classList.remove('landed'), 500);
          onDrop(payload, target);
        }
      }
      cleanup();
    };
    const key = (ev: KeyboardEvent) => { if (ev.key === 'Escape') { suppress.current = started; cleanup(); } };
    const cleanup = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('keydown', key, true);
      cancelAnimationFrame(raf.current);
      window.clearTimeout(expandTimer.current);
      mark(null, false);
      document.body.classList.remove('dragging');
      setDrag(null);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('keydown', key, true);
  }, [onDrop]);

  const setExternalOver = useCallback((x: number, y: number) => {
    const el = targetAt(x, y);
    mark(el, !!el);
    return el?.dataset.drop ?? null;
  }, []);
  const clearExternal = useCallback(() => mark(null, false), []);
  const suppressClick = useCallback(() => { const s = suppress.current; suppress.current = false; return s; }, []);

  useEffect(() => () => cancelAnimationFrame(raf.current), []);

  const where = drag?.target != null ? (drag.target === '' ? 'Library' : drag.target.split('/').pop()) : null;
  return (
    <DndContext.Provider value={{ begin, active: !!drag, setExternalOver, clearExternal, suppressClick }}>
      {children}
      {drag && createPortal(
        <div ref={ghost} className="drag-ghost" role="status" aria-live="polite">
          {drag.payload.kind === 'inbox' ? <Inbox size={18} /> : drag.payload.paths.length > 1 ? <FileStack size={18} /> : <FolderInput size={18} />}
          <div style={{ minWidth: 0 }}>
            <div className="lbl">{drag.payload.label}</div>
            <div className="where">{where ? (drag.valid ? `${drag.payload.kind === 'inbox' ? 'File' : 'Move'} into ${where}` : `Can't drop on ${where}`) : 'Drop on a folder · Esc to cancel'}</div>
          </div>
          {drag.payload.kind === 'entries' && drag.payload.paths.length > 1 && <span className="count">{drag.payload.paths.length}</span>}
        </div>,
        document.body,
      )}
    </DndContext.Provider>
  );
}
