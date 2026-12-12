// receiptScan.js — read a receipt's text on the device, and split one bill
// into per-category items. No network, no AI.
//
// Where the text comes from is the caller's business: a PDF / e-receipt goes
// through pdfText.js (pdfjs, already a lazy chunk). This module only reads
// TEXT, so it is pure and fully testable.
//
// Two jobs:
//   parseReceiptText — merchant, date, total and line items out of a receipt's
//                      text, by layout heuristics (every receipt prints "item
//                      … amount" rows and a TOTAL row).
//   splitBillRows    — turn the items you kept into the expense rows that get
//                      saved: one per item, plus "the rest of the bill"
//                      (tax, delivery, anything not itemised), summing to the
//                      bill's total to the paisa.
//
// Pure module: no storage, no clock (pass `today`), no side effects.

import { parseAmount } from "./txParsers";
import { distributeByWeights, roundMoney } from "./financeUtils";

// A money token at the END of a line: "₹1,234.50", "Rs. 99", "120.00", "1,20,000".
// The line total sits in the last column on every receipt layout we've seen.
const TRAILING_MONEY = /(?:₹|rs\.?|inr)?\s*(-?\d{1,3}(?:,\d{2,3})+(?:\.\d{1,2})?|-?\d+(?:\.\d{1,2})?)\s*(?:\/-)?\s*(?:cr|dr)?\s*$/i;

// Rows that are NOT things you bought. Anything matching here is left to the
// "rest of the bill" (taxes, fees) or ignored (payment lines, change).
const NOT_ITEM = /\b(sub\s*-?\s*total|total|grand|net\s*(amount|payable|total)|amount\s*(paid|payable|due)|balance|bill\s*amount|to\s*pay|payable|round(ing)?\s*off|round\s*off|tax|gst|cgst|sgst|igst|utgst|vat|cess|service\s*(charge|tax)|discount|savings?|you\s*saved|coupon|offer|promo|cashback|change|tender(ed)?|cash|card|upi|paid\s*(by|via|using)|visa|mastercard|rupay|wallet|tip|qty|quantity|items?\s*count|no\.?\s*of\s*items|invoice|bill\s*no|receipt\s*no|order\s*(id|no)|gstin|fssai|cin|pan|phone|mobile|tel|date|time|table|cashier|server|token|kot|hsn|sac|mrp|rate|price|description|particulars|thank|visit|delivery\s*(fee|charge)|packaging|packing|platform\s*fee|convenience|handling|surge)\b/i;

// The rows that state the bill's total, best first. A receipt can print
// several ("Total 450", "Grand Total 472.50", "Amount Paid 472.50"); the more
// specific label wins over a bare "Total".
const TOTAL_LABELS = [
  /\bgrand\s*total\b/i,
  /\b(net\s*(amount|payable|total)|amount\s*(paid|payable|due)|total\s*(amount|payable|due|paid)|bill\s*(amount|total)|order\s*total|to\s*pay|you\s*pay|total\s*inr)\b/i,
  /\btotal\b/i,
];
const NOT_TOTAL = /\b(sub\s*-?\s*total|total\s*(items?|qty|quantity|savings?|discount|tax|gst|mrp))\b/i;

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };

