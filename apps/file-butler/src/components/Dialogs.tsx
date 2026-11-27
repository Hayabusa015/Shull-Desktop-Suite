import { useState } from 'react';
import { Dialog, Heading, Modal, ModalOverlay } from 'react-aria-components';
import { AsyncButton } from './AsyncButton';

/* Modal dialogs built on React Aria (focus trap, Escape, labelled heading). */
function Shell({ title, children, onClose }: { title: string; children: React.ReactNode; onClose: () => void }) {
  return (
    <ModalOverlay className="overlay" isOpen isDismissable onOpenChange={(o) => !o && onClose()}>
      <Modal>
        <Dialog className="dialog" data-lenis-prevent>
          <Heading slot="title">{title}</Heading>
          {children}
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}

export function NameDialog({ title, label, initial, confirm, onSubmit, onClose, hint }: {
  title: string; label: string; initial: string; confirm: string; hint?: string;
  onSubmit: (v: string) => Promise<void>; onClose: () => void;
}) {
  const [value, setValue] = useState(initial);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr(null);
    try { await onSubmit(value.trim()); onClose(); } catch (x) { setErr(String(x)); } finally { setBusy(false); }
  };
  return (
    <Shell title={title} onClose={onClose}>
      {hint && <p>{hint}</p>}
      <form onSubmit={submit}>
        <label htmlFor="name-input">{label}</label>
        <input id="name-input" type="text" autoFocus value={value} onChange={(e) => setValue(e.target.value)}
          onFocus={(e) => { const dot = e.target.value.lastIndexOf('.'); e.target.setSelectionRange(0, dot > 0 ? dot : e.target.value.length); }} />
        {err && <div className="err" role="alert">{err}</div>}
        <div className="row">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary" disabled={busy || !value.trim()}>{confirm}</button>
        </div>
      </form>
    </Shell>
  );
}

export function ConfirmDialog({ title, body, confirm, onConfirm, onClose }: {
  title: string; body: React.ReactNode; confirm: string; onConfirm: () => Promise<void>; onClose: () => void;
}) {
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Shell title={title} onClose={onClose}>
      <div style={{ color: 'var(--text-muted)', marginBottom: 6 }}>{body}</div>
      {err && <div className="err" role="alert">{err}</div>}
      <div className="row">
        <button type="button" className="btn" onClick={onClose} autoFocus>Cancel</button>
        <AsyncButton className="btn primary" disabled={busy} reportErrors={false}
          onRun={async () => { setBusy(true); try { await onConfirm(); onClose(); } catch (x) { setErr(String(x)); setBusy(false); throw x; } }}>
          {confirm}
        </AsyncButton>
      </div>
    </Shell>
  );
}
