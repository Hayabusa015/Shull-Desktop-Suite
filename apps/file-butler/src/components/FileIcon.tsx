/* File-type badges like Office's own icon colours, from tokens; folders in Sand; course icons for courses. */
import { Atom, File, FileArchive, FileImage, FlaskConical, Folder, FolderOpen, Mountain, ScrollText } from '../lib/icons';
import type { EntryKind } from '@shull/shared-types';

export function CourseIcon({ course, size = 20 }: { course: string | null | undefined; size?: number }) {
  const p = { size, className: 'cicon', 'aria-hidden': true } as const;
  if (course === 'chemistry') return <FlaskConical {...p} />;
  if (course === 'physics') return <Atom {...p} />;
  if (course === 'geology') return <Mountain {...p} />;
  return <Folder {...p} />;
}

export function FileIcon({ kind, open, size = 28 }: { kind: EntryKind; open?: boolean; size?: number }) {
  if (kind === 'folder') {
    // A tinted body under a crisp outline: Phosphor's own duotone only shades the tab.
    const F = open ? FolderOpen : Folder;
    return <span className="ficon folder" aria-hidden><F size={size - 2} weight="fill" className="ff" /><F size={size - 2} className="fo" /></span>;
  }
  const label: Record<string, string> = { pdf: 'PDF', document: 'W', presentation: 'P', spreadsheet: 'X' };
  if (label[kind]) return <span className={`ficon ${kind}`} style={{ width: size, height: size }} aria-hidden>{label[kind]}</span>;
  const Icon = kind === 'image' ? FileImage : kind === 'text' ? ScrollText : kind === 'archive' ? FileArchive : File;
  return <span className={`ficon ${kind}`} style={{ width: size, height: size }} aria-hidden><Icon size={size - 10} /></span>;
}

export function typeLabel(kind: EntryKind, ext: string): string {
  const m: Record<string, string> = { pdf: 'PDF Document', document: 'Word Document', presentation: 'PowerPoint', spreadsheet: 'Spreadsheet', image: 'Image', text: 'Text', archive: 'Archive' };
  return m[kind] ?? (ext ? `${ext.toUpperCase()} file` : 'File');
}