const pad = (n) => String(n).padStart(2, "0");
const validDate = (y, m, d) => {
  if (!(y > 1990 && y < 2200 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null;
  const dt = new Date(y, m - 1, d, 12);
  if (dt.getMonth() !== m - 1) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
};
const fullYear = (y) => (y < 100 ? 2000 + y : y);

/** The first plausible date in the text, as YYYY-MM-DD. Indian order: DD/MM first. */
export function findReceiptDate(text, today) {
  const lines = String(text || "").split(/\r?\n/);
  for (const line of lines) {
    let m = line.match(/\b(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\b/);
    if (m) { const k = validDate(+m[1], +m[2], +m[3]); if (k && (!today || k <= today)) return k; }
    m = line.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})\b/);
    if (m) {
      const y = fullYear(+m[3]);
      const k = validDate(y, +m[2], +m[1]) || validDate(y, +m[1], +m[2]);
      if (k && (!today || k <= today)) return k;
    }
    m = line.match(/\b(\d{1,2})(?:st|nd|rd|th)?[\s-]*([A-Za-z]{3,9})[,\s-]*(\d{2,4})\b/);
    if (m && MONTHS[m[2].slice(0, 4).toLowerCase()] !== undefined) {
      const mo = MONTHS[m[2].toLowerCase().slice(0, 3)] || MONTHS[m[2].toLowerCase().slice(0, 4)];
      const k = mo && validDate(fullYear(+m[3]), mo, +m[1]);
      if (k && (!today || k <= today)) return k;
    }
    m = line.match(/\b([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b/);
    if (m) {
      const mo = MONTHS[m[1].toLowerCase().slice(0, 3)];
      const k = mo && validDate(+m[3], mo, +m[2]);
      if (k && (!today || k <= today)) return k;
    }
  }
  return null;
}

// Money at the end of a line, or null. Refuses things that only look like
// money: a phone number, a 6-digit PIN code, an invoice number.
function trailingAmount(line) {
  const m = line.match(TRAILING_MONEY);
  if (!m) return null;
  const raw = m[1];
  const digits = raw.replace(/[^\d]/g, "");
  if (!raw.includes(".") && !raw.includes(",") && digits.length >= 6) return null;
  const n = parseAmount(raw);
  if (!Number.isFinite(n) || n === 0) return null;
  return { amount: roundMoney(Math.abs(n)), negative: n < 0, index: m.index };
}

// The words before the amount, without quantity / rate columns or a row number:
// "2 x Masala Dosa 60.00 120.00" → "Masala Dosa".
function itemName(line, cut) {
  let s = line.slice(0, cut);
  s = s.replace(/(?:₹|rs\.?|inr)?\s*-?\d[\d,]*(?:\.\d{1,2})?\s*$/i, "");
  s = s.replace(/(?:₹|rs\.?|inr)?\s*-?\d[\d,]*(?:\.\d{1,2})?\s*$/i, "");
  s = s.replace(/\s+(?:x|×|@|nos?\.?|pcs?\.?|qty)\s*\d*\s*$/i, "");
  s = s.replace(/^\s*(?:\d{1,3}[.)]\s+|#\d+\s+)/, "");
  s = s.replace(/^\s*\d+\s*(?:x|×|nos?\.?|pcs?\.?)\s+/i, "");
  s = s.replace(/\s+\d+\s*(?:x|×)?\s*$/i, "");
  s = s.replace(/[|:*•·.\-–_]+\s*$/g, "").replace(/^[|:*•·.\-–_\s]+/, "");
  return s.replace(/\s+/g, " ").trim();
}

const letters = (s) => (String(s).match(/\p{L}/gu) || []).length;

/**
 * Read a receipt's text. Returns
 *   { merchant, date, total, items: [{ name, amount }] }
 * with null / [] for anything it could not find. Never throws.
 */
export function parseReceiptText(text, { today = null } = {}) {
  const lines = String(text || "")
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  const out = { merchant: null, date: findReceiptDate(lines.join("\n"), today), total: null, items: [] };
  if (!lines.length) return out;

  // Merchant: the first line near the top that reads like a name — mostly
  // letters, not a heading like "TAX INVOICE", not an address or a number row.
  for (const l of lines.slice(0, 6)) {
    if (letters(l) < 3) continue;
    if (/\b(tax\s*invoice|invoice|receipt|bill\s*of\s*supply|cash\s*memo|estimate|welcome|original|duplicate|copy|gstin|fssai|phone|mobile|tel|order\s*(id|no)|date)\b/i.test(l)) continue;
    const digits = (l.match(/\d/g) || []).length;
    if (digits > letters(l) / 2) continue;
    out.merchant = l.replace(/[*=_~]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);
    break;
  }

  // Total: the most specific total label with an amount on its row (or on the
  // next row — some layouts print the label and the figure on two lines).
  for (const label of TOTAL_LABELS) {
    for (let i = lines.length - 1; i >= 0 && out.total == null; i--) {
      const l = lines[i];
      if (!label.test(l) || NOT_TOTAL.test(l)) continue;
      const a = trailingAmount(l) || (lines[i + 1] && letters(lines[i + 1]) === 0 ? trailingAmount(lines[i + 1]) : null);
      if (a && !a.negative) out.total = a.amount;
    }
    if (out.total != null) break;
  }

  // Items: "words … amount" rows that are not totals, taxes, fees or payment
  // lines. Stop at the first total row — anything under it is the payment block.
  const items = [];
  for (const l of lines) {
    if (TOTAL_LABELS.some((r) => r.test(l)) && !NOT_TOTAL.test(l) && trailingAmount(l)) break;
    if (NOT_ITEM.test(l)) continue;
    const a = trailingAmount(l);
    if (!a || a.negative) continue;
    const name = itemName(l, a.index);
    if (letters(name) < 2) continue;
    if (out.merchant && name === out.merchant) continue;
    items.push({ name: name.slice(0, 60), amount: a.amount });
  }

  // No labelled total: the largest amount on the receipt is the best guess.
  if (out.total == null) {
    let best = 0;
    for (const l of lines) { const a = trailingAmount(l); if (a && !a.negative && a.amount > best) best = a.amount; }
    if (best > 0) out.total = best;
  }

  // Items only count when they make sense against the total: two or more, and
  // not adding up to wildly more than the bill (a mis-read column).
  const sum = roundMoney(items.reduce((t, it) => t + it.amount, 0));
  if (items.length >= 2 && (!out.total || sum <= out.total * 1.6)) out.items = items;
  return out;
}

/** Sum of the amounts typed into the split rows (strings or numbers). */
export function itemsTotal(items) {
  return roundMoney((items || []).reduce((t, it) => { const n = parseAmount(String(it.amount ?? "")); return t + (Number.isFinite(n) && n > 0 ? n : 0); }, 0));
}

/**
 * What a split bill saves as.
 *
 *   items   — [{ name, amount, categoryId }] in the bill's own currency
 *   total   — the bill's amount in that currency (what you typed at the top)
 *   inrTotal— the same in rupees (equal to total unless a foreign currency)
 *   restCategoryId — where the rest of the bill goes
 *
 * Returns { ok, rows: [{ name, amount (INR), categoryId, rest? }], over }.
 * `over` is how much the items exceed the total; then ok is false and nothing
 * should be saved. The INR parts come from one largest-remainder split, so
 * they add up to inrTotal exactly — a paisa of drift here would leave the
 * expense rows and the bill disagreeing forever.
 */
export function splitBillRows({ items = [], total = 0, inrTotal = null, restCategoryId = "other", restName = "Rest of the bill" } = {}) {
  const t = roundMoney(Number(total) || 0);
  const inr = roundMoney(inrTotal == null ? t : Number(inrTotal) || 0);
  const kept = (items || [])
    .map((it) => ({ name: String(it.name || "").trim(), amount: (() => { const n = parseAmount(String(it.amount ?? "")); return Number.isFinite(n) && n > 0 ? roundMoney(n) : 0; })(), categoryId: it.categoryId || restCategoryId }))
    .filter((it) => it.amount > 0);
  const sum = roundMoney(kept.reduce((s, it) => s + it.amount, 0));
  if (!(t > 0)) return { ok: false, rows: [], over: 0 };
  if (sum - t > 0.004) return { ok: false, rows: [], over: roundMoney(sum - t) };
  const rest = roundMoney(t - sum);
  const parts = [...kept, ...(rest > 0 ? [{ name: restName, amount: rest, categoryId: restCategoryId, rest: true }] : [])];
  const inrParts = distributeByWeights(inr, parts.map((p) => p.amount));
  return { ok: true, over: 0, rows: parts.map((p, i) => ({ ...p, amount: inrParts[i] })) };
}

// Text read from a PHOTO (tesseract) rather than a PDF. Its English model has
// no ₹ glyph, so a printed "₹120" usually comes back with a look-alike glued to
// the number ("%120", "X120", "Z120", "F120", "&120"). Strip those so the
// amount reads as 120. A "2" is the other common misread, and it can't be told
// apart from a real digit, so it is left alone (the form asks the user to check).
export function cleanOcrText(text) {
  return String(text || "")
    .split(/\r?\n/)
    .map((l) => l.replace(/(^|[\s:(])[%XxZzF&]\s?(?=\d)/g, "$1").replace(/[|]/g, " ").replace(/[ \t]+/g, " ").trim())
    .filter(Boolean)
    .join("\n");
}
