import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/* The same screens, built to be the Files tab of Content Factory's window (src/link.ts). They are published with
 * it under files/ (apps/content-factory/publish.json), so names stay the same from one build to the next, and
 * every address is relative. */
export default defineConfig({
  plugins: [
    react(),
    // The files come from the same place as the page, and a style sheet asked for with "crossorigin" doesn't load there.
    { name: 'plain-links', transformIndexHtml: (html) => html.replace(/ crossorigin/g, '') },
  ],
  clearScreen: false,
  base: './',
  build: {
    target: 'es2022',
    outDir: 'dist-files',
    emptyOutDir: true,
    assetsInlineLimit: 0,
    modulePreload: false,
    rollupOptions: { output: { entryFileNames: 'app.mjs', chunkFileNames: '[name].mjs', assetFileNames: '[name][extname]' } },
  },
});
