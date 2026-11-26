/* Honest placeholders: each screen says which phase delivers it, and does nothing pretend. */
const COPY: Record<string, { title: string; phase: string; body: string }> = {
  inbox: { title: 'Inbox', phase: 'Phase 2', body: 'Downloads and AI output folders are watched; files File Butler cannot classify with confidence wait here for your decision, with the evidence for each suggestion.' },
  recent: { title: 'Recent files', phase: 'Phase 3', body: 'Files you opened or File Butler filed recently, across the library, once files are registered as resources.' },
  favorites: { title: 'Favorites', phase: 'Phase 3', body: 'Pin resources you use every week. Favorites follow the resource, not the filename, so they survive renames and revisions.' },
  duplicates: { title: 'Duplicates', phase: 'Phase 3', body: 'Exact copies are found by SHA-256 and quarantined (recoverable). Similar names alone are never treated as duplicates.' },
  versions: { title: 'Version history', phase: 'Phase 3', body: 'The current file plus five previous revisions per resource, with preview, compare and restore.' },
  backup: { title: 'Backup status', phase: 'Phase 4', body: 'Google Drive for Desktop or Drive API backups to File Butler\'s own Drive folder (never SHULL Science/), with queued, written and verified states shown separately.' },
  rules: { title: 'Rules', phase: 'Phase 2 (engine) · Phase 5 (editor)', body: 'Deterministic classification rules from the WorkWork rule pack plus your own, testable against sample files before they are enabled.' },
};

export function Placeholder({ id }: { id: string }) {
  const c = COPY[id];
  return (
    <div className="placeholder">
      <h1 className="page-title">{c.title}</h1>
      <span className="phase">Arrives in {c.phase}</span>
      <p className="page-sub" style={{ marginTop: 0 }}>{c.body}</p>
    </div>
  );
}
