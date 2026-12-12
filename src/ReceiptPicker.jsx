import { useState, useRef, useImperativeHandle, forwardRef, useEffect } from "react";
import { uploadReceipt } from "./receiptUpload";
import { FilePdf } from "@phosphor-icons/react";
import { IconX } from "@tabler/icons-react";

// Inline icons: each phosphor icon ships six weights, and this module is in
// the main chunk.
const Ico = ({ d }) => <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>;
const CameraIco = () => <Ico d={<><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" /><circle cx="12" cy="13" r="4" /></>} />;
const PhotosIco = () => <Ico d={<><rect x="3" y="3" width="18" height="18" rx="2" /><circle cx="8.5" cy="8.5" r="1.5" /><polyline points="21 15 16 10 5 21" /></>} />;
const ClipIco = () => <Ico d={<path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" />} />;

const ScanIco = () => <Ico d={<><path d="M3 7V5a2 2 0 0 1 2-2h2" /><path d="M17 3h2a2 2 0 0 1 2 2v2" /><path d="M21 17v2a2 2 0 0 1-2 2h-2" /><path d="M7 21H5a2 2 0 0 1-2-2v-2" /><line x1="7" y1="9" x2="17" y2="9" /><line x1="7" y1="12" x2="17" y2="12" /><line x1="7" y1="15" x2="13" y2="15" /></>} />;

const MAX = 5;

// Read any File (PDF, image) as raw base64. Used for sending PDFs to the
// AI provider as-is — Gemini's OpenAI-compat layer accepts application/pdf.
function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => {
      const result = String(fr.result || "");
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    fr.onerror = () => reject(new Error("File read failed."));
    fr.readAsDataURL(file);
  });
}

// Compress a File (image) to JPEG base64. Same algorithm previously inlined
// in getFirstImageData — now shared with getAllItemsData.
function compressImage(file, maxPx = 800, quality = 0.7) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        if (!img.width || !img.height) { URL.revokeObjectURL(url); reject(new Error("Image has zero dimensions.")); return; }
        const scale = Math.min(1, maxPx / Math.max(img.width, img.height));
        const w = Math.round(img.width * scale);
        const h = Math.round(img.height * scale);
        const canvas = document.createElement("canvas");
        canvas.width = w; canvas.height = h;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, w, h);
        const dataUrl = canvas.toDataURL("image/jpeg", quality);
        URL.revokeObjectURL(url);
        const base64 = dataUrl.replace(/^data:image\/jpeg;base64,/, "");
        resolve({ imageBase64: base64, mimeType: "image/jpeg" });
      } catch (e) { URL.revokeObjectURL(url); reject(e); }
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Image load failed.")); };
    img.src = url;
  });
}

