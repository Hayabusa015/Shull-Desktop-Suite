import { File, FileArchive, FileImage, FileSpreadsheet, FileText, FileType2, Folder, Presentation, ScrollText } from 'lucide-react';
import type { EntryKind } from '@shull/shared-types';

export function KindIcon({ kind, size = 18 }: { kind: EntryKind; size?: number }) {
  const p = { size, className: `kind-icon ${kind}`, 'aria-hidden': true } as const;
  switch (kind) {
    case 'folder': return <Folder {...p} />;
    case 'document': return <FileText {...p} />;
    case 'presentation': return <Presentation {...p} />;
    case 'spreadsheet': return <FileSpreadsheet {...p} />;
    case 'pdf': return <FileType2 {...p} />;
    case 'image': return <FileImage {...p} />;
    case 'text': return <ScrollText {...p} />;
    case 'archive': return <FileArchive {...p} />;
    default: return <File {...p} />;
  }
}
