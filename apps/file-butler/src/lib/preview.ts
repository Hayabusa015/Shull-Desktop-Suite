/* Previews: images through the scoped asset protocol, the first page of PDFs through pdf.js, and for
 * Office files the embedded thumbnail, the Windows Shell thumbnail, or a LibreOffice PDF. Cached per path. */
import type { Entry } from '@shull/shared-types';
import { api, imageUrl, isTauri } from '../api';
import { joinPath } from './format';

const cache = new Map<string, Promise<string | null>>();
let pdfjs: Promise<typeof import('pdfjs-dist')> | null = null;

async function pdfFirstPage(url: string, width: number): Promise<string | null> {
  pdfjs ??= import('pdfjs-dist').then(async (m) => {
    const worker = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
    m.GlobalWorkerOptions.workerSrc = worker;
    return m;
  });
  const m = await pdfjs;
  const doc = await m.getDocument({ url, isEvalSupported: false }).promise;
  try {
    const page = await doc.getPage(1);
    const v = page.getViewport({ scale: 1 });
    const scale = (width * 2) / v.width;
    const vp = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(vp.width);
    canvas.height = Math.ceil(vp.height);
    await page.render({ canvasContext: canvas.getContext('2d')!, viewport: vp }).promise;
    return canvas.toDataURL('image/jpeg', 0.85);
  } finally {
    doc.destroy();
  }
}

/** A preview image URL for an entry, or null when there is none to show. */
export function previewFor(entry: Entry, root: string, width = 200): Promise<string | null> {
  if (!isTauri) return Promise.resolve(null);
  const key = `${entry.path}|${entry.modified}|${width > 240 ? 'l' : 's'}`;
  let p = cache.get(key);
  if (!p) {
    const abs = joinPath(root, entry.path);
    p = (async () => {
      try {
        if (entry.kind === 'image') return await imageUrl(abs);
        if (entry.kind === 'pdf') { const u = await imageUrl(abs); return u ? await pdfFirstPage(u, width) : null; }
        if (entry.kind === 'presentation' || entry.kind === 'document' || entry.kind === 'spreadsheet') {
          // Office's own thumbnail, else Windows Explorer's, else a LibreOffice PDF (if installed).
          const pv = await api.officePreview(entry.path, width > 240 ? 512 : 256);
          if (pv.kind === 'image') return pv.url;
          if (pv.kind === 'pdf') { const u = await imageUrl(joinPath(root, pv.path)); return u ? await pdfFirstPage(u, width) : null; }
          return null;
        }
      } catch { /* a broken or locked file simply has no preview */ }
      return null;
    })();
    cache.set(key, p);
  }
  return p;
}
