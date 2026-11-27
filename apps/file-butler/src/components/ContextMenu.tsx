import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

export type MenuItem = { label: string; icon?: ReactNode; onSelect: () => void; disabled?: boolean } | 'separator';

/* An accessible context menu: role=menu, arrow keys, Home/End, Escape, focus returns to the opener. */
export function ContextMenu({ x, y, items, onClose }: { x: number; y: number; items: MenuItem[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setPos({ left: Math.min(x, window.innerWidth - r.width - 8), top: Math.min(y, window.innerHeight - r.height - 8) });
    (el.querySelector('[role="menuitem"]:not([aria-disabled="true"])') as HTMLElement | null)?.focus();
  }, [x, y]);
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const down = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
    window.addEventListener('mousedown', down);
    window.addEventListener('blur', onClose);
    return () => { window.removeEventListener('mousedown', down); window.removeEventListener('blur', onClose); opener?.focus?.(); };
  }, [onClose]);
  const onKey = (e: React.KeyboardEvent) => {
    const all = [...(ref.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])') ?? [])];
    const i = all.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'Escape') { e.preventDefault(); onClose(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); all[(i + 1) % all.length]?.focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); all[(i - 1 + all.length) % all.length]?.focus(); }
    else if (e.key === 'Home') { e.preventDefault(); all[0]?.focus(); }
    else if (e.key === 'End') { e.preventDefault(); all[all.length - 1]?.focus(); }
  };
  return (
    <div ref={ref} className="menu" role="menu" style={pos} onKeyDown={onKey} onContextMenu={(e) => e.preventDefault()}>
      {items.map((it, i) =>
        it === 'separator' ? <hr key={i} /> : (
          <button key={i} role="menuitem" type="button" aria-disabled={it.disabled || undefined}
            onClick={() => { if (it.disabled) return; onClose(); it.onSelect(); }}>
            {it.icon}{it.label}
          </button>
        ),
      )}
    </div>
  );
}
