/* One tooltip for the whole app, rendered at the top level so overflow:hidden panels can't clip it.
   A tip appears only when it adds something: the label is hidden (icon rail, narrow window), the
   text is cut off, or the element asks for it with data-tip-always. The first tip waits 450 ms;
   once one is showing, moving to a neighbour shows the next one at once (a "warm" tooltip), and
   the warmth fades 400 ms after the pointer leaves. */
import { useEffect, useRef, useState } from 'react';

type Tip = { text: string; x: number; y: number; side: 'right' | 'bottom' };

function worthShowing(el: HTMLElement): boolean {
  if (el.hasAttribute('data-tip-always')) return true;
  if (el.closest('.rail')) return true;
  const lbl = el.querySelector<HTMLElement>('.lbl');
  if (!lbl) return true;
  const cs = getComputedStyle(lbl);
  if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) < 0.2) return true;
  return lbl.scrollWidth > lbl.clientWidth + 1;
}

export function TipLayer() {
  const [tip, setTip] = useState<Tip | null>(null);
  const warm = useRef(false);
  const timer = useRef<number>();
  const cool = useRef<number>();
  const current = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const show = (el: HTMLElement) => {
      const r = el.getBoundingClientRect();
      const side = el.closest('.sidebar') ? 'right' : 'bottom';
      setTip({ text: el.dataset.tip!, side, x: side === 'right' ? r.right + 10 : r.left + r.width / 2, y: side === 'right' ? r.top + r.height / 2 : r.bottom + 8 });
      warm.current = true;
    };
    const over = (e: PointerEvent) => {
      const el = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-tip]') ?? null;
      if (el === current.current) return;
      current.current = el;
      clearTimeout(timer.current);
      if (!el || document.body.classList.contains('dragging') || !worthShowing(el)) {
        setTip(null);
        clearTimeout(cool.current);
        cool.current = window.setTimeout(() => (warm.current = false), 400);
        return;
      }
      clearTimeout(cool.current);
      if (warm.current) show(el); else timer.current = window.setTimeout(() => show(el), 450);
    };
    const hide = () => { clearTimeout(timer.current); current.current = null; setTip(null); warm.current = false; };
    document.addEventListener('pointerover', over);
    document.addEventListener('pointerdown', hide, true);
    document.addEventListener('wheel', hide, { passive: true, capture: true });
    window.addEventListener('blur', hide);
    return () => {
      document.removeEventListener('pointerover', over);
      document.removeEventListener('pointerdown', hide, true);
      document.removeEventListener('wheel', hide, true);
      window.removeEventListener('blur', hide);
    };
  }, []);
  if (!tip) return null;
  return <div className={`tip tip-${tip.side}`} role="tooltip" style={{ left: tip.x, top: tip.y }} key={tip.text + tip.x + tip.y}>{tip.text}</div>;
}
