import { AlertTriangle, Check, Cloud, CloudOff, UpdateIcon } from '../lib/icons';
import type { BackupStatus, DriveStatus, RulePackInfo } from '@shull/shared-types';
import { rulesLabel, rulesProblem } from '../lib/rules';
import { backupSummary } from '../lib/backup';
import { homeSummary } from '../lib/home';

export function StatusBar({ ok, message, profile, files, inbox, backup, home, rules, onRules, update, onUpdate }: { ok: boolean; message: string; profile: string; files: number | null; inbox: number; backup: BackupStatus | null; /** Set when the library is SHULL Science itself. */ home?: DriveStatus | null; rules?: RulePackInfo | null; onRules?: () => void; update?: string | null; onUpdate?: () => void }) {
  const b = backupSummary(backup);
  const h = home === undefined ? null : homeSummary(home);
  return (
    <footer className="statusbar" role="contentinfo">
      <div className="left" aria-live="polite">
        {ok ? <span className="dot-ok"><Check size={12} strokeWidth={3.5} /></span> : <span className="dot-warn"><AlertTriangle size={12} /></span>}
        <span>{message}</span>
      </div>
      <div className="right">
        {update && <span><button type="button" className="update-chip press" onClick={onUpdate}><UpdateIcon size={15} weight="duotone" aria-hidden /> Update {update} available</button></span>}
        {rules && <span className={rulesProblem(rules) ? 'warn' : undefined}><button type="button" className="status-link" onClick={onRules} title={rulesProblem(rules) ?? rules.origin.clonePath ?? 'Rules built into File Butler'}>{rulesLabel(rules)}</button></span>}
        <span>{profile} library</span>
        <span>{files == null ? '…' : `${files.toLocaleString()} Files`}</span>
        <span>{inbox} Inbox File{inbox === 1 ? '' : 's'}</span>
        {h ? <span className={h.problem ? 'warn' : undefined}>{h.problem ? <CloudOff size={15} aria-hidden /> : <Cloud size={15} weight={h.ok ? 'duotone' : 'regular'} aria-hidden />} {h.text}</span>
          : <span className={b.problem ? 'warn' : undefined}>{b.on ? <Cloud size={15} weight={b.complete ? 'duotone' : 'regular'} aria-hidden /> : <CloudOff size={15} aria-hidden />} Google Drive: {b.short}</span>}
      </div>
    </footer>
  );
}
