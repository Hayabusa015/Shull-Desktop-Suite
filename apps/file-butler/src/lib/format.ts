export function bytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const u = ['KB', 'MB', 'GB', 'TB'];
  let i = -1;
  do { n /= 1024; i++; } while (n >= 1024 && i < u.length - 1);
  return `${n < 10 ? n.toFixed(1) : Math.round(n)} ${u[i]}`;
}
const dtf = new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
export const when = (ms: number | null | undefined) => (ms == null ? '—' : dtf.format(new Date(ms)));
const timeOnly = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const dayOnly = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
const dayYear = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
/** A date for a narrow column: the time if it was today, the day this year, the year only when it isn't this one. */
export const whenShort = (ms: number | null | undefined, now = new Date()) => {
  if (ms == null) return '—';
  const d = new Date(ms);
  return d.toDateString() === now.toDateString() ? timeOnly.format(d) : d.getFullYear() === now.getFullYear() ? dayOnly.format(d) : dayYear.format(d);
};
export const whenIso = (iso: string) => dtf.format(new Date(iso));
export const KIND_LABEL: Record<string, string> = {
  folder: 'Folder', document: 'Document', presentation: 'Presentation', spreadsheet: 'Spreadsheet', pdf: 'PDF', image: 'Image', text: 'Text', archive: 'Archive', other: 'Other',
};
export function joinPath(root: string, rel: string): string {
  const sep = root.includes('\\') ? '\\' : '/';
  return rel ? `${root.replace(/[\\/]+$/, '')}${sep}${rel.split('/').join(sep)}` : root;
}
