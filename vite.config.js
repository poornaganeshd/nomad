import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, createReadStream, existsSync } from 'fs'
import { resolve, dirname } from 'path'

// Replaces the hard-coded CACHE_NAME version in sw.js at build time so
// developers never have to manually bump it. Each production build gets a
// unique base-36 timestamp; cache invalidation is guaranteed automatically.
const injectSwVersion = () => ({
  name: 'inject-sw-version',
  closeBundle() {
    const ver = Date.now().toString(36);
    try {
      const p = resolve('dist', 'sw.js');
      writeFileSync(p, readFileSync(p, 'utf8').replace(/nomad-app-v[\w-]+/, `nomad-app-${ver}`));
    } catch { /* no dist/sw.js during dev — safe to ignore */ }
  },
});

// The on-device receipt photo reader (tesseract.js) runs entirely from our own
// origin: its worker, its WebAssembly core and the English language data are
// served from /ocr/ instead of a CDN, so nothing about a receipt leaves the
// phone and the CSP needs no third-party script host. The files come straight
// from node_modules (dev: served by a middleware; build: copied into dist/ocr/),
// so they track the installed versions and are never committed. Fetched only
// when someone reads a photo; tesseract caches the language data in IndexedDB.
export const OCR_FILES = {
  'worker.min.js': 'node_modules/tesseract.js/dist/worker.min.js',
  'core/tesseract-core-lstm.wasm.js': 'node_modules/tesseract.js-core/tesseract-core-lstm.wasm.js',
  'core/tesseract-core-simd-lstm.wasm.js': 'node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm.js',
  'core/tesseract-core-relaxedsimd-lstm.wasm.js': 'node_modules/tesseract.js-core/tesseract-core-relaxedsimd-lstm.wasm.js',
  'lang/eng.traineddata.gz': 'node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz',
};
const ocrAssets = () => ({
  name: 'ocr-assets',
  configureServer(server) {
    server.middlewares.use('/ocr', (req, res, next) => {
      const rel = decodeURIComponent((req.url || '').split('?')[0]).replace(/^\//, '');
      const src = OCR_FILES[rel];
      if (!src || !existsSync(src)) return next();
      // .gz is sent as the raw file (no Content-Encoding): tesseract gunzips it itself.
      res.setHeader('Content-Type', rel.endsWith('.js') ? 'text/javascript' : 'application/octet-stream');
      createReadStream(src).pipe(res);
    });
  },
  closeBundle() {
    if (!existsSync('dist')) return;
    for (const [rel, src] of Object.entries(OCR_FILES)) {
      const out = resolve('dist', 'ocr', rel);
      mkdirSync(dirname(out), { recursive: true });
      copyFileSync(src, out);
    }
  },
});

export default defineConfig({
  plugins: [react(), injectSwVersion(), ocrAssets()],
  server: {
    hmr: { protocol: "ws", host: "localhost" }
  },
  build: {
    rollupOptions: {
      output: {
        entryFileNames: `assets/[name]-[hash]-${Date.now()}.js`,
      }
    }
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: [],
    exclude: ['**/node_modules/**', '**/dist/**', 'e2e/**'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html'],
      include: ['src/**/*.{js,jsx}', 'api/**/*.ts'],
      exclude: ['src/main.jsx', 'src/App.css', 'src/index.css'],
    },
  },
})