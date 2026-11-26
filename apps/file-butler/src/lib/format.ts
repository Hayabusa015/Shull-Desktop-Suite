export function bytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const u = ['KB', 'MB', 'GB', 'TB'];
  let i = -1;
  do { n /= 1024; i++; } while (n >= 1024 && i < u.length - 1);
  return `${n < 10 ? n.toFixed(1) : Math.round(n)} ${u[i]}`;
}
const dtf = new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
export const when = (ms: number | null | undefined) => (ms == null ? '—' : dtf.format(new Date(ms)));
export const whenIso = (iso: string) => dtf.format(new Date(iso));
export const KIND_LABEL: Record<string, string> = {
  folder: 'Folder', document: 'Document', presentation: 'Presentation', spreadsheet: 'Spreadsheet', pdf: 'PDF', image: 'Image', text: 'Text', archive: 'Archive', other: 'Other',
};
export function joinPath(root: string, rel: string): string {
  const sep = root.includes('\\') ? '\\' : '/';
  return rel ? `${root.replace(/[\\/]+$/, '')}${sep}${rel.split('/').join(sep)}` : root;
}
