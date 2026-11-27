/* Honest placeholders: each screen says which phase delivers it, and does nothing pretend. */
const COPY: Record<string, { title: string; phase: string; body: string }> = {
  recent: { title: 'Recent files', phase: 'a later update', body: 'Files you opened or File Butler filed recently, across the library. Every file is now tracked as a resource (Phase 3), which this list will build on.' },
  favorites: { title: 'Favorites', phase: 'a later update', body: 'Pin resources you use every week. Favorites follow the resource, not the filename, so they survive renames and revisions.' },
  backup: { title: 'Backup', phase: 'Phase 4', body: 'Google Drive for Desktop or Drive API backups to File Butler\'s own Drive folder (never SHULL Science/), with queued, written and verified states shown separately.' },
  rules: { title: 'Rules', phase: 'Phase 5 (editor)', body: 'The WorkWork rules and your own rules already run (Phase 2); your rules are listed in Settings. The editor, with testing against sample files before a rule is enabled, arrives in Phase 5.' },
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
