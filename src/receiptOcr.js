// On-device text reading for receipt PHOTOS (tesseract.js, WebAssembly).
//
// Nothing leaves the phone: the worker, the WebAssembly core and the English
// language data are all served from this app's own origin under /ocr/ (see the
// `ocrAssets` plugin in vite.config.js), never from a CDN. tesseract.js itself
// is a dynamic import, so it is a lazy chunk that loads only the first time
// someone reads a photo. The language data (~3 MB, the integer "best" English model) is cached in IndexedDB by
// tesseract after that first read, so later reads work offline.
//
// The CSP allows this with 'wasm-unsafe-eval' in script-src (compiling the
// WebAssembly core) and nothing else; workerBlobURL:false keeps the worker on
// a same-origin URL so worker-src needs no blob:.

const MAX_SIDE = 2000;   // long side in px: enough for receipt text, far faster than a 12 MP original
const IDLE_MS = 60000;   // free the worker's memory a minute after the last read

let workerP = null;
let idleTimer = null;
let progressCb = null;

const abs = (p) => new URL(p, window.location.origin).href;

async function getWorker() {
  if (!workerP) {
    workerP = (async () => {
      const { createWorker } = await import("tesseract.js");
      return createWorker("eng", 1, {
        workerPath: abs("/ocr/worker.min.js"),
        corePath: abs("/ocr/core"),
        langPath: abs("/ocr/lang"),
        workerBlobURL: false,
        gzip: true,
        logger: (m) => { if (progressCb) progressCb(m); },
      });
    })().catch((e) => { workerP = null; throw e; });
  }
  return workerP;
}

function scheduleIdle() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(async () => {
    const p = workerP; workerP = null;
    try { (await p)?.terminate(); } catch { /* already gone */ }
  }, IDLE_MS);
}

// A phone photo is often 4000×3000. Shrinking it first makes reading several
// times faster without losing receipt-sized text. Falls back to the original
// file if the browser can't decode it into a canvas.
async function downscale(file) {
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
    if (scale >= 1) { bmp.close?.(); return file; }
    const w = Math.round(bmp.width * scale), h = Math.round(bmp.height * scale);
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    c.getContext("2d").drawImage(bmp, 0, 0, w, h);
    bmp.close?.();
    return await new Promise((res) => c.toBlob((b) => res(b || file), "image/jpeg", 0.92));
  } catch {
    return file;
  }
}

// Map tesseract's progress messages onto one 0–100 figure across all photos:
// the first read also spends time loading the language data.
export function progressPercent(m, index, count) {
  if (!m || typeof m.progress !== "number") return null;
  const part = m.status === "recognizing text" ? m.progress : 0;
  return Math.round(((index + part) / Math.max(1, count)) * 100);
}

// Read the text of each photo, in order. `onProgress(pct)` gets 0–100.
export async function readPhotosText(files, { onProgress } = {}) {
  const imgs = (files || []).filter((f) => f && /^image\//.test(f.type || ""));
  if (!imgs.length) return "";
  clearTimeout(idleTimer);
  const out = [];
  try {
    const w = await getWorker();
    for (let i = 0; i < imgs.length; i++) {
      progressCb = (m) => { const p = progressPercent(m, i, imgs.length); if (p != null) onProgress?.(p); };
      const img = await downscale(imgs[i]);
      const { data } = await w.recognize(img);
      if (data?.text?.trim()) out.push(data.text);
    }
  } finally {
    progressCb = null;
    scheduleIdle();
  }
  return out.join("\n");
}
