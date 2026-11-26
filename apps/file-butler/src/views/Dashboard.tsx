import { useEffect, useState } from 'react';
import { CloudOff, FolderOpen, Inbox as InboxIcon, ShieldCheck, TriangleAlert } from 'lucide-react';
import type { DashboardStats, IntakeStatus, IntegrityReport, ProfileSummary } from '@shull/shared-types';
import { api } from '../api';
import { Sparkline } from '../components/Sparkline';
import { bytes } from '../lib/format';
import type { View } from '../components/Rail';

const COURSE_NAME: Record<string, string> = { chemistry: 'Chemistry', physics: 'Physics', geology: 'Geology' };

export function Dashboard({ profile, onView }: { profile: ProfileSummary; onView: (v: View) => void }) {
  const [s, setS] = useState<DashboardStats | null>(null);
  const [integrity, setIntegrity] = useState<IntegrityReport | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [intake, setIntake] = useState<IntakeStatus | null>(null);
  useEffect(() => {
    setS(null);
    api.intake().then(setIntake).catch(() => setIntake(null));
    api.dashboard().then(setS).catch((e) => setErr(String(e)));
    api.integrity().then(setIntegrity).catch(() => setIntegrity(null));
  }, [profile.id]);

  const recent = s ? s.modifiedPerDay.reduce((a, b) => a + b, 0) : 0;
  return (
    <div>
      <h1 className="page-title">Workspace</h1>
      <p className="page-sub">{profile.name} library · <span className="mono">{profile.rootPath}</span></p>
      {err && <div className="err" role="alert">{err}</div>}
      <div className="stat-grid">
        <div className="card stat">
          <FolderOpen className="icon" size={30} aria-hidden />
          <div className="value">{s ? s.files.toLocaleString() : '…'}</div>
          <div className="caption">Documents</div>
          <div className="note">{s ? `${s.folders.toLocaleString()} folders · ${bytes(s.bytes)}${s.truncated ? ' · count capped' : ''}` : ''}</div>
        </div>
        <div className="card stat">
          {s?.backupConfigured ? <ShieldCheck className="icon" size={30} aria-hidden /> : <CloudOff className="icon" size={30} aria-hidden />}
          <div className={`value${s?.backupConfigured ? '' : ' muted'}`}>{s?.backupConfigured ? 'On' : 'Not set up'}</div>
          <div className="caption">Backed up</div>
          <div className="note">Google Drive backup arrives in Phase 4. Until then nothing here is claimed as backed up.</div>
        </div>
      </div>

      {s && <Sparkline values={s.modifiedPerDay} label={`${recent} file${recent === 1 ? '' : 's'} modified in the last 14 days`} />}

      <div className="actions">
        <button className="btn primary big" onClick={() => onView('library')}>Organize files</button>
        <button className="btn outline big" onClick={() => onView('activity')}>View activity</button>
      </div>

      {intake && (
        <div className="notice" style={{ marginTop: 18 }}>
          <InboxIcon size={18} aria-hidden />
          {intake.watched === 0 ? (
            <span><strong>Not watching any folders yet.</strong> Add Downloads in Settings and new files will be organized as they arrive. <button className="linkish" onClick={() => onView('settings')}>Settings</button></span>
          ) : (
            <span><strong>{intake.inbox === 0 ? 'Nothing waiting in the Inbox.' : `${intake.inbox} file${intake.inbox === 1 ? '' : 's'} waiting in the Inbox.`}</strong>{' '}
              Watching {intake.watched} folder{intake.watched === 1 ? '' : 's'} · {intake.filedToday} filed today{intake.inbox > 0 && <> · <button className="linkish" onClick={() => onView('inbox')}>Open Inbox</button></>}</span>
          )}
        </div>
      )}

      {profile.kind === 'teaching' && s && (
        <>
          <h2 className="section">By course</h2>
          <div className="course-cards">
            {['chemistry', 'physics', 'geology'].map((c) => (
              <div key={c} className="card course-card" data-course={c}>
                <div className="name">{COURSE_NAME[c]}</div>
                <div className="count">{(s.byCourse[c] ?? 0).toLocaleString()}</div>
                <div className="note" style={{ color: 'var(--text-muted)', fontSize: 12 }}>files in the {COURSE_NAME[c]} folder</div>
              </div>
            ))}
          </div>
        </>
      )}

      <h2 className="section">Health</h2>
      {integrity ? (
        <div className="notice">
          {integrity.ok ? <ShieldCheck size={18} aria-hidden /> : <TriangleAlert size={18} aria-hidden />}
          <span><strong>{integrity.ok ? 'Database integrity check passed.' : 'Database integrity check found problems.'}</strong>{' '}
            Schema v{integrity.schemaVersion}{integrity.pendingJournal ? ` · ${integrity.pendingJournal} interrupted operations pending` : ''}.
            {!integrity.ok && ` ${[...integrity.integrity, ...integrity.foreignKeys].slice(0, 3).join('; ')}`}</span>
        </div>
      ) : <div className="notice">Checking database…</div>}
    </div>
  );
}
