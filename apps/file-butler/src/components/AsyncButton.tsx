/* A button that owns its own async life: press -> spinner -> self-drawing check -> rest.
   The label never unmounts (it is hidden in place), so the button never changes width; while busy
   it ignores further clicks, so a double-click cannot run the action twice. */
import { useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';

type State = 'idle' | 'busy' | 'done';
export function AsyncButton({ onRun, children, className = 'btn', disabled, type = 'button', reportErrors = true, ...rest }: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onClick'> & {
  onRun: () => Promise<unknown> | unknown; children: ReactNode;
  /** Show a failure as a toast (default). Off when the caller shows the error itself. */
  reportErrors?: boolean;
}) {
  const [state, setState] = useState<State>('idle');
  const running = useRef(false);
  const run = async () => {
    if (running.current) return;
    running.current = true;
    const slow = setTimeout(() => setState('busy'), 120); // fast actions never flash a spinner
    try {
      await onRun();
      clearTimeout(slow);
      setState('done');
      setTimeout(() => setState('idle'), 900);
    } catch (e) {
      clearTimeout(slow);
      setState('idle');
      throw e;
    } finally {
      running.current = false;
    }
  };
  return (
    <button {...rest} type={type} className={`${className} press async`} data-state={state} aria-busy={state === 'busy'}
      disabled={disabled} onClick={(e) => { e.preventDefault(); run().catch((x) => { if (reportErrors) window.dispatchEvent(new CustomEvent('app-error', { detail: x instanceof Error ? x.message : String(x) })); }); }}>
      <span className="async-label">{children}</span>
      <span className="async-spin" aria-hidden />
      <svg className="async-check" viewBox="0 0 24 24" aria-hidden><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
    </button>
  );
}