const ReceiptPicker = forwardRef(function ReceiptPicker({ cloudinaryEnabled = true, onScan = null, scanning = false, accent = "var(--acc)" }, ref) {
  const [items, setItems]       = useState([]); // { id, file, localUrl }
  const cameraRef  = useRef();
  const galleryRef = useRef();
  // Track the latest items in a ref so the unmount cleanup sees them.
  const itemsRef = useRef(items);
  itemsRef.current = items;

  // Revoke any outstanding object URLs when the picker unmounts so blobs from
  // an abandoned Add form don't linger in memory until page reload.
  useEffect(() => () => { itemsRef.current.forEach(it => URL.revokeObjectURL(it.localUrl)); }, []);

  // ── Exposed to parent via ref ──────────────────────────────────
  useImperativeHandle(ref, () => ({
    // Upload all pending files, return array of Cloudinary URLs.
    // Throws on any failure so the caller can surface a clear error
    // toast and keep the picker state intact for retry.
    async upload() {
      if (items.length === 0) return [];
      const results = await Promise.allSettled(items.map(it => uploadReceipt(it.file)));
      const failed = results.filter(r => r.status === "rejected");
      if (failed.length > 0) {
        const reason = failed[0].reason?.message || "Upload failed";
        const msg = failed.length === items.length
          ? `Receipt upload failed: ${reason}`
          : `${failed.length} of ${items.length} receipts failed to upload: ${reason}`;
        throw new Error(msg);
      }
      return results.map(r => r.value);
    },
    clear() {
      setItems(prev => { prev.forEach(it => URL.revokeObjectURL(it.localUrl)); return []; });
    },
    // Compress first non-PDF item to base64 for OCR. Returns { imageBase64, mimeType } or null.
    async getFirstImageData(maxPx = 800, quality = 0.7) {
      const it = items.find(x => !x.isPdf);
      if (!it) return null;
      return compressImage(it.file, maxPx, quality);
    },
    // Returns base64 payloads for EVERY attached item — compressed JPEG for
    // images, raw base64 for PDFs (vision models that accept PDF, e.g. Gemini,
    // will handle them; others fail and the waterfall falls through). Each
    // entry is { imageBase64, mimeType }. Skips items that fail to load.
    async getAllItemsData(maxPx = 800, quality = 0.7) {
      const out = [];
      for (const it of items) {
        try {
          if (it.isPdf) {
            const base64 = await fileToBase64(it.file);
            if (base64) out.push({ imageBase64: base64, mimeType: "application/pdf" });
          } else {
            const data = await compressImage(it.file, maxPx, quality);
            out.push(data);
          }
        } catch { /* skip unreadable item */ }
      }
      return out;
    },
    get files() { return items.map(it => it.file); },
    get count() { return items.length; },
    get hasImage() { return items.some(x => !x.isPdf); },
    get hasAny()   { return items.length > 0; },
  }));

  // ── Helpers ────────────────────────────────────────────────────
  const addFiles = (fileList) => {
    const next = Array.from(fileList).slice(0, MAX - items.length).map(file => ({
      id: Math.random().toString(36).slice(2),
      file,
      localUrl: URL.createObjectURL(file),
      isPdf: file.type === "application/pdf",
    }));
    setItems(prev => [...prev, ...next]);
  };

  const remove = (id) => {
    setItems(prev => {
      const it = prev.find(x => x.id === id);
      if (it) URL.revokeObjectURL(it.localUrl);
      return prev.filter(x => x.id !== id);
    });
  };

  const canAdd = items.length < MAX;

  // ── Render ─────────────────────────────────────────────────────
  // One row in the form, like an attachment cell (SAP Fiori / iOS Mail):
  // a label, the three sources as small buttons (no hidden menu), and a
  // thumbnail strip once something is attached. It works without Cloudinary:
  // uploadReceipt() falls back to a compressed copy kept on this device.
  const src = { height: 32, padding: "0 10px", borderRadius: 100, border: "1.5px solid var(--border)", background: "transparent", color: "var(--ts)", fontFamily: "var(--font-h)", fontSize: 12, fontWeight: 700, display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 5, cursor: "pointer", flexShrink: 0, whiteSpace: "nowrap", boxSizing: "border-box", position: "relative", overflow: "hidden" };
  const hidden = { position: "absolute", inset: 0, opacity: 0, width: "100%", height: "100%", cursor: "pointer" };
  const onPick = e => { if (e.target.files?.length) addFiles(e.target.files); e.target.value = ""; };
  return (
    <div style={{ textAlign: "left" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, minHeight: 52, padding: "8px 14px", boxSizing: "border-box" }}>
        <span style={{ fontFamily: "var(--font-h)", fontSize: 13, fontWeight: 700, color: "var(--text)", flexShrink: 0, flex: 1, minWidth: 0 }}>
          Receipt
        </span>
        {canAdd ? <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
          <label style={src} aria-label="Take a photo of the receipt">
            <CameraIco />Camera
            <input ref={cameraRef} type="file" accept="image/*" capture="environment" onChange={onPick} style={hidden} tabIndex={-1} />
          </label>
          <label style={src} aria-label="Choose receipt photos">
            <PhotosIco />Photos
            <input ref={galleryRef} type="file" accept="image/*" multiple onChange={onPick} style={hidden} tabIndex={-1} />
          </label>
          <label style={src} aria-label="Attach a PDF or file">
            <ClipIco />File
            <input type="file" accept="image/*,application/pdf" multiple onChange={onPick} style={hidden} tabIndex={-1} />
          </label>
        </div> : <span style={{ fontSize: 11.5, fontFamily: "var(--font-b)", color: "var(--muted)" }}>That's the most for one entry</span>}
      </div>
      {items.length > 0 && (
        <div style={{ padding: "0 14px 12px" }}>
          <div style={{ display: "flex", gap: 8, overflowX: "auto", scrollbarWidth: "none" }}>
            {items.map((it, i) => (
              <div key={it.id} style={{ position: "relative", width: 56, height: 56, borderRadius: 12, overflow: "hidden", border: "1px solid var(--border)", flexShrink: 0, background: "var(--bg)", display: "flex", alignItems: "center", justifyContent: "center" }}>
                {it.isPdf ? <FilePdf size={26} color="var(--muted)" /> : <img src={it.localUrl} alt={`Receipt ${i + 1}`} style={{ width: "100%", height: "100%", objectFit: "cover" }} />}
                <button onClick={() => remove(it.id)} aria-label={`Remove receipt ${i + 1}`} style={{ position: "absolute", top: 3, right: 3, width: 20, height: 20, borderRadius: "50%", background: "rgba(0,0,0,0.55)", border: "none", color: "#fff", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", padding: 0 }}><IconX size={11} stroke={3} /></button>
              </div>
            ))}
          </div>
          <div style={{ marginTop: 8, display: "flex", alignItems: "center", gap: 10 }}>
            <span style={{ flex: 1, minWidth: 0, fontSize: 11, fontFamily: "var(--font-b)", color: "var(--muted)", lineHeight: 1.4 }}>{items.length} of {MAX} attached{cloudinaryEnabled ? "" : " · saved on this device"}</span>
            {/* Reads the receipt ON THE DEVICE and fills the amount, note, date and items. Nothing is sent anywhere. */}
            {onScan && <button onClick={() => onScan(items.map(it => it.file))} disabled={scanning} style={{ ...src, borderColor: accent, color: accent, cursor: scanning ? "default" : "pointer", opacity: scanning ? 0.7 : 1 }}><ScanIco />{scanning ? (typeof scanning === "string" ? scanning : "Reading…") : "Read receipt"}</button>}
          </div>
        </div>
      )}
    </div>
  );
});

export default ReceiptPicker;
