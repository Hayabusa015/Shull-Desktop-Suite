/* Files dragged in from Explorer while these screens are in Content Factory's window. A page is given the files
 * themselves and never where they are, so that window keeps a copy of them in the temp folder while File Butler
 * imports it, and clears it away afterwards. */
import type { ExternalDrop } from './api';
import { ask } from './link';

type Dropped = { path: string; file: File };
const MOST = 500 * 1024 * 1024;

async function under(entry: FileSystemEntry, into: Dropped[]) {
  const path = entry.fullPath.replace(/^\//, '');
  if (entry.isFile) {
    into.push({ path, file: await new Promise<File>((ok, no) => (entry as FileSystemFileEntry).file(ok, no)) });
    return;
  }
  const reader = (entry as FileSystemDirectoryEntry).createReader();
  for (;;) { // a hundred at a time, until there are none left
    const some = await new Promise<FileSystemEntry[]>((ok, no) => reader.readEntries(ok, no));
    if (!some.length) return;
    for (const e of some) await under(e, into);
  }
}

const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');

export function onPageDrop(cb: (e: ExternalDrop) => void | Promise<void>, onError: (e: unknown) => void): () => void {
  const over = (e: DragEvent) => { if (hasFiles(e)) cb({ type: 'over', x: e.clientX, y: e.clientY }); };
  const leave = (e: DragEvent) => { if (!e.relatedTarget) cb({ type: 'leave' }); };
  const drop = async (e: DragEvent) => {
    if (!hasFiles(e)) return;
    // Both have to be read before anything is awaited: the browser empties them.
    const { clientX: x, clientY: y } = e;
    const items = [...e.dataTransfer!.items].filter((i) => i.kind === 'file').map((i) => [i.webkitGetAsEntry(), i.getAsFile()] as const);
    try {
      const files: Dropped[] = [];
      for (const [entry, file] of items) {
        if (entry) await under(entry, files);
        else if (file) files.push({ path: file.name, file }); // dragged out of a program, not a folder
      }
      if (files.reduce((n, f) => n + f.file.size, 0) > MOST) throw new Error('That is more than 500 MB. Use Import, or put the files in the library folder in Explorer.');
      if (!files.length) return cb({ type: 'leave' });
      const kept = await ask<{ folder: string; paths: string[] }>('keep_dropped', { files });
      try { await cb({ type: 'drop', x, y, paths: kept.paths }); } finally { ask('forget_dropped', { folder: kept.folder }).catch(() => {}); }
    } catch (err) {
      cb({ type: 'leave' });
      onError(err);
    }
  };
  window.addEventListener('dragover', over);
  window.addEventListener('dragleave', leave);
  window.addEventListener('drop', drop);
  return () => {
    window.removeEventListener('dragover', over);
    window.removeEventListener('dragleave', leave);
    window.removeEventListener('drop', drop);
  };
}
