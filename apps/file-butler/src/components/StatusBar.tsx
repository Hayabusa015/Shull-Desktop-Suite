import { AlertTriangle, Check, CloudOff } from 'lucide-react';

export function StatusBar({ ok, message, profile, files, inbox }: { ok: boolean; message: string; profile: string; files: number | null; inbox: number }) {
  return (
    <footer className="statusbar" role="contentinfo">
      <div className="left" aria-live="polite">
        {ok ? <span className="dot-ok"><Check size={12} strokeWidth={3.5} /></span> : <span className="dot-warn"><AlertTriangle size={12} /></span>}
        <span>{message}</span>
      </div>
      <div className="right">
        <span>{profile} Profile</span>
        <span>{files == null ? '…' : `${files.toLocaleString()} Files`}</span>
        <span>{inbox} Inbox File{inbox === 1 ? '' : 's'}</span>
        <span><CloudOff size={15} aria-hidden /> Google Drive: not set up</span>
      </div>
    </footer>
  );
}
