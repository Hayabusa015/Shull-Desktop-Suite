import {
  Activity, CloudUpload, Copy, FolderOpen, History, Inbox, LayoutDashboard, ListChecks, PanelLeftClose, PanelLeftOpen, Settings, Star, Clock,
} from 'lucide-react';
import type { ReactNode } from 'react';

export type View = 'dashboard' | 'inbox' | 'library' | 'recent' | 'favorites' | 'duplicates' | 'versions' | 'backup' | 'activity' | 'rules' | 'settings';

export const NAV: { id: View; label: string; icon: ReactNode }[] = [
  { id: 'dashboard', label: 'Dashboard', icon: <LayoutDashboard size={20} /> },
  { id: 'inbox', label: 'Inbox', icon: <Inbox size={20} /> },
  { id: 'library', label: 'Library', icon: <FolderOpen size={20} /> },
  { id: 'recent', label: 'Recent files', icon: <Clock size={20} /> },
  { id: 'favorites', label: 'Favorites', icon: <Star size={20} /> },
  { id: 'duplicates', label: 'Duplicates', icon: <Copy size={20} /> },
  { id: 'versions', label: 'Version history', icon: <History size={20} /> },
  { id: 'backup', label: 'Backup status', icon: <CloudUpload size={20} /> },
  { id: 'activity', label: 'Activity', icon: <Activity size={20} /> },
  { id: 'rules', label: 'Rules', icon: <ListChecks size={20} /> },
  { id: 'settings', label: 'Settings', icon: <Settings size={20} /> },
];

export function Rail({ view, onView, collapsed, onToggle, counts = {} }: { view: View; onView: (v: View) => void; collapsed: boolean; onToggle: () => void; counts?: Partial<Record<View, number>> }) {
  return (
    <nav className={`rail${collapsed ? ' collapsed' : ''}`} aria-label="File Butler">
      <div className="rail-heading"><span className="label">File Butler</span></div>
      {NAV.map((n) => (
        <button key={n.id} type="button" className="nav-item" aria-current={view === n.id ? 'page' : undefined}
          onClick={() => onView(n.id)} title={collapsed ? n.label : undefined}>
          {n.icon}<span className="label">{n.label}</span>
          {!!counts[n.id] && <span className="count" aria-label={`${counts[n.id]} waiting`}>{counts[n.id]}</span>}
        </button>
      ))}
      <button type="button" className="nav-item collapse" onClick={onToggle} aria-expanded={!collapsed}
        title={collapsed ? 'Expand sidebar (Ctrl+B)' : 'Collapse sidebar (Ctrl+B)'}>
        {collapsed ? <PanelLeftOpen size={20} /> : <PanelLeftClose size={20} />}
        <span className="label">Collapse</span>
      </button>
    </nav>
  );
}
