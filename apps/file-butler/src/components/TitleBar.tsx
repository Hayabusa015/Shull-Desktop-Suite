import logo from '@shull/design-system/logo.svg';
import { Activity, CloudUpload, FolderOpen, History, Inbox, ListChecks, Package, Minus, Search, Settings, Square, X, Check } from '../lib/icons';
import { AnimatePresence, motion } from 'motion/react';
import type { Icon } from '../lib/icons';
import { glide } from '../lib/motion';
import { isTauri, windowAction } from '../api';

export type View = 'files' | 'inbox' | 'ready' | 'revisions' | 'backup' | 'activity' | 'rules' | 'settings' | 'favorites' | 'recent' | 'duplicates' | 'drivecheck';

const NAV: { id: View; label: string; icon: Icon }[] = [
  { id: 'files', label: 'Files', icon: FolderOpen },
  { id: 'inbox', label: 'Inbox', icon: Inbox },
  { id: 'ready', label: 'Ready', icon: Package },
  { id: 'revisions', label: 'Revisions', icon: History },
  { id: 'backup', label: 'Backup', icon: CloudUpload },
  { id: 'activity', label: 'Activity', icon: Activity },
  { id: 'rules', label: 'Rules', icon: ListChecks },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export function TitleBar({ view, onView, inbox, ready = 0, teaching = false, backupOn, onSearch }: { view: View; onView: (v: View) => void; inbox: number; ready?: number; teaching?: boolean; backupOn: boolean; onSearch: () => void }) {
  return (
    <header className="titlebar" data-tauri-drag-region>
      <div className="brand" data-tauri-drag-region>
        <div className="brand-tile" aria-hidden><img src={logo} alt="" width={40} height={40} /></div>
        <div data-tauri-drag-region>
          <div className="brand-name">Shull File Butler</div>
          <div className="brand-sub">Shull Desktop Suite</div>
        </div>
      </div>
      <nav className="topnav" aria-label="Main">
        {NAV.filter((n) => n.id !== 'ready' || teaching).map((n) => {
          const on = view === n.id;
          const I = n.icon;
          return (
            <button key={n.id} type="button" className="tab press" aria-current={on ? 'page' : undefined} onClick={() => onView(n.id)} data-tip={n.label}>
              {on && <motion.span layoutId="tab-glow" className="tab-glow" transition={glide} aria-hidden />}
              <I size={19} weight={on ? 'duotone' : 'regular'} className="tab-icon" />
              <span className="lbl">{n.label}</span>
              {(n.id === 'inbox' || n.id === 'ready') && (
                <AnimatePresence initial={false}>
                  {(n.id === 'inbox' ? inbox : ready) > 0 && (
                    <motion.span key={n.id === 'inbox' ? inbox : ready} className="badge" aria-label={`${n.id === 'inbox' ? inbox : ready} waiting`}
                      initial={{ scale: 0.4, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.4, opacity: 0 }}
                      transition={{ type: 'spring', stiffness: 700, damping: 18 }}>{n.id === 'inbox' ? inbox : ready}</motion.span>
                  )}
                </AnimatePresence>
              )}
              {n.id === 'backup' && (backupOn ? <span className="status-dot ok" aria-label="backed up"><Check size={11} strokeWidth={3.5} /></span> : <span className="status-dot off" aria-label="backup not set up" />)}
            </button>
          );
        })}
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
