/* PDF pages as pictures, for Review. pdf.js is handed in (the page loads it from a CDN at a pinned
 * version; tests load the same version from node_modules). Pages become JPEG data: URLs, which the
 * artifact's image rules allow, so a redraw of the page never loses them. */

export const bytesFromBase64 = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

/**
 * Open a PDF and draw its pages.
 * @returns {{pages: number, images: string[], truncated: boolean}} images has at most maxPages entries
 * @throws if the file isn't a PDF that opens
 */
export async function renderPdf(lib, b64, { scale = 1.4, maxPages = 12, standardFontDataUrl } = {}) {
  const task = lib.getDocument({ data: bytesFromBase64(b64), isEvalSupported: false, ...(standardFontDataUrl ? { standardFontDataUrl } : {}) });
  try {
    const doc = await task.promise;
    const images = [];
    const n = Math.min(doc.numPages, maxPages);
    for (let i = 1; i <= n; i++) {
      const page = await doc.getPage(i);
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, canvas, viewport }).promise;
      images.push(canvas.toDataURL('image/jpeg', 0.85));
      page.cleanup();
    }
    return { pages: doc.numPages, images, truncated: doc.numPages > maxPages };
  } finally {
    try { await task.destroy(); } catch { /* the pictures are made; closing the file is housekeeping */ }
  }
}
