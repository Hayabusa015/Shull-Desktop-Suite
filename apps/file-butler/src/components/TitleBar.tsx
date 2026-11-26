import { Activity, CloudUpload, Copy, FolderOpen, History, Inbox, ListChecks, Minus, Search, Settings, Square, X, Check } from 'lucide-react';
import type { ReactNode } from 'react';
import { isTauri, windowAction } from '../api';

export type View = 'files' | 'inbox' | 'revisions' | 'backup' | 'activity' | 'rules' | 'settings' | 'favorites' | 'recent' | 'duplicates';

const NAV: { id: View; label: string; icon: ReactNode }[] = [
  { id: 'files', label: 'Files', icon: <FolderOpen size={19} /> },
  { id: 'inbox', label: 'Inbox', icon: <Inbox size={19} /> },
  { id: 'revisions', label: 'Revisions', icon: <History size={19} /> },
  { id: 'backup', label: 'Backup', icon: <CloudUpload size={19} /> },
  { id: 'activity', label: 'Activity', icon: <Activity size={19} /> },
  { id: 'rules', label: 'Rules', icon: <ListChecks size={19} /> },
  { id: 'settings', label: 'Settings', icon: <Settings size={19} /> },
];

export function TitleBar({ view, onView, inbox, backupOn, onSearch }: { view: View; onView: (v: View) => void; inbox: number; backupOn: boolean; onSearch: () => void }) {
  return (
    <header className="titlebar" data-tauri-drag-region>
      <div className="brand" data-tauri-drag-region>
        <div className="brand-tile" aria-hidden><Copy size={20} strokeWidth={2.4} /></div>
        <div data-tauri-drag-region>
          <div className="brand-name">Shull File Butler</div>
          <div className="brand-sub">Shull Desktop Suite</div>
        </div>
      </div>
      <nav className="topnav" aria-label="Main">
        {NAV.map((n) => (
          <button key={n.id} type="button" className="tab press" aria-current={view === n.id ? 'page' : undefined} onClick={() => onView(n.id)} title={n.label}>
            {n.icon}<span className="lbl">{n.label}</span>
            {n.id === 'inbox' && inbox > 0 && <span className="badge" aria-label={`${inbox} waiting`}>{inbox}</span>}
            {n.id === 'backup' && (backupOn ? <span className="status-dot ok" aria-label="backed up"><Check size={11} strokeWidth={3.5} /></span> : <span className="status-dot off" aria-label="backup not set up" />)}
          </button>
        ))}
      </nav>
      <div className="drag-fill" data-tauri-drag-region />
      <button type="button" className="searchbox press" onClick={onSearch} aria-label="Search files, resources, or units (Ctrl+K)">
        <Search size={17} aria-hidden /><span>Search files, resources, or units…</span><kbd className="kbd">Ctrl + K</kbd>
      </button>
      {isTauri ? (
        <div className="winctl">
          <button type="button" aria-label="Minimize" onClick={() => windowAction('minimize')}><Minus size={16} /></button>
          <button type="button" aria-label="Maximize" onClick={() => windowAction('toggleMaximize')}><Square size={13} /></button>
          <button type="button" className="close" aria-label="Close to tray" title="Close (keeps running in the tray)" onClick={() => windowAction('close')}><X size={17} /></button>
        </div>
      ) : <div style={{ width: 16 }} />}
    </header>
  );
}
