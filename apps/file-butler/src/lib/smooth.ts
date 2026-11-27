/* Smooth, inertial scrolling for a scroll container (Lenis, from the Design-Armoury catalogue).
 * Off when the user prefers reduced motion. Nested scrollers opt out with data-lenis-prevent. */
import { useEffect, type RefObject } from 'react';
import Lenis from 'lenis';

const reduced = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

export function useSmoothScroll(ref: RefObject<HTMLElement | null>, deps: unknown[] = []) {
  useEffect(() => {
    const el = ref.current;
    if (!el || reduced()) return;
    const content = (el.firstElementChild as HTMLElement | null) ?? el;
    const lenis = new Lenis({ wrapper: el, content, lerp: 0.14, wheelMultiplier: 0.9, smoothWheel: true, syncTouch: false });
    let raf = 0;
    const tick = (t: number) => { lenis.raf(t); raf = requestAnimationFrame(tick); };
    raf = requestAnimationFrame(tick);
    (el as HTMLElement & { __lenis?: Lenis }).__lenis = lenis;
    return () => { cancelAnimationFrame(raf); lenis.destroy(); };
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
}

/** Scroll a container immediately (drag auto-scroll), keeping Lenis in step. */
export function nudgeScroll(el: HTMLElement, dy: number) {
  const l = (el as HTMLElement & { __lenis?: Lenis }).__lenis;
  if (l) l.scrollTo(el.scrollTop + dy, { immediate: true });
  else el.scrollTop += dy;
}
