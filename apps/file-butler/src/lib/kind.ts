import type { EntryKind } from '@shull/shared-types';

/** The entry kind for a bare file name (mirrors file-registry's `kind_for`). */
export function kind(name: string): EntryKind {
  const ext = (name.split('.').pop() ?? '').toLowerCase();
  if (ext === 'pdf') return 'pdf';
  if (['doc', 'docx', 'docm', 'odt', 'rtf'].includes(ext)) return 'document';
  if (['ppt', 'pptx', 'pptm', 'odp'].includes(ext)) return 'presentation';
  if (['xls', 'xlsx', 'xlsm', 'ods', 'csv'].includes(ext)) return 'spreadsheet';
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'heic'].includes(ext)) return 'image';
  if (['txt', 'md'].includes(ext)) return 'text';
  if (['zip', '7z', 'rar'].includes(ext)) return 'archive';
  return 'other';
}
