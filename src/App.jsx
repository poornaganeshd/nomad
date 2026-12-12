import { useState, useEffect, useMemo, useRef, useCallback, memo, Fragment, lazy, Suspense } from "react";
import { FilmSlate, ForkKnife, Airplane, GameController, ShoppingCart, MusicNote, Trophy, Confetti, BookOpen, Briefcase, Warning, Wallet, Target, Lightning, Envelope, Sparkle, Lightbulb, ClipboardText, Timer, HandWaving, Robot, Receipt, FilePdf, Trash, Moon, Sun, Scales, Gear, PushPin, Hash, Microphone, CheckCircle, ArrowsLeftRight, CaretLeft, CaretUp, CaretDown, CaretRight, Users, ArrowRight, ArrowUpRight, ArrowDownLeft, ShareNetwork, Compass, Paperclip, PaperPlaneTilt, CopySimple, Bell, BellSimple, BellRinging, PawPrint, Shield, CalendarCheck, HandCoins, CloudWarning, ChartLineUp } from "@phosphor-icons/react";
import { IconCheck, IconHistory, IconChevronRight, IconChevronLeft, IconSend, IconAlertTriangle, IconX, IconClock, IconArrowDown, IconArrowUp, IconPlus, IconPlayerSkipForward, IconPencil, IconSearch } from "@tabler/icons-react";
import { flushSyncQueue, getPendingSyncCount, getPendingSyncSummary, getDeadLetterCount, clearDeadLetter, sendSupabaseRequest, subscribePendingSync, subscribeSyncDrops, isPendingDelete, isPendingUpsert, hasPendingDedupeKey } from "./offlineSync";
import { checkBillReminders, buildReminders } from "./billReminders";
import { putTrash, removeTrash, listTrash, mergeTrash } from "./localTrash";
import { filterResolved, resolveEdge, coverEdgeSplits } from "./untrackedDebts";
import { buildWorkbook, buildStatementHtml, buildFlatCsv } from "./exporters";
import { NOTIFY_KINDS, getNotifications, pushNotifications, markAllRead, dismissNotification, clearNotifications, reconcileNotifications, unreadCount, relTime } from "./notifications";
import { getNtfyConfig, saveNtfyConfig, isNtfyConfigured, publishNtfy } from "./ntfy";
import { isPushSupported, getCurrentSubscription, subscribeDevice, unsubscribeDevice, sendTestPush } from "./webpush";
import { computeStreak, loadStreakStore, saveStreakStore, MILESTONES, FREEZE_CAP } from "./streak";
import { getExchangeRate, saveCurrencyMeta, getCurrencyMeta, getRateMeta, isFresh } from "./currencyConverter";
import { hapticForToast, hapticLight, hapticMedium, hapticSelection, hapticsEnabled, setHapticsEnabled } from "./haptics";
import ReceiptPicker from "./ReceiptPicker";
import { getCredentials, isLocalMode } from "./credentials";
import { uploadReceipt } from "./receiptUpload";
import { COLS } from "./dbCols";
import { mergeRemote, isRecentRow, unionById } from "./syncMerge";
import { computeFinanceScore, scoreLabel } from "./financeScore";
import { redactTransactions, redact } from "./redactor";
import {
  roundMoney, localDateKey, getRecurringDueDate, isRecurringDueToday,
  recurringDaysOverdue, compactMoney, distributeAmount, expenseShareMap, historySortCompare,
  UPI_LITE_MAX_BALANCE, UPI_LITE_DAILY_SPEND, UPI_LITE_MONTHLY_SPEND, exceedsUpiLiteBalance, defaultSettleWalletId, resolveRecCategory, suggestAddDefaults, settlementNetAmount, settlementsCash, cashMatchesExpectation, isSuspiciousExcess, settleWritesIncoming, formatMoney, defaultImportWalletId, pendingIouNet, eventExpenseKeys, eventExpenseIous, catWindowLabel, catCompareWindow, catCompareLabel, categorySpend, spendChange, draftAutoPick, isRecIncome, walletDeltas, overdrawnBy, distributeByWeights, splitWeights, splitIssue, computeBudgets, normalizeBudgetCfg, budgetPeriodLabel, BUDGET_PERIODS, untrackedGroupDebts, goalProgress, balanceTrail, runwayInfo, expenseIouPlan, sameIouPlan,
} from "./financeUtils";
import { monotonePathD, smoothSeries } from "./financeUtils";
import { CAT_MODEL_VERSION, CONFIDENT_ENOUGH, emptyModel, learn as learnCat, predict as predictCat, buildFromHistory, seedFromRules, modelSize } from "./categoryModel";
import { withAlpha, tint } from "./tint";
import { parseAmount, parseVoiceTx, parseBankCsv, parseUpiStatement, htmlStatementToText } from "./txParsers";
import { rankPeople, hasExactPerson, highlightParts, peopleFromSplits, sameName } from "./peopleSearch";
import { matchesQuery, isAmountQuery, matchesMulti } from "./txSearch";
import { extractPdfText, looksLikeText } from "./pdfText";
import { renderChatHtml } from "./chatFormat";
import { buildQueryRows, runQuery, formatQueryFacts, sanitizeQuerySpec, isEmptySpec } from "./chatQuery";
import { buildLedger, reconcile, statementClosingBalance, loadImportedRefs, saveImportedRefs } from "./bankReconcile";
import { useLockBodyScroll } from "./scrollLock";
import { fetchAllRows } from "./sbPaging";

// Code-split the heavy, conditionally-rendered surfaces (Routine sub-app,
// IOU wallet, calendar, credential setup, recharts donut) out of the initial bundle.
// Each lazy component is pre-wrapped in Suspense so every call site stays unchanged.
// If a chunk fetch fails (offline before it was ever downloaded), render a hint
// instead of crashing the whole tree — React.lazy has no built-in error path.
const chunkFailed = () => ({ default: () => <div style={{ padding: 48, textAlign: "center", color: "var(--muted)", fontFamily: "var(--font-h)", fontSize: 13, lineHeight: 1.6 }}>This section isn't downloaded yet.<br />Reconnect, then reload the app.</div> });
const lazyView = (loader, fallback = null) => { const C = lazy(() => loader().catch(chunkFailed)); return function LazyView(props) { return <Suspense fallback={fallback}><C {...props} /></Suspense>; }; };
const viewLoading = <div style={{ padding: 48, textAlign: "center", color: "var(--muted)", fontFamily: "var(--font-h)", fontSize: 13 }}>Loading…</div>;
const RoutineApp = lazyView(() => import("./Routine"), viewLoading);
const CredentialSetup = lazyView(() => import("./CredentialSetup"), viewLoading);
const IOUWallet = lazyView(() => import("./IOUWallet"));
const CalendarView = lazyView(() => import("./CalendarView"));
const CatDonut = lazyView(() => import("./CatDonut"));
const APP = "NOMAD", CUR = "₹";
// Read an /api/* response as JSON without letting a platform error page leak
// into the UI. When a function runs out of time Vercel answers in plain TEXT
// ("An error occurred with your deployment … FUNCTION_INVOCATION_TIMEOUT"), and
// `await r.json()` on that threw "Unexpected token 'A'… is not valid JSON" —
// shown verbatim in a toast, or caught and reported as "Network error — check
// your connection" when the network was fine and the AI was just slow.
const apiJson = async (r) => {
  try { return await r.json(); }
  catch { return { error: r.status === 504 ? "The AI took too long to answer — try again in a moment" : r.status === 413 ? "That's too large to send — try a smaller file" : `The server had a problem (${r.status || "no response"}) — try again` }; }
};
// Use crypto.randomUUID() when available (all modern browsers + Node 14.17+).
// Falls back to a longer random suffix than the previous 4 chars to keep
// collision odds astronomically low even under offline-replay bursts.
const uid = () => {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 12);
};

// Supabase config — localStorage credentials take priority over build-time env vars
const _creds = getCredentials();
const SB_URL = _creds.sbUrl || import.meta.env.VITE_SUPABASE_URL || "";
const SB_KEY = _creds.sbKey || import.meta.env.VITE_SUPABASE_ANON_KEY || "";
const SB_ENABLED = Boolean(_creds.sbUrl && _creds.sbKey);
const sbH = SB_ENABLED ? { "Content-Type": "application/json", "apikey": SB_KEY, "Authorization": `Bearer ${SB_KEY}` } : {};
const localMode = isLocalMode(_creds);
const FETCH_TIMEOUT_MS = 8000;
const fetchWithTimeout = async (url, options = {}, timeoutMs = FETCH_TIMEOUT_MS) => {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
};
const loadLocalBackup = ({ sEx, sInc, sTr, sStl, sCats, sIsrc, sSp, sRec, sEvs, sDm, sWsb, sRecCats }) => {
  try {
    const r = localStorage.getItem("nomad-v5"); if (!r) return;
    const d = JSON.parse(r);
    if (d.expenses) sEx(d.expenses); if (d.incomes) sInc(d.incomes); if (d.transfers) sTr(d.transfers);
    if (d.settlements) sStl(d.settlements); if (d.categories?.length) sCats(d.categories);
    if (d.incomeSources?.length) sIsrc(d.incomeSources); if (d.splits) sSp(d.splits);
    if (d.recurring) sRec(d.recurring); if (d.events) sEvs(d.events); if (d.darkMode !== undefined) sDm(d.darkMode);
    if (d.walletStartBal) sWsb(d.walletStartBal);
    if (d.recCats?.length) sRecCats(d.recCats);
  } catch { }
};

// ── Optimistic-concurrency version cache ─────────────────────────────────────
// Stores the server-stamped updated_at for each row so edits can send
// If-Unmodified-Since and get a 412 if another device wrote first.
const VERSIONS_KEY = "nomad-record-versions-v1";
const saveVersions = (table, rows) => {
  try {
    const store = JSON.parse(localStorage.getItem(VERSIONS_KEY) || "{}");
    rows.forEach(r => { if (r.id && r.updated_at) store[`${table}:${r.id}`] = r.updated_at; });
    localStorage.setItem(VERSIONS_KEY, JSON.stringify(store));
  } catch { /* storage unavailable or quota exceeded — safe to skip */ }
};
const getVersion = (table, id) => {
  try {
    const store = JSON.parse(localStorage.getItem(VERSIONS_KEY) || "{}");
    return store[`${table}:${id}`] ?? null;
  } catch { return null; }
};
// ─────────────────────────────────────────────────────────────────────────────

const SOFT_DELETE_TABLES = new Set(["expenses", "incomes", "transfers", "recurring", "events", "splits"]);
const sbGet = async (table) => {
  if (!SB_ENABLED) return null;
  try {
    const filter = SOFT_DELETE_TABLES.has(table) ? "&deleted_at=is.null" : "";
    // Paged: Supabase clamps every response to its "Max rows" setting (1000 by
    // default) whatever `limit` says — see sbPaging.js.
    const orderCol = table === "wallet_balances" ? "wallet_id" : "id";
    const r = await fetchAllRows(fetchWithTimeout, `${SB_URL}/rest/v1/${table}?select=*${filter}`, sbH, { orderCol });
    if (r.ok) { saveVersions(table, r.rows); return r.rows; }
    if (r.status === 400 && filter) {
      // deleted_at column not yet migrated — fall back to unfiltered
      const r2 = await fetchAllRows(fetchWithTimeout, `${SB_URL}/rest/v1/${table}?select=*`, sbH, { orderCol });
      if (!r2.ok) { console.error("sbGet fail", table, r2.status); return null; }
      return r2.rows;
    }
    if (r.status === 503) { window.dispatchEvent(new CustomEvent("nomad-db-paused")); return null; }
    console.error("sbGet fail", table, r.status);
    return null;
  } catch {
    return null;
  }
};
const sbWrite = async (path, { method = "POST", body, dedupeKey, extraHeaders = {} } = {}) => {
  if (!SB_ENABLED) return { ok: false, queued: false, offline: false, response: null };
  const result = await sendSupabaseRequest({
    path,
    method,
    headers: method === "POST" ? { ...sbH, "Prefer": "resolution=merge-duplicates,return=minimal", ...extraHeaders } : { ...sbH, ...extraHeaders },
    body: body ? JSON.stringify(body) : null,
    dedupeKey,
  });
  if (!result.ok && !result.queued && result.response) result.response.text().then(t => console.error("sbWrite fail", path, result.response.status, t));
  return result;
};
const sbUpsert = async (table, rows, dedupeKey = null, extraHeaders = {}) => sbWrite(`${SB_URL}/rest/v1/${table}`, { method: "POST", body: rows, dedupeKey, extraHeaders });
const sbDelete = async (table, id) => { clearVersion(table, id); const r = await sbWrite(`${SB_URL}/rest/v1/${table}?id=eq.${id}`, { method: "PATCH", body: { deleted_at: new Date().toISOString() }, dedupeKey: `${table}:delete:${id}` }); if (!r.ok && !r.queued && r.response?.status === 400) return sbDeleteWhere(table, `id=eq.${id}`); return r; };
const sbGetDeleted = async (table) => {
  if (!SB_ENABLED) return null;
  try {
    const since = new Date(Date.now() - 30 * 864e5).toISOString();
    const r = await fetchWithTimeout(`${SB_URL}/rest/v1/${table}?deleted_at=not.is.null&deleted_at=gte.${since}&select=*&order=deleted_at.desc`, { headers: sbH });
    if (!r.ok) return null;
    return r.json();
  } catch { return null; }
};
const sbDeleteWhere = async (table, filter) => sbWrite(`${SB_URL}/rest/v1/${table}?${filter}`, { method: "DELETE", dedupeKey: `${table}:delete:${filter}` });
// Hard-delete ONE row by id. Every bulk cleanup goes through this rather than a
// filtered DELETE, for two reasons that were both live bugs:
//   1. PostgREST filters name columns EXACTLY. Our columns are camelCase
//      ("groupId", "eventId", "splitId"), but the bulk deletes were written
//      `group_id=eq.…` / `event_id=eq.…`, so Postgres answered 400 "column does
//      not exist" and the rows were NEVER deleted server-side. Local state
//      dropped them, then the 60s background pull handed them straight back —
//      resurrected settlements put cash back into a wallet with no transaction
//      left to explain it. `id` is spelled the same either way, so filtering on
//      it alone makes the whole class impossible.
//   2. mergeRemote shields a locally-deleted row from a racing pull only when
//      the queue holds the id-shaped key `<table>:delete:<id>`; a filter-shaped
//      key never matched, so an offline bulk delete un-deleted itself.
const sbDeleteRow = async (table, id) => { clearVersion(table, id); return sbWrite(`${SB_URL}/rest/v1/${table}?id=eq.${id}`, { method: "DELETE", dedupeKey: `${table}:delete:${id}` }); };
// `mk` tolerates a row with no date: one malformed row (a restored backup from
// an older build, a hand-edited import) threw here and took the whole
// dashboard down to a blank screen.
const fmt = n => formatMoney(n, CUR), mk = d => String(d || "").slice(0, 7);
// Group expenses someone ELSE paid (logged for the event ledger only). They
// carry walletId "__tracked__", never touch a wallet, and must be EXCLUDED
// from personal-spend aggregations — YOUR share enters spending via the "owe"
// settlement when you pay the payer back. Counting the tracked row (full
// amount) AND the settlement double-counts money you never spent.
const isTrackedExp = e => e?.walletId === "__tracked__";
const ml = k => { const [y, m] = k.split("-"); return new Date(y, m - 1).toLocaleDateString("en-US", { month: "short", year: "numeric" }) };
// Routine sub-app is mothballed, not deleted: Routine.jsx, its Supabase tables
// and the `module === "routine"` render path all stay wired. Flip to true to
// bring the Finance/Routine header pills (and with them the whole sub-app) back.
const SHOW_ROUTINE = false;
// House rule: a bare "YYYY-MM-DD" parses as UTC midnight, which renders as the
// PREVIOUS day for anyone west of UTC — every history row off by one. Anchor at
// local noon like the rest of the app's date math (IOUWallet's relDate, streak,
// bankReconcile) so the label matches the date actually stored.
const dl = d => { const t = localDateKey(), y = localDateKey(new Date(Date.now() - 864e5)); if (d === t) return "Today"; if (d === y) return "Yesterday"; const dt = /^\d{4}-\d{2}-\d{2}$/.test(String(d)) ? new Date(d + "T12:00:00") : new Date(d); return dt.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }) };
// Single source for person avatars so the same name renders the same colour in
// both the Splits tab and the event-detail Balances card (the two used to drift).
const avatarColor = name => { const pal = ["var(--neg)","var(--pos)","var(--acc)","#F4A261","#81B29A","var(--acc2)","#F2CC8F","var(--neg)"]; let h=0; for(const c of name) h=(h*31+c.charCodeAt(0))&0xffff; return pal[h%pal.length]; };
const initials = name => name.trim().split(/\s+/).slice(0,2).map(w=>w[0]?.toUpperCase()||"").join("");
const ls = { fontSize: 11, color: "var(--muted)", textTransform: "uppercase", letterSpacing: "1.2px", marginBottom: 6, display: "block", fontFamily: "var(--font-h)", fontWeight: 600 };
const is = { background: "var(--card)", border: "1.5px solid var(--border)", borderRadius: 10, padding: "11px 14px", color: "var(--text)", fontSize: 14, fontFamily: "var(--font-b)", outline: "none", width: "100%", boxSizing: "border-box" };
const FIX_SUFFIX = " (recurring)";
const isFix = e => !!(e.recurring === true || (e.note && e.note.endsWith(FIX_SUFFIX)));
// Persist a "fixed cost" flag through the same note-suffix channel isFix reads.
// (expenses have no dedicated `recurring` DB column, so the suffix is the
// cross-device, migration-free marker.) markFixedNote tags a note; dispNote
// strips the tag for display since the FIXED badge already conveys it.
const markFixedNote = n => { const t = String(n || "").trim(); if (!t) return "Fixed expense" + FIX_SUFFIX; return t.endsWith(FIX_SUFFIX) ? t : t + FIX_SUFFIX; };
const dispNote = n => String(n || "").replace(/ \(recurring\)$/, "");

// True if a wallet (object) or wallet id imposes UPI Lite-style restrictions:
// spend-only, ₹10,000 daily spend, max ₹5000 balance.
const isUpiLite = (walletOrId, walletList) => {
  if (!walletOrId) return false;
  if (typeof walletOrId === "string") {
    if (walletOrId === "upi_lite") return true;
    const w = (walletList || []).find(x => x?.id === walletOrId);
    return !!w?.upiLite;
  }
  return walletOrId.id === "upi_lite" || walletOrId.upiLite === true;
};

const clearVersion = (table, id) => {
  try {
    const store = JSON.parse(localStorage.getItem(VERSIONS_KEY) || "{}");
    const key = `${table}:${id}`;
    if (key in store) { delete store[key]; localStorage.setItem(VERSIONS_KEY, JSON.stringify(store)); }
  } catch { /* ignore storage errors */ }
};

const WALLETS =[{ id: "upi_lite", name: "UPI Lite", desc: "online · ₹5000 cap", color: "#00D4FF", neon: "#00E5FF" }, { id: "bank", name: "Bank", desc: "main account", color: "#34D399", neon: "#6EE7B7" }, { id: "cash", name: "Cash", desc: "physical money", color: "var(--warn)", neon: "#FDE68A" }];
const DC = [{ id: "food", name: "Food & Drinks", color: "#FF6B35", neon: "#FF9F1C" }, { id: "transport", name: "Transport", color: "#00D4FF", neon: "#00E5FF" }, { id: "rent", name: "Rent & Bills", color: "var(--acc2)", neon: "#C4B5FD" }, { id: "entertainment", name: "Entertainment", color: "#F472B6", neon: "#FF8ED4" }, { id: "health", name: "Health", color: "#34D399", neon: "#6EE7B7" }, { id: "coffee", name: "Coffee / Snacks", color: "var(--warn)", neon: "#FDE68A" }, { id: "personal", name: "Personal Care", color: "#E879F9", neon: "#F0ABFC" }, { id: "other", name: "Other", color: "#6366F1", neon: "#818CF8" }];
const DI = [{ id: "allowance", name: "Allowance", color: "#34D399", neon: "#6EE7B7" }, { id: "gifts", name: "Gifts", color: "#FF6B35", neon: "#FF9F1C" }, { id: "investments", name: "Investments", color: "#00D4FF", neon: "#00E5FF" }];
const RC = [{ id: "rent", name: "Rent / PG", color: "var(--acc2)", neon: "#C4B5FD" }, { id: "emi", name: "EMI", color: "#F472B6", neon: "#FF8ED4" }, { id: "sip", name: "SIP / MF", color: "#34D399", neon: "#6EE7B7" }, { id: "insurance", name: "Insurance", color: "#00D4FF", neon: "#00E5FF" }, { id: "recharge", name: "Phone Recharge", color: "var(--warn)", neon: "#FDE68A" }, { id: "ott", name: "OTT / Subscriptions", color: "#E879F9", neon: "#F0ABFC" }, { id: "utilities", name: "Electricity / Bills", color: "#FF6B35", neon: "#FF9F1C" }, { id: "other_rec", name: "Other", color: "#8A8A9A", neon: "#A0A0B0" }];

function DI2({ id, accent: A, size: sz = 18 }) {
  const N = A || "#22D3EE", p = { viewBox: "0 0 24 24", width: sz, height: sz, fill: "none" }, l = { stroke: N, strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round" }, d = { ...l, opacity: 0.65 };
  switch (id) {
    case "food": return <svg {...p}><path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2"{...l} /><path d="M7 2v20"{...l} /><path d="M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3zm0 0v7"{...l} /></svg>;
    case "transport": return <svg {...p}><rect x="3" y="7" width="18" height="10" rx="2"{...l} /><circle cx="7.5" cy="17" r="2"{...l} /><circle cx="16.5" cy="17" r="2"{...l} /><path d="M5.5 7L7 3h10l1.5 4"{...d} /></svg>;
    case "rent": return <svg {...p}><path d="M3 10l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"{...l} /><polyline points="9 22 9 13 15 13 15 22"{...d} /></svg>;
    case "entertainment": return <svg {...p}><rect x="2" y="6" width="20" height="12" rx="2"{...l} /><line x1="6" y1="12" x2="10" y2="12"{...d} /><line x1="8" y1="10" x2="8" y2="14"{...d} /><circle cx="16" cy="10.5" r="1.5" fill={N} stroke="none" opacity="0.7" /><circle cx="18.5" cy="13" r="1.5" fill={N} stroke="none" opacity="0.4" /></svg>;
    case "health": return <svg {...p}><rect x="4" y="8" width="16" height="13" rx="2"{...l} /><path d="M8 2h8v6H8z"{...d} /><line x1="10" y1="14.5" x2="14" y2="14.5"{...l} /><line x1="12" y1="12.5" x2="12" y2="16.5"{...l} /></svg>;
    case "coffee": return <svg {...p}><path d="M17 8h1a4 4 0 0 1 0 8h-1"{...d} /><path d="M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4Z"{...l} /><line x1="6" y1="2" x2="6" y2="5"{...l} opacity="0.6" /><line x1="10" y1="2" x2="10" y2="5"{...l} opacity="0.6" /><line x1="14" y1="2" x2="14" y2="5"{...l} opacity="0.6" /></svg>;
    case "personal": return <svg {...p}><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"{...l} /><circle cx="12" cy="7" r="4"{...l} /></svg>;
    case "upi_lite": return <svg {...p}><path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z"{...l} /></svg>;
    case "bank": return <svg {...p}><path d="M3 21h18"{...l} /><path d="M3 10h18"{...l} /><path d="M12 2L2 10h20L12 2z"{...l} /><rect x="5" y="10" width="3" height="8"{...d} /><rect x="10.5" y="10" width="3" height="8"{...d} /><rect x="16" y="10" width="3" height="8"{...d} /></svg>;
    case "cash": return <svg {...p}><rect x="2" y="4" width="20" height="16" rx="2"{...l} /><circle cx="12" cy="12" r="4"{...d} /><circle cx="12" cy="12" r="1.5" fill={N} stroke="none" opacity="0.7" /></svg>;
    case "allowance": return <svg {...p}><path d="M12 2v20"{...l} /><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"{...l} /></svg>;
    case "gifts": return <svg {...p}><rect x="3" y="8" width="18" height="14" rx="2"{...l} /><path d="M12 8v14"{...d} /><path d="M3 14h18"{...d} /><path d="M7.5 8C6 6.5 6 4 8 3s3.5 2.5 4 5"{...l} /><path d="M16.5 8c1.5-1.5 1.5-4-.5-5s-3.5 2.5-4 5"{...l} /></svg>;
    case "investments": return <svg {...p}><polyline points="22 7 13.5 15.5 8.5 10.5 2 17"{...l} /><polyline points="16 7 22 7 22 13"{...l} /></svg>;
    case "emi": return <svg {...p}><rect x="2" y="5" width="20" height="14" rx="2"{...l} /><line x1="2" y1="10" x2="22" y2="10"{...d} /><line x1="6" y1="15" x2="10" y2="15"{...d} /></svg>;
    case "sip": return <svg {...p}><polyline points="22 7 13.5 15.5 8.5 10.5 2 17"{...l} /><polyline points="16 7 22 7 22 13"{...l} /></svg>;
    case "recharge": return <svg {...p}><rect x="5" y="2" width="14" height="20" rx="2"{...l} /><line x1="9" y1="7" x2="15" y2="7"{...d} /><path d="M11 14l-2 4h4l-2 4"{...l} /></svg>;
    case "ott": return <svg {...p}><rect x="2" y="6" width="20" height="12" rx="2"{...l} /><path d="M8 10l4 4 4-4"{...d} /></svg>;
    case "utilities": return <svg {...p}><path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z"{...l} /></svg>;
    case "other_rec": return <svg {...p}><circle cx="12" cy="12" r="9"{...l} /><line x1="12" y1="8" x2="12" y2="12"{...l} /><circle cx="12" cy="16" r="1" fill={N} stroke="none" /></svg>;
    case "other": return <svg {...p}><circle cx="5" cy="12" r="1.5" fill={N} stroke="none"/><circle cx="12" cy="12" r="1.5" fill={N} stroke="none"/><circle cx="19" cy="12" r="1.5" fill={N} stroke="none"/><circle cx="12" cy="12" r="9"{...l} /></svg>;
    case "transfer": return <svg {...p}><polyline points="17 8 21 12 17 16"{...l}/><polyline points="7 8 3 12 7 16"{...l}/><line x1="21" y1="12" x2="3" y2="12"{...d}/></svg>;
    case "received": return <svg {...p}><path d="M12 5v14"{...l}/><polyline points="5 12 12 19 19 12"{...l}/><path d="M4 20h16"{...d}/></svg>;
    case "paid": return <svg {...p}><path d="M12 19V5"{...l}/><polyline points="5 12 12 5 19 12"{...l}/><path d="M4 4h16"{...d}/></svg>;
    default: return <svg {...p}><rect x="3" y="3" width="7" height="7" rx="1"{...l}/><rect x="14" y="3" width="7" height="7" rx="1"{...d}/><rect x="3" y="14" width="7" height="7" rx="1"{...d}/><rect x="14" y="14" width="7" height="7" rx="1"{...d}/></svg>
  }
}

const TIPS = ["Track every chai! Small spends add up.", "Saving ₹50/day = ₹1500/month!", "Review your week every Sunday!", "Needs vs wants — ask first!", "You're doing great!", "Set a weekly food budget!", "Unsubscribe unused stuff!", "Cook at home more!"];
const LL = ["ROARRR! Loaded!", "Treasure hoard!", "Lion's living large!", "Mane event: savings!", "Wallet's roaring rich!"];
const LH = ["Roarrr! Saving well!", "Budget king!", "Income > spending!", "Proud of you!", "Wallet smiling!"];
const LN = ["Steady as she goes.", "Holding the line.", "Balanced & calm.", "Keep it cruising.", "Watchful but okay."];
const LS = ["Spending > income…", "Tighten the belt.", "Slow down a bit.", "Cut one expense!", "Ramen week? Got this."];

function Lion({ mood, dancing, size = 56 }) {
  const [b, sB] = useState(false); useEffect(() => { if (!dancing) { sB(false); return } sB(true); const t = setTimeout(() => sB(false), 1600); return () => clearTimeout(t) }, [dancing]); const f = "#fae6c8", dk = "#141413"; const m = mood === "laugh" ? "#E8714F" : mood === "sad" ? "#D0876B" : "var(--neg)"; const cheerful = mood === "laugh" || mood === "happy";
  return <svg viewBox="0 0 80 80" width={size} height={size} style={{ transition: "transform 0.2s", transform: b ? "translateY(-6px) rotate(-5deg)" : "none", animation: b ? "ld 0.3s ease infinite alternate" : "none" }}><circle cx="40" cy="40" r="32" fill={m} opacity="0.9" /><circle cx="20" cy="25" r="10" fill={m} opacity="0.7" /><circle cx="60" cy="25" r="10" fill={m} opacity="0.7" /><circle cx="15" cy="42" r="9" fill={m} opacity="0.6" /><circle cx="65" cy="42" r="9" fill={m} opacity="0.6" /><circle cx="24" cy="60" r="8" fill={m} opacity="0.5" /><circle cx="56" cy="60" r="8" fill={m} opacity="0.5" /><circle cx="40" cy="42" r="22" fill={f} />{cheerful ? <><path d={mood === "laugh" ? "M29 38Q33 32 37 38" : "M30 38Q33 34 36 38"} stroke={dk} strokeWidth="2.5" fill="none" strokeLinecap="round" /><path d={mood === "laugh" ? "M43 38Q47 32 51 38" : "M44 38Q47 34 50 38"} stroke={dk} strokeWidth="2.5" fill="none" strokeLinecap="round" /></> : <><circle cx="33" cy="37" r="3" fill={dk} /><circle cx="47" cy="37" r="3" fill={dk} /></>}{mood === "sad" && <path d="M33 40q-2.2 4 0 6q2.2 -2 0 -6Z" fill="#7BB5E8" opacity="0.9" />}<ellipse cx="40" cy="45" rx="4" ry="3" fill="#c4736e" />{mood === "laugh" ? <path d="M31 47Q40 61 49 47Q40 51 31 47Z" fill="#9c3b34" stroke={dk} strokeWidth="1.3" strokeLinejoin="round" /> : mood === "happy" ? <path d="M34 49Q40 55 46 49" stroke={dk} strokeWidth="1.8" fill="none" strokeLinecap="round" /> : mood === "neutral" ? <path d="M35 51L45 51" stroke={dk} strokeWidth="1.8" fill="none" strokeLinecap="round" /> : <path d="M34 52Q40 48 46 52" stroke={dk} strokeWidth="1.8" fill="none" strokeLinecap="round" />}<circle cx="22" cy="22" r="6" fill={f} /><circle cx="58" cy="22" r="6" fill={f} /><circle cx="22" cy="22" r="3" fill="#f0c4b0" /><circle cx="58" cy="22" r="3" fill="#f0c4b0" /></svg>
}

function LionM({ balance: bal, dancing, aiMsg, aiLoading, onTap }) {
  const [fallback, sM] = useState(""), mood = bal < 0 ? "sad" : bal < 500 ? "neutral" : bal < 5000 ? "happy" : "laugh"; useEffect(() => { const bank = mood === "laugh" ? LL : mood === "happy" ? LH : mood === "neutral" ? LN : LS; const p = Math.random() < 0.5 ? TIPS : bank; sM(p[Math.floor(Math.random() * p.length)]) }, [bal, mood]);
  const displayMsg = aiMsg || fallback;
  return <div style={{ display: "flex", alignItems: "flex-end", gap: 12, padding: "12px 0", cursor: onTap ? "pointer" : "default" }} onClick={onTap}><Lion mood={mood} dancing={dancing} /><div style={{ background: "var(--card)", border: "1px solid var(--border)", borderRadius: "14px 14px 14px 4px", padding: "10px 14px", fontSize: 13, color: "var(--ts)", maxWidth: 220, fontFamily: "var(--font-b)", lineHeight: 1.5 }}>{aiLoading ? <span style={{ color: "var(--muted)", fontStyle: "italic" }}>Thinking…</span> : displayMsg}</div></div>
}

// ——— Spending Breakdown (v2) ———
// Mobile-first rebuild: no horizontal scroll, no floating tooltip, no Recharts.
// Fixed calendar windows per period (14 days / 8 weeks / 6 months / 6 years)
// paged with ‹ › chevrons; scrub (tap or drag) any bar to pin its detail in a
// fixed insight header; tap a legend chip to isolate one category. Y-scale is
// computed from the visible window only, so one big past month can't crush
// recent bars into invisibility.
const TREND_WINDOW = { day: 14, week: 8, month: 6, year: 6 };
const TREND_UNIT = { day: "day", week: "wk", month: "mo", year: "yr" };
const trendAddDays = (date, days) => { const d = new Date(date); d.setDate(d.getDate() + days); return d; };
const trendWeekStart = date => { const d = new Date(date); d.setDate(d.getDate() - d.getDay()); return d; };
const trendKeyOf = (dateStr, period) => {
  if (period === "day") return dateStr;
  if (period === "week") return localDateKey(trendWeekStart(new Date(`${dateStr}T12:00:00`)));
  if (period === "month") return dateStr.slice(0, 7);
  return dateStr.slice(0, 4);
};
// Category lookup with recurring-category + legacy-id fallbacks, so bills logged
// under RC ids ("sip", "recharge") and orphaned ids ("other_mobfx1oo4pxf") get a
// readable name instead of a raw id. Delegates to resolveRecCategory — the
// single-source cats→RC lookup (CLAUDE.md) — adding only orphan-id prettifying.
const trendCatOf = (cid, catList) => { const id = cid || "uncat"; return resolveRecCategory(id, [catList, RC], id === "uncat" ? "Uncategorised" : id.split("_")[0].replace(/^\w/, l => l.toUpperCase())); };
const trendMD = date => date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
const trendLabelOf = (bucket, period) => {
  if (period === "day") return bucket.date.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
  if (period === "week") return `${trendMD(bucket.date)} – ${trendMD(trendAddDays(bucket.date, 6))}`;
  if (period === "month") return bucket.date.toLocaleDateString("en-US", { month: "long", year: "numeric" });
  return bucket.key;
};
const trendTickOf = (bucket, period) => {
  if (period === "day") return String(bucket.date.getDate());
  if (period === "week") return trendMD(bucket.date);
  if (period === "month") return bucket.date.toLocaleDateString("en-US", { month: "short" });
  return bucket.key;
};
const trendNice = v => { const x = Math.max(100, v); const p = Math.pow(10, Math.floor(Math.log10(x))); const u = x / p; const m = u <= 1 ? 1 : u <= 2 ? 2 : u <= 2.5 ? 2.5 : u <= 5 ? 5 : 10; return m * p; };
const trendFmt = v => compactMoney(v);
const trendHexA = (hex, a) => withAlpha(hex || "#8A8A9A", a);
const trendTopPath = (x, y, w, h, r0) => { const r = Math.max(0, Math.min(r0, w / 2, h)); return `M${x},${y + h} L${x},${y + r} Q${x},${y} ${x + r},${y} L${x + w - r},${y} Q${x + w},${y} ${x + w},${y + r} L${x + w},${y + h} Z`; };

function SpendingBreakdown({ expenses, categories, period, onPeriodChange, formatCurrency, darkMode }) {
  const [page, sPage] = useState(0);
  const [selIdx, sSelIdx] = useState(null);
  const [isoCat, sIsoCat] = useState(null);
  useEffect(() => { sPage(0); sSelIdx(null); sIsoCat(null); }, [period]);

  const hasData = (expenses || []).some(e => e?.date);

  // Exact-pixel SVG width from the card itself — no ResponsiveContainer, so bars
  // can never inflate wider than the screen or park mid-scroll.
  const wrapRef = useRef(null);
  const [chartW, sChartW] = useState(0);
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    sChartW(el.clientWidth);
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(entries => { const w = entries[0]?.contentRect?.width; if (w) sChartW(w); });
    ro.observe(el);
    return () => ro.disconnect();
  }, [hasData]);

  // Key the window on the calendar day (noon-anchored), not a Date captured
  // inside the memo — a PWA left open past midnight would otherwise keep
  // bucketing "today" into yesterday's window until some other dep changed.
  const todayKey = localDateKey();
  const { buckets, activeCats, hasPrev } = useMemo(() => {
    const byKey = new Map();
    let earliestKey = null;
    (expenses || []).forEach(e => {
      if (!e?.date) return;
      const key = trendKeyOf(e.date, period);
      if (!earliestKey || key < earliestKey) earliestKey = key;
      let row = byKey.get(key);
      if (!row) { row = { total: 0, cats: {} }; byKey.set(key, row); }
      const cid = e.categoryId || "uncat";
      row.cats[cid] = roundMoney((row.cats[cid] || 0) + Number(e.amount || 0));
      row.total = roundMoney(row.total + Number(e.amount || 0));
    });
    const n = TREND_WINDOW[period] || 6;
    const today = new Date(`${todayKey}T12:00:00`);
    const mk = (key, date) => { const r = byKey.get(key); return { key, date, total: r?.total || 0, cats: r?.cats || {} }; };
    let buckets;
    if (period === "day") {
      const end = trendAddDays(today, -(page * n));
      buckets = Array.from({ length: n }, (_, i) => { const d = trendAddDays(end, -(n - 1 - i)); return mk(localDateKey(d), d); });
    } else if (period === "week") {
      const end = trendAddDays(trendWeekStart(today), -(page * n * 7));
      buckets = Array.from({ length: n }, (_, i) => { const d = trendAddDays(end, -7 * (n - 1 - i)); return mk(localDateKey(d), d); });
    } else if (period === "month") {
      buckets = Array.from({ length: n }, (_, i) => { const d = new Date(today.getFullYear(), today.getMonth() - page * n - (n - 1 - i), 1); return mk(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`, d); });
    } else {
      const endY = today.getFullYear() - page * n;
      buckets = Array.from({ length: n }, (_, i) => { const y = endY - (n - 1 - i); return mk(String(y), new Date(y, 0, 1)); });
    }
    const sums = {};
    buckets.forEach(b => Object.entries(b.cats).forEach(([cid, v]) => { sums[cid] = (sums[cid] || 0) + Number(v || 0); }));
    const activeCats = Object.entries(sums).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).map(([cid]) => trendCatOf(cid, categories));
    return { buckets, activeCats, hasPrev: !!earliestKey && buckets[0].key > earliestKey };
  }, [expenses, period, page, categories, todayKey]);

  // The live (still running) bar is compared like-for-like with the same point
  // of the period before it — the rule both category cards use. Against the
  // WHOLE previous month, early September always read as a steep drop.
  const livePrev = useMemo(() => {
    if (period === "day") return null;
    const cmp = catCompareWindow(period, 0, new Date(`${todayKey}T12:00:00`));
    if (!cmp.partial) return null;
    const from = localDateKey(cmp.prevStart), to = localDateKey(cmp.prevEnd);
    let sum = 0;
    (expenses || []).forEach(e => { const d = String(e?.date || "").slice(0, 10); if (d >= from && d < to && (!isoCat || (e.categoryId || "uncat") === isoCat)) sum = roundMoney(sum + Number(e.amount || 0)); });
    return { sum, label: catCompareLabel(period, 0, cmp) };
  }, [expenses, period, isoCat, todayKey]);

  const n = buckets.length;
  const val = b => (isoCat ? Number(b.cats[isoCat] || 0) : b.total);
  const vals = buckets.map(val);
  const yTop = trendNice(Math.max(...vals, 0));
  const nz = vals.filter(v => v > 0);
  const avg = nz.length ? nz.reduce((a, b) => a + b, 0) / nz.length : 0;
  let sel = selIdx == null ? -1 : Math.min(selIdx, n - 1);
  if (sel < 0) { sel = n - 1; for (let i = n - 1; i >= 0; i--) { if (vals[i] > 0) { sel = i; break; } } }
  const selB = buckets[sel];
  const selVal = vals[sel];
  const onLive = !!livePrev && page === 0 && sel === n - 1;
  const prevVal = onLive ? livePrev.sum : sel > 0 ? vals[sel - 1] : null;
  const change = prevVal != null && prevVal > 0 ? spendChange(selVal, prevVal) : null;
  const changeLabel = onLive ? livePrev.label : "vs prev";
  const selSegs = activeCats.map(cat => ({ cat, v: Number(selB?.cats[cat.id] || 0) })).filter(s => s.v > 0);
  const chipCats = isoCat && !activeCats.some(c => c.id === isoCat) ? [...activeCats, trendCatOf(isoCat, categories)] : activeCats;
  const isoCatObj = isoCat ? trendCatOf(isoCat, categories) : null;

  const H = 176, padT = 16, padB = 20, plotH = H - padT - padB;
  const step = n > 0 && chartW > 0 ? chartW / n : 0;
  const gap = period === "day" ? 5 : 9;
  const barW = Math.max(6, Math.min(step - gap, 46));
  const bx = i => i * step + (step - barW) / 2;
  const yOf = v => padT + plotH * (1 - Math.min(1, v / yTop));
  const gridStroke = darkMode ? "rgba(255,255,255,0.06)" : "rgba(0,0,0,0.07)";
  const bandFill = darkMode ? "rgba(56,189,248,0.12)" : "rgba(56,189,248,0.10)";

  const pick = e => {
    if (!step) return;
    const r = e.currentTarget.getBoundingClientRect();
    const i = Math.max(0, Math.min(n - 1, Math.floor((e.clientX - r.left) / step)));
    if (i !== sel) { hapticSelection(); sSelIdx(i); }
  };
  const onDown = e => { try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* older webviews */ } pick(e); };
  const onMove = e => { if ((e.buttons & 1) || e.pointerType === "touch") pick(e); };

  const first = buckets[0], last = buckets[n - 1];
  const y2 = d => String(d.getFullYear()).slice(2);
  const rangeLabel = !n ? "" : period === "day" ? `${trendMD(first.date)} – ${trendMD(last.date)}`
    : period === "week" ? `${trendMD(first.date)} – ${trendMD(trendAddDays(last.date, 6))}`
    : period === "month" ? `${first.date.toLocaleDateString("en-US", { month: "short" })} ${y2(first.date) !== y2(last.date) ? `’${y2(first.date)} ` : ""}– ${last.date.toLocaleDateString("en-US", { month: "short" })} ’${y2(last.date)}`
    : `${first.key} – ${last.key}`;
  const pagerBtn = disabled => ({ width: 26, height: 26, borderRadius: 13, border: "1px solid var(--border)", background: "var(--bg)", color: "var(--ts)", fontSize: 15, lineHeight: "22px", padding: 0, fontFamily: "var(--font-h)", cursor: disabled ? "default" : "pointer", opacity: disabled ? 0.25 : 1 });

  const tabs = (
    <div style={{ display: "flex", gap: 2, background: darkMode ? "rgba(56,189,248,0.08)" : "rgba(56,189,248,0.12)", borderRadius: 20, padding: 3 }}>
      {["Day", "Week", "Month", "Year"].map(tab => {
        const v = tab.toLowerCase(), active = period === v;
        return <button key={v} onClick={() => { hapticSelection(); onPeriodChange(v); }} style={{ padding: "5px 10px", borderRadius: 16, border: "none", whiteSpace: "nowrap", background: active ? "#38bdf8" : "transparent", fontSize: 11, fontFamily: "var(--font-h)", fontWeight: active ? 700 : 400, color: active ? (darkMode ? "#0a1628" : "#fff") : darkMode ? "rgba(56,189,248,0.6)" : "rgba(0,90,130,0.7)", cursor: "pointer", transition: "all 0.15s" }}>{tab}</button>;
      })}
    </div>
  );

  return (
    <div style={{ ...cc, padding: "18px 14px", marginBottom: 16, position: "relative", overflow: "hidden" }}>
      <div style={{ position: "absolute", bottom: 0, right: 0, width: 60, height: 3, borderRadius: "3px 0 0 0", background: "#38bdf8" }} />
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12, gap: 10, flexWrap: "wrap", rowGap: 8 }}>
        <div style={{ fontFamily: "var(--font-h)", fontSize: 12, color: "#38bdf8", letterSpacing: "0.04em", fontWeight: 600, whiteSpace: "nowrap" }}>Spending Breakdown</div>
        {tabs}
      </div>
      {!hasData ? (
        <p style={{ color: "var(--muted)", fontSize: 13, textAlign: "center", padding: "28px 0 8px", fontFamily: "var(--font-b)" }}>Add transactions to see trends</p>
      ) : (
        <>
          <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", gap: 10, margin: "0 2px 10px" }}>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 10, color: "var(--muted)", fontFamily: "var(--font-h)", fontWeight: 600, letterSpacing: "0.4px", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{isoCatObj ? `${isoCatObj.name} · ` : ""}{selB ? trendLabelOf(selB, period) : ""}</div>
              <div style={{ fontFamily: "var(--font-h)", fontSize: 20, fontWeight: 800, color: "var(--text)", lineHeight: 1.3 }}>{formatCurrency(selVal)}</div>
            </div>
            <div style={{ textAlign: "right", flexShrink: 0, display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 3 }}>
              <ChangeBadge change={change} suffix={changeLabel} size={9.5} />
              {nz.length >= 2 && <span style={{ fontSize: 9, color: "var(--muted)", fontFamily: "var(--font-h)", whiteSpace: "nowrap" }}>avg {trendFmt(avg)}/{TREND_UNIT[period]}</span>}
            </div>
          </div>
          <div ref={wrapRef} style={{ width: "100%" }}>
            {chartW > 0 && n > 0 && (
              <svg data-chart="spend-trend" width={chartW} height={H} style={{ display: "block", touchAction: "pan-y" }}>
                <rect x={sel * step + 1} y={4} width={Math.max(step - 2, 4)} height={H - 4} rx={8} fill={bandFill} />
                <line x1={0} x2={chartW} y1={yOf(yTop)} y2={yOf(yTop)} stroke={gridStroke} />
                <line x1={0} x2={chartW} y1={yOf(yTop / 2)} y2={yOf(yTop / 2)} stroke={gridStroke} />
                <line x1={0} x2={chartW} y1={padT + plotH} y2={padT + plotH} stroke="var(--border)" />
                <text x={chartW - 2} y={yOf(yTop) - 4} textAnchor="end" fontSize={8.5} fill="var(--muted)" fontFamily="var(--font-h)" opacity={0.85}>{trendFmt(yTop)}</text>
                <text x={chartW - 2} y={yOf(yTop / 2) - 4} textAnchor="end" fontSize={8.5} fill="var(--muted)" fontFamily="var(--font-h)" opacity={0.85}>{trendFmt(yTop / 2)}</text>
                {buckets.map((b, i) => {
                  const v = vals[i];
                  if (v <= 0) return <rect key={b.key} x={bx(i)} y={padT + plotH - 2} width={barW} height={2} rx={1} fill="var(--border)" />;
                  if (isoCat) { const y = yOf(v); return <path key={b.key} d={trendTopPath(bx(i), y, barW, padT + plotH - y, 4)} fill={isoCatObj.color} opacity={i === sel ? 1 : 0.75} />; }
                  let acc = 0;
                  const segs = [];
                  activeCats.forEach(cat => { const cv = Number(b.cats[cat.id] || 0); if (cv <= 0) return; segs.push({ cat, y0: acc, y1: acc + cv }); acc += cv; });
                  return (
                    <g key={b.key} opacity={i === sel ? 1 : 0.8}>
                      {segs.map((s, si) => {
                        const yPx = yOf(s.y1);
                        const hPx = yOf(s.y0) - yPx;
                        return si === segs.length - 1
                          ? <path key={s.cat.id} d={trendTopPath(bx(i), yPx, barW, hPx, 4)} fill={s.cat.color} />
                          : <rect key={s.cat.id} x={bx(i)} y={yPx} width={barW} height={hPx + 0.4} fill={s.cat.color} />;
                      })}
                    </g>
                  );
                })}
                {nz.length >= 2 && avg > 0 && <line x1={0} x2={chartW} y1={yOf(avg)} y2={yOf(avg)} stroke="#C17A5A" strokeWidth={1} strokeDasharray="4 4" opacity={0.75} />}
                {buckets.map((b, i) => (
                  <text key={b.key} x={i * step + step / 2} y={H - 5} textAnchor="middle" fontSize={8.5} fontFamily="var(--font-h)" fill={i === sel ? "var(--text)" : "var(--muted)"} fontWeight={i === sel ? 700 : 400}>{trendTickOf(b, period)}</text>
                ))}
                <rect x={0} y={0} width={chartW} height={H} fill="transparent" style={{ cursor: "pointer" }} onPointerDown={onDown} onPointerMove={onMove} />
              </svg>
            )}
          </div>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 12, marginTop: 8 }}>
            <button aria-label="Older" disabled={!hasPrev} onClick={() => { if (!hasPrev) return; hapticSelection(); sPage(p => p + 1); sSelIdx(null); }} style={pagerBtn(!hasPrev)}>‹</button>
            <span style={{ fontSize: 10, color: "var(--muted)", fontFamily: "var(--font-h)", fontWeight: 600, letterSpacing: "0.3px", minWidth: 110, textAlign: "center" }}>{rangeLabel}</span>
            <button aria-label="Newer" disabled={page === 0} onClick={() => { if (page === 0) return; hapticSelection(); sPage(p => Math.max(0, p - 1)); sSelIdx(null); }} style={pagerBtn(page === 0)}>›</button>
          </div>
          {!isoCat && selVal > 0 && selSegs.length > 1 && (
            <div style={{ display: "flex", height: 9, borderRadius: 5, overflow: "hidden", margin: "10px 2px 0", gap: 2 }}>
              {selSegs.map(s => <div key={s.cat.id} style={{ flex: s.v, background: s.cat.color, minWidth: 3, borderRadius: 2 }} />)}
            </div>
          )}
          {chipCats.length > 0 && (
            <div style={{ display: "flex", flexWrap: "wrap", gap: 5, marginTop: 10 }}>
              {chipCats.map(cat => {
                const on = isoCat === cat.id;
                const inSel = Number(selB?.cats[cat.id] || 0);
                return (
                  <button key={cat.id} onClick={() => { hapticSelection(); sIsoCat(on ? null : cat.id); sSelIdx(null); }} style={{ display: "inline-flex", alignItems: "center", gap: 5, background: on ? trendHexA(cat.color, 0.14) : "var(--bg)", border: `1px solid ${on ? cat.color : "var(--border)"}`, borderRadius: 20, padding: "3px 9px", cursor: "pointer", opacity: isoCat && !on ? 0.45 : 1, transition: "all 0.15s" }}>
                    <span style={{ width: 7, height: 7, borderRadius: 2, background: cat.color, flexShrink: 0 }} />
                    <span style={{ color: on ? "var(--text)" : "var(--muted)", fontSize: 10, fontFamily: "var(--font-b)", fontWeight: on ? 700 : 400 }}>{cat.name}</span>
                    {inSel > 0 && <span style={{ color: "var(--ts)", fontSize: 9.5, fontFamily: "var(--font-h)", fontWeight: 700 }}>{trendFmt(inSel)}</span>}
                  </button>
                );
              })}
            </div>
          )}
          <div style={{ fontSize: 9, color: "var(--muted)", textAlign: "center", marginTop: 8, opacity: 0.75, fontFamily: "var(--font-b)" }}>tap or drag the bars to inspect · tap a chip to focus one category</div>
        </>
      )}
    </div>
  );
}


// Category Share — pure proportion view: interactive donut, nothing else.
// The ranked per-category bar list was removed ("Spending by Category" already
// covers ranked amounts); tap a slice or its legend chip to see amount, share
// and change-vs-previous-period pinned in the donut centre.
function CategoryBreakdown({ expenses, categories, formatCurrency }) {
  const [range, sRange] = useState("month");
  const [offset, sOffset] = useState(0);
  const [selCid, sSelCid] = useState(null);
  // The oldest expense on record — the floor the stepper cannot walk past, so
  // "back" never leads into a run of empty periods with no way to tell whether
  // you have reached the start of your history or just a quiet month.
  const oldestKey = useMemo(() => (expenses || []).reduce((a, e) => (e?.date && (!a || e.date < a) ? e.date : a), null), [expenses]);
  const { rows, total, prevLabel, label, canBack } = useMemo(() => {
    const today = new Date();
    // One derivation for this donut AND the Spending by Category list
    // (categorySpend), so the two cards can never quote a different change
    // for the same category. Its comparison is like-for-like: month-to-date
    // against the same days of last month, not against all of it.
    const res = categorySpend(expenses, range, offset, today);
    const rows = res.rows.map(r => ({ cid: r.cid, cat: trendCatOf(r.cid, categories), amt: r.total, pct: res.total > 0 ? Math.round(r.total / res.total * 100) : 0, delta: r.change && r.change.kind !== "new" ? r.change.pct : null, change: r.change, isNew: r.change?.kind === "new" }));
    return { rows, total: res.total, prevLabel: catCompareLabel(range, offset, res.cmp), label: catWindowLabel(range, offset, res.cmp, today), canBack: !!oldestKey && oldestKey < localDateKey(res.cmp.start) };
  }, [expenses, categories, range, offset, oldestKey]);
  const sel = selCid ? rows.find(r => r.cid === selCid) : null;
  const accent = "#F4A261";
  const toggleCat = cid => { hapticSelection(); sSelCid(c => (c === cid ? null : cid)); };
  return (
    <div style={{ ...cc, padding: "18px 14px", marginBottom: 16, position: "relative", overflow: "hidden" }}>
      <div style={{ position: "absolute", bottom: 0, right: 0, width: 60, height: 3, borderRadius: "3px 0 0 0", background: accent }} />
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12, gap: 10, flexWrap: "wrap", rowGap: 8 }}>
        <div style={{ fontFamily: "var(--font-h)", fontSize: 12, color: accent, letterSpacing: "0.04em", fontWeight: 600, whiteSpace: "nowrap" }}>Category Share</div>
        <div style={{ display: "flex", gap: 2, background: "rgba(244,162,97,0.12)", borderRadius: 20, padding: 3 }}>
          {[["week", "Week"], ["month", "Month"], ["3m", "3M"], ["year", "Year"]].map(([v, lbl]) => {
            const active = range === v;
            return <button key={v} onClick={() => { hapticSelection(); sRange(v); sOffset(0); sSelCid(null); }} style={{ padding: "5px 10px", borderRadius: 16, border: "none", whiteSpace: "nowrap", background: active ? accent : "transparent", fontSize: 11, fontFamily: "var(--font-h)", fontWeight: active ? 700 : 400, color: active ? "#fff" : "rgba(244,162,97,0.85)", cursor: "pointer", transition: "all 0.15s" }}>{lbl}</button>;
          })}
        </div>
      </div>
      {/* Period stepper. Every range here used to be anchored to today, so the
          donut could only ever answer "this month" — August was unreachable
          from the one card whose whole job is where the money went. The label
          names the window rather than counting periods back, and the arrows
          stop at the oldest expense on record so walking back cannot run off
          into blank history. */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 4, marginBottom: 12 }}>
        <button onClick={() => { if (!canBack) return; sOffset(o => o + 1); sSelCid(null); }} disabled={!canBack} aria-label="Earlier period" style={{ width: 28, height: 28, borderRadius: 9, border: "none", background: "var(--bg)", color: canBack ? accent : "var(--border)", cursor: canBack ? "pointer" : "default", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}><CaretLeft size={13} weight="bold" /></button>
        <button onClick={() => { if (offset) { sOffset(0); sSelCid(null); } }} disabled={!offset} aria-label={offset ? `${label} — back to this period` : label} title={offset ? "Back to now" : undefined} style={{ minWidth: 118, textAlign: "center", fontFamily: "var(--font-h)", fontSize: 11.5, fontWeight: 700, color: offset === 0 ? "var(--muted)" : "var(--text)", letterSpacing: "0.02em", background: "none", border: "none", padding: "4px 2px", cursor: offset ? "pointer" : "default" }}>{label}</button>
        <button onClick={() => { if (!offset) return; sOffset(o => Math.max(0, o - 1)); sSelCid(null); }} disabled={!offset} aria-label="Later period" style={{ width: 28, height: 28, borderRadius: 9, border: "none", background: "var(--bg)", color: offset ? accent : "var(--border)", cursor: offset ? "pointer" : "default", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}><CaretRight size={13} weight="bold" /></button>
      </div>
      {!rows.length ? (
        <p style={{ color: "var(--muted)", fontSize: 13, textAlign: "center", padding: "22px 0 8px", fontFamily: "var(--font-b)" }}>Nothing logged in {offset === 0 ? "this period" : label}</p>
      ) : (
        <>
          <div style={{ position: "relative", width: 208, height: 208, margin: "2px auto 6px" }}>
            <CatDonut rows={rows} selCid={selCid} toggleCat={toggleCat} />
            <div style={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", pointerEvents: "none", textAlign: "center" }}>
              {sel ? (
                <>
                  <span style={{ display: "flex", alignItems: "center", gap: 4, maxWidth: 104 }}><span style={{ width: 7, height: 7, borderRadius: "50%", background: sel.cat.color, flexShrink: 0 }} /><span style={{ fontSize: 10.5, fontWeight: 700, color: "var(--ts)", fontFamily: "var(--font-h)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{sel.cat.name}</span></span>
                  <span style={{ fontFamily: "var(--font-h)", fontSize: 16, fontWeight: 800, color: "var(--text)", marginTop: 2 }}>{formatCurrency(sel.amt)}</span>
                  <span style={{ fontSize: 9.5, color: "var(--muted)", fontFamily: "var(--font-h)", marginTop: 1 }}>{sel.pct}% of spend</span>
                  {sel.delta !== null ? (
                    <span style={{ fontSize: 9, fontFamily: "var(--font-h)", fontWeight: 700, color: sel.delta > 0 ? "var(--neg)" : sel.delta < 0 ? "var(--pos)" : "var(--muted)", background: sel.delta > 0 ? "#E07A5F15" : sel.delta < 0 ? "#6BAA7515" : "var(--bg)", padding: "1px 6px", borderRadius: 3, marginTop: 3, whiteSpace: "nowrap" }}>{sel.delta > 0 ? "▲ " : sel.delta < 0 ? "▼ " : ""}{sel.change.text} {prevLabel}</span>
                  ) : sel.isNew ? (
                    <span style={{ fontSize: 8, fontFamily: "var(--font-h)", fontWeight: 700, color: "var(--acc)", background: "#7B8CDE15", padding: "1px 6px", borderRadius: 3, marginTop: 3, letterSpacing: "0.3px" }}>NEW</span>
                  ) : null}
                </>
              ) : (
                <>
                  <span style={{ fontFamily: "var(--font-h)", fontSize: 16, fontWeight: 800, color: "var(--text)" }}>{formatCurrency(total)}</span>
                  <span style={{ fontSize: 9.5, color: "var(--muted)", fontFamily: "var(--font-h)", letterSpacing: "0.4px", marginTop: 1 }}>{rows.length} {rows.length === 1 ? "category" : "categories"}</span>
                  <span style={{ fontSize: 8.5, color: "var(--muted)", fontFamily: "var(--font-b)", opacity: 0.75, marginTop: 3 }}>tap a slice</span>
                </>
              )}
            </div>
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 5, justifyContent: "center" }}>
            {rows.map(r => {
              const on = selCid === r.cid;
              return (
                <button key={r.cid} onClick={() => toggleCat(r.cid)} style={{ display: "inline-flex", alignItems: "center", gap: 5, background: on ? trendHexA(r.cat.color, 0.14) : "var(--bg)", border: `1px solid ${on ? r.cat.color : "var(--border)"}`, borderRadius: 20, padding: "3px 9px", cursor: "pointer", opacity: selCid && !on ? 0.5 : 1, transition: "all 0.15s" }}>
                  <span style={{ width: 7, height: 7, borderRadius: "50%", background: r.cat.color, flexShrink: 0 }} />
                  <span style={{ color: on ? "var(--text)" : "var(--muted)", fontSize: 10, fontFamily: "var(--font-b)", fontWeight: on ? 700 : 400 }}>{r.cat.name}</span>
                  <span style={{ color: "var(--muted)", fontSize: 9, fontFamily: "var(--font-h)", fontWeight: 700 }}>{r.pct}%</span>
                </button>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}


// Change badge shared by the category cards. Up is spending MORE (bad), down
// is spending less (good), flat is neither and must not be painted as a saving.
const CHANGE_TONE = {
  up: { color: "var(--neg)", bg: "#E07A5F15", arrow: "▲ " },
  down: { color: "var(--pos)", bg: "#6BAA7515", arrow: "▼ " },
  flat: { color: "var(--muted)", bg: "var(--bg)", arrow: "" },
  new: { color: "var(--acc)", bg: "#7B8CDE15", arrow: "" },
};
function ChangeBadge({ change, suffix, size = 9 }) {
  if (!change) return null;
  const t = CHANGE_TONE[change.kind] || CHANGE_TONE.flat;
  return <span style={{ fontSize: size, lineHeight: "14px", fontFamily: "var(--font-h)", fontWeight: 700, color: t.color, background: t.bg, padding: "1px 6px", borderRadius: 4, whiteSpace: "nowrap", letterSpacing: change.kind === "new" ? "0.3px" : 0, fontVariantNumeric: "tabular-nums", flexShrink: 0 }}>{t.arrow}{change.text}{suffix && change.kind !== "new" ? ` ${suffix}` : ""}</span>;
}

// Spending by Category — the ranked list, one calendar MONTH at a time.
//
// It was hard-pinned to the current month (heroM), so "where did August's money
// go?" had no answer on the dashboard: the only way back was to rebuild it by
// hand from History. It now carries the same ‹ month › stepper as Category
// Share, floored at the oldest expense on record and capped at this month.
//
// The rest of what the old inline block got wrong, all visible on a phone:
//   • The header row packed name, FIXED/FLEX, "N tx", "-73% MoM" and the amount
//     onto ONE line. Anything longer than "Other" wrapped into a two-line
//     stack, and a long name ("Entertainment") pushed the amount and the caret
//     off the card. Name + amount now own line one (the name truncates, the
//     amount never wraps); the tags and the change ride a second line.
//   • Month-to-date was compared with ALL of last month, so early in a month
//     every row read as a steep drop. It is like-for-like now (catCompareWindow)
//     and the comparison is named once ("vs 1–15 Aug") instead of "MoM" on every row.
//   • A tiny base produced "+48422% MoM"; past 10× it reads as a multiple.
//   • 0% was painted green, as if unchanged spending were a saving.
//   • Categories were looked up in the expense list only, so a recurring bill
//     category (RC) fell back to its id — "Sip" here, "SIP / MF" in the donut
//     directly above it. Both now resolve through trendCatOf.
function CategorySpendCard({ expenses, categories, formatCurrency, isFixed, onTxClick }) {
  const [offset, sOffset] = useState(0);
  const [drill, sDrill] = useState(null);
  const oldestKey = useMemo(() => (expenses || []).reduce((a, e) => (e?.date && (!a || e.date < a) ? e.date : a), null), [expenses]);
  const data = useMemo(() => {
    const today = new Date();
    const res = categorySpend(expenses, "month", offset, today, { isFixed });
    return { ...res, label: catWindowLabel("month", offset, res.cmp, today), cmpLabel: catCompareLabel("month", offset, res.cmp), canBack: !!oldestKey && oldestKey < localDateKey(res.cmp.start) };
  }, [expenses, offset, oldestKey, isFixed]);
  const accent = "var(--neg)";
  const step = d => { sOffset(o => Math.max(0, o + d)); sDrill(null); };
  const mx = data.rows[0]?.total || 1;
  const stepBtn = (enabled) => ({ width: 28, height: 28, borderRadius: 9, border: "none", background: "var(--bg)", color: enabled ? accent : "var(--border)", cursor: enabled ? "pointer" : "default", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 });
  return (
    <div data-testid="category-spend" style={{ ...cc, padding: 18, marginBottom: 16, position: "relative", overflow: "hidden" }}>
      <div style={{ position: "absolute", bottom: 0, right: 0, width: 60, height: 3, borderRadius: "3px 0 0 0", background: accent }} />
      <div style={{ fontFamily: "var(--font-h)", fontSize: 12, color: accent, marginBottom: 12, letterSpacing: "0.5px", fontWeight: 700 }}>Spending by Category</div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 4, marginBottom: 6 }}>
        <button onClick={() => data.canBack && step(1)} disabled={!data.canBack} aria-label="Earlier month" style={stepBtn(data.canBack)}><CaretLeft size={13} weight="bold" /></button>
        {/* Twelve taps back is twelve taps forward again — the label itself returns to this month. */}
        <button onClick={() => { if (offset) { sOffset(0); sDrill(null); } }} disabled={!offset} aria-label={offset ? `${data.label} — back to this month` : data.label} title={offset ? "Back to this month" : undefined} style={{ minWidth: 118, textAlign: "center", fontFamily: "var(--font-h)", fontSize: 11.5, fontWeight: 700, color: offset === 0 ? "var(--muted)" : "var(--text)", letterSpacing: "0.02em", background: "none", border: "none", padding: "4px 2px", cursor: offset ? "pointer" : "default" }}>{data.label}</button>
        <button onClick={() => offset > 0 && step(-1)} disabled={offset === 0} aria-label="Later month" style={stepBtn(offset > 0)}><CaretRight size={13} weight="bold" /></button>
      </div>
      {data.rows.length > 0 && (
        <div style={{ display: "flex", alignItems: "center", justifyContent: "center", flexWrap: "wrap", gap: 6, marginBottom: 16, fontFamily: "var(--font-h)" }}>
          <span style={{ fontSize: 12, fontWeight: 700, color: "var(--text)", fontVariantNumeric: "tabular-nums" }}>{formatCurrency(data.total)}</span>
          <span style={{ fontSize: 10, color: "var(--muted)" }}>· {data.count} {data.count === 1 ? "entry" : "entries"}</span>
          <ChangeBadge change={data.change} suffix={data.cmpLabel} />
        </div>
      )}
      {!data.rows.length ? (
        <p style={{ color: "var(--muted)", fontSize: 13, textAlign: "center", padding: "18px 0 6px", fontFamily: "var(--font-b)" }}>{offset === 0 ? "Nothing spent this month yet" : `Nothing spent in ${data.label}`}</p>
      ) : data.rows.map(r => {
        const c = trendCatOf(r.cid, categories);
        const open = drill === r.cid;
        return (
          <div key={r.cid} style={{ marginBottom: 12, textAlign: "left" }}>
            <div role="button" tabIndex={0} aria-expanded={open} onClick={() => sDrill(open ? null : r.cid)} onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); sDrill(open ? null : r.cid); } }} style={{ display: "flex", alignItems: "center", gap: 10, cursor: "pointer" }}>
              <span style={{ width: 30, display: "flex", justifyContent: "center", flexShrink: 0 }}><DI2 id={c.id} accent={c.neon || c.color} size={20} /></span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
                  <span style={{ flex: 1, minWidth: 0, fontSize: 13, fontWeight: 600, color: "var(--text)", fontFamily: "var(--font-h)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{c.name}</span>
                  <span style={{ fontSize: 13, fontFamily: "var(--font-h)", color: "var(--ts)", fontWeight: 600, whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>{formatCurrency(r.total)}</span>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 6, margin: "3px 0 6px", lineHeight: "14px" }}>
                  <span style={{ fontSize: 8, fontFamily: "var(--font-h)", fontWeight: 600, color: r.fixed ? "var(--acc2)" : "var(--warn)", background: r.fixed ? "#A78BFA15" : "#FBBF2415", padding: "2px 6px", borderRadius: 4, whiteSpace: "nowrap" }}>{r.fixed ? "FIXED" : "FLEX"}</span>
                  <span style={{ fontSize: 9.5, color: "var(--muted)", fontFamily: "var(--font-h)", whiteSpace: "nowrap" }}>{r.count} tx</span>
                  <span style={{ flex: 1 }} />
                  <ChangeBadge change={r.change} />
                </div>
                <div style={{ height: 5, borderRadius: 3, background: "var(--border)", overflow: "hidden" }}><div style={{ height: "100%", width: `${Math.max(2, (r.total / mx) * 100)}%`, background: c.color, borderRadius: 3 }} /></div>
              </div>
              <span aria-hidden="true" style={{ fontSize: 10, color: "var(--muted)", flexShrink: 0, width: 10, textAlign: "center" }}>{open ? "▲" : "▼"}</span>
            </div>
            {open && (
              <div style={{ marginLeft: 40, marginTop: 6, padding: "8px 10px", background: "var(--bg)", borderRadius: 8, border: "1px solid var(--border)", maxHeight: 260, overflowY: "auto" }}>
                {r.items.map(tx => (
                  <div key={tx.id} onClick={onTxClick ? () => onTxClick(tx) : undefined} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6, paddingBottom: 6, borderBottom: "1px dashed var(--border)", cursor: onTxClick ? "pointer" : "default" }}>
                    <div style={{ flex: 1, minWidth: 0, marginRight: 8 }}>
                      <div style={{ fontSize: 11, color: "var(--ts)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontFamily: "var(--font-h)", fontWeight: 600 }}>{tx.note || "(no note)"}{tx.__settlement && <span style={{ marginLeft: 5, fontSize: 8, color: "var(--danger)", background: "#D4726A15", padding: "1px 4px", borderRadius: 3, fontWeight: 700 }}>SPLIT</span>}</div>
                      <div style={{ fontSize: 10, color: "var(--muted)", fontFamily: "var(--font-b)", marginTop: 1 }}>{dl(tx.date)}</div>
                    </div>
                    <span style={{ fontSize: 12, fontFamily: "var(--font-h)", color: "var(--text)", fontWeight: 600, flexShrink: 0, fontVariantNumeric: "tabular-nums" }}>{formatCurrency(tx.amount)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

// Terrain hero: 30-day total-balance trail drawn as layered contour bands
// hanging from the top edge (inverted ridgeline — higher balance reaches
// deeper), with the "where you stand" readout centered in the open ground
// beneath it, burn-rate runway, and In/Out/Kept triad. Blueprint-styled but
// themed entirely through NOMAD's CSS vars so light and dark mode both work;
// numerals use --font-m (Martian Mono).
// ── STREAK SHEET ────────────────────────────────────────────────────────────
// The trail you've left, not a scoreboard. NOMAD's whole visual language is
// terrain and ground covered (the hero's ridgeline, "days of ground ahead",
// the lion's paw prints), so the streak reads as a TRAIL: a ring that closes as
// you approach the next marker, then four weeks of ground behind you.
//
// What the previous version got wrong, and what each piece here answers:
//   • A bare 7-wide grid of 28 cells that started on whatever weekday was 27
//     days ago, so the columns meant NOTHING — Tuesdays sat under Fridays. The
//     grid is now weekday-aligned with real S/M/T/W/T/F/S headers and leading
//     blanks, which is the only way a month grid is readable at a glance.
//   • A single flat progress bar to the next milestone, with no sense of the
//     journey. It is now a milestone LADDER: every marker on the trail, the
//     ones behind you filled, the next one live with its countdown.
//   • "Shields 0/2" as text. Held forgiveness is now shown as SLOTS — filled
//     and empty — so "what do I have in reserve" is answerable without reading.
//   • Nothing distinguished TODAY in the calendar, on the one screen whose
//     entire question is "did I log today". Today now carries a ring.
//   • Longest/shields were a whisper line under the number. They are stat tiles
//     with the same weight as everything else on the sheet.
//
// The at-risk state is a real design state, not a colour swap: the ring goes
// dashed and unfilled, the number desaturates, and the action to fix it is the
// widest, highest-contrast thing on the sheet.
const RING = 132, RING_R = 56, RING_C = 2 * Math.PI * RING_R;
const DOW = ["S", "M", "T", "W", "T", "F", "S"];
// Noon anchor — house convention for every date read in this codebase (DST).
const dowOf = (key) => { const [y, m, d] = String(key).split("-").map(Number); return new Date(y, m - 1, d, 12).getDay(); };

function StreakSheet({ info, onNoSpend, onClose, dm }) {
  useLockBodyScroll();
  const { current, longest, todayLogged, atRisk, freezesHeld, nextMilestone, calendar } = info;
  const live = !atRisk;
  const hot = "var(--warn)";
  const dim = dm ? "#4B5563" : "#D1CDC4";
  const ringColor = live ? hot : dim;
  // Progress toward the next marker. At a milestone exactly (nextMilestone is
  // the one AFTER it) the ring reads from the previous marker, so crossing 7
  // doesn't snap the ring back to near-empty.
  const prevMark = [0, ...MILESTONES].filter(m => m <= current).pop() ?? 0;
  const span = nextMilestone ? nextMilestone - prevMark : 1;
  const pct = nextMilestone ? Math.max(0, Math.min(1, (current - prevMark) / span)) : 1;
  const toGo = nextMilestone ? nextMilestone - current : 0;
  const logged28 = calendar.filter(c => c.state === "active" || c.state === "frozen").length;
  // Weekday-align the 28-day window: pad the leading blanks so every column is
  // one weekday. Without this the grid is 7-wide by coincidence only.
  const lead = calendar.length ? dowOf(calendar[0].date) : 0;
  const cells = [...Array.from({ length: lead }, (_, i) => ({ pad: true, key: `p${i}` })), ...calendar.map(c => ({ ...c, key: c.date }))];
  while (cells.length % 7 !== 0) cells.push({ pad: true, key: `t${cells.length}` });
  const todayKey = calendar.length ? calendar[calendar.length - 1].date : null;
  const tile = { flex: 1, minWidth: 0, background: "var(--bg)", borderRadius: 14, padding: "10px 8px", textAlign: "center" };
  const tileCap = { fontFamily: "var(--font-m)", fontSize: 8, letterSpacing: "0.16em", textTransform: "uppercase", color: "var(--muted)", marginBottom: 4 };
  const tileVal = { fontFamily: "var(--font-m)", fontSize: 17, fontWeight: 600, color: "var(--text)", fontVariantNumeric: "tabular-nums", lineHeight: 1.1, display: "flex", alignItems: "center", justifyContent: "center", gap: 3, minHeight: 19 };
  return (
    <div onClick={e => { if (e.target === e.currentTarget) onClose(); }} style={{ position: "fixed", inset: 0, background: "rgba(44,40,32,0.45)", zIndex: 60, display: "flex", flexDirection: "column", justifyContent: "flex-end" }}>
      <div style={{ background: "var(--card)", borderRadius: "24px 24px 0 0", maxWidth: 430, width: "100%", margin: "0 auto", padding: "14px 20px calc(20px + env(safe-area-inset-bottom))", maxHeight: "88%", overflowY: "auto" }}>
        <div style={{ width: 36, height: 4, borderRadius: 2, background: "var(--border)", margin: "0 auto 12px" }} />
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 4 }}>
          <div style={{ fontFamily: "var(--font-m)", fontSize: 9, fontWeight: 600, color: "var(--muted)", letterSpacing: "0.22em", textTransform: "uppercase" }}>Your trail</div>
          <button onClick={onClose} aria-label="Close" style={{ width: 28, height: 28, borderRadius: "50%", background: "var(--bg)", border: "none", cursor: "pointer", fontSize: 14, color: "var(--muted)" }}>✕</button>
        </div>

        {/* Trail ring — progress to the next marker, streak count at its centre. */}
        <div style={{ display: "flex", justifyContent: "center", margin: "2px 0 10px" }}>
          <div style={{ position: "relative", width: RING, height: RING }}>
            <svg width={RING} height={RING} viewBox={`0 0 ${RING} ${RING}`} style={{ transform: "rotate(-90deg)", display: "block" }} aria-hidden="true">
              <circle cx={RING / 2} cy={RING / 2} r={RING_R} fill="none" stroke="var(--border)" strokeWidth="9" strokeDasharray={live ? undefined : "3 7"} strokeLinecap="round" />
              {live && <circle cx={RING / 2} cy={RING / 2} r={RING_R} fill="none" stroke={ringColor} strokeWidth="9" strokeLinecap="round" strokeDasharray={`${(RING_C * pct).toFixed(1)} ${RING_C.toFixed(1)}`} style={{ transition: "stroke-dasharray 0.5s ease" }} />}
            </svg>
            <div style={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", pointerEvents: "none" }}>
              <PawPrint size={20} weight="fill" color={ringColor} />
              <div style={{ fontFamily: "var(--font-m)", fontSize: 38, fontWeight: 600, letterSpacing: "-0.05em", color: live ? "var(--text)" : "var(--muted)", lineHeight: 1, marginTop: 1, fontVariantNumeric: "tabular-nums" }}>{current}</div>
              <div style={{ fontFamily: "var(--font-m)", fontSize: 8, letterSpacing: "0.18em", textTransform: "uppercase", color: "var(--muted)", marginTop: 3 }}>{current === 1 ? "day" : "days"}</div>
            </div>
          </div>
        </div>
        <div style={{ textAlign: "center", fontFamily: "var(--font-h)", fontSize: 12.5, fontWeight: 600, color: atRisk ? hot : "var(--muted)", marginBottom: 14 }}>{todayLogged ? "Today is on the trail ✓" : atRisk ? "Today is still unlogged" : "Log anything today to start the trail"}</div>

        {!todayLogged && <button onClick={onNoSpend} style={{ width: "100%", padding: "13px", border: "none", borderRadius: 14, background: "var(--pos)", color: "#fff", fontFamily: "var(--font-h)", fontSize: 13, fontWeight: 700, cursor: "pointer", marginBottom: 14, display: "flex", alignItems: "center", justifyContent: "center", gap: 7 }}><PawPrint size={15} weight="fill" />Nothing spent today — mark it</button>}

        <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
          <div style={tile}><div style={tileCap}>Longest</div><div style={tileVal}>{longest}</div></div>
          <div style={tile}><div style={tileCap}>Shields</div><div style={tileVal}>{Array.from({ length: FREEZE_CAP }, (_, i) => <Shield key={i} size={15} weight={i < freezesHeld ? "fill" : "regular"} color={i < freezesHeld ? "var(--acc)" : "var(--border)"} />)}</div></div>
          <div style={tile}><div style={tileCap}>Logged / 28</div><div style={tileVal}>{logged28}</div></div>
        </div>

        {/* Milestone ladder — the markers behind you, and the next one live. */}
        <div style={{ marginBottom: 16 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 7 }}>
            <span style={{ fontFamily: "var(--font-m)", fontSize: 8.5, letterSpacing: "0.16em", textTransform: "uppercase", color: "var(--muted)" }}>Markers</span>
            {nextMilestone ? <span style={{ fontFamily: "var(--font-h)", fontSize: 11, fontWeight: 700, color: hot }}>{toGo} {toGo === 1 ? "day" : "days"} to {nextMilestone}</span> : <span style={{ fontFamily: "var(--font-h)", fontSize: 11, fontWeight: 700, color: "var(--gold)" }}>Every marker passed</span>}
          </div>
          <div style={{ display: "flex", gap: 5, overflowX: "auto", scrollbarWidth: "none", paddingBottom: 2 }}>
            {MILESTONES.map(m => {
              const done = current >= m, next = m === nextMilestone;
              return <span key={m} style={{ flexShrink: 0, minWidth: 40, textAlign: "center", padding: "6px 9px", borderRadius: 11, fontFamily: "var(--font-m)", fontSize: 11, fontWeight: 600, fontVariantNumeric: "tabular-nums", background: done ? withAlpha(hot, 0.16) : next ? "transparent" : "var(--bg)", border: next ? `1.5px dashed ${hot}` : "1.5px solid transparent", color: done ? hot : next ? hot : "var(--muted)" }}>{m}</span>;
            })}
          </div>
        </div>

        {/* Four weeks of ground behind you — weekday-aligned, today ringed. */}
        <div style={{ marginBottom: 12 }}>
          <div style={{ fontFamily: "var(--font-m)", fontSize: 8.5, letterSpacing: "0.16em", textTransform: "uppercase", color: "var(--muted)", marginBottom: 7 }}>Last 4 weeks</div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 4, marginBottom: 4 }}>
            {DOW.map((d, i) => <div key={i} style={{ textAlign: "center", fontFamily: "var(--font-m)", fontSize: 8, color: "var(--muted)", opacity: 0.7 }}>{d}</div>)}
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 4 }}>
            {cells.map(c => {
              if (c.pad) return <div key={c.key} style={{ aspectRatio: "1" }} />;
              const isToday = c.date === todayKey;
              const bg = c.state === "active" ? hot : c.state === "frozen" ? "var(--acc)" : "var(--bg)";
              const fg = c.state === "active" ? (dm ? "#2B2113" : "#7A5A00") : c.state === "frozen" ? "#fff" : "var(--muted)";
              return <div key={c.key} title={`${c.date} — ${c.state}`} style={{ aspectRatio: "1", borderRadius: 9, display: "flex", alignItems: "center", justifyContent: "center", fontFamily: "var(--font-m)", fontSize: 9, fontWeight: 600, fontVariantNumeric: "tabular-nums", background: bg, color: fg, border: c.state === "missed" ? "1px dashed var(--border)" : "1px solid transparent", outline: isToday ? `2px solid ${hot}` : "none", outlineOffset: 1.5, opacity: c.state === "missed" ? 0.75 : 1 }}>{c.state === "frozen" ? <Shield size={11} weight="fill" color="#fff" /> : Number(c.date.slice(8))}</div>;
            })}
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 12, marginTop: 9 }}>
            {[["Logged", hot, false], ["Shielded", "var(--acc)", false], ["Missed", "var(--bg)", true]].map(([lbl, col, dash]) => <span key={lbl} style={{ display: "inline-flex", alignItems: "center", gap: 5, fontFamily: "var(--font-h)", fontSize: 10, color: "var(--muted)" }}><span style={{ width: 9, height: 9, borderRadius: 3, background: col, border: dash ? "1px dashed var(--border)" : "none" }} />{lbl}</span>)}
          </div>
        </div>

        <p style={{ fontSize: 10.5, color: "var(--muted)", fontFamily: "var(--font-b)", lineHeight: 1.55, margin: 0 }}>Any log keeps the day — expense, income, transfer, settlement, or a "no spend" mark. Every 7 straight days earns a shield (max {FREEZE_CAP}); a shield quietly covers a day you miss. Backfilling a missed day's transactions repairs it retroactively.</p>
      </div>
    </div>
  );
}

function TerrainHero({ trail, balance, income, expense, runway: r }) {
  const n = trail.length;
  // The DRAWN ridgeline is lightly eased (endpoints pinned, so it still starts at
  // the 30-day-ago balance and lands exactly on today's — which is where the pin
  // and marker sit). Raw values still drive every number this card states; see
  // smoothSeries in financeUtils for why the curve is eased at all.
  const shape = smoothSeries(trail.map(p => p.bal), 2);
  const lo = Math.min(...shape), hi = Math.max(...shape);
  const flat = hi - lo < 1;
  // Geometry notes — this block is what makes the hero fill its box:
  //  • Data runs 0 → DOT so the today marker lands on a real point and stays
  //    whole at the right edge; the path then holds today's level out to the
  //    true edge (W). That last stretch is deliberately short (12 units ≈ 11px,
  //    down from the old 20) AND it sits exactly on the dashed today-pin, so it
  //    reads as "today's level, continuing off the frame". Extrapolating the
  //    last segment's slope instead was tried and reverted: it draws the trail
  //    past its own pin line, i.e. implies data after today.
  //  • The area closes `L W,0 L 0,0`, so the fill reaches both top corners —
  //    with the wrapper's negative margins below, those are the screen corners.
  //  • TOP leaves headroom for the axis labels, which now sit INSIDE the chart
  //    at its top corners. Keep TOP + SPAN under ~150: the "where you stand"
  //    readout sits in the open ground below the ridgeline.
  //  • The fill is a vertical GRADIENT, not flat opacity — see nmTerrainFill.
  const W = 430, H = 300, DOT = 418, TOP = 34, SPAN = 112;
  const pts = shape.map((v, i) => ({ x: (i / Math.max(1, n - 1)) * DOT, y: flat ? TOP + SPAN / 2 : TOP + ((v - lo) / (hi - lo)) * SPAN }));
  const lastY = pts[n - 1].y;
  const line = `${monotonePathD(pts)} L${W},${lastY.toFixed(1)}`;
  const area = `${line} L${W},0 L0,0 Z`;
  // The three contour bands are the same ridgeline lifted toward the ceiling.
  // Each fades out upward, so the composite dissolves into the page instead of
  // being sliced off by a straight line across the top — that hard cut (and the
  // square corners it made) is what read as "sharp".
  const bands = [{ dy: 0, o: 0.34 }, { dy: -19, o: 0.24 }, { dy: -40, o: 0.16 }];
  const d30 = roundMoney(balance - trail[0].bal);
  const isNeg = balance < 0, abs = Math.abs(balance);
  const intPart = Math.floor(abs).toLocaleString("en-IN");
  const decPart = (abs - Math.floor(abs)).toFixed(2).slice(1);
  const perDay = v => "₹" + Math.round(v).toLocaleString("en-IN");
  const saved = roundMoney((income || 0) - (expense || 0));
  const keptPct = income > 0 && saved >= 0 ? Math.round(saved / income * 100) : null;
  const lbl = { fontFamily: "var(--font-m)", fontSize: 8.5, letterSpacing: "0.2em", textTransform: "uppercase", color: "var(--muted)", marginBottom: 5 };
  const val = { fontFamily: "var(--font-m)", fontVariantNumeric: "tabular-nums", fontSize: 13, fontWeight: 500, letterSpacing: "-0.04em" };
  const strongS = { color: "var(--text)", fontFamily: "var(--font-m)", fontWeight: 500, fontSize: 11.5 };
  let groundDays, tag, trackPct, trackColor;
  if (balance <= 0) { groundDays = "0 days"; tag = "DRY"; trackPct = 0; trackColor = "var(--danger)"; }
  else if (r.daysLeft === null) { groundDays = null; tag = "NO BURN THIS WEEK"; trackPct = 100; trackColor = "var(--pos)"; }
  else if (r.daysLeft > 90) { groundDays = "90+ days"; tag = "STEADY"; trackPct = 100; trackColor = "var(--pos)"; }
  else { groundDays = `${r.daysLeft} day${r.daysLeft === 1 ? "" : "s"}`; tag = r.dryBy ? "DRY BY " + new Date(r.dryBy + "T00:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short" }).toUpperCase() : ""; trackPct = Math.max(2, Math.min(100, Math.round(r.daysLeft / 30 * 100))); trackColor = "var(--neg)"; }
  let note;
  if (r.rate > 0 && r.usual > 0 && r.rate > r.usual * 1.05) note = <>You're moving at <strong style={strongS}>{perDay(r.rate)}/day</strong> this week against a usual <strong style={strongS}>{perDay(r.usual)}/day</strong>.{balance > 0 && r.daysAtUsual !== null && r.daysAtUsual > (r.daysLeft ?? 0) ? <> Ease back to the usual pace and the ground stretches to <strong style={strongS}>{r.daysAtUsual > 90 ? "90+" : r.daysAtUsual} days</strong>.</> : null}</>;
  else if (r.rate > 0 && r.usual > 0 && r.rate < r.usual * 0.95) note = <>You're moving at <strong style={strongS}>{perDay(r.rate)}/day</strong> this week, under your usual <strong style={strongS}>{perDay(r.usual)}/day</strong> — the ground is stretching.</>;
  else if (r.rate > 0 && r.usual > 0) note = <>Right on your usual pace — <strong style={strongS}>{perDay(r.usual)}/day</strong>.</>;
  else if (r.rate > 0) note = <>You're moving at <strong style={strongS}>{perDay(r.rate)}/day</strong> this week. Not enough history yet for a usual pace.</>;
  else note = <>No spending in the last 7 days — the ground holds.</>;
  return <div style={{ marginBottom: 4, textAlign: "left" }}>
    {/* Full-bleed: the page column pads 16px, and the graph sitting inside that
        padding left a flat inset gutter down both sides. Negative margins run it
        to the true edges so the fill reaches the corners; the root's
        `overflow-x: clip` keeps the bleed from ever becoming page scroll. */}
    <div style={{ position: "relative", width: "auto", height: 274, marginLeft: -16, marginRight: -16 }}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" style={{ display: "block", width: "100%", height: "100%" }} aria-label={`Balance over the last 30 days, ending at ${fmt(balance)}`}>
        <defs>
          {/* One fill for all three bands: transparent at the ceiling, full at the
              ridgeline, so each band dissolves upward and the composite has no
              hard top edge and no square corners. Anchored in USER SPACE (not the
              shape's bounding box) so a lifted band fades on the same axis as the
              one below it instead of on its own translated box. */}
          <linearGradient id="nmTerrainFill" gradientUnits="userSpaceOnUse" x1="0" y1={-46} x2="0" y2={TOP + SPAN}>
            <stop offset="0" style={{ stopColor: "var(--neg)", stopOpacity: 0 }} />
            <stop offset="0.42" style={{ stopColor: "var(--neg)", stopOpacity: 0.35 }} />
            <stop offset="1" style={{ stopColor: "var(--neg)", stopOpacity: 1 }} />
          </linearGradient>
          {/* Contour edges fade out to the left so they read as depth, not as
              three hard rules stacked across the whole width. */}
          <linearGradient id="nmContour" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2={W} y2="0">
            <stop offset="0" style={{ stopColor: "var(--neg)", stopOpacity: 0 }} />
            <stop offset="0.35" style={{ stopColor: "var(--neg)", stopOpacity: 0.26 }} />
            <stop offset="1" style={{ stopColor: "var(--neg)", stopOpacity: 0.34 }} />
          </linearGradient>
          {/* The today-pin emerges from nothing on the left and firms up at the
              marker, instead of a full-width dotted rule. */}
          <linearGradient id="nmPinFade" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2={W} y2="0">
            <stop offset="0" style={{ stopColor: "var(--neg)", stopOpacity: 0 }} />
            <stop offset="0.55" style={{ stopColor: "var(--neg)", stopOpacity: 0.3 }} />
            <stop offset="1" style={{ stopColor: "var(--neg)", stopOpacity: 0.8 }} />
          </linearGradient>
        </defs>
        {bands.map(({ dy, o }, i) => <g key={dy} transform={dy ? `translate(0,${dy})` : undefined}>
          <path className={`nm-band nm-b${3 - i}`} d={area} fill="url(#nmTerrainFill)" fillOpacity={o} />
          {i > 0 && <path className={`nm-band nm-b${3 - i}`} d={line} fill="none" stroke="url(#nmContour)" strokeWidth="0.9" strokeLinecap="round" strokeLinejoin="round" />}
        </g>)}
        <path className="nm-trail" d={line} fill="none" stroke="var(--text)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        <line className="nm-pin" x1="0" y1={lastY} x2={W} y2={lastY} stroke="url(#nmPinFade)" strokeWidth="1" strokeDasharray="1.5 5" />
        <g className="nm-pin"><circle cx={DOT} cy={lastY} r="11" fill="var(--neg)" fillOpacity="0.12" /><circle cx={DOT} cy={lastY} r="6.5" fill="var(--neg)" fillOpacity="0.24" /><circle cx={DOT} cy={lastY} r="3.6" fill="var(--neg)" stroke="var(--bg)" strokeWidth="1.8" /></g>
      </svg>
      {/* Axis labels live INSIDE the chart, riding its top corners. Outside, they
          needed their own row above the graph, which pushed the terrain down and
          drew a second horizontal line of text right where the fill was cut off.
          The gradient is near-transparent up here, so they stay legible. */}
      <div className="nm-read" style={{ position: "absolute", top: 9, left: 16, right: 16, display: "flex", justifyContent: "space-between", fontFamily: "var(--font-m)", fontSize: 8.5, letterSpacing: "0.14em", textTransform: "uppercase", color: "var(--muted)", opacity: 0.7, pointerEvents: "none" }}><span>30 days back</span><span>today</span></div>
      <div className="nm-read" style={{ position: "absolute", left: 0, right: 0, bottom: 22, textAlign: "center", pointerEvents: "none" }}>
        <div style={{ fontFamily: "var(--font-m)", fontSize: 9, letterSpacing: "0.26em", textTransform: "uppercase", color: "var(--muted)", marginBottom: 6 }}>Where you stand</div>
        <div style={{ fontFamily: "var(--font-m)", fontVariantNumeric: "tabular-nums", fontWeight: 500, fontSize: 38, letterSpacing: "-0.06em", lineHeight: 1, display: "flex", alignItems: "baseline", justifyContent: "center", color: "var(--text)" }}><span style={{ fontSize: 20, color: "var(--neg)", marginRight: 3, letterSpacing: 0 }}>{isNeg ? "−₹" : "₹"}</span>{intPart}<span style={{ fontSize: 17, color: "var(--muted)" }}>{decPart}</span></div>
        <div style={{ marginTop: 8, fontFamily: "var(--font-m)", fontSize: 10.5, letterSpacing: "0.02em", color: d30 > 0.5 ? "var(--pos)" : d30 < -0.5 ? "var(--neg)" : "var(--muted)" }}>{d30 > 0.5 ? `▲ ${fmt(Math.round(d30))} higher than 30 days ago` : d30 < -0.5 ? `▼ ${fmt(Math.round(-d30))} lower than 30 days ago` : "— level with 30 days ago"}</div>
      </div>
    </div>
    <div style={{ margin: "10px 0 0", borderTop: "1.5px solid var(--text)", borderBottom: "1px solid var(--border)", padding: "10px 0 10px" }}>
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", marginBottom: 9 }}>
        <div style={{ fontFamily: "var(--font-m)", fontWeight: 500, fontSize: 15, letterSpacing: "-0.03em", color: "var(--text)" }}>{groundDays ? <><b style={{ color: "var(--neg)", fontWeight: 600 }}>{groundDays}</b> of ground ahead</> : <>Steady ground ahead</>}</div>
        <div style={{ fontFamily: "var(--font-m)", fontSize: 9, letterSpacing: "0.18em", textTransform: "uppercase", color: "var(--muted)" }}>{tag}</div>
      </div>
      <div style={{ height: 5, width: "100%", background: "var(--border)", overflow: "hidden" }}><div style={{ display: "block", height: "100%", width: `${trackPct}%`, background: trackColor }} /></div>
      <div style={{ marginTop: 8, fontSize: 12.5, lineHeight: 1.5, color: "var(--ts)", fontFamily: "var(--font-b)" }}>{note}</div>
    </div>
    <div style={{ display: "flex", margin: "10px 0 0" }}>
      <div style={{ flex: 1 }}><div style={lbl}>In</div><div style={{ ...val, color: "var(--pos)" }}>{fmt(income)}</div></div>
      <div style={{ flex: 1, paddingLeft: 14 }}><div style={lbl}>Out</div><div style={{ ...val, color: "var(--neg)" }}>{fmt(expense)}</div></div>
      <div style={{ flex: 1, paddingLeft: 14 }}><div style={lbl}>{saved < 0 ? "Overspent" : keptPct !== null ? `Kept · ${keptPct}%` : "Kept"}</div><div style={{ ...val, color: saved < 0 ? "var(--danger)" : "var(--text)" }}>{fmt(Math.abs(saved))}</div></div>
    </div>
  </div>;
}

// Per-IOU settle sheet. `onConfirm` returning FALSE means the handler rejected
// the settle (not enough in the wallet, UPI Lite can't receive, already
// settled) — the sheet then stays open, because the amount / date / wallet the
// user typed are the only things they can change to act on that error, and
// closing silently discarded all three behind a toast.
function SettleM({ split: sp, remaining: rm, onConfirm: oc, onClose: cl, wallets: wl = WALLETS }) {
  useLockBodyScroll();
  const isO = sp.direction === "owed"; const walletOptions = isO ? wl.filter(w => !isUpiLite(w)) : wl; const [wid, sW] = useState(() => defaultSettleWalletId(sp.direction, wl, isUpiLite) || "bank"); const maxAmt = rm ?? sp.amount; const [amt, sAmt] = useState(String(maxAmt)); const [sdate, sSdate] = useState(localDateKey()); const [forgive, sForgive] = useState(false); const [armed, sArmed] = useState(false); const parsedAmt = parseAmount(amt); const validAmt = Math.max(Number.isFinite(parsedAmt) ? parsedAmt : 0, 0.01); const isPartial = validAmt < maxAmt - 0.005; const isOver = validAmt > maxAmt + 0.005; const extraAmt = isOver ? roundMoney(validAmt - maxAmt) : 0; const remAfter = isPartial ? roundMoney(maxAmt - validAmt) : 0; const bigOver = isSuspiciousExcess(extraAmt, maxAmt); const onAmt = v => { sAmt(v); sArmed(false); };
  return <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.55)", zIndex: 200, display: "flex", alignItems: "flex-end", justifyContent: "center" }} onClick={cl}><div onClick={e => e.stopPropagation()} style={{ background: "var(--card)", borderRadius: "20px 20px 0 0", padding: 24, width: "100%", maxWidth: 430 }}><div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 16 }}><div style={{ fontFamily: "var(--font-h)", fontSize: 15, fontWeight: 700, color: "var(--text)" }}>{isO ? `Receiving from ${sp.name}` : `Paying ${sp.name}`}</div><button onClick={cl} style={{ background: "none", border: "none", cursor: "pointer", color: "var(--muted)", padding: 4 }}><IconX size={18} /></button></div><div style={{ marginBottom: 14 }}><div style={{ fontSize: 10, fontFamily: "var(--font-h)", color: "var(--muted)", fontWeight: 600, marginBottom: 5, letterSpacing: "0.5px" }}>AMOUNT{isPartial ? " (PARTIAL PAYMENT)" : isOver ? " (INCLUDES EXTRA)" : ""}</div><div style={{ display: "flex", alignItems: "center", gap: 8, background: "var(--bg)", borderRadius: 10, padding: "10px 14px", border: `1.5px solid ${isO ? "var(--pos)" : "var(--neg)"}` }}><span style={{ fontFamily: "var(--font-h)", fontSize: 16, color: "var(--muted)" }}>₹</span><input type="number" value={amt} onChange={e => onAmt(e.target.value)} min={0.01} step={0.01} style={{ flex: 1, border: "none", background: "transparent", fontFamily: "var(--font-h)", fontSize: 20, fontWeight: 700, color: isO ? "var(--pos)" : "var(--neg)", outline: "none" }} /><button onClick={() => onAmt(String(maxAmt))} style={{ fontSize: 9, fontFamily: "var(--font-h)", color: "var(--muted)", background: "var(--border)", border: "none", borderRadius: 4, padding: "2px 6px", cursor: "pointer", fontWeight: 600 }}>MAX</button></div>{isPartial && <div style={{ fontSize: 10, color: forgive ? "#F4A261" : "var(--muted)", fontFamily: "var(--font-h)", fontWeight: forgive ? 600 : 400, marginTop: 5 }}>{forgive ? `${fmt(remAfter)} will be written off — IOU closes for good` : `${fmt(remAfter)} will remain as pending IOU`}</div>}{isPartial && <button onClick={() => sForgive(f => !f)} style={{ display: "flex", alignItems: "center", gap: 7, marginTop: 7, width: "100%", background: forgive ? "#F4A26118" : "transparent", border: `1.5px solid ${forgive ? "#F4A261" : "var(--border)"}`, borderRadius: 9, padding: "8px 10px", cursor: "pointer", color: forgive ? "#F4A261" : "var(--muted)", fontFamily: "var(--font-h)", fontSize: 11, fontWeight: 600, textAlign: "left" }}><span style={{ width: 14, height: 14, borderRadius: 4, border: `1.5px solid ${forgive ? "#F4A261" : "var(--muted)"}`, background: forgive ? "#F4A261" : "transparent", display: "inline-flex", alignItems: "center", justifyContent: "center", color: "#fff", fontSize: 10, flexShrink: 0 }}>{forgive ? "✓" : ""}</span>Write off the remaining {fmt(remAfter)} — accept {fmt(validAmt)} as full and final</button>}{isOver && <div style={{ fontSize: 10, color: "#F4A261", fontFamily: "var(--font-h)", fontWeight: 600, marginTop: 5 }}>{fmt(extraAmt)} over the {fmt(maxAmt)} due — extra goes to the wallet and offsets write-offs</div>}</div><div style={{ fontSize: 10, fontFamily: "var(--font-h)", color: "var(--muted)", fontWeight: 600, marginBottom: 8, letterSpacing: "0.5px" }}>DATE</div><div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 20 }}><input type="date" value={sdate} max={localDateKey()} onChange={e => sSdate(e.target.value)} style={{ ...is, marginBottom: 0, flex: 1 }} />{sdate !== localDateKey() && <button onClick={() => sSdate(localDateKey())} style={{ padding: "11px 13px", border: "1.5px solid var(--border)", borderRadius: 10, background: "transparent", color: "var(--muted)", fontFamily: "var(--font-h)", fontSize: 12, fontWeight: 600, cursor: "pointer", whiteSpace: "nowrap" }}>Today</button>}</div><div style={{ fontSize: 10, fontFamily: "var(--font-h)", color: "var(--muted)", fontWeight: 600, marginBottom: 8, letterSpacing: "0.5px" }}>{isO ? "RECEIVE INTO" : "PAY FROM"}</div><div style={{ display: "flex", gap: 8, marginBottom: 20 }}>{walletOptions.map(w => <button key={w.id} onClick={() => sW(w.id)} style={{ flex: 1, padding: "10px 6px", borderRadius: 10, display: "flex", flexDirection: "column", alignItems: "center", gap: 4, border: `2px solid ${wid === w.id ? w.color : "var(--border)"}`, background: wid === w.id ? tint(w.color, "15") : "var(--card)", cursor: "pointer" }}><DI2 id={w.id} accent={w.neon || w.color} size={18} /><span style={{ fontSize: 9, fontFamily: "var(--font-h)", fontWeight: wid === w.id ? 700 : 500, color: wid === w.id ? w.color : "var(--muted)" }}>{w.name}</span></button>)}</div><div style={{ display: "flex", gap: 10 }}><button onClick={cl} style={{ flex: 1, padding: 13, border: "1.5px solid var(--border)", borderRadius: 12, background: "transparent", color: "var(--muted)", fontFamily: "var(--font-h)", fontSize: 13, cursor: "pointer" }}>Cancel</button><button onClick={(ev) => { if (ev.currentTarget.disabled) return; if (validAmt <= 0) return; if (bigOver && !armed) { sArmed(true); return; } ev.currentTarget.disabled = true; const ok = oc(wid, validAmt, sdate, { forgiveRemainder: isPartial && forgive, closes: !isPartial || forgive }); if (ok === false) { sArmed(false); ev.currentTarget.disabled = false; return; } cl(); }} style={{ flex: 2, padding: 13, border: "none", borderRadius: 12, background: bigOver && armed ? "#F4A261" : isO ? "var(--pos)" : "var(--neg)", color: "#fff", fontFamily: "var(--font-h)", fontSize: 13, cursor: "pointer", fontWeight: 700, display: "flex", alignItems: "center", justifyContent: "center", gap: 6 }}><IconSend size={15} />{bigOver && armed ? `Tap again — ${fmt(extraAmt)} extra is intentional` : bigOver ? `${isO ? "Received" : "Paid"} ${fmt(validAmt)}?` : isO ? `Received ${fmt(validAmt)}` : `Paid ${fmt(validAmt)}`}</button></div></div></div>;
}

const CURRENCIES = ["INR", "USD", "EUR", "GBP", "AED", "SGD", "JPY", "AUD", "CAD", "CHF", "CNY", "HKD", "NZD", "MYR", "THB", "PHP", "IDR", "KRW", "TWD", "SAR", "KWD", "QAR", "BHD", "OMR", "EGP", "ZAR", "NGN", "SEK", "NOK", "DKK", "PLN", "TRY", "RUB", "PKR", "BDT", "LKR", "NPR", "MXN", "BRL", "ARS"];
const CURRENCY_COUNTRIES = { INR: "India", USD: "United States", EUR: "Eurozone", GBP: "United Kingdom", AED: "UAE", SGD: "Singapore", JPY: "Japan", AUD: "Australia", CAD: "Canada", CHF: "Switzerland", CNY: "China", HKD: "Hong Kong", NZD: "New Zealand", MYR: "Malaysia", THB: "Thailand", PHP: "Philippines", IDR: "Indonesia", KRW: "South Korea", TWD: "Taiwan", SAR: "Saudi Arabia", KWD: "Kuwait", QAR: "Qatar", BHD: "Bahrain", OMR: "Oman", EGP: "Egypt", ZAR: "South Africa", NGN: "Nigeria", SEK: "Sweden", NOK: "Norway", DKK: "Denmark", PLN: "Poland", TRY: "Turkey", RUB: "Russia", PKR: "Pakistan", BDT: "Bangladesh", LKR: "Sri Lanka", NPR: "Nepal", MXN: "Mexico", BRL: "Brazil", ARS: "Argentina" };

function VoiceAdd({ onParsed, accent = "var(--neg)", compact = false }) {
  const [listening, setListening] = useState(false);
  const [error, setError] = useState(null);
  const recRef = useRef(null);
  const SR = typeof window !== "undefined" && (window.SpeechRecognition || window.webkitSpeechRecognition);
  if (!SR) return null;
  const start = () => {
    setError(null);
    try {
      const rec = new SR();
      rec.lang = "en-IN";
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      rec.continuous = false;
      rec.onresult = (e) => { const t = e.results?.[0]?.[0]?.transcript || ""; onParsed(t); setListening(false); };
      rec.onerror = (e) => { setError(e.error || "voice error"); setListening(false); };
      rec.onend = () => setListening(false);
      recRef.current = rec;
      rec.start();
      setListening(true);
    } catch { setError("mic unavailable"); }
  };
  const stop = () => { try { recRef.current?.stop(); } catch { /* ignore */ } setListening(false); };
  if (compact) return <button onClick={listening ? stop : start} title={listening ? "Stop listening" : "Voice add"} style={{ width: 40, height: 40, padding: 0, border: `1.5px solid ${listening ? "var(--neg)" : "var(--border)"}`, borderRadius: 12, background: listening ? "#E07A5F18" : "var(--bg)", color: listening ? "var(--neg)" : accent, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}><Microphone size={18} weight={listening ? "fill" : "regular"} /></button>;
  return <div style={{ marginBottom: 14 }}><button onClick={listening ? stop : start} style={{ width: "100%", padding: "10px 14px", border: `1.5px dashed ${listening ? "var(--neg)" : accent}`, borderRadius: 10, background: listening ? "#E07A5F12" : "var(--card)", color: listening ? "var(--neg)" : accent, fontFamily: "var(--font-h)", fontSize: 12, fontWeight: 600, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", gap: 6 }}><Microphone size={14} weight={listening ? "fill" : "regular"} />{listening ? "Listening… tap to stop" : "Voice add — say e.g. \"300 coffee bank\""}</button>{error && <div style={{ fontSize: 11, color: "var(--neg)", marginTop: 4, fontFamily: "var(--font-h)" }}>{error}</div>}</div>;
}

function AddPage({ categories: cats, incomeSources: isrc, recurringCats: rCats, onAddExpense: oE, onAddIncome: oI, onAddTransfer: oT, onAddRec: oR, onError: showT = () => {}, autoRules = [], catModel = null, wallets: aw = WALLETS, cloudinaryEnabled = false, splitPeople = [], onAddSplits = () => {}, defaults = {} }) {
  const _AD = (() => { try { return JSON.parse(sessionStorage.getItem("nomad-add-draft") || "{}"); } catch { return {}; } })();
  const [type, sType] = useState(_AD.type || "expense"), [amt, sAmt] = useState(_AD.amt || "0"), [catId, sCat] = useState(_AD.catId || defaults.categoryId || cats[0]?.id || ""), [srcId, sSrc] = useState(isrc[0]?.id || ""), [wid, sW] = useState(_AD.wid || defaults.walletId || "bank"), [iwid, sIW] = useState("bank"), [tFrom, sTF] = useState("bank"), [tTo, sTT] = useState("upi_lite"), [date, sDate] = useState(_AD.date || localDateKey()), [note, sNote] = useState(_AD.note || ""), [fixed, sFixed] = useState(false);
  // Smart defaults can land AFTER mount (history loads async, so a cold start
  // straight onto the Add tab computes them from an empty list). Adopt a late
  // suggestion only while the field still holds the auto-picked value — the
  // moment the user (or a draft/chip/voice parse) changes it, hands off for good.
  // `autoSel` tracks the value each field was AUTO-given, so a later suggestion
  // may replace it while a value you chose yourself is never touched. A null
  // means "handed off — the user owns this field now".
  //
  // The draft has to carry that flag, and this is where autocategorization was
  // dying. The restored draft was read as "the user picked this category",
  // because the only signal available was that `_AD.catId` existed — but the
  // draft effect below writes on EVERY render, so a catId lands in
  // sessionStorage the instant the Add tab first paints, untouched. Leave the
  // tab and come back (AddPage is conditionally rendered, so that is a remount)
  // and autocategorize was switched off for the rest of the session: type
  // "zomato", nothing happens, no way to tell why. The flag is now persisted
  // beside the value, so only a real pick hands off. Older drafts, which have
  // no flag, keep the old conservative reading.
  const autoSel = useRef({
    cat: draftAutoPick(_AD.aCat, _AD.catId, defaults.categoryId || cats[0]?.id || ""),
    wid: draftAutoPick(_AD.aWid, _AD.wid, defaults.walletId || "bank"),
  });
  // What the learned model last filled in, and why. `filledCat` is the correction
  // signal: if the category you SAVE differs from what we put there, that is you
  // disagreeing, and it is worth far more than an ordinary example.
  const [autoCat, sAutoCat] = useState(null);
  const filledCat = useRef(null);
  const catIdSet = useMemo(() => new Set(cats.map(c => c.id)), [cats]);
  // Fill the category ONLY while the field still holds an auto-picked value —
  // the same handoff rule the smart defaults follow. The old rule matcher called
  // sCat() unconditionally, so typing a note stomped a category you had just
  // chosen by hand.
  const fillCat = (cid, meta) => {
    const a = autoSel.current;
    if (!cid || a.cat === null || catId !== a.cat) return false;
    a.cat = cid; filledCat.current = cid; sCat(cid); sAutoCat(meta || null);
    return true;
  };
  useEffect(() => {
    const a = autoSel.current;
    if (a.cat !== null && defaults.categoryId && catId === a.cat && defaults.categoryId !== catId) { a.cat = defaults.categoryId; sCat(defaults.categoryId); }
    if (a.wid !== null && defaults.walletId && wid === a.wid && defaults.walletId !== wid) { a.wid = defaults.walletId; sW(defaults.walletId); }
  }, [defaults.categoryId, defaults.walletId, catId, wid]);

  // "Split with friends": selected friend names + the new-name input. Friends'
  // equal shares become "owed" IOUs alongside the expense at submit time.
  // splitNew doubles as the SEARCH query over splitPeople and the new-name draft
  // — one field, so typing "a" narrows the people you've split with before
  // instead of only ever offering to create someone new. splitAll expands the
  // suggestion list past its first page.
  const [splitOn, sSplitOn] = useState(false), [splitSel, sSplitSel] = useState([]), [splitNew, sSplitNew] = useState(""), [splitAll, sSplitAll] = useState(false);
  const [rKind, sRK] = useState("expense"), [rName, sRN] = useState(""), [rAmt, sRA] = useState(""), [rCat, sRC] = useState("rent"), [rWal, sRW] = useState("bank"), [rFreq, sRF] = useState("monthly"), [rDay, sRD] = useState(new Date().getDate()), [rInt, sRI] = useState(30), [rStart, sRS] = useState(localDateKey()), [rOther, sRO] = useState(""), [rYM, sRYM] = useState(1), [rYD, sRYD] = useState(1);
  // Any wallet can be removed now, built-ins included, so a remembered or
  // hardcoded pick ("bank", "upi_lite", a stale draft) may name one that is
  // gone. Fall back to a wallet that exists (one that can receive, for income).
  useEffect(() => {
    if (!aw.length) return;
    const ids = new Set(aw.map(w => w.id)), recv = aw.filter(w => !isUpiLite(w));
    if (!ids.has(wid)) sW(aw[0].id);
    if (recv.length && !recv.some(w => w.id === iwid)) sIW(recv[0].id);
    if (!ids.has(tFrom)) sTF((aw.find(w => w.id !== tTo) || aw[0]).id);
    if (!ids.has(tTo)) sTT((aw.find(w => w.id !== tFrom) || aw[0]).id);
    if (recv.length && !ids.has(rWal)) sRW(recv[0].id);
  }, [aw, wid, iwid, tFrom, tTo, rWal]);
  const [fxCur, setFxCur] = useState("INR"), [fxRate, setFxRate] = useState(null), [fxFetching, setFxFetching] = useState(false), [fxDate, setFxDate] = useState(null);
  const [fxExpanded, setFxExpanded] = useState(false), [fxSearch, setFxSearch] = useState("");
  const receiptPickerRef = useRef(null);
  const [submitting, setSubmitting] = useState(false);
  const [aiCatSug, sAiCatSug] = useState(null); // {categoryId, confidence, keyword} | null
  const [aiCatLoading, sAiCatLoading] = useState(false);
  const [ocrLoading, sOcrLoading] = useState(false);
  const [itemsPreview, sItemsPreview] = useState(null); // {merchant, total, items[]} | null
  const [itemsLoading, sItemsLoading] = useState(false);
  // splitPreview state removed — the AI category-split feature (single
  // expense → multi-category guess) was noisy. Receipt-items flow replaced it.
  // Fuzzy-match AI's free-text category hint (e.g. "Groceries", "Food") to a
  // local category id. Falls back to current expense category, then first.
  const matchCatHint = (hint) => {
    const h = String(hint || "").toLowerCase().trim();
    if (!h) return catId || cats[0]?.id;
    const direct = cats.find(c => c.name.toLowerCase() === h);
    if (direct) return direct.id;
    const fuzzy = cats.find(c => c.name.toLowerCase().includes(h) || h.includes(c.name.toLowerCase()));
    return fuzzy?.id || catId || cats[0]?.id;
  };
  // Map a free-text payment-method hint from a receipt/UPI screenshot (e.g.
  // "UPI Lite", "GPay", "Credit Card", "Cash") to one of the user's wallet ids.
  // Returns null when nothing matches so the form keeps the current selection.
  const matchWalletHint = (hint) => {
    const h = String(hint || "").toLowerCase().trim();
    if (!h) return null;
    const direct = aw.find(w => w.name.toLowerCase() === h);
    if (direct) return direct.id;
    const fuzzy = aw.find(w => w.name.toLowerCase().includes(h) || h.includes(w.name.toLowerCase()));
    if (fuzzy) return fuzzy.id;
    if (/\blite\b/.test(h)) { const ul = aw.find(isUpiLite); if (ul) return ul.id; }
    if (/cash/.test(h)) { const c = aw.find(w => /cash/i.test(w.name)); if (c) return c.id; }
    if (/upi|gpay|phonepe|paytm|bank|card|credit|debit|account|net ?bank/.test(h)) { const b = aw.find(w => /bank/i.test(w.name)) || aw.find(w => !isUpiLite(w)); if (b) return b.id; }
    return null;
  };
  const extractItems = async () => {
    if (itemsLoading) return;
    // No receipt attached → split the typed note into line items via text AI,
    // distributing the entered amount across them. (Receipt-free fallback.)
    if (!receiptPickerRef.current?.hasAny) {
      const noteText = note.trim();
      const parsedAmt = (() => { const n = parseAmount(amt); return Number.isFinite(n) ? n : 0; })();
      const total = (fxCur !== "INR" && fxRate > 0) ? roundMoney(parsedAmt * fxRate) : parsedAmt;
      if (!noteText) { showT("Add a receipt, or type a note to split", "error"); return; }
      if (!(total > 0)) { showT("Enter an amount to split", "error"); return; }
      sItemsLoading(true); sItemsPreview(null);
      try {
        const r = await fetch("/api/ai-analyze", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mode: "note-items", note: noteText, total, currency: "INR", categories: cats.map(c => ({ id: c.id, name: c.name })) }) });
        const d = await r.json();
        if (!r.ok) throw new Error(d.error || "Split failed");
        const items = (Array.isArray(d.items) ? d.items : []).filter(it => Number(it.amount) > 0);
        if (!items.length) { showT("Couldn't split that note into items", "info"); return; }
        sItemsPreview({ merchant: d.merchant || "", total, currency: "INR", items: items.map(it => ({ ...it, categoryId: matchCatHint(it.category) })), confidence: d.confidence || "medium" });
      } catch (e) {
        showT(e.message || "Split error", "error");
      } finally {
        sItemsLoading(false);
      }
      return;
    }
    sItemsLoading(true); sItemsPreview(null);
    try {
      // Multi-file/PDF: scan every attached item, merge results.
      const allData = await receiptPickerRef.current.getAllItemsData();
      if (!allData.length) { showT("No readable items", "error"); return; }
      const results = await Promise.all(allData.map(data =>
        fetch("/api/food-vision", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...data, type: "receipt-items" }) })
          .then(r => r.json().then(d => ({ ok: r.ok, d })))
          .catch(err => ({ ok: false, d: { error: err?.message || "OCR failed" } }))
      ));
      const merged = { merchant: "", total: 0, currency: "INR", items: [], confidence: "medium" };
      const failures = [];
      results.forEach((res, i) => {
        if (!res.ok || !Array.isArray(res.d.items)) { failures.push(res.d?.error || `file ${i + 1}`); return; }
        if (!merged.merchant && res.d.merchant) merged.merchant = res.d.merchant;
        merged.total += Number(res.d.total) || 0;
        if (res.d.currency) merged.currency = res.d.currency;
        merged.items.push(...res.d.items);
      });
      // The API's error strings are already full sentences ("AI returned
      // non-JSON response. Try again or enter manually.") — prefixing them with
      // "OCR failed:" produced a double-headed toast too long to read on a phone.
      if (merged.items.length === 0) { showT(failures.length ? failures[0] : "No line items found", failures.length ? "error" : "info"); return; }
      // Pre-resolve each item to a real categoryId so the preview can render an
      // editable select bound to a stable id (rather than the free-text AI hint).
      merged.items = merged.items.map(it => ({ ...it, categoryId: matchCatHint(it.category) }));
      sItemsPreview(merged);
      if (failures.length) showT(`Scanned ${results.length - failures.length}/${results.length} receipts — ${failures.length} failed`, "info");
    } catch (e) {
      showT(e.message || "OCR error", "error");
    } finally {
      sItemsLoading(false);
    }
  };
  const updateItemCat = (i, categoryId) => {
    sItemsPreview(prev => prev ? { ...prev, items: prev.items.map((it, j) => j === i ? { ...it, categoryId } : it) } : prev);
  };
  const updateItemName = (i, name) => {
    sItemsPreview(prev => prev ? { ...prev, items: prev.items.map((it, j) => j === i ? { ...it, name } : it) } : prev);
  };
  const updateItemAmount = (i, amount) => {
    sItemsPreview(prev => prev ? { ...prev, items: prev.items.map((it, j) => j === i ? { ...it, amount } : it) } : prev);
  };
  const confirmItemsImport = () => {
    if (!itemsPreview?.items?.length) return;
    let added = 0;
    // Split line items all post to the same wallet+date in one batch. wBal /
    // balanceOnDate don't reflect a prior item until React re-renders, so each
    // addE would otherwise capture the SAME pre-batch balBefore — history showed
    // e.g. ₹118.9→₹108.9 AND ₹118.9→₹98.9 instead of chaining 118.9→108.9→88.9.
    // Thread a running delta (same pattern as CSV/ledger batch imports) so every
    // item's balBefore reflects the ones added before it.
    let balanceDelta = 0;
    // One groupId across the batch links the items as a single purchase: History
    // collapses them into one ₹total card and bank reconcile matches the sum
    // against the single statement debit (you paid once, not N times).
    const validCount = itemsPreview.items.filter(it => roundMoney(Number(it.amount) || 0) > 0).length;
    const gid = validCount > 1 ? uid() : null;
    let addedTotal = 0;
    itemsPreview.items.forEach(it => {
      const amount = roundMoney(Number(it.amount) || 0);
      if (amount <= 0) return;
      const noteParts = [];
      if (itemsPreview.merchant) noteParts.push(itemsPreview.merchant);
      if (it.name) noteParts.push(it.name);
      const itemNote = noteParts.join(" · ").slice(0, 120);
      const cid = it.categoryId || matchCatHint(it.category) || catId;
      const ok = oE({ id: uid(), amount, categoryId: cid, walletId: wid, date, note: itemNote, ...(gid ? { groupId: gid } : {}) }, { balanceDelta }) !== false;
      if (ok) { added++; addedTotal = roundMoney(addedTotal + amount); balanceDelta = roundMoney(balanceDelta - amount); }
    });
    // Split-with-friends applies to item batches too: one combined IOU per
    // friend for the whole purchase (equal shares of what actually posted; odd
    // paise land on you) — mirrors the Add Expense save path, not one-per-item.
    let splitMsg = "";
    if (added > 0 && splitOn && splitSel.length > 0) {
      const shares = distributeAmount(addedTotal, splitSel.length + 1);
      const splitNote = (note.trim() || itemsPreview.merchant || "Split purchase").slice(0, 120);
      onAddSplits(splitSel.map((nm, i) => ({ id: uid(), name: nm, amount: shares[i + 1], direction: "owed", settled: false, eventId: null, groupId: null, note: splitNote, categoryId: catId, date, createdAt: new Date().toISOString() })));
      splitMsg = ` · ${splitSel.length} IOU${splitSel.length === 1 ? "" : "s"} created`;
      sSplitOn(false); sSplitSel([]); sSplitNew(""); sSplitAll(false);
    }
    showT(`Added ${added} of ${itemsPreview.items.length} line items${splitMsg}`, "success");
    sItemsPreview(null);
    receiptPickerRef.current?.clear();
  };
  const aiDebounceRef = useRef(null);
  const scanReceipt = async () => {
    if (ocrLoading) return;
    if (!receiptPickerRef.current?.hasAny) { showT("Add a receipt first", "error"); return; }
    sOcrLoading(true);
    try {
      // Multi-file / PDF aware: scan every attached receipt, sum amounts.
      // PDFs are passed through as application/pdf — Gemini handles them; if
      // the provider waterfall has no PDF-capable provider it falls through
      // gracefully and that file is reported in the failures count.
      const allData = await receiptPickerRef.current.getAllItemsData();
      if (!allData.length) { showT("No readable receipts", "error"); return; }
      // Send the user's real category + wallet names so the AI can pick from
      // them (rather than inventing labels). Names aren't PII — the receipt
      // image itself is already going to the provider.
      const catNames = cats.map(c => c.name);
      const walNames = aw.map(w => w.name);
      const results = await Promise.all(allData.map(data =>
        fetch("/api/food-vision", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...data, type: "receipt", categories: catNames, wallets: walNames }) })
          .then(r => r.json().then(d => ({ ok: r.ok, d })))
          .catch(err => ({ ok: false, d: { error: err?.message || "OCR failed" } }))
      ));
      let totalAmt = 0;
      let merchant = "";
      let earliestDate = "";
      let lowestConf = "high";
      let catHint = "";
      let payHint = "";
      const failures = [];
      results.forEach((res, i) => {
        if (!res.ok) { failures.push(res.d?.error || `file ${i + 1}`); return; }
        const d = res.d;
        if (Number(d.amount) > 0) totalAmt += Number(d.amount);
        if (!merchant && d.merchant) merchant = d.merchant;
        if (!catHint && d.category) catHint = d.category;
        if (!payHint && d.paymentMethod) payHint = d.paymentMethod;
        if (d.date && /^\d{4}-\d{2}-\d{2}$/.test(d.date)) {
          if (!earliestDate || d.date < earliestDate) earliestDate = d.date;
        }
        if (d.confidence === "low") lowestConf = "low";
        else if (d.confidence === "medium" && lowestConf !== "low") lowestConf = "medium";
      });
      if (results.length - failures.length === 0) {
        throw new Error(failures[0] || "OCR failed for all files");
      }
      if (totalAmt > 0) sAmt(String(roundMoney(totalAmt)));
      if (merchant) sNote(merchant + (results.length > 1 ? ` (${results.length} receipts)` : ""));
      if (earliestDate) sDate(earliestDate);
      let setCat = null, setWal = null;
      if (catHint) { const cid = matchCatHint(catHint); if (cid) { sCat(cid); setCat = cats.find(c => c.id === cid)?.name || null; } }
      if (payHint) { const wid2 = matchWalletHint(payHint); if (wid2) { sW(wid2); setWal = aw.find(w => w.id === wid2)?.name || null; } }
      const okCount = results.length - failures.length;
      const extras = [setCat && `→ ${setCat}`, setWal && `· ${setWal}`].filter(Boolean).join(" ");
      const baseMsg = `Scanned ${okCount}/${results.length} · ${merchant || "(no merchant)"} ${totalAmt > 0 ? "₹" + roundMoney(totalAmt) : ""}${extras ? " " + extras : ""} · ${lowestConf}`;
      showT(failures.length ? `${baseMsg} — ${failures.length} failed` : baseMsg, lowestConf === "low" || failures.length ? "info" : "success");
    } catch (e) {
      showT(e.message || "OCR error", "error");
    } finally {
      sOcrLoading(false);
    }
  };
  // Clear AI-bulk previews when switching transaction type — they're built
  // for the current type's wallet/category context and become stale otherwise.
  useEffect(() => { sItemsPreview(null); sFixed(false); sSplitOn(false); sSplitSel([]); sSplitNew(""); sSplitAll(false); }, [type]);
  // `live` drops a response that lands after the currency or date changed.
  // Switching USD → EUR quickly let the slower USD reply arrive last, and the
  // EUR amount was then converted at the USD rate.
  useEffect(() => { const c = fxCur.trim().toUpperCase(); if (c.length !== 3 || c === "INR") { setFxRate(null); setFxDate(null); return; } let live = true; setFxFetching(true); getExchangeRate(c, date).then(r => { if (!live) return; setFxRate(r); setFxDate(getRateMeta(c, date)?.date || null); setFxFetching(false); }).catch(() => { if (!live) return; setFxRate(null); setFxDate(null); setFxFetching(false); }); return () => { live = false; }; }, [fxCur, date]);
  useEffect(() => { try { sessionStorage.setItem("nomad-add-draft", JSON.stringify({ type, amt, catId, wid, date, note, aCat: autoSel.current.cat, aWid: autoSel.current.wid })); } catch { /* ignore storage errors */ } }, [type, amt, catId, wid, date, note]);
  const tc = type === "expense" ? "#E07A5F" : type === "income" ? "#6BAA75" : type === "transfer" ? "#7B8CDE" : "#A78BFA";
  const submit = async () => {
    if (submitting) return;
    const a = parseAmount(amt);
    if (!Number.isFinite(a) || a <= 0) return;
    if (type === "transfer" && tFrom === tTo) return;
    // A future date (a mistyped year: 2062) filed the entry months or decades
    // ahead — outside every month you would look in — and was checked against
    // today's balance. The date inputs carry max={today}, but a typed date can
    // still get past a browser's picker, so it is refused here too. The edit
    // sheet has always refused one.
    if (date && date > localDateKey()) { showT("That date is in the future — pick today or earlier", "error"); return; }
    // A foreign currency is selected but no valid rate is loaded (fetch failed
    // or still in flight). Without this guard isFX falls back to false and the
    // raw foreign amount is stored as INR — e.g. $100 saved as ₹100. Block it.
    if (type !== "transfer" && fxCur.trim().toUpperCase() !== "INR" && !(fxRate > 0)) {
      showT(fxFetching ? "Still fetching the exchange rate — try again in a second" : "Couldn't get the exchange rate — check your connection or switch to INR", "error");
      return;
    }
    setSubmitting(true);
    try {
      // Upload receipts only at submit time — fixes premature Cloudinary uploads
      let rUrl = null;
      if (type !== "transfer" && receiptPickerRef.current?.count > 0) {
        try {
          const urls = await receiptPickerRef.current.upload();
          rUrl = urls.length === 1 ? urls[0] : urls.length > 1 ? JSON.stringify(urls) : null;
          if (urls.some(u => typeof u === "string" && u.startsWith("data:"))) {
            // cloudinaryEnabled = cloudName is set. If set AND we still got a data:
            // URL back, the upload was attempted but Cloudinary rejected/failed —
            // show error toast pointing at config. If not set, fallback is intentional.
            if (cloudinaryEnabled) {
              showT("Cloudinary upload failed — receipt saved locally. Check API credentials or upload preset in Settings (DevTools → Network → cloudinary for details).", "error");
            } else {
              showT("Receipt saved locally — add Cloudinary in Settings to sync receipts to the cloud", "info");
            }
          }
        } catch (err) {
          showT(err?.message || "Receipt upload failed — please try again", "error");
          return; // keep form + picker state intact for retry
        }
      }
      const isFX = fxCur.trim().toUpperCase() !== "INR" && fxRate > 0;
      const inrAmt = isFX ? roundMoney(a * fxRate) : a;
      let txOk = true;
      if (type === "expense") {
        const txId = uid();
        if (isFX) saveCurrencyMeta(txId, fxCur, a, fxRate);
        txOk = oE({ id: txId, amount: inrAmt, categoryId: catId, date, note: fixed ? markFixedNote(note) : note, walletId: wid, recurring: fixed || undefined, ...(rUrl ? { receipt_url: rUrl } : {}) }, { wrongCategoryId: filledCat.current && filledCat.current !== catId ? filledCat.current : null }) !== false;
        if (txOk && splitOn && splitSel.length > 0) {
          // Equal shares across you + friends; you keep shares[0] so any odd
          // paise from rounding lands on you, never on a friend's IOU.
          const shares = distributeAmount(inrAmt, splitSel.length + 1);
          onAddSplits(splitSel.map((nm, i) => ({ id: uid(), name: nm, amount: shares[i + 1], direction: "owed", settled: false, eventId: null, groupId: null, note: note.trim() || cats.find(c => c.id === catId)?.name || "Split", categoryId: catId, date, createdAt: new Date().toISOString() })));
        }
      } else if (type === "income") {
        const txId = uid();
        if (isFX) saveCurrencyMeta(txId, fxCur, a, fxRate);
        txOk = oI({ id: txId, amount: inrAmt, sourceId: srcId, date, note, walletId: iwid, ...(rUrl ? { receipt_url: rUrl } : {}) }) !== false;
      } else if (type === "transfer") {
        txOk = oT({ amount: a, fromWallet: tFrom, toWallet: tTo, date, note }) !== false;
      }
      if (!txOk) return; // validation failed — keep form state + picker so user can fix and retry
      // THE learning moment. Every saved expense is a labelled example; if the
      // category differs from what we filled in, that is a correction and counts
      // for more. Learn the RAW note (not the fixed-marker version) so the
      // tokens match what will be typed next time.
      if (type === "expense") {
        // The labelled example itself is learned inside addE, so that every
        // path that writes an expense teaches the model, not just this form.
        // What is local to the form is the CORRECTION — it rides along with the
        // write above as `wrongCategoryId`.
        //
        // Re-arm auto-fill for the NEXT entry: catId survives a save, so without
        // this a single manual pick would switch auto-categorization off for the
        // rest of the session.
        filledCat.current = null; autoSel.current.cat = catId; sAutoCat(null);
      }
      receiptPickerRef.current?.clear();
      sAmt("0");
      sNote("");
      sFixed(false);
      sSplitOn(false); sSplitSel([]); sSplitNew(""); sSplitAll(false);
      try { sessionStorage.removeItem("nomad-add-draft"); } catch { /* ignore */ }
    } finally {
      setSubmitting(false);
    }
  };
  const submitRec = () => { const a = roundMoney(rAmt); if (!rName.trim() || !a || a <= 0) return; if (rKind === "expense" && rCat === "other_rec" && !rOther.trim()) return; if (rKind === "income" && !rCat) { showT("Pick an income source", "error"); return; } if (!rStart) { showT("Pick a start date", "error"); return; } if (rFreq === "custom" && (!rInt || Number(rInt) <= 0)) { showT("Custom interval must be at least 1 day", "error"); return; } if (rFreq === "monthly" && (!rDay || Number(rDay) < 1 || Number(rDay) > 31)) { showT("Day of month must be between 1 and 31", "error"); return; } if (rFreq === "yearly" && (!rYM || !rYD || Number(rYM) < 1 || Number(rYM) > 12 || Number(rYD) < 1 || Number(rYD) > 31)) { showT("Pick a valid month and day", "error"); return; } const recRecord = { id: uid(), type: rKind, name: rName.trim(), amount: a, categoryId: rCat, categoryName: rKind === "expense" && rCat === "other_rec" ? rOther.trim() : null, walletId: rWal, frequency: rFreq, dayOfMonth: rFreq === "monthly" ? Number(rDay) : null, intervalDays: rFreq === "custom" ? Number(rInt) : null, yearMonth: rFreq === "yearly" ? Number(rYM) : null, yearDay: rFreq === "yearly" ? Number(rYD) : null, startDate: rStart, active: true, lastPaidDate: null, lastSkippedDate: null }; oR(recRecord); const todayK = localDateKey(); const due = getRecurringDueDate(recRecord, todayK); let dueMsg = "saved"; if (due) { dueMsg = due <= todayK ? (rKind === "income" ? "expected now — see Home" : "due now — see Home") : "next due " + new Date(due + "T12:00:00").toLocaleDateString(undefined, { day: "numeric", month: "short" }); } showT(`${recRecord.name} added · ${dueMsg}`, "success"); sRN(""); sRA(""); sRO("") };
  const WB = ({ wallets, sel, onSel }) => <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>{wallets.map(w => <button key={w.id} onClick={() => { hapticSelection(); onSel(w.id); }} style={{ flex: 1, padding: "10px 6px", borderRadius: 10, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 3, border: `2px solid ${sel === w.id ? w.color : "var(--border)"}`, background: sel === w.id ? tint(w.color, "15") : "var(--card)", cursor: "pointer" }}><div style={{ display: "flex", alignItems: "center", gap: 4 }}><DI2 id={w.id} accent={w.neon || w.color} size={12} /><span style={{ fontSize: 11, fontFamily: "var(--font-h)", fontWeight: sel === w.id ? 700 : 500, color: sel === w.id ? w.color : "var(--muted)" }}>{w.name}</span></div>{w.desc && <span style={{ fontSize: 8, color: sel === w.id ? w.color : "var(--muted)", fontFamily: "var(--font-b)", opacity: 0.7, lineHeight: 1 }}>{w.desc}</span>}</button>)}</div>;
  return <div style={{ padding: "0 0 20px" }}>
    {(() => { const SI = { expense: <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><line x1="12" y1="5" x2="12" y2="19" /><polyline points="19 12 12 19 5 12" /></svg>, income: <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><line x1="12" y1="19" x2="12" y2="5" /><polyline points="5 12 12 5 19 12" /></svg>, transfer: <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><polyline points="17 1 21 5 17 9" /><line x1="3" y1="5" x2="21" y2="5" /><polyline points="7 23 3 19 7 15" /><line x1="21" y1="19" x2="3" y2="19" /></svg>, recurring: <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><polyline points="17 1 21 5 17 9" /><path d="M3 11V9a4 4 0 0 1 4-4h14" /><polyline points="7 23 3 19 7 15" /><path d="M21 13v2a4 4 0 0 1-4 4H3" /></svg> }; return <div style={{ display: "flex", background: "var(--card)", borderRadius: 12, padding: 4, border: "1px solid var(--border)", marginBottom: 20, gap: 2 }}>{[{ id: "expense", label: "Expense" }, { id: "income", label: "Income" }, { id: "transfer", label: "Transfer" }, { id: "recurring", label: "Recurring" }].map(t => <button key={t.id} onClick={() => { hapticSelection(); sType(t.id); }} style={{ flex: 1, padding: "10px 4px", border: "none", borderRadius: 9, display: "flex", alignItems: "center", justifyContent: "center", gap: 4, lineHeight: 1, background: type === t.id ? (t.id === "expense" ? "var(--neg)" : t.id === "income" ? "var(--pos)" : t.id === "transfer" ? "var(--acc)" : "var(--acc2)") : "transparent", color: type === t.id ? "#fff" : "var(--muted)", fontFamily: "var(--font-h)", fontSize: 12, fontWeight: 600, cursor: "pointer", transition: "all 0.15s" }}>{SI[t.id]}{t.label}</button>)}</div>; })()}
    {type !== "recurring" && (() => {
      const applyParsed = r => { if (r.amount) sAmt(String(r.amount)); if (r.note) sNote(r.note); if (r.walletId) { if (type === "expense") sW(r.walletId); else if (!isUpiLite(aw.find(w => w.id === r.walletId) || {})) sIW(r.walletId); } if (r.categoryId) { if (type === "expense") sCat(r.categoryId); else sSrc(r.categoryId); } };
      const handleVoice = async t => { const local = parseVoiceTx(t, { wallets: aw, categories: type === "expense" ? cats : isrc }); applyParsed(local); if (local.amount && local.categoryId && local.walletId) { showT(`Heard: ${fmt(local.amount)} ${local.note || ""}`, "info"); return; } try { const r = await fetch("/api/ai-analyze", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mode: "voice-parse", transcript: t, wallets: aw.map(w => ({ id: w.id, name: w.name })), categories: (type === "expense" ? cats : isrc).map(c => ({ id: c.id, name: c.name })) }) }); const data = await apiJson(r); if (r.ok && data.amount) { applyParsed(data); showT(`AI: ${fmt(data.amount)} ${data.note || ""}`, "info"); } else if (!local.amount) { showT(data?.error || "Couldn't parse — try \"300 coffee bank\"", "error"); } } catch { if (!local.amount) showT("Couldn't parse — try \"300 coffee bank\"", "error"); } };
      // Tint a colour. Hex goes down the rgba() path; ANYTHING ELSE (a CSS var,
      // an rgb()/hsl() string) goes through color-mix, because the hex parse
      // silently yields NaN → `|| 0` → pure BLACK. That wasn't theoretical: the
      // seed categories `coffee` and `rent` are `var(--warn)` / `var(--acc2)`,
      // so every tinted surface for those two — quick-add chip, category chip —
      // rendered translucent black instead of the category's colour.
      const alpha = withAlpha;
      const microLabel = (c) => ({ fontFamily: "var(--font-h)", fontSize: 10.5, color: c, letterSpacing: "1.6px", fontWeight: 800, textTransform: "uppercase" });
      const isFXcur = fxCur !== "INR" && fxRate > 0;
      const inrAmt = (() => { const base = parseAmount(amt); const n = Number.isFinite(base) ? base : 0; return isFXcur ? roundMoney(n * fxRate) : n; })();
      const curSym = !isFXcur ? "₹" : fxCur === "USD" ? "$" : fxCur === "EUR" ? "€" : fxCur === "GBP" ? "£" : "";

      if (type === "transfer") {
        return <>
          <div style={{ background: "var(--card)", border: `1.5px solid ${tc}`, borderRadius: 18, padding: "10px 12px", marginBottom: 14, boxShadow: `0 2px 10px ${tint(tc, "20")}` }}><div style={{ display: "flex", alignItems: "center", gap: 8 }}><div style={{ flex: 1, display: "flex", alignItems: "center", minWidth: 0 }}><input type="number" value={amt === "0" ? "" : amt} onChange={e => sAmt(e.target.value || "0")} placeholder="0" autoFocus style={{ flex: 1, background: "transparent", border: "none", outline: "none", fontSize: 30, fontWeight: 700, fontFamily: "var(--font-h)", padding: "8px 4px", color: tc, minWidth: 0, width: "100%" }} /></div></div></div>
          <div style={{ position: "relative", background: "var(--card)", borderRadius: 18, padding: "16px 16px 8px 22px", marginBottom: 14, boxShadow: "0 1px 4px rgba(0,0,0,0.04)", border: "1px solid var(--border)" }}><div style={{ position: "absolute", left: 0, top: 14, bottom: 14, width: 4, background: tc, borderRadius: "0 3px 3px 0" }} /><div style={{ fontFamily: "var(--font-h)", fontSize: 10, color: tc, letterSpacing: "1.8px", fontWeight: 800, marginBottom: 14 }}>TRANSFER</div><label style={ls}>From</label><WB wallets={aw} sel={tFrom} onSel={sTF} /><div style={{ textAlign: "center", fontSize: 18, color: tc, marginBottom: 10, fontWeight: 700 }}>↓</div><label style={ls}>To</label><WB wallets={aw} sel={tTo} onSel={sTT} />{tFrom === tTo && <p style={{ fontSize: 12, color: "var(--danger)", textAlign: "center", marginBottom: 8 }}>Must be different.</p>}</div>
          <div style={{ position: "relative", background: "var(--card)", borderRadius: 18, padding: "16px 16px 8px 22px", marginBottom: 14, boxShadow: "0 1px 4px rgba(0,0,0,0.04)", border: "1px solid var(--border)" }}><div style={{ position: "absolute", left: 0, top: 14, bottom: 14, width: 4, background: "var(--muted)", borderRadius: "0 3px 3px 0", opacity: 0.4 }} /><div style={{ fontFamily: "var(--font-h)", fontSize: 10, color: "var(--muted)", letterSpacing: "1.8px", fontWeight: 800, marginBottom: 14 }}>DETAILS</div><div style={{ display: "flex", gap: 10, marginBottom: 14 }}><div style={{ flex: 1 }}><label style={ls}>Date</label><input type="date" value={date} max={localDateKey()} onChange={e => sDate(e.target.value)} style={is} /></div><div style={{ flex: 1 }}><label style={ls}>Note</label><input value={note} onChange={e => sNote(e.target.value)} placeholder="Optional…" style={is} /></div></div></div>
          <button onClick={submit} disabled={submitting} style={{ width: "100%", padding: "16px", border: "none", borderRadius: 14, background: submitting ? tint(tc, "99") : tc, color: "#fff", fontSize: 15, fontFamily: "var(--font-h)", fontWeight: 700, letterSpacing: 0.5, cursor: submitting ? "not-allowed" : "pointer", display: "flex", alignItems: "center", justifyContent: "center", gap: 8, boxShadow: `0 6px 16px ${tint(tc, "40")}`, marginTop: 4 }}>{submitting ? "Saving…" : "Transfer"}</button>
        </>;
      }

      // ===== EXPENSE / INCOME — redesigned layout =====
      const isExp = type === "expense", isInc = type === "income";
      const walletsList = isExp ? aw : aw.filter(w => !isUpiLite(w));
      const selW = isExp ? wid : iwid;
      const setSelW = isExp ? sW : sIW;
      const selCatId = isExp ? catId : srcId;
      const setSelCat = isExp ? (id => { sCat(id); sAutoCat(null); }) : sSrc;
      const catList = isExp ? [...cats, ...(cats.find(c => c.id === "other") ? [] : [DC.find(c => c.id === "other")])].filter(Boolean) : isrc;

      return <>
        {/* AMOUNT HERO */}
        <div style={{ borderRadius: 24, padding: "16px 18px 18px", marginBottom: 14, background: `linear-gradient(165deg, ${alpha(tc, 0.13)}, ${alpha(tc, 0.04)})`, border: `1.5px solid ${alpha(tc, 0.28)}` }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 6 }}>
            <span style={microLabel(tc)}>{isExp ? "Expense amount" : "Income amount"}</span>
            <button onClick={() => setFxExpanded(o => !o)} style={{ display: "inline-flex", alignItems: "center", gap: 5, padding: "5px 11px", borderRadius: 100, border: `1.5px solid ${isFXcur ? tc : "var(--border)"}`, background: isFXcur ? alpha(tc, 0.14) : "var(--card)", color: isFXcur ? tc : "var(--muted)", fontFamily: "var(--font-h)", fontWeight: 800, fontSize: 12, letterSpacing: ".5px", cursor: "pointer" }}>{fxCur}<svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" style={{ transform: fxExpanded ? "rotate(180deg)" : "none" }}><polyline points="6 9 12 15 18 9" /></svg></button>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <div style={{ flex: 1, display: "flex", alignItems: "center", minWidth: 0 }}>
              <span style={{ fontSize: 34, lineHeight: 1, color: tc, fontFamily: "var(--font-h)", fontWeight: 800, marginRight: 4, opacity: 0.9 }}>{curSym}</span>
              <input type="number" value={amt === "0" ? "" : amt} onChange={e => sAmt(e.target.value || "0")} placeholder="0" inputMode="decimal" autoFocus style={{ flex: 1, background: "transparent", border: "none", outline: "none", fontSize: 46, fontWeight: 800, fontFamily: "var(--font-h)", color: tc, minWidth: 0, width: "100%", letterSpacing: "-1px", padding: 0 }} />
            </div>
            <VoiceAdd compact accent={tc} onParsed={handleVoice} />
          </div>
          {isFXcur && <div style={{ marginTop: 8, display: "flex", alignItems: "center", justifyContent: "space-between" }}><span style={{ fontFamily: "var(--font-h)", fontSize: 10.5, color: "var(--muted)", fontWeight: 600 }}>1 {fxCur} = ₹{fxRate >= 10 ? fxRate.toFixed(2) : fxRate >= 1 ? fxRate.toFixed(3) : fxRate.toPrecision(3)}{fxDate ? ` · as of ${fxDate}` : ""}{fxDate && !isFresh(fxDate, date) ? " · may be out of date" : ""}</span>{parseAmount(amt) > 0 && <span style={{ fontFamily: "var(--font-h)", fontSize: 14, fontWeight: 800, color: tc }}>≈ {fmt(inrAmt)}</span>}</div>}
          {fxFetching && fxCur !== "INR" && <div style={{ marginTop: 6, fontSize: 10.5, color: "var(--muted)", fontFamily: "var(--font-h)", fontWeight: 600 }}>Fetching rate…</div>}
        </div>

        {/* FX picker */}
        {fxExpanded && <div style={{ background: "var(--card)", border: "1px solid var(--border)", borderRadius: 16, padding: 12, marginBottom: 14, boxShadow: "0 6px 20px rgba(0,0,0,0.06)" }}>
          <input value={fxSearch} onChange={e => setFxSearch(e.target.value)} placeholder="Search currency or country…" autoFocus style={{ ...is, marginBottom: 10, padding: "9px 12px", fontSize: 13 }} />
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6, maxHeight: 200, overflowY: "auto" }}>{(fxSearch.trim() ? CURRENCIES.filter(c => { const q = fxSearch.trim().toLowerCase(); return c.toLowerCase().includes(q) || (CURRENCY_COUNTRIES[c] || "").toLowerCase().includes(q); }) : CURRENCIES).map(c => { const on = fxCur === c; return <button key={c} onClick={() => { hapticSelection(); setFxCur(c); setFxExpanded(false); setFxSearch(""); }} style={{ display: "inline-flex", flexDirection: "column", alignItems: "center", gap: 1, padding: "7px 11px", borderRadius: 12, border: `1.5px solid ${on ? tc : "var(--border)"}`, background: on ? alpha(tc, 0.14) : "var(--bg)", color: on ? tc : "var(--ts)", fontFamily: "var(--font-h)", fontSize: 12.5, fontWeight: on ? 800 : 600, cursor: "pointer" }}>{c}{CURRENCY_COUNTRIES[c] && <span style={{ fontSize: 8.5, opacity: 0.6, fontWeight: 500, maxWidth: 64, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{CURRENCY_COUNTRIES[c]}</span>}</button>; })}</div>
        </div>}

        {/* UNIFIED DETAIL CARD */}
        <div style={{ background: "var(--card)", border: "1px solid var(--border)", borderRadius: 22, padding: "18px 18px 8px", boxShadow: "0 2px 10px rgba(0,0,0,0.04)", marginBottom: 14 }}>
          <div style={{ ...microLabel("var(--muted)"), marginBottom: 11 }}>{isExp ? "Pay from" : "Receive into"}</div>
          <div style={{ display: "flex", gap: 8 }}>{walletsList.map(w => { const on = selW === w.id; return <button key={w.id} onClick={() => { hapticSelection(); setSelW(w.id); }} style={{ flex: 1, padding: "11px 6px 9px", borderRadius: 15, display: "flex", flexDirection: "column", alignItems: "center", gap: 5, border: `2px solid ${on ? w.color : "var(--border)"}`, background: on ? alpha(w.color, 0.1) : "var(--bg)", cursor: "pointer" }}><DI2 id={w.id} accent={w.neon || w.color} size={19} /><span style={{ fontSize: 11.5, fontFamily: "var(--font-h)", fontWeight: on ? 800 : 600, color: on ? w.color : "var(--muted)" }}>{w.name}</span>{w.desc && <span style={{ fontSize: 8.5, color: "var(--muted)", fontFamily: "var(--font-b)", opacity: 0.75, lineHeight: 1 }}>{w.desc}</span>}</button>; })}</div>

          <div style={{ height: 1, background: "var(--border)", margin: "16px -18px" }} />

          <div style={{ ...microLabel("var(--muted)"), marginBottom: 11 }}>{isExp ? "Category" : "Source"}</div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 7 }}>{catList.map(c => { const on = selCatId === c.id; return <button key={c.id} onClick={() => { hapticSelection(); setSelCat(c.id); }} style={{ padding: "8px 13px 8px 10px", borderRadius: 100, fontSize: 12.5, fontFamily: "var(--font-h)", border: `1.5px solid ${on ? c.color : "var(--border)"}`, background: on ? alpha(c.color, 0.13) : "var(--bg)", color: on ? c.color : "var(--ts)", cursor: "pointer", fontWeight: on ? 800 : 600, display: "flex", alignItems: "center", gap: 6 }}><DI2 id={c.id} accent={c.neon || c.color} size={15} />{c.name}</button>; })}</div>

          {isExp && (() => {
            const SPL = "var(--acc)";
            // alpha() parses hex — handing it "var(--acc)" silently yielded
            // rgba(0,0,0,a), which is why this whole panel used to be tinted
            // translucent BLACK instead of accent indigo. --acc is #7B8CDE in
            // both themes, so the literal is safe here (and CLAUDE.md lists
            // "values fed to alpha()" as the raw-hex exception).
            const SPL_A = "#7B8CDE";
            const q = splitNew.trim();
            const isSel = nm => splitSel.some(p => sameName(p, nm));
            // Adopt the canonical spelling of someone already known, so typing
            // "rakesh" attaches to the existing "Rakesh" rather than forking a
            // second person who then needs merging in the IOU wallet.
            const pick = raw => { const nm = String(raw || "").trim().slice(0, 40); sSplitNew(""); if (!nm || isSel(nm)) return; sSplitSel(p => [...p, splitPeople.find(x => sameName(x, nm)) || nm]); };
            const drop = nm => sSplitSel(p => p.filter(x => !sameName(x, nm)));
            // Ranked over EVERY person you've split with (no 12-name cap), minus
            // whoever is already in, paged so a long list isn't a wall of chips.
            const matches = rankPeople(q, splitPeople, { limit: 0, exclude: splitSel });
            const PAGE = 8;
            const shown = splitAll ? matches : matches.slice(0, PAGE);
            const hidden = matches.length - shown.length;
            // Two chars minimum: mid-typing, "a" is a search, not a request to
            // create a person called "a". Enter still creates whatever you typed.
            const canCreate = q.length >= 2 && !hasExactPerson(q, splitPeople) && !isSel(q);
            // Enter takes the top hit when what you typed is a prefix of it
            // (typing "rak" + Enter means Rakesh), otherwise it creates the
            // literal text — so Enter can never quietly pick the wrong person.
            const top = matches[0]?.name || "";
            const onEnter = () => { if (!q) return; pick(top && top.toLowerCase().startsWith(q.toLowerCase()) ? top : q); };
            const heads = splitSel.length + 1;
            const shares = distributeAmount(inrAmt, heads);
            const chipBase = { padding: "7px 12px", borderRadius: 100, fontFamily: "var(--font-h)", fontSize: 11.5, fontWeight: 700, cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 5, maxWidth: "100%", minWidth: 0 };
            const suggChip = { ...chipBase, border: "1.5px solid var(--border)", background: "var(--card)", color: "var(--ts)" };
            const createChip = { ...chipBase, border: `1.5px solid ${SPL}`, background: alpha(SPL_A, 0.14), color: SPL, fontWeight: 800 };
            const selPill = { ...chipBase, paddingRight: 5, border: `1.5px solid ${alpha(SPL_A, 0.42)}`, background: alpha(SPL_A, 0.13), color: SPL, fontWeight: 800, cursor: "default" };
            const clip = { whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", minWidth: 0 };
            return <>
              <button onClick={() => { hapticSelection(); sSplitOn(v => !v); }} aria-pressed={splitOn} style={{ width: "100%", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginTop: 12, padding: "9px 12px", borderRadius: 12, border: `1.5px solid ${splitOn ? alpha(SPL_A, 0.5) : "var(--border)"}`, background: splitOn ? alpha(SPL_A, 0.07) : "var(--bg)", cursor: "pointer", textAlign: "left", transition: "background .15s, border-color .15s" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 9, minWidth: 0 }}>
                  <Users size={16} weight={splitOn ? "fill" : "regular"} color={splitOn ? SPL : "var(--muted)"} />
                  <span style={{ fontFamily: "var(--font-h)", fontSize: 12.5, fontWeight: 700, color: splitOn ? SPL : "var(--text)" }}>Split with friends</span>
                  {splitOn && splitSel.length > 0 && <span style={{ fontSize: 10, fontFamily: "var(--font-h)", fontWeight: 800, color: SPL, background: alpha(SPL_A, 0.14), borderRadius: 8, padding: "2px 7px" }}>{splitSel.length}</span>}
                </div>
                <div style={{ width: 32, height: 18, borderRadius: 9, background: splitOn ? SPL : "var(--border)", position: "relative", flexShrink: 0, transition: "background .15s" }}><div style={{ position: "absolute", top: 2, left: splitOn ? 16 : 2, width: 14, height: 14, borderRadius: "50%", background: "#fff", transition: "left .15s", boxShadow: "0 1px 3px rgba(0,0,0,0.25)" }} /></div>
              </button>
              {splitOn && <div style={{ marginTop: 8, padding: 12, borderRadius: 14, border: `1px solid ${alpha(SPL_A, 0.32)}`, background: alpha(SPL_A, 0.05) }}>
                <div style={{ ...microLabel(SPL), fontSize: 9.5, letterSpacing: "1.2px", marginBottom: 8 }}>Splitting with · {heads}</div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 10 }}>
                  <span style={{ ...selPill, paddingRight: 12, background: alpha(SPL_A, 0.2) }}>You{inrAmt > 0 ? ` · ${fmt(shares[0] ?? 0)}` : ""}</span>
                  {splitSel.map(nm => <span key={nm} style={selPill}><span style={clip}>{nm}</span><button onClick={() => drop(nm)} aria-label={`Remove ${nm} from the split`} style={{ width: 18, height: 18, flexShrink: 0, display: "inline-flex", alignItems: "center", justifyContent: "center", border: "none", borderRadius: "50%", background: alpha(SPL_A, 0.22), color: SPL, cursor: "pointer", padding: 0 }}><IconX size={11} stroke={3} /></button></span>)}
                  {splitSel.length === 0 && <span style={{ fontSize: 11, fontFamily: "var(--font-b)", color: "var(--muted)", alignSelf: "center" }}>just you so far — add someone below</span>}
                </div>
                <div style={{ position: "relative", display: "flex", alignItems: "center" }}>
                  <IconSearch size={15} stroke={2.2} style={{ position: "absolute", left: 11, color: "var(--muted)", pointerEvents: "none" }} />
                  <input value={splitNew} onChange={e => { sSplitNew(e.target.value); sSplitAll(false); }} onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); onEnter(); } }} placeholder={splitPeople.length ? "Search or add a friend…" : "Friend's name…"} aria-label="Search or add a friend to split with" style={{ flex: 1, minWidth: 0, height: 38, padding: "0 34px 0 32px", borderRadius: 10, border: `1px solid ${q ? alpha(SPL_A, 0.5) : "var(--border)"}`, background: "var(--card)", color: "var(--text)", fontSize: 13, fontFamily: "var(--font-b)", outline: "none" }} />
                  {q && <button onClick={() => sSplitNew("")} aria-label="Clear search" style={{ position: "absolute", right: 8, width: 22, height: 22, display: "inline-flex", alignItems: "center", justifyContent: "center", border: "none", borderRadius: "50%", background: "var(--border)", color: "var(--ts)", cursor: "pointer", padding: 0 }}><IconX size={12} stroke={3} /></button>}
                </div>
                {(canCreate || shown.length > 0) && <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 9 }}>
                  {shown.map(({ name }) => { const [pre, mid, post] = highlightParts(name, q); return <button key={name} onClick={() => pick(name)} style={suggChip}><span style={clip}>{pre}<b style={{ color: SPL, fontWeight: 800 }}>{mid}</b>{post}</span></button>; })}
                  {/* Create comes LAST: while you're typing, an existing person is
                      the likelier target, and a primary-styled chip in the first
                      slot invites a mis-tap that forks a duplicate. With no
                      matches it's the only chip, so it's prominent anyway. */}
                  {canCreate && <button onClick={() => pick(q)} style={createChip}><IconPlus size={13} stroke={3} /><span style={clip}>Add “{q}”</span></button>}
                </div>}
                {matches.length > PAGE && <button onClick={() => sSplitAll(v => !v)} style={{ marginTop: 8, border: "none", background: "none", padding: 0, color: SPL, fontFamily: "var(--font-h)", fontSize: 11, fontWeight: 700, cursor: "pointer" }}>{splitAll ? "Show fewer" : `Show all ${matches.length}`}{splitAll ? "" : ` (+${hidden})`}</button>}
                {q && matches.length === 0 && <div style={{ marginTop: 8, fontSize: 11, fontFamily: "var(--font-b)", color: "var(--muted)" }}>No one you've split with matches “{q}” — add them as someone new.</div>}
                {splitSel.length > 0 && <div style={{ marginTop: 10, paddingTop: 9, borderTop: `1px solid ${alpha(SPL_A, 0.22)}`, fontSize: 11.5, fontFamily: "var(--font-h)", fontWeight: 700, color: inrAmt > 0 ? SPL : "var(--muted)", lineHeight: 1.5 }}>{inrAmt > 0 ? `${fmt(inrAmt)} ÷ ${heads} (you + ${splitSel.length}) → each ${fmt(shares[1] ?? 0)} · ${splitSel.length} IOU${splitSel.length === 1 ? "" : "s"} on save` : "Enter the amount above to see everyone's share."}</div>}
              </div>}
            </>;
          })()}

          <div style={{ height: 1, background: "var(--border)", margin: "16px -18px" }} />

          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 11 }}>
            <span style={microLabel("var(--muted)")}>Details</span>
            {aiCatLoading && <span style={{ display: "flex", alignItems: "center", gap: 5, fontFamily: "var(--font-h)", fontSize: 10.5, color: "var(--muted)", fontWeight: 700 }}><Robot size={11} />Suggesting…</span>}
          </div>
          <div style={{ display: "flex", gap: 7, marginBottom: 7 }}>
            <input type="date" value={date} max={localDateKey()} onChange={e => sDate(e.target.value)} style={{ ...is, flex: 1, minWidth: 0, padding: "0 12px", height: 44, fontFamily: "var(--font-h)", fontWeight: 600, fontSize: 12.5 }} />
            {isExp && <button onClick={scanReceipt} disabled={ocrLoading} title="Scan receipt — auto-fill amount, merchant, date" style={{ flexShrink: 0, width: 44, height: 44, borderRadius: 12, display: "flex", alignItems: "center", justifyContent: "center", cursor: ocrLoading ? "default" : "pointer", border: `1.5px solid ${alpha(tc, 0.5)}`, background: alpha(tc, 0.1), color: tc, opacity: ocrLoading ? 0.6 : 1 }}>{ocrLoading ? <span style={{ width: 15, height: 15, border: `2px solid ${alpha(tc, 0.35)}`, borderTopColor: tc, borderRadius: "50%", animation: "nmSpin .7s linear infinite", display: "inline-block" }} /> : <Receipt size={17} weight="regular" />}</button>}
            {isExp && <button onClick={extractItems} disabled={itemsLoading} title="Split into line items — from a receipt, or from your note + amount if none is attached" style={{ flexShrink: 0, width: 44, height: 44, borderRadius: 12, display: "flex", alignItems: "center", justifyContent: "center", cursor: itemsLoading ? "default" : "pointer", border: `1.5px solid ${alpha(tc, 0.5)}`, background: alpha(tc, 0.1), color: tc, opacity: itemsLoading ? 0.6 : 1 }}>{itemsLoading ? <span style={{ width: 15, height: 15, border: `2px solid ${alpha(tc, 0.35)}`, borderTopColor: tc, borderRadius: "50%", animation: "nmSpin .7s linear infinite", display: "inline-block" }} /> : <Robot size={17} weight="regular" />}</button>}
          </div>
          <div style={{ marginBottom: 8 }}>
            <input value={note} onChange={e => { const v = e.target.value; sNote(v); sAiCatSug(null); if (aiDebounceRef.current) clearTimeout(aiDebounceRef.current); if (type === "expense") { const kw = v.toLowerCase().trim(); const m = autoRules.find(r => kw.includes(r.keyword.toLowerCase())); const p = m ? null : predictCat(catModel, { note: v, walletId: wid, amount: parseAmount(amt) }, { validCategoryIds: catIdSet }); if (m) { fillCat(m.categoryId, { categoryId: m.categoryId, source: "rule", token: m.keyword }); } else if (p && p.categoryId && p.confidence >= CONFIDENT_ENOUGH) { fillCat(p.categoryId, { categoryId: p.categoryId, source: p.source, token: p.why[0]?.token || null }); } else if ((sAutoCat(null), v.trim().length >= 3)) { aiDebounceRef.current = setTimeout(async () => { sAiCatLoading(true); try { const r = await fetch("/api/ai-categorize", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ note: v.trim(), categories: cats.map(c => ({ id: c.id, name: c.name })) }) }); const d = await r.json(); if (r.ok && d.categoryId) sAiCatSug({ ...d }); } catch { /* silent */ } finally { sAiCatLoading(false); } }, 800); } } }} placeholder="Add a note…" style={{ ...is, height: 44, padding: "0 12px" }} />
          </div>
          {/* Says WHY, so an auto-filled category never reads as the app guessing at
              you. It is not interactive — tapping any category chip retires it. */}
          {autoCat && !aiCatSug && type === "expense" && (() => { const c = cats.find(x => x.id === autoCat.categoryId); if (!c) return null; return <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 10, padding: "6px 9px", borderRadius: 10, background: alpha(c.color, 0.08) }}><Lightning size={11} weight="fill" color={c.color} /><span style={{ fontSize: 10.5, fontFamily: "var(--font-b)", color: "var(--muted)" }}>Set to <strong style={{ color: c.color, fontFamily: "var(--font-h)" }}>{c.name}</strong>{autoCat.token ? <> — you file “{autoCat.token}” here</> : autoCat.source === "context" ? <> — from how you usually log this</> : null}</span></div>; })()}
          {aiCatSug && (() => { const c = cats.find(x => x.id === aiCatSug.categoryId); if (!c) return null; return <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10, padding: "7px 9px", borderRadius: 12, background: alpha(c.color, 0.1), border: `1px solid ${alpha(c.color, 0.5)}` }}><Robot size={12} color={c.color} /><span style={{ flex: 1, fontSize: 12, fontFamily: "var(--font-h)", fontWeight: 700, color: "var(--text)" }}>Set category to <strong style={{ color: c.color }}>{c.name}</strong>?</span><span style={{ fontSize: 8.5, color: c.color, background: alpha(c.color, 0.16), padding: "2px 6px", borderRadius: 5, fontWeight: 800, textTransform: "uppercase" }}>{aiCatSug.confidence}</span><button onClick={() => { sCat(aiCatSug.categoryId); autoSel.current.cat = aiCatSug.categoryId; filledCat.current = aiCatSug.categoryId; sAutoCat(null); sAiCatSug(null); }} style={{ width: 26, height: 26, borderRadius: 7, border: "none", background: c.color, color: "#fff", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", fontWeight: 800 }}>✓</button><button onClick={() => sAiCatSug(null)} style={{ width: 26, height: 26, borderRadius: 7, border: "1px solid var(--border)", background: "var(--bg)", color: "var(--muted)", fontFamily: "var(--font-h)", fontWeight: 800, fontSize: 12, cursor: "pointer" }}>✕</button></div>; })()}
          {/* Removed: "Split across categories with AI" — AI's blind guess at how
              to split one expense across categories was noisy. Use the receipt-items
              flow (Robot icon next to Scan) instead — it splits a *real* receipt
              into line items with editable per-line category. */}
          {isExp && <button onClick={() => { hapticSelection(); sFixed(f => !f); }} aria-pressed={fixed} title="Rent, bills, recharge — counts under Fixed" style={{ width: "100%", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, marginBottom: 8, padding: "8px 12px", borderRadius: 10, border: `1px solid ${fixed ? alpha("#A78BFA", 0.5) : "var(--border)"}`, background: fixed ? alpha("#A78BFA", 0.07) : "var(--bg)", cursor: "pointer", textAlign: "left", transition: "background .15s, border-color .15s" }}><span style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}><Lightning size={14} weight={fixed ? "fill" : "regular"} color={fixed ? "var(--acc2)" : "var(--muted)"} /><span style={{ fontFamily: "var(--font-h)", fontSize: 12, fontWeight: 700, color: fixed ? "var(--acc2)" : "var(--text)" }}>Fixed cost</span><span style={{ fontFamily: "var(--font-b)", fontSize: 10, color: "var(--muted)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>· rent, bills, recharge</span></span><span style={{ width: 30, height: 17, borderRadius: 9, background: fixed ? "var(--acc2)" : "var(--border)", position: "relative", flexShrink: 0, transition: "background .15s", display: "inline-block" }}><span style={{ position: "absolute", top: 2, left: fixed ? 15 : 2, width: 13, height: 13, borderRadius: "50%", background: "#fff", transition: "left .15s", boxShadow: "0 1px 3px rgba(0,0,0,0.25)", display: "inline-block" }} /></span></button>}
          <div style={{ marginBottom: 10 }}><ReceiptPicker ref={receiptPickerRef} cloudinaryEnabled={cloudinaryEnabled} /></div>
          {itemsPreview && (() => { const sum = roundMoney(itemsPreview.items.reduce((s, it) => s + (Number(it.amount) || 0), 0)); const total = roundMoney(itemsPreview.total || 0); const drift = roundMoney(sum - total); const driftBig = total > 0 && Math.abs(drift) > 5; return <div style={{ background: alpha(tc, 0.06), border: `1.5px solid ${alpha(tc, 0.4)}`, borderRadius: 14, padding: "10px 12px", marginBottom: 10 }}><div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}><div style={{ fontFamily: "var(--font-h)", fontSize: 11, fontWeight: 800, color: tc, letterSpacing: ".5px" }}>RECEIPT ITEMS · {itemsPreview.merchant || "(no merchant)"}</div><span style={{ fontSize: 9.5, color: "var(--muted)", fontFamily: "var(--font-h)", fontWeight: 700 }}>{itemsPreview.items.length} item{itemsPreview.items.length === 1 ? "" : "s"}</span></div><div style={{ maxHeight: 280, overflowY: "auto", paddingRight: 2 }}>{itemsPreview.items.map((it, i) => <div key={i} style={{ display: "flex", alignItems: "center", gap: 6, padding: "7px 0", borderBottom: i < itemsPreview.items.length - 1 ? "1px dashed var(--border)" : "none" }}><input value={it.name || ""} onChange={e => updateItemName(i, e.target.value)} placeholder="Item" style={{ flex: 2, minWidth: 0, padding: "6px 8px", borderRadius: 7, border: "1px solid var(--border)", background: "var(--card)", color: "var(--text)", fontFamily: "var(--font-h)", fontWeight: 700, fontSize: 11.5, outline: "none" }} /><div style={{ position: "relative", flex: "0 1 118px", minWidth: 86 }}><select value={it.categoryId || ""} onChange={e => updateItemCat(i, e.target.value)} title="Set category — AI's guess is a starting point" style={{ width: "100%", appearance: "none", WebkitAppearance: "none", MozAppearance: "none", padding: "6px 22px 6px 9px", borderRadius: 7, border: `1px solid ${alpha(tc, 0.4)}`, background: alpha(tc, 0.06), color: tc, fontFamily: "var(--font-h)", fontWeight: 700, fontSize: 10.5, outline: "none", cursor: "pointer" }}>{cats.map(c => <option key={c.id} value={c.id} style={{ color: "var(--text)" }}>{c.name}</option>)}</select><svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke={tc} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" style={{ position: "absolute", right: 8, top: "50%", transform: "translateY(-50%)", pointerEvents: "none" }}><polyline points="6 9 12 15 18 9" /></svg></div><div style={{ display: "flex", alignItems: "center", gap: 2, flexShrink: 0, width: 80, border: "1px solid var(--border)", borderRadius: 7, padding: "5px 7px", background: "var(--card)" }}><span style={{ fontFamily: "var(--font-h)", fontWeight: 800, color: tc, fontSize: 11 }}>₹</span><input type="number" inputMode="decimal" value={it.amount ?? ""} onChange={e => updateItemAmount(i, e.target.value)} style={{ width: "100%", minWidth: 0, border: "none", background: "transparent", color: tc, fontFamily: "var(--font-h)", fontWeight: 800, fontSize: 12, outline: "none", textAlign: "right", padding: 0 }} /></div></div>)}</div><div style={{ display: "flex", justifyContent: "space-between", marginTop: 8, padding: "6px 8px", borderRadius: 8, background: driftBig ? alpha("#D4726A", 0.12) : alpha(tc, 0.06), border: driftBig ? "1px solid #D4726A40" : "none" }}><span style={{ fontSize: 10.5, fontFamily: "var(--font-h)", color: driftBig ? "var(--danger)" : "var(--muted)", fontWeight: 700 }}>{driftBig ? `Items sum ${fmt(sum)} ≠ receipt ${fmt(total)} (Δ${drift > 0 ? "+" : ""}${fmt(drift)})` : total > 0 ? `Items sum ${fmt(sum)} ≈ ${fmt(total)}` : `Items sum ${fmt(sum)}`}</span></div><div style={{ display: "flex", gap: 6, marginTop: 8 }}><button onClick={confirmItemsImport} style={{ flex: 2, padding: "8px", border: "none", borderRadius: 9, background: tc, color: "#fff", fontFamily: "var(--font-h)", fontSize: 12, fontWeight: 800, cursor: "pointer" }}>Add {itemsPreview.items.length} item{itemsPreview.items.length === 1 ? "" : "s"}</button><button onClick={() => sItemsPreview(null)} style={{ flex: 1, padding: "8px", border: "1.5px solid var(--border)", borderRadius: 9, background: "transparent", color: "var(--muted)", fontFamily: "var(--font-h)", fontSize: 12, fontWeight: 700, cursor: "pointer" }}>Cancel</button></div></div>; })()}
        </div>

        <button onClick={submit} disabled={submitting} style={{ width: "100%", padding: "15px", border: "none", borderRadius: 16, background: submitting ? alpha(tc, 0.6) : tc, color: "#fff", fontSize: 15, fontFamily: "var(--font-h)", fontWeight: 800, letterSpacing: ".3px", cursor: submitting ? "not-allowed" : "pointer", display: "flex", alignItems: "center", justifyContent: "center", gap: 8, boxShadow: `0 8px 22px ${alpha(tc, 0.4)}` }}>
          {submitting && <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.5" strokeLinecap="round"><path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83"><animateTransform attributeName="transform" type="rotate" from="0 12 12" to="360 12 12" dur="0.8s" repeatCount="indefinite" /></path></svg>}
          {!submitting && <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">{isInc ? <><line x1="12" y1="19" x2="12" y2="5" /><polyline points="5 12 12 5 19 12" /></> : <><line x1="12" y1="5" x2="12" y2="19" /><polyline points="19 12 12 19 5 12" /></>}</svg>}
          {submitting ? "Uploading…" : (isExp ? "Add Expense" : "Add Income")}
          {!submitting && parseAmount(amt) > 0 && <span style={{ opacity: 0.85, fontWeight: 700 }}>· {fmt(inrAmt)}</span>}
        </button>
      </>;
    })()}
    {type === "recurring" && <>{/* A recurring row is a bill OR an income. Switching also swaps the category list (expense categories vs income sources) and the default, since an income has no "Rent / PG". */}<div style={{ display: "flex", gap: 6, marginBottom: 14 }}>{[["expense", "Bill"], ["income", "Income"]].map(([k, lbl]) => { const on = rKind === k; const col = k === "income" ? "var(--pos)" : "var(--acc2)"; return <button key={k} onClick={() => { sRK(k); sRC(k === "income" ? (isrc[0]?.id || "") : "rent"); if (k === "income" && isUpiLite(aw.find(w => w.id === rWal) || {})) sRW(aw.find(w => !isUpiLite(w))?.id || "bank"); }} style={{ flex: 1, padding: "8px", borderRadius: 10, fontSize: 12, fontFamily: "var(--font-h)", fontWeight: 700, cursor: "pointer", border: `1.5px solid ${on ? col : "var(--border)"}`, background: on ? tint(col, "18") : "var(--card)", color: on ? col : "var(--muted)" }}>{lbl}</button>; })}</div><label style={ls}>Name</label><input value={rName} onChange={e => sRN(e.target.value)} placeholder="e.g. Netflix, Rent…" style={{ ...is, marginBottom: 12 }} /><label style={ls}>Amount ({CUR})</label><input type="number" value={rAmt} onChange={e => sRA(e.target.value)} placeholder="0" style={{ ...is, fontSize: 24, fontWeight: 700, fontFamily: "var(--font-h)", textAlign: "center", padding: "14px", color: "var(--acc2)", borderColor: "var(--acc2)", marginBottom: 16 }} /><div style={{ height: 1, background: "var(--border)", margin: "4px 0 16px" }} /><div style={{ fontFamily: "var(--font-h)", fontSize: 10, color: "var(--muted)", letterSpacing: "1.5px", fontWeight: 700, marginBottom: 14 }}>{rKind === "income" ? "SOURCE" : "CATEGORY"}</div><div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 12 }}>{(rKind === "income" ? isrc : (rCats || RC)).map(c => <button key={c.id} onClick={() => sRC(c.id)} style={{ padding: "6px 12px", borderRadius: 8, fontSize: 12, fontFamily: "var(--font-b)", border: `1.5px solid ${rCat === c.id ? c.color : "var(--border)"}`, background: rCat === c.id ? tint(c.color, "18") : "var(--card)", color: rCat === c.id ? c.color : "var(--ts)", cursor: "pointer", display: "flex", alignItems: "center", gap: 4 }}><DI2 id={c.id} accent={c.neon || c.color} size={13} />{c.name}</button>)}</div>
      {rKind === "expense" && rCat === "other_rec" && <input value={rOther} onChange={e => sRO(e.target.value)} placeholder="Name this category…" style={{ ...is, marginBottom: 12 }} />}
      <div style={{ height: 1, background: "var(--border)", margin: "4px 0 16px" }} /><div style={{ fontFamily: "var(--font-h)", fontSize: 10, color: "var(--muted)", letterSpacing: "1.5px", fontWeight: 700, marginBottom: 14 }}>SCHEDULE</div><label style={ls}>{rKind === "income" ? "Receive into" : "Default wallet"}</label><WB wallets={rKind === "income" ? aw.filter(w => !isUpiLite(w)) : aw} sel={rWal} onSel={sRW} />{isUpiLite(aw.find(w => w.id === rWal) || {}) && <p style={{ fontSize: 11, color: "#00B4D8", fontFamily: "var(--font-h)", fontWeight: 600, marginTop: -8, marginBottom: 12, lineHeight: 1.4 }}>UPI Lite holds at most ₹5,000 and pays ₹1,000 at a time. You can switch wallets each time you mark it paid — this is just the default.</p>}<label style={ls}>Frequency</label><div style={{ display: "flex", gap: 6, marginBottom: 12, flexWrap: "wrap" }}>{[{ id: "monthly", label: "Monthly" }, { id: "yearly", label: "Yearly" }, { id: "custom", label: "Every X Days" }].map(f => <button key={f.id} onClick={() => sRF(f.id)} style={{ flex: 1, padding: "9px", borderRadius: 9, fontSize: 12, fontFamily: "var(--font-h)", border: `1.5px solid ${rFreq === f.id ? "var(--acc2)" : "var(--border)"}`, background: rFreq === f.id ? "#A78BFA18" : "var(--card)", color: rFreq === f.id ? "var(--acc2)" : "var(--muted)", cursor: "pointer", fontWeight: 600, whiteSpace: "nowrap" }}>{f.label}</button>)}</div>
      {rFreq === "monthly" && <div style={{ marginBottom: 12 }}><label style={ls}>Day of Month</label><input type="number" min={1} max={31} value={rDay} onChange={e => sRD(e.target.value)} style={{ ...is, textAlign: "center", fontFamily: "var(--font-h)", fontWeight: 600 }} /></div>}
      {rFreq === "yearly" && <div style={{ display: "flex", gap: 8, marginBottom: 12 }}><div style={{ flex: 1 }}><label style={ls}>Month (1–12)</label><input type="number" min={1} max={12} value={rYM} onChange={e => sRYM(e.target.value)} style={{ ...is, textAlign: "center", fontFamily: "var(--font-h)", fontWeight: 600 }} /></div><div style={{ flex: 1 }}><label style={ls}>Day</label><input type="number" min={1} max={31} value={rYD} onChange={e => sRYD(e.target.value)} style={{ ...is, textAlign: "center", fontFamily: "var(--font-h)", fontWeight: 600 }} /></div></div>}
      {rFreq === "yearly" && (() => { const maxD = new Date(new Date().getFullYear(), Number(rYM), 0).getDate(); return Number(rYD) > maxD ? <div style={{ fontSize: 11, color: "var(--neg)", marginTop: -8, marginBottom: 8 }}>{"Day " + rYD + " → clamps to " + maxD + " in " + ["", "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(rYM)] + ". Bill fires on last available day."}</div> : null; })()}
      {rFreq === "custom" && <div style={{ marginBottom: 12 }}><label style={ls}>Every how many days?</label><input type="number" min={1} value={rInt} onChange={e => sRI(e.target.value)} style={{ ...is, textAlign: "center", fontFamily: "var(--font-h)", fontWeight: 600 }} /></div>}
      <label style={ls}>Start Date</label><input type="date" value={rStart} onChange={e => sRS(e.target.value)} style={{ ...is, marginBottom: 18 }} /><button onClick={submitRec} style={{ width: "100%", padding: "14px", border: "none", borderRadius: 12, background: "var(--acc2)", color: "#fff", fontSize: 15, fontFamily: "var(--font-h)", fontWeight: 600, cursor: "pointer" }}>Add Recurring</button></>}</div>
}

const TxCard = memo(function TxCard({ item: it, categories: cats, incomeSources: isrc, events: evs, onDelete: od, onEdit: oEd, recurringCats: rCats, wallets: wl = WALLETS }) {
  const [grpOpen, setGrpOpen] = useState(false);
  // Notes clip to one line by default; tapping the subtitle unwraps the full
  // note (and collapses it again). Only wired where a note can render.
  const [noteOpen, setNoteOpen] = useState(false);
  const noteStyle = noteOpen ? { whiteSpace: "normal", wordBreak: "break-word" } : { overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis" };
  const toggleNote = e => { e.stopPropagation(); setNoteOpen(o => !o); };
  // Settlement GROUP: several settlements made in one go (a partial/net settle
  // pays down multiple IOUs at once) collapse into one summary card. Tap to
  // expand into the individual settlement cards (rendered as normal TxCards).
  // Expense ITEM GROUP: receipt line-items logged as one purchase (shared
  // groupId). One card with the ₹total the bank statement shows; tap to expand
  // the per-item rows (each a normal TxCard — per-item delete/refund works).
  if (it.__itemGroup) {
    const accent = "var(--neg)";
    const gW = wl.find(x => x.id === it.walletId); const n = it.items.length;
    const prefixes = it.items.map(x => (x.note || "").split(" · ")[0]).filter(Boolean);
    const merchant = prefixes.length === n && prefixes.every(p => p === prefixes[0] && (it.items[0].note || "").includes(" · ")) ? prefixes[0] : null;
    return <div style={{ ...cc, borderRadius: 14, marginBottom: 10, overflow: "hidden" }}>
      <div onClick={() => setGrpOpen(o => !o)} style={{ padding: "14px 16px", display: "flex", alignItems: "center", gap: 12, cursor: "pointer" }}>
        <div style={{ width: 44, height: 44, borderRadius: 12, background: tint(accent, "14"), display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}><Receipt size={22} color={accent} weight="duotone" /></div>
        <div style={{ flex: 1, minWidth: 0 }}><div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}><span style={{ fontSize: 14, fontWeight: 600, color: "var(--text)", fontFamily: "var(--font-h)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: 160 }}>{merchant || "Split purchase"}</span><span style={{ fontSize: 8, fontFamily: "var(--font-h)", fontWeight: 600, color: accent, background: tint(accent, "15"), padding: "1px 5px", borderRadius: 3 }}>{n} ITEMS</span></div><div style={{ fontSize: 12, color: "var(--muted)", fontFamily: "var(--font-b)", marginTop: 2, overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis" }}>{gW?.name} · {dl(it.date)} · tap to {grpOpen ? "hide" : "see"} {n} items</div></div>
        <div style={{ fontFamily: "var(--font-h)", fontWeight: 600, fontSize: 15, color: accent, flexShrink: 0 }}>−{fmt(it.amount)}</div>
        <span style={{ fontSize: 10, color: "var(--muted)", transition: "transform 0.2s", display: "inline-block", transform: grpOpen ? "rotate(0deg)" : "rotate(-90deg)", flexShrink: 0 }}>▾</span>
      </div>
      {grpOpen && <div style={{ borderTop: "1px solid var(--border)", padding: "8px 10px 2px", background: "var(--bg)" }}><div style={{ borderLeft: `2px solid ${tint(accent, "40")}`, paddingLeft: 8 }}>{it.items.map(child => <TxCard key={child.id} item={child} categories={cats} incomeSources={isrc} events={evs} onDelete={od} onEdit={oEd} recurringCats={rCats} wallets={wl} />)}</div></div>}
    </div>;
  }
  if (it.__group) {
    const accent = it.direction === "owed" ? "var(--pos)" : "var(--neg)";
    const gW = wl.find(x => x.id === it.walletId); const n = it.items.length;
    return <div style={{ ...cc, borderRadius: 14, marginBottom: 10, overflow: "hidden" }}>
      <div onClick={() => setGrpOpen(o => !o)} style={{ padding: "14px 16px", display: "flex", alignItems: "center", gap: 12, cursor: "pointer" }}>
        <div style={{ width: 44, height: 44, borderRadius: 12, background: tint(accent, "14"), display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}><DI2 id={it.direction === "owed" ? "received" : "paid"} accent={accent} size={22} /></div>
        <div style={{ flex: 1, minWidth: 0 }}><div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}><span style={{ fontSize: 14, fontWeight: 600, color: "var(--text)", fontFamily: "var(--font-h)" }}>{it.__netted ? `Settled with ${it.splitName}` : it.direction === "owed" ? `${it.splitName} paid back` : `Paid ${it.splitName}`}</span><span style={{ fontSize: 8, fontFamily: "var(--font-h)", fontWeight: 600, color: accent, background: tint(accent, "15"), padding: "1px 5px", borderRadius: 3 }}>{it.__netted ? "NET" : `${n} PAYMENTS`}</span></div><div style={{ fontSize: 12, color: "var(--muted)", fontFamily: "var(--font-b)", marginTop: 2, overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis" }}>{gW?.name} · {dl(it.date)}{it.__netted ? ` · ${n} IOUs cancel to ${it.direction === "owed" ? "+" : "−"}${fmt(it.amount)}` : ""}{(() => { const gx = roundMoney(it.items.reduce((t, x) => t + (x.excess || 0), 0)); return gx > 0.005 ? ` · incl ${fmt(gx)} extra` : ""; })()} · tap to {grpOpen ? "hide" : "see"} {n}</div></div>
        <div style={{ fontFamily: "var(--font-h)", fontWeight: 600, fontSize: 15, color: accent, flexShrink: 0 }}>{it.direction === "owed" ? "+" : "−"}{fmt(it.amount)}</div>
        <span style={{ fontSize: 10, color: "var(--muted)", transition: "transform 0.2s", display: "inline-block", transform: grpOpen ? "rotate(0deg)" : "rotate(-90deg)", flexShrink: 0 }}>▾</span>
      </div>
      {grpOpen && <div style={{ borderTop: "1px solid var(--border)", padding: "8px 10px 2px", background: "var(--bg)" }}><div style={{ borderLeft: `2px solid ${tint(accent, "40")}`, paddingLeft: 8 }}>{it.items.map(child => <TxCard key={child.id} item={child} categories={cats} incomeSources={isrc} events={evs} onDelete={od} onEdit={oEd} recurringCats={rCats} wallets={wl} />)}</div></div>}
    </div>;
  }
  const isE = it.type === "expense", isI = it.type === "income", isTr = it.type === "transfer", isS = it.type === "settlement", isSpl = it.type === "split";
  const isRec = isE && isFix(it);
  let cat = isE ? cats.find(c => c.id === it.categoryId) : isI ? isrc.find(s => s.id === it.sourceId) : null;
  // Fallback to recurring category list (RC) if not found in user categories
  if (isE && !cat && isRec) {
    const rcMatch = (rCats || RC).find(c => c.id === it.categoryId);
    if (rcMatch) cat = rcMatch;
    else if (it.categoryId === "other_rec") cat = { id: "other_rec", name: "Other", color: "#8A8A9A", neon: "#A0A0B0" };
  }
  if (isE && !cat && it.categoryId) cat = { id: it.categoryId, name: it.categoryId.split("_")[0].replace(/^\w/, l => l.toUpperCase()), color: "#6366F1", neon: "#818CF8" };
  const w = wl.find(x => x.id === it.walletId), fW = wl.find(x => x.id === it.fromWallet), tW = wl.find(x => x.id === it.toWallet);
  const ev = it.eventId ? evs?.find(e => e.id === it.eventId) : null, evT = ev ? `● ${ev.name}` : null;
  const fxMeta = (isE || isI) ? getCurrencyMeta(it.id) : null;
  if (isTr) return <div style={{ ...cc, borderRadius: 14, padding: "14px 16px", display: "flex", alignItems: "center", gap: 12, marginBottom: 10 }}><div style={{ width: 44, height: 44, borderRadius: 12, background: "#7B8CDE14", display: "flex", alignItems: "center", justifyContent: "center" }}><DI2 id="transfer" accent="var(--acc)" size={22} /></div><div style={{ flex: 1, minWidth: 0 }}><div style={{ fontSize: 14, fontWeight: 600, color: "var(--text)", fontFamily: "var(--font-h)" }}>Transfer</div><div style={{ fontSize: 12, color: "var(--muted)", fontFamily: "var(--font-b)", marginTop: 2, overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis" }}>{fW?.name} → {tW?.name} · {dl(it.date)}</div></div><div style={{ fontFamily: "var(--font-h)", fontWeight: 600, fontSize: 15, color: "var(--acc)" }}>{fmt(it.amount)}</div>{oEd && <button onClick={() => oEd(it)} title="Edit" aria-label="Edit" style={{ background: "none", border: "none", color: "var(--muted)", cursor: "pointer", opacity: 0.45, flexShrink: 0, padding: "0 2px", display: "flex" }}><IconPencil size={14} /></button>}<button onClick={() => od(it.id, it.type)} style={{ background: "none", border: "none", color: "var(--muted)", cursor: "pointer", fontSize: 14, opacity: 0.35 }}>✕</button></div>;
  if (isS) { const sW = wl.find(x => x.id === it.walletId); const sCat = it.categoryId ? cats.find(c => c.id === it.categoryId) : null; const accent = it.direction === "owed" ? "var(--pos)" : "var(--neg)"; return <div style={{ ...cc, borderRadius: 14, padding: "14px 16px", display: "flex", alignItems: "center", gap: 12, marginBottom: 10 }}><div style={{ width: 44, height: 44, borderRadius: 12, background: tint((sCat?.color || accent), "14"), display: "flex", alignItems: "center", justifyContent: "center" }}>{sCat ? <DI2 id={sCat.id} accent={sCat.neon || sCat.color} size={22} /> : <DI2 id={it.direction === "owed" ? "received" : "paid"} accent={accent} size={22} />}</div><div style={{ flex: 1, minWidth: 0 }}><div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}><span style={{ fontSize: 14, fontWeight: 600, color: "var(--text)", fontFamily: "var(--font-h)" }}>{it.direction === "owed" ? `${it.splitName} paid back` : `Paid ${it.splitName}`}</span>{sCat && <span style={{ fontSize: 8, fontFamily: "var(--font-h)", fontWeight: 600, color: sCat.color, background: tint(sCat.color, "15"), padding: "1px 5px", borderRadius: 3 }}>{sCat.name.toUpperCase()}</span>}</div><div onClick={it.note ? toggleNote : undefined} style={{ fontSize: 12, color: "var(--muted)", fontFamily: "var(--font-b)", marginTop: 2, cursor: it.note ? "pointer" : "default", ...noteStyle }}>{sW?.name} · {dl(it.date)}{(it.excess || 0) > 0.005 ? ` · incl ${fmt(it.excess)} extra` : ""}{it.note ? " · " + it.note : ""}</div></div><div style={{ fontFamily: "var(--font-h)", fontWeight: 600, fontSize: 15, color: accent }}>{it.direction === "owed" ? "+" : "−"}{fmt(it.amount)}</div><button onClick={() => od(it.id, it.type)} style={{ background: "none", border: "none", color: "var(--muted)", cursor: "pointer", fontSize: 14, opacity: 0.35 }}>✕</button></div> }
  if (isSpl) { const pal=["var(--neg)","var(--pos)","var(--acc)","#F4A261","#81B29A","var(--acc2)"]; let h=0; for(const c of(it.name||""))h=(h*31+c.charCodeAt(0))&0xffff; const aC=pal[h%pal.length],ini=(it.name||"?").split(" ").map(w=>w[0]).join("").slice(0,2).toUpperCase(),owes=it.direction==="owe"; return <div style={{...cc,borderRadius:14,padding:"14px 16px",display:"flex",alignItems:"center",gap:12,marginBottom:10,opacity:it.settled?0.6:1}}><div style={{width:44,height:44,borderRadius:"50%",background:aC,display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0}}><span style={{fontFamily:"var(--font-h)",fontSize:14,fontWeight:700,color:"#fff"}}>{ini}</span></div><div style={{flex:1,minWidth:0}}><div style={{fontSize:14,fontWeight:600,color:"var(--text)",fontFamily:"var(--font-h)",display:"flex",alignItems:"center",gap:6}}>{it.name}{it.settled&&<span style={{fontSize:9,fontFamily:"var(--font-h)",fontWeight:600,color:"var(--pos)",background:"#6BAA7515",padding:"1px 5px",borderRadius:3}}>SETTLED</span>}</div><div onClick={it.note ? toggleNote : undefined} style={{fontSize:12,color:"var(--muted)",fontFamily:"var(--font-b)",marginTop:2,cursor:it.note?"pointer":"default",...noteStyle}}>{owes?"You owe":"Owes you"}{it.note?" · "+it.note:""} · {dl(it.date)}</div></div><div style={{fontFamily:"var(--font-h)",fontWeight:600,fontSize:15,color:owes?"var(--neg)":"var(--pos)",flexShrink:0}}>{owes?"−":"+"}{fmt(it.amount)}</div><button onClick={()=>od(it.id,it.type)} style={{background:"none",border:"none",color:"var(--muted)",cursor:"pointer",fontSize:14,opacity:0.35,flexShrink:0}}>✕</button></div>; }
  /* Expense / income row. The amount and its three actions (↩ ✎ ✕) used to sit in one line at the right, leaving the name column ~70px on a phone — "Coffee / Snacks" broke over two lines and the note was cut to one letter. The actions now stack under the amount, and the text is left-aligned (#root centres everything by default). */
  return <div style={{ ...cc, borderRadius: 14, padding: "14px 14px 14px 16px", display: "flex", alignItems: "center", gap: 12, marginBottom: 10, textAlign: "left" }}><div style={{ width: 44, height: 44, borderRadius: 12, background: tint((cat?.color || "#999"), "14"), display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>{cat ? <DI2 id={cat.id} accent={cat.neon || cat.color} size={22} /> : <span style={{ fontSize: 22 }}>❓</span>}</div><div style={{ flex: 1, minWidth: 0, overflow: "hidden" }}><div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}><span style={{ fontSize: 14, fontWeight: 600, color: "var(--text)", fontFamily: "var(--font-h)", minWidth: 0, maxWidth: "100%", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{cat?.name || "Unknown"}</span>{isE && <span style={{ fontSize: 7, lineHeight: "11px", fontFamily: "var(--font-h)", fontWeight: 600, color: isFix(it) ? "var(--acc2)" : "var(--warn)", background: isFix(it) ? "#A78BFA15" : "#FBBF2415", padding: "1px 5px", borderRadius: 3 }}>{isFix(it) ? "FIXED" : "FLEX"}</span>}{w && <span style={{ fontSize: 9, lineHeight: "11px", fontFamily: "var(--font-h)", fontWeight: 600, color: w.color, background: tint(w.color, "18"), padding: "2px 6px", borderRadius: 4, display: "inline-flex", alignItems: "center", gap: 2 }}><DI2 id={w.id} accent={w.neon || w.color} size={10} /></span>}{isE && it.walletId === "__tracked__" && <span title="Logged for the event ledger — not paid from your wallets" style={{ fontSize: 8, fontFamily: "var(--font-h)", fontWeight: 700, color: "var(--acc)", background: "#7B8CDE18", padding: "2px 6px", borderRadius: 4, letterSpacing: "0.3px" }}>PAID BY {(it.paidBy || "?").toUpperCase()}</span>}</div><div onClick={dispNote(it.note) ? toggleNote : undefined} style={{ fontSize: 12, color: "var(--muted)", fontFamily: "var(--font-b)", marginTop: 2, cursor: dispNote(it.note) ? "pointer" : "default", ...noteStyle }}>{evT && <span style={{ fontWeight: 600, color: "var(--ts)" }}>{evT} · </span>}{dl(it.date)}{(() => { const dn = dispNote(it.note); return dn ? " · " + dn : ""; })()}</div>{fxMeta && <div style={{ fontSize: 10, color: "var(--acc)", fontFamily: "var(--font-h)", fontWeight: 600, marginTop: 3, letterSpacing: "0.3px" }}>{fxMeta.currency} {fxMeta.originalAmount} @ {Number(fxMeta.rateUsed).toFixed(2)}</div>}
    {(isE || isI) && it.receipt_url && (() => { let urls; try { urls = JSON.parse(it.receipt_url); if (!Array.isArray(urls)) urls = [it.receipt_url]; } catch { urls = [it.receipt_url]; } return <div style={{ marginTop: 3, display: "flex", gap: 8, flexWrap: "wrap" }}>{urls.map((u, i) => { const isPdf = typeof u === "string" && (u.startsWith("data:application/pdf") || u.toLowerCase().endsWith(".pdf")); return <a key={i} href={u} target="_blank" rel="noopener noreferrer" style={{ fontSize: 10, color: "var(--pos)", fontFamily: "var(--font-h)", fontWeight: 600, textDecoration: "none", display: "inline-flex", alignItems: "center", gap: 3 }}>{isPdf ? <FilePdf size={12} /> : <Receipt size={12} />}{urls.length > 1 ? `${isPdf ? "PDF" : "Receipt"} ${i + 1}` : (isPdf ? "PDF" : "Receipt")}</a>; })}</div>; })()}</div><div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 6, flexShrink: 0 }}><div style={{ fontFamily: "var(--font-h)", fontWeight: 600, fontSize: 15, color: isE ? "var(--neg)" : "var(--pos)", whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>{isE ? "−" : "+"}{fmt(it.amount)}</div><div style={{ display: "flex", alignItems: "center", gap: 12 }}>{oEd && <button onClick={() => oEd(it)} title="Edit" aria-label="Edit" style={{ background: "none", border: "none", color: "var(--muted)", cursor: "pointer", opacity: 0.45, flexShrink: 0, padding: "0 2px", display: "flex" }}><IconPencil size={14} /></button>}<button onClick={() => od(it.id, it.type)} style={{ background: "none", border: "none", color: "var(--muted)", cursor: "pointer", fontSize: 14, opacity: 0.35, flexShrink: 0, padding: "0 2px", lineHeight: 1 }}>✕</button></div></div></div>
});

// ── EDIT A LOGGED TRANSACTION ───────────────────────────────────────────────
// History used to be a delete-only surface: the only way to fix a wrong amount
// or category was to delete the row and type it again, which loses its
// created_at (so it jumps to the top of history, out of its place in the
// balance trail) and, for an expense, throws away the correction the category
// model should have learned from.
//
// Deliberately narrow: amount, category/source, wallet, date and note. That is
// every field you can get wrong while typing fast, and nothing that would
// silently restructure the ledger. What is NOT editable is as considered as
// what is — a group expense with live IOUs sends you to the event that owns
// them, because changing its amount has to regenerate every split, which is
// `saveExpEdit`'s job in the Events tab, not a history row's.
// Small yes/no sheet for a step that can't be taken back with one tap (or
// that would surprise you if a stray tap did it): deleting a logged entry,
// removing a wallet.
function ConfirmM({ title, body, confirmLabel = "Delete", danger = true, onConfirm, onClose }) {
  useLockBodyScroll();
  return <div role="dialog" aria-modal="true" aria-label={title} onClick={onClose} style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)", zIndex: 210, display: "flex", alignItems: "flex-end", justifyContent: "center" }}><div onClick={e => e.stopPropagation()} style={{ background: "var(--card)", borderRadius: "20px 20px 0 0", padding: "24px 22px calc(22px + env(safe-area-inset-bottom))", width: "100%", maxWidth: 430, textAlign: "left" }}>
    <div style={{ fontFamily: "var(--font-h)", fontSize: 16, fontWeight: 700, color: "var(--text)", marginBottom: 6 }}>{title}</div>
    {body && <p style={{ fontSize: 13, color: "var(--muted)", fontFamily: "var(--font-b)", margin: "0 0 18px", lineHeight: 1.5 }}>{body}</p>}
    <div style={{ display: "flex", gap: 10 }}>
      <button onClick={onClose} style={{ flex: 1, padding: "13px", borderRadius: 12, border: "1.5px solid var(--border)", background: "transparent", color: "var(--text)", fontFamily: "var(--font-h)", fontSize: 14, fontWeight: 600, cursor: "pointer" }}>Cancel</button>
      <button onClick={() => { onConfirm(); onClose(); }} style={{ flex: 1, padding: "13px", borderRadius: 12, border: "none", background: danger ? "var(--danger)" : "var(--acc)", color: "#fff", fontFamily: "var(--font-h)", fontSize: 14, fontWeight: 700, cursor: "pointer" }}>{confirmLabel}</button>
    </div>
  </div></div>;
}

function EditTxM({ item: it, categories: cats, incomeSources: isrc, wallets: wl, blockedReason, onSave, onClose }) {
  useLockBodyScroll();
  const isE = it.type === "expense", isI = it.type === "income", isTr = it.type === "transfer";
  const [amt, sAmt] = useState(String(it.amount ?? ""));
  const [catId, sCat] = useState(isI ? (it.sourceId || "") : (it.categoryId || ""));
  const [wid, sW] = useState(it.walletId || (isE ? "upi_lite" : "bank"));
  const [fromW, sFromW] = useState(it.fromWallet || "");
  const [toW, sToW] = useState(it.toWallet || "");
  const [date, sDate] = useState(it.date || localDateKey());
  const [note, sNote] = useState(dispNote(it.note) || "");
  const [saving, sSaving] = useState(false);
  const accent = isI ? "var(--pos)" : isTr ? "var(--acc)" : "var(--neg)";
  // Income can never land in UPI Lite (addI refuses it), so it is never offered
  // — the same rule the add form and the settle sheets follow.
  const walletList = isI ? wl.filter(w => !isUpiLite(w, wl)) : wl;
  const list = isI ? isrc : cats;
  const parsed = parseAmount(amt);
  const valid = Number.isFinite(parsed) && parsed > 0 && (!isTr || (fromW && toW && fromW !== toW));
  const lbl = { fontFamily: "var(--font-h)", fontSize: 10, color: "var(--muted)", letterSpacing: "0.1em", fontWeight: 700, marginBottom: 7, display: "block", textTransform: "uppercase" };
  const field = { width: "100%", padding: "11px 12px", borderRadius: 11, border: "1.5px solid var(--border)", background: "var(--bg)", color: "var(--text)", fontSize: 13, fontFamily: "var(--font-b)", outline: "none", boxSizing: "border-box" };
  const submit = () => {
    if (!valid || saving) return;
    sSaving(true);
    const patch = isTr
      ? { amount: amt, date, note, fromWallet: fromW, toWallet: toW }
      : isI
        ? { amount: amt, date, note, walletId: wid, sourceId: catId }
        : { amount: amt, date, note, walletId: wid, categoryId: catId };
    // The handler returns false on a refused edit (overdraw, UPI Lite cap) and
    // toasts why. Keep the sheet OPEN in that case: the amount, wallet and date
    // the user typed are the only things they can change to act on the error,
    // and closing throws all three away — the bug the settle sheets already fixed.
    const ok = onSave(it.id, it.type, patch);
    sSaving(false);
    if (ok !== false) onClose();
  };
  return <div onClick={e => { if (e.target === e.currentTarget) onClose(); }} style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)", zIndex: 200, display: "flex", alignItems: "flex-end", justifyContent: "center" }}>
    <div onClick={e => e.stopPropagation()} style={{ background: "var(--card)", borderRadius: "22px 22px 0 0", width: "100%", maxWidth: 430, padding: "18px 20px calc(20px + env(safe-area-inset-bottom))", maxHeight: "88%", overflowY: "auto" }}>
      <div style={{ width: 36, height: 4, borderRadius: 2, background: "var(--border)", margin: "0 auto 14px" }} />
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 16 }}>
        <div style={{ fontFamily: "var(--font-h)", fontSize: 15, fontWeight: 700, color: "var(--text)" }}>Edit {isTr ? "transfer" : isI ? "income" : "expense"}</div>
        <button onClick={onClose} aria-label="Close" style={{ width: 28, height: 28, borderRadius: "50%", background: "var(--bg)", border: "none", cursor: "pointer", fontSize: 14, color: "var(--muted)" }}>✕</button>
      </div>

      {blockedReason ? <>
        <p style={{ fontSize: 12.5, color: "var(--text)", fontFamily: "var(--font-b)", lineHeight: 1.6, margin: "0 0 16px" }}>{blockedReason}</p>
        <button onClick={onClose} style={{ width: "100%", padding: "13px", border: "none", borderRadius: 13, background: "var(--bg)", color: "var(--muted)", fontFamily: "var(--font-h)", fontSize: 13, fontWeight: 700, cursor: "pointer" }}>Got it</button>
      </> : <>
        <label style={lbl}>Amount ({CUR})</label>
        <input type="number" inputMode="decimal" value={amt} onChange={e => sAmt(e.target.value)} style={{ ...field, fontSize: 26, fontWeight: 700, fontFamily: "var(--font-h)", textAlign: "center", padding: "13px", color: accent, borderColor: accent, marginBottom: 16 }} />

        {!isTr && <>
          <label style={lbl}>{isI ? "Source" : "Category"}</label>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 16 }}>{list.map(c => { const on = catId === c.id; return <button key={c.id} onClick={() => sCat(c.id)} style={{ padding: "7px 12px", borderRadius: 9, fontSize: 12, fontFamily: "var(--font-b)", border: `1.5px solid ${on ? c.color : "var(--border)"}`, background: on ? tint(c.color, "18") : "var(--card)", color: on ? c.color : "var(--ts)", cursor: "pointer", display: "flex", alignItems: "center", gap: 5 }}><DI2 id={c.id} accent={c.neon || c.color} size={13} />{c.name}</button>; })}</div>
          <label style={lbl}>{isI ? "Received into" : "Paid from"}</label>
          <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>{walletList.map(w => { const on = wid === w.id; return <button key={w.id} onClick={() => sW(w.id)} style={{ flex: 1, padding: "10px 6px", borderRadius: 12, display: "flex", flexDirection: "column", alignItems: "center", gap: 4, border: `2px solid ${on ? w.color : "var(--border)"}`, background: on ? tint(w.color, "15") : "var(--card)", cursor: "pointer" }}><DI2 id={w.id} accent={w.neon || w.color} size={16} /><span style={{ fontSize: 10, fontFamily: "var(--font-h)", fontWeight: on ? 700 : 500, color: on ? w.color : "var(--muted)" }}>{w.name}</span></button>; })}</div>
        </>}

        {isTr && <>
          <label style={lbl}>From</label>
          <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>{wl.map(w => { const on = fromW === w.id; return <button key={w.id} onClick={() => sFromW(w.id)} style={{ flex: 1, padding: "10px 6px", borderRadius: 12, display: "flex", flexDirection: "column", alignItems: "center", gap: 4, border: `2px solid ${on ? w.color : "var(--border)"}`, background: on ? tint(w.color, "15") : "var(--card)", cursor: "pointer", opacity: toW === w.id ? 0.4 : 1 }}><DI2 id={w.id} accent={w.neon || w.color} size={16} /><span style={{ fontSize: 10, fontFamily: "var(--font-h)", fontWeight: on ? 700 : 500, color: on ? w.color : "var(--muted)" }}>{w.name}</span></button>; })}</div>
          <label style={lbl}>To</label>
          <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>{wl.map(w => { const on = toW === w.id; return <button key={w.id} onClick={() => sToW(w.id)} style={{ flex: 1, padding: "10px 6px", borderRadius: 12, display: "flex", flexDirection: "column", alignItems: "center", gap: 4, border: `2px solid ${on ? w.color : "var(--border)"}`, background: on ? tint(w.color, "15") : "var(--card)", cursor: "pointer", opacity: fromW === w.id ? 0.4 : 1 }}><DI2 id={w.id} accent={w.neon || w.color} size={16} /><span style={{ fontSize: 10, fontFamily: "var(--font-h)", fontWeight: on ? 700 : 500, color: on ? w.color : "var(--muted)" }}>{w.name}</span></button>; })}</div>
        </>}

        <label style={lbl}>Date</label>
        <input type="date" value={date} onChange={e => sDate(e.target.value)} max={localDateKey()} style={{ ...field, marginBottom: 14 }} />
        <label style={lbl}>Note</label>
        <input value={note} onChange={e => sNote(e.target.value)} placeholder="Optional" style={{ ...field, marginBottom: 18 }} />

        <div style={{ display: "flex", gap: 8 }}>
          <button onClick={onClose} style={{ flex: 1, padding: "13px", border: "1.5px solid var(--border)", borderRadius: 13, background: "var(--card)", color: "var(--muted)", fontFamily: "var(--font-h)", fontSize: 13, fontWeight: 600, cursor: "pointer" }}>Cancel</button>
          <button onClick={submit} disabled={!valid || saving} style={{ flex: 2, padding: "13px", border: "none", borderRadius: 13, background: valid ? accent : "var(--border)", color: "#fff", fontFamily: "var(--font-h)", fontSize: 13, fontWeight: 700, cursor: valid ? "pointer" : "default", opacity: saving ? 0.6 : 1 }}>Save changes</button>
        </div>
      </>}
    </div>
  </div>;
}

function CalM({ wallet: w, currentBal: cb, onSave: os, onClose: cl, onViewLedger: ovl }) {
  useLockBodyScroll();
  const [v, sV] = useState(String(roundMoney(cb)));
  const [note, sNote] = useState("");
  const numV = Number(v) || 0;
  const isUL = isUpiLite(w);
  const overCap = isUL && numV > 5000;
  const isNeg = numV < 0;
  const gap = roundMoney(numV - roundMoney(cb));
  const gapPos = gap > 0;
  return <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)", zIndex: 200, display: "flex", alignItems: "flex-end", justifyContent: "center" }} onClick={cl}><div onClick={e => e.stopPropagation()} style={{ background: "var(--card)", borderRadius: "20px 20px 0 0", padding: 28, width: "100%", maxWidth: 430 }}><div style={{ fontFamily: "var(--font-h)", fontSize: 16, fontWeight: 700, color: "var(--text)", marginBottom: 6, display: "flex", alignItems: "center", gap: 8 }}><DI2 id={w.id} accent={w.neon || w.color} size={20} /> Reconcile {w.name}</div><p style={{ fontSize: 13, color: "var(--muted)", fontFamily: "var(--font-b)", marginBottom: 16, lineHeight: 1.5 }}>NOMAD balance: <strong>{fmt(roundMoney(cb))}</strong>. Enter your actual balance from your bank or UPI app.{isUL && " UPI Lite max ₹5000 (RBI)."}</p><label style={ls}>Actual Balance ({CUR})</label><input type="number" value={v} onChange={e => sV(e.target.value)} style={{ ...is, fontSize: 28, fontWeight: 700, fontFamily: "var(--font-h)", textAlign: "center", padding: "16px", color: (overCap || isNeg) ? "var(--danger)" : w.color, borderColor: (overCap || isNeg) ? "var(--danger)" : w.color, marginBottom: 8 }} />{overCap && <p style={{ fontSize: 11, color: "var(--danger)", marginBottom: 6, fontFamily: "var(--font-h)", fontWeight: 600 }}>Exceeds ₹5000 UPI Lite cap</p>}{isNeg && <p style={{ fontSize: 11, color: "var(--danger)", marginBottom: 6, fontFamily: "var(--font-h)", fontWeight: 600 }}>Cannot be negative</p>}{gap !== 0 && !overCap && !isNeg && <div style={{ fontSize: 12, fontFamily: "var(--font-h)", fontWeight: 700, color: gapPos ? "var(--pos)" : "var(--danger)", background: gapPos ? "#6BAA7515" : "#D4726A15", borderRadius: 8, padding: "7px 14px", marginBottom: 10, textAlign: "center" }}>Adjustment: {gapPos ? "+" : ""}{fmt(gap)} will be logged</div>}<input value={note} onChange={e => sNote(e.target.value)} placeholder="Reason (optional): bank charge, missed UPI, cash ATM…" style={{ ...is, fontSize: 12, marginBottom: 16, color: "var(--text)" }} />{ovl && <button onClick={ovl} style={{ width: "100%", padding: "10px", marginBottom: 12, border: "1px dashed var(--border)", borderRadius: 10, background: "transparent", color: "var(--muted)", fontFamily: "var(--font-h)", fontSize: 12, fontWeight: 600, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", gap: 6 }}><IconHistory size={13} />View running balance to find a mismatch</button>}<div style={{ display: "flex", gap: 10 }}><button onClick={cl} style={{ flex: 1, padding: 14, border: "1.5px solid var(--border)", borderRadius: 12, background: "transparent", color: "var(--muted)", fontFamily: "var(--font-h)", fontSize: 14, cursor: "pointer" }}>Cancel</button><button disabled={overCap || isNeg} onClick={() => { os(numV, note); cl(); }} style={{ flex: 2, padding: 14, border: "none", borderRadius: 12, background: (overCap || isNeg) ? "#ccc" : w.color, color: "#fff", fontFamily: "var(--font-h)", fontSize: 14, cursor: (overCap || isNeg) ? "not-allowed" : "pointer", fontWeight: 700 }}>{gap === 0 ? "Verify ✓" : "Set Balance"}</button></div></div></div>
}
function RecountM({ wallet: w, currentBal: cb, onClose: cl }) {
  useLockBodyScroll();
  const DENOMS = [500, 200, 100, 50, 20, 10, 5, 2, 1];
  const STORE = "nomad-cash-counts";
  const [counts, sCounts] = useState(() => { try { const s = JSON.parse(localStorage.getItem(STORE) || "{}"); return Object.fromEntries(DENOMS.map(d => [d, s[d] || 0])); } catch { return Object.fromEntries(DENOMS.map(d => [d, 0])); } });
  const [savedAt, setSavedAt] = useState(() => { try { return JSON.parse(localStorage.getItem(STORE + "-ts") || "null"); } catch { return null; } });
  const counted = DENOMS.reduce((s, d) => s + d * counts[d], 0);
  const gap = roundMoney(counted - roundMoney(cb));
  const isShort = gap < 0;
  const adj = (d, n) => sCounts(p => { const next = { ...p, [d]: Math.max(0, (p[d] || 0) + n) }; try { localStorage.setItem(STORE, JSON.stringify(next)); } catch {} return next; });
  const save = () => { try { localStorage.setItem(STORE, JSON.stringify(counts)); const ts = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }); localStorage.setItem(STORE + "-ts", JSON.stringify(ts)); setSavedAt(ts); } catch {} };
  const reset = () => { sCounts(Object.fromEntries(DENOMS.map(d => [d, 0]))); try { localStorage.removeItem(STORE); localStorage.removeItem(STORE + "-ts"); setSavedAt(null); } catch {} };
  return <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)", zIndex: 200, display: "flex", alignItems: "flex-end", justifyContent: "center" }} onClick={cl}><div onClick={e => e.stopPropagation()} style={{ background: "var(--card)", borderRadius: "20px 20px 0 0", padding: "20px 20px 24px", width: "100%", maxWidth: 430, maxHeight: "88vh", overflowY: "auto" }}><div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 4 }}><div style={{ fontFamily: "var(--font-h)", fontSize: 16, fontWeight: 700, color: "var(--text)", display: "flex", alignItems: "center", gap: 6 }}><Hash size={16} weight="bold" />Count Cash</div><button onClick={reset} style={{ background: "none", border: "none", color: "var(--muted)", fontFamily: "var(--font-h)", fontSize: 11, cursor: "pointer", padding: "2px 6px", opacity: 0.7 }}>Reset</button></div><p style={{ fontSize: 12, color: "var(--muted)", fontFamily: "var(--font-b)", marginBottom: 14, lineHeight: 1.4 }}>App shows <strong>{fmt(roundMoney(cb))}</strong>.{savedAt ? <span> Last saved {savedAt}.</span> : " Tap + for each note."}</p>{DENOMS.map(d => { const cnt = counts[d]; return <div key={d} style={{ display: "flex", alignItems: "center", paddingBottom: 8, marginBottom: 8, borderBottom: "1px solid var(--border)", opacity: cnt === 0 ? 0.4 : 1 }}><span style={{ fontFamily: "var(--font-h)", fontWeight: 700, fontSize: 14, color: "var(--text)", width: 48 }}>₹{d}</span><div style={{ display: "flex", alignItems: "center", marginLeft: "auto" }}><button onClick={() => adj(d, -1)} style={{ width: 34, height: 34, border: "1.5px solid var(--border)", borderRadius: "8px 0 0 8px", background: "var(--bg)", color: "var(--muted)", fontSize: 18, cursor: "pointer", fontWeight: 700, lineHeight: 1 }}>−</button><div style={{ width: 42, height: 34, border: "1.5px solid var(--border)", borderLeft: "none", borderRight: "none", display: "flex", alignItems: "center", justifyContent: "center", fontFamily: "var(--font-h)", fontWeight: 700, fontSize: 15, color: "var(--text)", background: "var(--bg)" }}>{cnt}</div><button onClick={() => adj(d, 1)} style={{ width: 34, height: 34, border: `1.5px solid ${cnt > 0 ? w.color : "var(--border)"}`, borderRadius: "0 8px 8px 0", background: cnt > 0 ? tint(w.color, "18") : "var(--bg)", color: cnt > 0 ? w.color : "var(--muted)", fontSize: 18, cursor: "pointer", fontWeight: 700, lineHeight: 1 }}>+</button></div><span style={{ fontFamily: "var(--font-h)", fontSize: 12, fontWeight: 600, color: "var(--text)", width: 60, textAlign: "right", visibility: cnt > 0 ? "visible" : "hidden" }}>{fmt(d * cnt)}</span></div>; })}<div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "10px 0 6px", borderTop: "2px solid var(--border)", marginTop: 4 }}><span style={{ fontFamily: "var(--font-h)", fontWeight: 600, fontSize: 13, color: "var(--muted)" }}>Counted</span><span style={{ fontFamily: "var(--font-h)", fontWeight: 700, fontSize: 20, color: "var(--text)" }}>{fmt(counted)}</span></div>{gap !== 0 && counted > 0 && <div style={{ fontSize: 12, fontFamily: "var(--font-h)", fontWeight: 700, color: isShort ? "var(--neg)" : "var(--pos)", background: isShort ? "#E07A5F15" : "#6BAA7515", borderRadius: 8, padding: "7px 14px", margin: "8px 0 4px", textAlign: "center" }}>{isShort ? `${fmt(Math.abs(gap))} short` : `${fmt(gap)} extra`}</div>}<div style={{ display: "flex", gap: 10, marginTop: 14 }}><button onClick={cl} style={{ flex: 1, padding: 14, border: "1.5px solid var(--border)", borderRadius: 12, background: "transparent", color: "var(--muted)", fontFamily: "var(--font-h)", fontSize: 14, cursor: "pointer" }}>Close</button><button onClick={() => { save(); cl(); }} style={{ flex: 2, padding: 14, border: "none", borderRadius: 12, background: w.color, color: "#fff", fontFamily: "var(--font-h)", fontSize: 14, fontWeight: 700, cursor: "pointer" }}>Save Count</button></div></div></div>;
}

// Single-wallet, all-history running-balance ledger. Unlike the History
// timeline (month-filtered, all wallets mixed), this lists every transaction
// touching ONE wallet newest-first with the balance after each — so you can
// line it up against a bank/UPI statement and spot the entry you forgot to log.
function LedgerM({ wallet: w, rows, curBal, onReconcile, lastVerifyLabel, onClose: cl }) {
  useLockBodyScroll();
  // Rows carry `verified` (computed by the parent from the wallet's last
  // reconcile): everything at/before your last verify shows a green check,
  // anything logged since shows none. No tapping — verifying the wallet is
  // what stamps the rows. Only reserve the badge gutter when something is
  // actually verified, so an un-reconciled wallet looks exactly as before.
  const anyVerified = rows.some(r => r.verified);
  return <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)", zIndex: 200, display: "flex", alignItems: "flex-end", justifyContent: "center" }} onClick={cl}>
    <div onClick={e => e.stopPropagation()} style={{ background: "var(--card)", borderRadius: "20px 20px 0 0", padding: "20px 20px 24px", width: "100%", maxWidth: 430, maxHeight: "88vh", display: "flex", flexDirection: "column" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>{onReconcile && <button onClick={() => { hapticLight(); onReconcile(); }} aria-label="Back to reconcile" style={{ background: "none", border: "none", cursor: "pointer", color: "var(--muted)", fontSize: 22, lineHeight: 1, padding: "0 6px 0 0", fontFamily: "var(--font-h)" }}>←</button>}<DI2 id={w.id} accent={w.neon || w.color} size={20} /><div style={{ fontFamily: "var(--font-h)", fontSize: 16, fontWeight: 700, color: "var(--text)" }}>{w.name} · Running balance</div></div>
      <p style={{ fontSize: 12.5, color: "var(--muted)", fontFamily: "var(--font-b)", marginBottom: anyVerified ? 8 : 14, lineHeight: 1.5 }}>Compare top-down against your bank/UPI statement. The first row where NOMAD and your statement disagree is where an entry is missing. NOMAD balance: <strong style={{ color: w.color }}>{fmt(curBal)}</strong>.</p>
      {anyVerified && <div style={{ display: "flex", alignItems: "center", gap: 5, marginBottom: 12, fontSize: 11, color: "var(--pos)", fontFamily: "var(--font-h)", fontWeight: 600 }}><CheckCircle size={14} weight="fill" color="var(--pos)" />Verified through your last check{lastVerifyLabel ? ` · ${lastVerifyLabel}` : ""}</div>}
      <div style={{ flex: 1, overflowY: "auto", margin: "0 -4px" }}>
        {rows.length === 0 ? <div style={{ textAlign: "center", padding: "40px 20px", color: "var(--muted)", fontSize: 13 }}>No transactions on this wallet yet.</div> : rows.map((r, i) => <div key={r.id || i} style={{ display: "flex", alignItems: "center", gap: 8, padding: "9px 4px", borderBottom: i < rows.length - 1 ? "1px solid var(--border)" : "none" }}>
          {anyVerified && <div style={{ width: 18, flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", lineHeight: 0 }} title={r.verified ? "Verified against your last check" : "Logged since your last verify"}>{r.verified && <CheckCircle size={18} weight="fill" color="var(--pos)" />}</div>}
          <div style={{ flex: 1, minWidth: 0 }}><div style={{ fontFamily: "var(--font-h)", fontSize: 12.5, fontWeight: 600, color: "var(--text)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r.label}</div><div style={{ fontSize: 10.5, color: "var(--muted)", fontFamily: "var(--font-b)", marginTop: 1 }}>{dl(r.date)}{r.note ? " · " + r.note : ""}</div></div>
          <div style={{ textAlign: "right", flexShrink: 0 }}><div style={{ fontFamily: "var(--font-h)", fontSize: 12.5, fontWeight: 700, color: r.delta < 0 ? "var(--neg)" : "var(--pos)" }}>{r.delta < 0 ? "−" : "+"}{fmt(Math.abs(r.delta))}</div><div style={{ fontSize: 11, color: "var(--muted)", fontFamily: "var(--font-h)", fontWeight: 600, marginTop: 1 }}>= {fmt(r.after)}</div></div>
        </div>)}
      </div>
      <div style={{ display: "flex", gap: 10, marginTop: 16 }}>
        <button onClick={cl} style={{ flex: 1, padding: 14, border: "1.5px solid var(--border)", borderRadius: 12, background: "transparent", color: "var(--muted)", fontFamily: "var(--font-h)", fontSize: 14, cursor: "pointer" }}>Close</button>
        {onReconcile && <button onClick={onReconcile} style={{ flex: 2, padding: 14, border: "none", borderRadius: 12, background: w.color, color: "#fff", fontFamily: "var(--font-h)", fontSize: 14, fontWeight: 700, cursor: "pointer" }}>Reconcile this wallet</button>}
      </div>
    </div>
  </div>;
}

function RecEditPanel({ r, recCats, onSave, onClose, wallets: wl = WALLETS }) {
  useLockBodyScroll();
  const [d, sD] = useState({
    name: r.name, amount: String(r.amount),
    categoryId: r.categoryId, categoryName: r.categoryName || "",
    walletId: r.walletId || "bank", frequency: r.frequency,
    dayOfMonth: r.dayOfMonth || 1, intervalDays: r.intervalDays || 30,
    yearMonth: r.yearMonth || 1, yearDay: r.yearDay || 1,
    startDate: r.startDate,
  });
  const up = patch => sD(p => ({ ...p, ...patch }));
  const allCats = recCats.length ? recCats : RC;
  const rc = allCats.find(c => c.id === d.categoryId) || allCats[0];
  const accent = rc?.neon || rc?.color || "var(--acc2)";
  const save = () => {
    const a = roundMoney(d.amount);
    if (!d.name.trim() || !a || a <= 0) return;
    onSave({ name: d.name.trim(), amount: a, categoryId: d.categoryId, categoryName: d.categoryId === "other_rec" ? d.categoryName : null, walletId: d.walletId, frequency: d.frequency, dayOfMonth: d.frequency === "monthly" ? Number(d.dayOfMonth) : null, intervalDays: d.frequency === "custom" ? Number(d.intervalDays) : null, yearMonth: d.frequency === "yearly" ? Number(d.yearMonth) : null, yearDay: d.frequency === "yearly" ? Number(d.yearDay) : null, startDate: d.startDate });
  };
  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.55)", zIndex: 200, display: "flex", alignItems: "flex-end", justifyContent: "center" }} onClick={onClose}>
      <div onClick={e => e.stopPropagation()} style={{ background: "var(--card)", borderRadius: "22px 22px 0 0", width: "100%", maxWidth: 430, maxHeight: "88vh", display: "flex", flexDirection: "column", overflow: "hidden" }}>
        {/* drag handle */}
        <div style={{ display: "flex", justifyContent: "center", paddingTop: 12, paddingBottom: 4, flexShrink: 0 }}>
          <div style={{ width: 36, height: 4, borderRadius: 2, background: "var(--border)" }} />
        </div>
        {/* header */}
        <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 22px 14px", flexShrink: 0, borderBottom: "1px solid var(--border)" }}>
          <div style={{ width: 36, height: 36, borderRadius: 10, background: tint(accent, "20"), display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
            <DI2 id={rc?.id} accent={accent} size={18} />
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontFamily: "var(--font-h)", fontSize: 15, fontWeight: 700, color: "var(--text)" }}>Edit Recurring</div>
            <div style={{ fontSize: 11, color: "var(--muted)", fontFamily: "var(--font-b)", marginTop: 1 }}>{r.name}</div>
          </div>
          <button onClick={onClose} style={{ background: "none", border: "none", color: "var(--muted)", fontSize: 18, cursor: "pointer", lineHeight: 1, padding: "4px 6px" }}>✕</button>
        </div>
        {/* scrollable body */}
        <div style={{ overflowY: "auto", padding: "18px 22px", flex: 1, display: "flex", flexDirection: "column", gap: 14 }}>
          {/* Name + Amount */}
          <div style={{ display: "flex", gap: 10 }}>
            <div style={{ flex: 2 }}>
              <label style={ls}>Name</label>
              <input value={d.name} onChange={e => up({ name: e.target.value })} style={{ ...is }} />
            </div>
            <div style={{ flex: 1 }}>
              <label style={ls}>Amount</label>
              <input type="number" value={d.amount} onChange={e => up({ amount: e.target.value })} style={{ ...is, fontFamily: "var(--font-h)", fontWeight: 700, fontSize: 16, textAlign: "center", color: "var(--acc2)", borderColor: "#A78BFA66" }} />
            </div>
          </div>
          {/* Category */}
          <div>
            <label style={ls}>Category</label>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              {allCats.map(c => (
                <button key={c.id} onClick={() => up({ categoryId: c.id })} style={{ padding: "6px 12px", borderRadius: 9, fontSize: 12, fontFamily: "var(--font-b)", border: `1.5px solid ${d.categoryId === c.id ? c.color : "var(--border)"}`, background: d.categoryId === c.id ? tint(c.color, "20") : "var(--card)", color: d.categoryId === c.id ? c.color : "var(--ts)", cursor: "pointer", display: "flex", alignItems: "center", gap: 5, fontWeight: d.categoryId === c.id ? 600 : 400 }}>
                  <DI2 id={c.id} accent={c.neon || c.color} size={13} />{c.name}
                </button>
              ))}
            </div>
          </div>
          {/* Wallet */}
          <div>
            <label style={ls}>Wallet</label>
            <div style={{ display: "flex", gap: 8 }}>
              {wl.filter(w => !isUpiLite(w)).map(w => (
                <button key={w.id} onClick={() => up({ walletId: w.id })} style={{ flex: 1, padding: "10px 8px", borderRadius: 10, border: `1.5px solid ${d.walletId === w.id ? w.color : "var(--border)"}`, background: d.walletId === w.id ? tint(w.color, "18") : "var(--card)", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", gap: 6 }}>
                  <DI2 id={w.id} accent={w.neon || w.color} size={14} />
                  <span style={{ fontSize: 12, fontFamily: "var(--font-h)", fontWeight: d.walletId === w.id ? 700 : 400, color: d.walletId === w.id ? w.color : "var(--muted)" }}>{w.name}</span>
                </button>
              ))}
            </div>
          </div>
          {/* Frequency */}
          <div>
            <label style={ls}>Frequency</label>
            <div style={{ display: "flex", gap: 6 }}>
              {[{ id: "monthly", label: "Monthly" }, { id: "yearly", label: "Yearly" }, { id: "custom", label: "Every X Days" }].map(f => (
                <button key={f.id} onClick={() => up({ frequency: f.id })} style={{ flex: 1, padding: "9px 4px", borderRadius: 9, fontSize: 11, fontFamily: "var(--font-h)", border: `1.5px solid ${d.frequency === f.id ? "var(--acc2)" : "var(--border)"}`, background: d.frequency === f.id ? "#A78BFA18" : "var(--card)", color: d.frequency === f.id ? "var(--acc2)" : "var(--muted)", cursor: "pointer", fontWeight: 600 }}>{f.label}</button>
              ))}
            </div>
          </div>
          {d.frequency === "monthly" && (
            <div>
              <label style={ls}>Day of Month</label>
              <input type="number" min={1} max={31} value={d.dayOfMonth} onChange={e => up({ dayOfMonth: e.target.value })} style={{ ...is, textAlign: "center", fontFamily: "var(--font-h)", fontWeight: 600, fontSize: 16 }} />
            </div>
          )}
          {d.frequency === "yearly" && (
            <div style={{ display: "flex", gap: 10 }}>
              <div style={{ flex: 1 }}><label style={ls}>Month (1–12)</label><input type="number" min={1} max={12} value={d.yearMonth} onChange={e => up({ yearMonth: e.target.value })} style={{ ...is, textAlign: "center", fontFamily: "var(--font-h)", fontWeight: 600 }} /></div>
              <div style={{ flex: 1 }}><label style={ls}>Day</label><input type="number" min={1} max={31} value={d.yearDay} onChange={e => up({ yearDay: e.target.value })} style={{ ...is, textAlign: "center", fontFamily: "var(--font-h)", fontWeight: 600 }} /></div>
            </div>
          )}
          {d.frequency === "yearly" && (() => { const maxD = new Date(new Date().getFullYear(), Number(d.yearMonth), 0).getDate(); return Number(d.yearDay) > maxD ? <div style={{ fontSize: 11, color: "var(--neg)", marginTop: 4, marginBottom: 4 }}>{"Day " + d.yearDay + " → clamps to " + maxD + " in " + ["", "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(d.yearMonth)] + ". Bill fires on last available day."}</div> : null; })()}
          {d.frequency === "custom" && (
            <div>
              <label style={ls}>Every how many days?</label>
              <input type="number" min={1} value={d.intervalDays} onChange={e => up({ intervalDays: e.target.value })} style={{ ...is, textAlign: "center", fontFamily: "var(--font-h)", fontWeight: 600, fontSize: 16 }} />
            </div>
          )}
          <div>
            <label style={ls}>Start Date</label>
            <input type="date" value={d.startDate} onChange={e => up({ startDate: e.target.value })} style={{ ...is }} />
          </div>
        </div>
        {/* footer actions */}
        <div style={{ display: "flex", gap: 10, padding: "14px 22px", borderTop: "1px solid var(--border)", flexShrink: 0, paddingBottom: "max(14px, env(safe-area-inset-bottom))" }}>
          <button onClick={onClose} style={{ flex: 1, padding: 14, border: "1.5px solid var(--border)", borderRadius: 12, background: "transparent", color: "var(--muted)", fontFamily: "var(--font-h)", fontSize: 14, cursor: "pointer" }}>Cancel</button>
          <button onClick={save} style={{ flex: 2, padding: 14, border: "none", borderRadius: 12, background: "var(--acc2)", color: "#fff", fontFamily: "var(--font-h)", fontSize: 14, fontWeight: 700, cursor: "pointer" }}>Save Changes</button>
        </div>
      </div>
    </div>
  );
}

const EI = ["film", "food", "travel", "game", "shop", "music", "sport", "party", "study", "work"];
const PHICONS = { film: FilmSlate, food: ForkKnife, travel: Airplane, game: GameController, shop: ShoppingCart, music: MusicNote, sport: Trophy, party: Confetti, study: BookOpen, work: Briefcase };
function EvIcon({ id, size = 18 }) { const Icon = PHICONS[id]; if (!Icon) return <PushPin size={size} />; return <Icon size={size} /> }

function TopoBg() { return <div style={{ position: "absolute", inset: 0, zIndex: 0, overflow: "hidden", pointerEvents: "none" }}><svg viewBox="0 0 375 812" preserveAspectRatio="xMidYMid slice" style={{ width: "100%", height: "100%", opacity: 0.13 }} xmlns="http://www.w3.org/2000/svg"><ellipse cx="180" cy="300" rx="280" ry="180" fill="none" stroke="#7A6A50" strokeWidth="1"/><ellipse cx="180" cy="300" rx="240" ry="145" fill="none" stroke="#7A6A50" strokeWidth="1"/><ellipse cx="180" cy="300" rx="200" ry="112" fill="none" stroke="#7A6A50" strokeWidth="1"/><ellipse cx="180" cy="300" rx="160" ry="82" fill="none" stroke="#7A6A50" strokeWidth="1"/><ellipse cx="180" cy="300" rx="120" ry="55" fill="none" stroke="#7A6A50" strokeWidth="1"/><ellipse cx="180" cy="300" rx="80" ry="32" fill="none" stroke="#7A6A50" strokeWidth="1"/><ellipse cx="180" cy="300" rx="42" ry="14" fill="none" stroke="#7A6A50" strokeWidth="1"/><ellipse cx="300" cy="560" rx="220" ry="160" fill="none" stroke="#7A6A50" strokeWidth="1"/><ellipse cx="300" cy="560" rx="185" ry="128" fill="none" stroke="#7A6A50" strokeWidth="1"/><ellipse cx="300" cy="560" rx="148" ry="98" fill="none" stroke="#7A6A50" strokeWidth="1"/><ellipse cx="300" cy="560" rx="112" ry="70" fill="none" stroke="#7A6A50" strokeWidth="1"/><ellipse cx="300" cy="560" rx="76" ry="46" fill="none" stroke="#7A6A50" strokeWidth="1"/><ellipse cx="300" cy="560" rx="42" ry="24" fill="none" stroke="#7A6A50" strokeWidth="1"/><ellipse cx="340" cy="140" rx="130" ry="90" fill="none" stroke="#7A6A50" strokeWidth="1"/><ellipse cx="340" cy="140" rx="100" ry="66" fill="none" stroke="#7A6A50" strokeWidth="1"/><ellipse cx="340" cy="140" rx="70" ry="44" fill="none" stroke="#7A6A50" strokeWidth="1"/><ellipse cx="340" cy="140" rx="42" ry="26" fill="none" stroke="#7A6A50" strokeWidth="1"/><ellipse cx="340" cy="140" rx="20" ry="12" fill="none" stroke="#7A6A50" strokeWidth="1"/><ellipse cx="40" cy="700" rx="180" ry="130" fill="none" stroke="#7A6A50" strokeWidth="1"/><ellipse cx="40" cy="700" rx="140" ry="98" fill="none" stroke="#7A6A50" strokeWidth="1"/><ellipse cx="40" cy="700" rx="100" ry="68" fill="none" stroke="#7A6A50" strokeWidth="1"/><ellipse cx="40" cy="700" rx="62" ry="40" fill="none" stroke="#7A6A50" strokeWidth="1"/><ellipse cx="40" cy="700" rx="30" ry="18" fill="none" stroke="#7A6A50" strokeWidth="1"/><path d="M 60 300 Q 120 260 180 300 Q 240 340 310 310" fill="none" stroke="#7A6A50" strokeWidth="1"/><path d="M 40 380 Q 130 340 200 370 Q 280 405 350 370" fill="none" stroke="#7A6A50" strokeWidth="1"/><path d="M 20 460 Q 110 420 190 445 Q 270 470 360 440" fill="none" stroke="#7A6A50" strokeWidth="1"/><path d="M 100 180 Q 160 155 220 175 Q 290 200 350 185" fill="none" stroke="#7A6A50" strokeWidth="1"/></svg></div>; }

function AnimNum({ value, money = true, dur = 650 }) {
  const [disp, setDisp] = useState(0);
  const prevRef = useRef(0);
  useEffect(() => {
    const from = prevRef.current, to = Number(value) || 0;
    if (from === to) return;
    prevRef.current = to;
    const t0 = performance.now();
    let raf;
    const tick = now => {
      const p = Math.min(1, (now - t0) / dur);
      const e = 1 - Math.pow(1 - p, 3);
      setDisp(roundMoney(from + (to - from) * e));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, dur]);
  return <>{money ? fmt(disp) : String(Math.round(disp))}</>;
}

function Events({ events: evs, expenses: ex, splits: sp, settlements: stl, categories: cats, wallets: wl = WALLETS, staleByEvent = {}, edgeResolved = {}, onResolveEdge = () => {}, onCreate: oC, onAddExp: oE, onAddSplit: oS, onSettleSplit: oSS, onSettleEventNet: oSEN, onDeleteSplit: oDS, onSkipSplit: oSK = () => {}, onUnskipSplit: oUnskip = () => {}, onDeleteExp: oDE, onEditExp: oEditExp = () => {}, onEditSplit: oEditSplit = () => {}, onMarkDone: oMD, onReopen: oRO, onDelete: oD, onUpdate: oU, onToast: showT = () => {}, dm = false }) {
  const [view, sV] = useState("list"), [selId, sSel] = useState(null), [nn, sNN] = useState(""), [ne, sNE] = useState("film"), [evType, sEvType] = useState("solo"), [evParts, sEvParts] = useState([""]), [evTab, sEvTab] = useState("active"), [evSearch, sEvSearch] = useState("");
  const evRows = useMemo(() => {
    const byEvent = new Map();
    const touch = (id) => { if (!byEvent.has(id)) byEvent.set(id, { text: [], amounts: [] }); return byEvent.get(id); };
    evs.forEach(e => { const r = touch(e.id); r.text.push(e.name, ...(e.participants || [])); });
    ex.forEach(e => { if (!e.eventId || !byEvent.has(e.eventId)) return; const r = byEvent.get(e.eventId); r.text.push(e.note, cats.find(c => c.id === e.categoryId)?.name); r.amounts.push(Number(e.amount) || 0); });
    sp.forEach(x => { if (!x.eventId || x.deleted_at || !byEvent.has(x.eventId)) return; const r = byEvent.get(x.eventId); r.text.push(x.name, x.note); r.amounts.push(Number(x.amount) || 0); });
    byEvent.forEach((r, id) => { r.amounts.push(r.amounts.reduce((t, v) => t + v, 0)); byEvent.set(id, r); });
    return byEvent;
  }, [evs, ex, sp, cats]);
  const [ea, sEA] = useState(""), [ec, sEC] = useState(cats[0]?.id || ""), [ew, sEW] = useState(wl[0]?.id || "bank"), [en, sEN] = useState(""), [ePaidBy, sEPaidBy] = useState("me");
  // Group-expense split controls: who's included (exclusions only — empty = all),
  // equal vs custom-amount mode, and the per-person custom amounts.
  const [eSplitMode, sESplitMode] = useState("equal"), [eSplitExcl, sESplitExcl] = useState(() => new Set()), [eSplitAmts, sESplitAmts] = useState({});
  const [eEditId, sEEditId] = useState(null); // when set, the Add Expense sheet is editing this expense
  const [eIouEditId, sEIouEditId] = useState(null); // when set, the Add Split sheet is editing this manual IOU
  const resetSplitUI = () => { sESplitMode("equal"); sESplitExcl(new Set()); sESplitAmts({}); };
  const [sn, sSN] = useState(""), [sa, sSA] = useState(""), [sd, sSD] = useState("owed"), [stgt, sSTgt] = useState(null), [spNote, sSPNote] = useState("");
  const [bsMode, sBsM] = useState("equal"), [bsMine, sBsMine] = useState(1), [bsTotal, sBsT] = useState(""), [bsPpl, sBsP] = useState([{ name: "", amount: "" }]), [bsCat, sBsC] = useState(cats[0]?.id || ""), [bsW, sBsW] = useState(wl[0]?.id || "bank"), [bsNote, sBsN] = useState(""), [bsStep, sBsS] = useState(1);
  const [evDelConfirm, sEvDelConfirm] = useState(null);
  const [expDelId, sExpDelId] = useState(null); // expense pending delete-confirm
  const [doneConfirm, sDoneConfirm] = useState(false), [suTgt, sSuTgt] = useState(null), [suW, sSuW] = useState(null), [suAmt, sSuAmt] = useState(""), [suForgive, sSuForgive] = useState(false);
  const [editOpen, sEditOpen] = useState(false), [enName, sEnName] = useState(""), [enIcon, sEnIcon] = useState("film"), [enParts, sEnParts] = useState([]), [enNew, sEnNew] = useState("");
  const [nd, sND] = useState(localDateKey()), [enDate, sEnDate] = useState(""), [showSettled, sShowSettled] = useState(false);
  const [addSheet, sAddSheet] = useState(null);
  const fmtDate = d => { if (!d) return ""; const dt = new Date(d + "T00:00:00"), M = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]; return `${String(dt.getDate()).padStart(2, "0")} ${M[dt.getMonth()]} ${dt.getFullYear()}`; };
  const sel = evs.find(e => e.id === selId);
  const create = () => { if (!nn.trim()) { showT("Give the event a name", "error"); return; } const reserved = new Set(["you", "me"]); const parts = evType === "group" ? evParts.map(p => p.trim()).filter((p, i, arr) => p && !reserved.has(p.toLowerCase()) && arr.findIndex(x => x.toLowerCase() === p.toLowerCase()) === i) : []; if (evType === "group" && parts.length === 0) { showT("Add at least one participant for a group event", "error"); return; } const dateOk = /^\d{4}-\d{2}-\d{2}$/.test(nd) ? nd : localDateKey(); oC({ id: uid(), name: nn.trim(), emoji: ne, date: dateOk, status: "active", type: evType, participants: parts }); sNN(""); sNE("film"); sEvType("solo"); sEvParts([""]); sND(localDateKey()); sV("list") };
  // Shared split computation for add AND edit of a group expense. Resolves the
  // payer, validates the chosen split, and returns { splitWith, payer,
  // paidByField } — or { error } for the toast. Equal/custom/subset all flow
  // through here so add and edit can never drift apart.
  const computeExpSplit = (a) => {
    const isGrp = sel.type === "group";
    const partsList = isGrp ? (sel.participants || []).filter((v, i, arr) => v && v.trim() && arr.findIndex(x => x.toLowerCase() === v.toLowerCase()) === i) : [];
    const payer = isGrp ? (ePaidBy === "me" ? "You" : (partsList.find(p => p.toLowerCase() === String(ePaidBy).toLowerCase()) || "You")) : undefined;
    const paidByField = isGrp ? (payer === "You" ? "me" : payer) : undefined;
    let splitWith = null;
    if (isGrp && partsList.length > 0) {
      const allP = ["You", ...partsList];
      const included = allP.filter(p => !eSplitExcl.has(p));
      if (included.length === 0) return { error: "Pick at least one person to split with" };
      if (eSplitMode === "custom") {
        const map = {}; let sum = 0;
        for (const p of included) { const v = parseAmount(eSplitAmts[p] ?? ""); const val = Number.isFinite(v) && v > 0 ? roundMoney(v) : 0; map[p] = val; sum = roundMoney(sum + val); }
        if (Math.abs(sum - a) > 0.05) return { error: `Custom shares add up to ${fmt(sum)}, not ${fmt(a)}` };
        splitWith = map;
      } else {
        const eq = distributeAmount(a, included.length);
        splitWith = Object.fromEntries(included.map((p, i) => [p, eq[i] || 0]));
      }
    }
    return { splitWith, payer, paidByField, isGrp };
  };
  // Create the auto-IOUs for a group expense from its split breakdown. When you
  // paid, each included person owes you their share; when someone else paid, only
  // YOUR share is tracked as a debt to them.
  const makeExpIOUs = (gid, splitWith, payer, noteBase) => {
    if (!splitWith) return;
    if (payer === "You") {
      Object.entries(splitWith).forEach(([person, share]) => { if (person === "You" || !(share > 0)) return; oS({ id: uid(), name: person, amount: share, direction: "owed", settled: false, eventId: sel.id, groupId: gid, note: `Auto: ${noteBase}` }); });
    } else {
      const yourShare = splitWith["You"] || 0;
      if (yourShare > 0) oS({ id: uid(), name: payer, amount: yourShare, direction: "owe", settled: false, eventId: sel.id, groupId: gid, note: `Auto: ${noteBase}` });
    }
  };
  // Save edits to an existing event expense: regenerates its auto-IOUs from the
  // new amount/split (clearing the old ones + their settlements via onEditExp).
  const saveExpEdit = () => {
    const exp = ex.find(e => e.id === eEditId); if (!exp) { showT("Expense not found", "error"); return false; }
    const a = parseAmount(ea); if (!Number.isFinite(a) || a <= 0) { showT("Enter a valid amount", "error"); return false; }
    const cs = computeExpSplit(a); if (cs.error) { showT(cs.error, "error"); return false; }
    const gid = exp.groupId || exp.id;
    // Keep the IOUs when the edit leaves them unchanged (a note, category or
    // wallet fix). Regenerating them on every save deleted the repayments
    // recorded against them — the cash left the wallet and the debt came back.
    // When the split really does change, refuse if any of them already carries
    // a payment or a write-off: silently throwing that history away is the one
    // outcome that cannot be right.
    const live = sp.filter(s => s.groupId === gid && !s.deleted_at);
    const keepIous = sameIouPlan(live, expenseIouPlan(cs.splitWith, cs.payer));
    if (!keepIous && live.some(s => s.settled || s.skipped || stl.some(x => x.splitId === s.id))) { showT("Payments are recorded against this expense's IOUs — delete those payments first to change its amount or split", "error"); return false; }
    const okE = oEditExp(eEditId, { amount: a, categoryId: ec, walletId: ew, note: en, paidBy: cs.paidByField || null, splitWith: cs.splitWith || null, ...(cs.splitWith ? { groupId: gid } : {}) }, { keepIous });
    if (okE === false) return false;
    if (!keepIous) makeExpIOUs(gid, cs.splitWith, cs.payer, (en || cats.find(c => c.id === ec)?.name || "Group expense").slice(0, 400));
    sEEditId(null); sEA(""); sEN(""); resetSplitUI();
    showT("Expense updated", "success");
    return true;
  };
  const openEditExp = (exp) => {
    sEEditId(exp.id); sEA(String(exp.amount)); sEC(exp.categoryId || cats[0]?.id || ""); sEW(exp.walletId && exp.walletId !== "__tracked__" ? exp.walletId : (wl[0]?.id || "bank")); sEN(exp.note || ""); sEPaidBy(!exp.paidBy || exp.paidBy === "me" ? "me" : exp.paidBy);
    const sw = exp.splitWith;
    if (sw && typeof sw === "object") {
      const allP = ["You", ...(sel.participants || []).filter((v, i, arr) => v && v.trim() && arr.findIndex(x => x.toLowerCase() === v.toLowerCase()) === i)];
      const excl = new Set(allP.filter(p => !(Number(sw[p]) > 0)));
      const included = allP.filter(p => !excl.has(p));
      const eq = distributeAmount(exp.amount, Math.max(1, included.length));
      const isEqual = included.every((p, i) => Math.abs((Number(sw[p]) || 0) - (eq[i] || 0)) < 0.005);
      sESplitExcl(excl); sESplitMode(isEqual ? "equal" : "custom"); sESplitAmts(Object.fromEntries(included.map(p => [p, String(sw[p])])));
    } else { resetSplitUI(); }
    sAddSheet("expense");
  };
  const addExp = () => {
    const a = parseAmount(ea); if (!Number.isFinite(a) || a <= 0 || !sel) { showT("Enter a valid amount", "error"); return false; }
    const cs = computeExpSplit(a); if (cs.error) { showT(cs.error, "error"); return false; }
    const expId = uid();
    const ok = oE({ id: expId, amount: a, categoryId: ec, walletId: ew, note: en, date: localDateKey(), eventId: sel.id, ...(cs.paidByField ? { paidBy: cs.paidByField } : {}), ...(cs.splitWith ? { splitWith: cs.splitWith, groupId: expId } : {}) });
    if (ok !== false) {
      if (cs.splitWith) {
        const noteBase = (en || cats.find(c => c.id === ec)?.name || "Group expense").slice(0, 400);
        makeExpIOUs(expId, cs.splitWith, cs.payer, noteBase);
      }
      sEA(""); sEN(""); resetSplitUI();
      return true;
    }
    return false;
  };
  const addSplit = () => { const a = parseAmount(sa); if (!sn.trim() || !Number.isFinite(a) || a <= 0 || !sel) { if (!sn.trim()) showT("Enter a name", "error"); else if (sa) showT("Enter a valid amount", "error"); return false; } if (a > 10000000) { showT("Amount too large (max ₹1 crore)", "error"); return false; } if (eIouEditId) { oEditSplit(eIouEditId, { name: sn.trim(), amount: roundMoney(a), direction: sd, note: spNote || "" }); sEIouEditId(null); sSN(""); sSA(""); sSPNote(""); showT("IOU updated", "success"); return true; } oS({ id: uid(), name: sn.trim(), amount: roundMoney(a), direction: sd, settled: false, eventId: sel.id, note: spNote }); sSN(""); sSA(""); sSPNote(""); return true; };
  const openEditSplit = (s) => { sEIouEditId(s.id); sSN(s.name || ""); sSA(String(s.amount)); sSD(s.direction || "owed"); sSPNote(s.note || ""); sAddSheet("split"); };
  // One pass over expenses/settlements grouped by event, instead of re-filtering
  // both arrays for every event card (the list header sums netSpent over ALL events).
  const evAgg = useMemo(() => {
    const m = {};
    const get = id => (m[id] = m[id] || { exps: [], out: 0, inn: 0 });
    ex.forEach(x => { if (x.eventId) get(x.eventId).exps.push(x); });
    (stl || []).forEach(x => { if (x.eventId) { if (x.direction === "owe") get(x.eventId).out += x.amount; else if (x.direction === "owed") get(x.eventId).inn += x.amount; } });
    return m;
  }, [ex, stl]);
  const netSpent = (evId) => {
    const ev = evs.find(x => x.id === evId);
    const agg = evAgg[evId] || { exps: [], out: 0, inn: 0 };
    const eExps = agg.exps;
    // A group expense someone else paid never left your wallets — it is not
    // your spending, whatever kind of event it sits in.
    const e = eExps.reduce((s, x) => s + (isTrackedExp(x) ? 0 : x.amount), 0);
    const settleOut = agg.out;
    const settleIn = agg.inn;
    if (ev?.type === "group") {
      const parts = (ev.participants || []).filter((v, i, arr) => v && v.trim() && arr.findIndex(x => x.toLowerCase() === v.toLowerCase()) === i);
      // Your own share across this event's expenses, honouring each expense's
      // splitWith breakdown (unequal/subset splits) and falling back to an equal
      // split where absent — must agree with the per-expense split records.
      return Math.max(0, expenseShareMap(eExps, ["You", ...parts])["You"] || 0);
    }
    return Math.max(0, e + settleOut - settleIn);
  };
  const paidBySplit = useMemo(() => { const m = {}; (stl || []).forEach(x => { if (x.splitId != null) m[x.splitId] = (m[x.splitId] || 0) + settlementNetAmount(x); }); return m; }, [stl]);
  const remainForSplit = s => roundMoney(s.amount - (paidBySplit[s.id] || 0));
  // Entry forms, modals, and the bill splitter are component-level state shared
  // by every event. Always navigate into detail through goDetail (never raw
  // sSel/sV) so a half-filled form can't leak onto the next event.
  const goDetail = (id) => { sSel(id); sEPaidBy("me"); sEA(""); sEN(""); sEC(cats[0]?.id || ""); sEW(wl[0]?.id || "bank"); sSN(""); sSA(""); sSPNote(""); sSD("owed"); sSTgt(null); sBsS(1); sBsM("equal"); sBsT(""); sBsP([{ name: "", amount: "" }]); sBsN(""); sBsC(cats[0]?.id || ""); sBsW(wl[0]?.id || "bank"); sEvDelConfirm(null); sDoneConfirm(false); sSuTgt(null); sSuAmt(""); sSuForgive(false); sEditOpen(false); sShowSettled(false); sAddSheet(null); sEEditId(null); sEIouEditId(null); resetSplitUI(); sV("detail"); };

  const delEvPendingCnt = evDelConfirm ? sp.filter(s => s.eventId === evDelConfirm && !s.settled && !s.skipped && !s.deleted_at).length : 0;
  const confirmOverlay = evDelConfirm ? (
    <div style={{ position: "fixed", inset: 0, background: dm ? "rgba(0,0,0,0.65)" : "rgba(20,10,0,0.45)", zIndex: 200, display: "flex", alignItems: "flex-end", justifyContent: "center" }}>
      <div style={{ background: dm ? "#1a1108" : "#f5f0e6", backgroundImage: `radial-gradient(circle, ${dm ? "rgba(180,140,90,0.12)" : "rgba(140,100,50,0.1)"} 1.2px, transparent 1.2px)`, backgroundSize: "18px 18px", backgroundPosition: "9px 9px", borderRadius: "20px 20px 0 0", padding: "28px 24px 40px", width: "100%", maxWidth: 430, maxHeight: "80vh", overflowY: "auto", borderTop: `1px solid ${dm ? "rgba(180,140,90,0.25)" : "rgba(160,120,70,0.2)"}` }}>
        <div style={{ fontFamily: "var(--font-h)", fontSize: 16, fontWeight: 700, color: dm ? "#f0e6d3" : "#2a1f10", marginBottom: 8 }}>Delete Event?</div>
        <div style={{ fontSize: 13, color: delEvPendingCnt > 0 ? "#c0524a" : (dm ? "#8a7560" : "#9a8060"), fontFamily: "var(--font-b)", marginBottom: 24, lineHeight: 1.6 }}>{delEvPendingCnt > 0 ? `Heads up — this event still has ${delEvPendingCnt} unsettled IOU${delEvPendingCnt === 1 ? "" : "s"}. ` : ""}Deleting removes the event together with its splits and settlements (logged expenses stay in your history). You can Undo for a few seconds, or restore later from Settings → Recently Deleted.</div>
        <div style={{ display: "flex", gap: 10 }}>
          <button onClick={() => sEvDelConfirm(null)} style={{ flex: 1, padding: 13, border: `1px solid ${dm ? "rgba(200,169,110,0.35)" : "rgba(138,96,48,0.3)"}`, borderRadius: 10, background: dm ? "rgba(30,22,14,0.7)" : "rgba(240,234,220,0.8)", color: dm ? "#c8a96e" : "#8a6030", fontFamily: "var(--font-h)", fontSize: 13, fontWeight: 600, cursor: "pointer" }}>Cancel</button>
          <button onClick={() => { oD(evDelConfirm); sEvDelConfirm(null); if (view === "detail") sV("list"); }} style={{ flex: 1, padding: 13, border: "none", borderRadius: 10, background: "#c0524a", color: "#fff", fontFamily: "var(--font-h)", fontSize: 13, fontWeight: 700, cursor: "pointer" }}>Delete</button>
        </div>
      </div>
    </div>
  ) : null;

  const pC = dm ? "#1a1208" : "#F7F3EC", inkC = dm ? "#f0e6d3" : "#2C2416", mutC = dm ? "#8a7560" : "#9C8F7A", cardC = dm ? "#251a0e" : "#ffffff", stoneC = dm ? "#362510" : "#EDE8DF", stripC = dm ? "#0f0a05" : "#2C2416", terraC = "#C4603A";
  const brdC = dm ? "rgba(180,140,90,0.22)" : "rgba(224,217,206,0.9)";
  const wis = { minWidth: 0, background: dm ? "rgba(15,10,5,0.45)" : "rgba(255,255,255,0.6)", border: `1px solid ${brdC}`, borderRadius: 10, padding: "11px 14px", color: inkC, fontSize: 14, fontFamily: "var(--font-b)", outline: "none", width: "100%", boxSizing: "border-box" };
  const wls = { fontSize: 10, color: mutC, textTransform: "uppercase", letterSpacing: "1.2px", marginBottom: 6, display: "block", fontWeight: 600 };
  if (view === "create") return <div className="nmEvH" style={{ position: "relative", background: pC, display: "flex", flexDirection: "column", overflow: "hidden", textAlign: "left" }}><TopoBg />
    <div style={{ position: "relative", zIndex: 10, padding: "max(18px, calc(env(safe-area-inset-top, 0px) + 12px)) 20px 14px" }}><button className="evPress" onClick={() => sV("list")} style={{ display: "flex", alignItems: "center", gap: 4, background: "none", border: "none", color: mutC, cursor: "pointer", fontSize: 13, letterSpacing: "0.5px", padding: 0 }}><CaretLeft size={15} />Events</button></div>
    <div style={{ position: "relative", zIndex: 10, flex: 1, overflowY: "auto", padding: "2px 22px 28px" }}>
      <div style={{ fontFamily: "'Playfair Display', Georgia, serif", fontSize: 24, color: inkC, letterSpacing: "-0.3px", animation: "evSlideUp 0.4s ease both" }}>New Event</div>
      <div style={{ fontSize: 11, color: mutC, letterSpacing: "1.2px", textTransform: "uppercase", marginTop: 2, marginBottom: 20, animation: "evSlideUp 0.4s ease both" }}>Track an outing, trip or plan</div>
      <div style={{ display: "flex", gap: 8, marginBottom: 18, animation: "evSlideUp 0.4s 0.05s ease both" }}>{[{ id: "solo", label: "Solo", icon: "pin", sub: "only my spending tracked" }, { id: "group", label: "Group", icon: "users", sub: "shared total + who owes whom" }].map(t => <button key={t.id} className="evPress" onClick={() => sEvType(t.id)} style={{ flex: 1, padding: "12px 14px", borderRadius: 14, border: `1px solid ${evType === t.id ? terraC : brdC}`, background: evType === t.id ? "rgba(196,96,58,0.07)" : "transparent", cursor: "pointer", textAlign: "left" }}><div style={{ display: "flex", alignItems: "center", gap: 7 }}>{t.icon === "pin" ? <PushPin size={14} color={evType === t.id ? terraC : mutC} /> : <Users size={14} color={evType === t.id ? terraC : mutC} />}<span style={{ fontSize: 13, fontWeight: 600, color: evType === t.id ? terraC : inkC }}>{t.label}</span></div><div style={{ fontSize: 10, color: mutC, marginTop: 3, lineHeight: 1.4 }}>{t.sub}</div></button>)}</div>
      <div style={{ animation: "evSlideUp 0.4s 0.08s ease both" }}><label style={wls}>Icon</label><div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 16 }}>{EI.map(id => <button key={id} className="evPress" onClick={() => sNE(id)} style={{ width: 38, height: 38, borderRadius: 10, display: "flex", alignItems: "center", justifyContent: "center", border: `1px solid ${ne === id ? terraC : brdC}`, background: ne === id ? "rgba(196,96,58,0.1)" : "transparent", cursor: "pointer", color: ne === id ? terraC : mutC }}><EvIcon id={id} size={18} /></button>)}</div><label style={wls}>Event Name</label><input value={nn} onChange={e => sNN(e.target.value)} placeholder="e.g. Movie Night, Goa Trip…" style={{ ...wis, marginBottom: 16 }} /><label style={wls}>Date</label><input type="date" value={nd} onChange={e => sND(e.target.value)} style={{ ...wis, marginBottom: evType === "group" ? 16 : 22 }} />{evType === "group" && <div style={{ marginBottom: 22 }}><label style={wls}>Participants ("You" is always included)</label>{evParts.map((p, i) => <div key={i} style={{ display: "flex", gap: 8, marginBottom: 8, alignItems: "center" }}><input value={p} onChange={e => sEvParts(pp => pp.map((x, idx) => idx === i ? e.target.value : x))} placeholder={`Person ${i + 1} name`} style={{ ...wis, flex: 1, width: "auto" }} />{evParts.length > 1 && <button className="evPress" onClick={() => sEvParts(pp => pp.filter((_, idx) => idx !== i))} style={{ background: "none", border: "none", color: mutC, cursor: "pointer", opacity: 0.5, display: "flex", padding: 0 }}><IconX size={15} /></button>}</div>)}<button className="evPress" onClick={() => sEvParts(p => [...p, ""])} style={{ background: "none", border: `1px dashed ${brdC}`, borderRadius: 10, padding: "9px 14px", fontSize: 12, color: mutC, cursor: "pointer", width: "100%", display: "flex", alignItems: "center", justifyContent: "center", gap: 5 }}><IconPlus size={13} />Add person</button></div>}<button className="evPress" onClick={create} style={{ width: "100%", padding: 15, border: "none", borderRadius: 14, background: terraC, color: "#fff", fontSize: 14, fontWeight: 700, letterSpacing: "0.3px", cursor: "pointer", boxShadow: "0 4px 16px rgba(196,96,58,0.3)", display: "flex", alignItems: "center", justifyContent: "center", gap: 7 }}><IconPlus size={15} />Create Event</button></div>
    </div></div>;

  if (view === "detail" && sel) {
    const eExps = ex.filter(e => e.eventId === sel.id), eSp = sp.filter(s => s.eventId === sel.id), ns = netSpent(sel.id), tp = eExps.reduce((s, e) => s + e.amount, 0);
    const isGroup = sel.type === "group";
    const allParts = isGroup ? ["You", ...(sel.participants || []).filter((v, i, arr) => v && v.trim() && arr.findIndex(x => x.toLowerCase() === v.toLowerCase()) === i)] : [];
    const grpPaid = isGroup ? allParts.reduce((acc, p) => { const pl = p.toLowerCase(); acc[p] = eExps.filter(e => p === "You" ? (!e.paidBy || e.paidBy === "me") : (e.paidBy || "").toLowerCase() === pl).reduce((s, e) => s + e.amount, 0); return acc; }, {}) : {};
    const grpTotal = isGroup ? Object.values(grpPaid).reduce((s, v) => s + v, 0) : 0;
    const grpShareMap = isGroup && allParts.length > 0 ? expenseShareMap(eExps, allParts) : {};
    const grpShare = isGroup && allParts.length > 0 ? (grpShareMap["You"] ?? roundMoney(grpTotal / allParts.length)) : 0;
    // BALANCES + SETTLE UP are derived from the IOU LEDGER — the debts NOMAD
    // actually records and can settle — so this card, the settle sheet and the
    // IOU wallet can never quote different numbers for the same person.
    //
    // They used to be derived from fair shares (paid − share − settled) and run
    // through a greedy debt simplifier. That is a perfectly good settlement
    // plan, just not THIS app's plan: NOMAD records IOUs only between You and
    // each participant, so the simplifier freely proposed transfers no IOU row
    // backs. Your own row is unaffected either way — your IOU total always
    // equals your fair-share balance exactly — but a third-party payment shifts
    // who owes whom among the others, and those edges are called out per row
    // rather than silently baked into a figure nothing can act on.
    //
    // Expense-derived IOUs only (groupId matching an event expense), never
    // manually-added split IOUs: those have their own owe/owed tally in SPLITS
    // below, and settleEventNet ignores them too.
    //
    // Settled, part-paid and WRITTEN-OFF rows all fall out for free —
    // pendingIouNet skips settled/skipped rows and reads the rest net of what
    // has been paid. The old derivation needed a separate reconciliation for
    // each, and a written-off IOU kept showing as an outstanding balance that
    // SETTLE UP proposed a transfer for forever.
    const grpExpIds = eventExpenseKeys(ex, sel.id);
    const eStl = isGroup ? (stl || []).filter(s => s.eventId === sel.id && s.groupId && grpExpIds.has(s.groupId)) : [];
    const evExpIous = isGroup ? eventExpenseIous(sp, grpExpIds, sel.id) : [];
    // Per person, YOUR side of the ledger: + means they owe you.
    const iouNetOf = isGroup ? Object.fromEntries(allParts.filter(p => p !== "You").map(p => {
      const pl = p.toLowerCase();
      return [p, pendingIouNet(evExpIous.filter(s => (s.name || "").toLowerCase() === pl), stl)];
    })) : {};
    // Card sign: + means "gets back", − means "owes" (unchanged from before).
    const grpBal = isGroup ? Object.fromEntries(allParts.map(p => [p,
      p === "You" ? roundMoney(Object.values(iouNetOf).reduce((t, v) => t + v, 0)) : roundMoney(-(iouNetOf[p] || 0)),
    ])) : {};
    // Debts between two other participants — real, but with no IOU row behind
    // them, so they are labelled rather than counted.
    // Resolved edges leave the derivation entirely. For a COVERED edge that is
    // load-bearing: the IOU pair it created is now tracked, so leaving the edge
    // here too would count the same money in both terms of
    // "tracked net + untracked edges === fair share".
    const untracked = isGroup ? filterResolved(untrackedGroupDebts(eExps, allParts), edgeResolved, sel.id) : {};
    const owedToByOthers = {};
    Object.entries(untracked).forEach(([debtor, m]) => Object.entries(m).forEach(([creditor, amt]) => {
      if (!owedToByOthers[creditor]) owedToByOthers[creditor] = {};
      owedToByOthers[creditor][debtor] = roundMoney((owedToByOthers[creditor][debtor] || 0) + amt);
    }));
    const untrackedNote = p => {
      const owes = Object.entries(untracked[p] || {}).filter(([, v]) => v > 0.005).map(([c, v]) => `${fmt(v)} to ${c}`);
      const owed = Object.entries(owedToByOthers[p] || {}).filter(([, v]) => v > 0.005).map(([d, v]) => `${fmt(v)} from ${d}`);
      if (!owes.length && !owed.length) return "";
      return `Also ${[owes.length ? `owes ${owes.join(", ")}` : "", owed.length ? `owed ${owed.join(", ")}` : ""].filter(Boolean).join(" · ")} — between them, not tracked here`;
    };
    // The edges this person OWES, as rows the card can put buttons on. Naming a
    // debt the app cannot act on is honest; leaving it with nothing to press is
    // a dead end — settling with everyone else never clears it.
    const untrackedRows = p => Object.entries(untracked[p] || {}).filter(([, v]) => v > 0.005).map(([creditor, amt]) => ({ debtor: p, creditor, amt }));
    // REMAINING, not the original amount: a part-paid IOU (₹60 left of ₹300) kept
    // quoting ₹300 in the event header while every other surface — the IOU wallet,
    // the reminders, the per-row Settle sheet — had already moved to the balance.
    const tO = eSp.filter(s => s.direction === "owe" && !s.settled).reduce((t, s) => t + Math.max(0, remainForSplit(s)), 0), tI = eSp.filter(s => s.direction === "owed" && !s.settled).reduce((t, s) => t + Math.max(0, remainForSplit(s)), 0);
    // One row per person with a live IOU net. Every row involves You by
    // construction, because every tracked debt does — which is also why the old
    // greedy matcher had no business here: it emitted "A → B" transfers that no
    // IOU row backs and that no settle handler could ever record.
    const suggested = !isGroup || allParts.length < 2 ? [] : allParts
      .filter(p => p !== "You" && Math.abs(iouNetOf[p] || 0) > 0.01)
      .sort((a, b) => Math.abs(iouNetOf[b]) - Math.abs(iouNetOf[a]))
      .map(p => iouNetOf[p] > 0 ? { from: p, to: "You", amt: roundMoney(iouNetOf[p]) } : { from: "You", to: p, amt: roundMoney(-iouNetOf[p]) });
    const staleIds = new Set((staleByEvent[sel.id] || []).map(x => x.id));
    const pendingCnt = eSp.filter(x => !x.settled).length;
    const partActive = p => { const pl = p.toLowerCase(); return eExps.some(e => (e.paidBy || "").toLowerCase() === pl) || eSp.some(x => (x.name || "").toLowerCase() === pl) || eStl.some(x => (x.splitName || "").toLowerCase() === pl); };
    const openEdit = () => { sEnName(sel.name); sEnIcon(sel.emoji || "film"); sEnParts([...(sel.participants || [])]); sEnNew(""); sEnDate(sel.date || localDateKey()); sEditOpen(true); };
    const saveEdit = () => { const nm2 = enName.trim(); if (!nm2) { showT("Event name can't be empty", "error"); return; } oU({ ...sel, name: nm2, emoji: enIcon, date: /^\d{4}-\d{2}-\d{2}$/.test(enDate) ? enDate : sel.date, ...(isGroup ? { participants: enParts } : {}) }); sEditOpen(false); };
    const addEnPart = () => { const v = enNew.trim(); if (!v) return; const reserved = new Set(["you", "me"]); if (reserved.has(v.toLowerCase()) || enParts.some(x => x.toLowerCase() === v.toLowerCase())) { showT("That name is taken or reserved", "error"); return; } sEnParts(pp => [...pp, v]); sEnNew(""); };
    const shareSummary = () => { const lines = [`${sel.name} — ${fmtDate(sel.date)}`]; if (isGroup) { lines.push(`Group total ${fmt(grpTotal)} · ${fmt(grpShare)} each (${allParts.length} people)`, "", "Paid:"); allParts.forEach(p => lines.push(`• ${p}: ${fmt(grpPaid[p] || 0)}`)); if (suggested.length) { lines.push("", "Settle up:"); suggested.forEach(x => lines.push(`• ${x.from} → ${x.to}: ${fmt(x.amt)}`)); } } else { lines.push(`Net spent ${fmt(ns)} · total paid ${fmt(tp)}`); if (eExps.length) { lines.push("", "Expenses:"); [...eExps].reverse().forEach(e => { const cat = cats.find(c => c.id === e.categoryId); lines.push(`• ${cat?.name || "Other"}${e.note ? ` (${e.note})` : ""}: ${fmt(e.amount)}`); }); } } const text = lines.join("\n"); if (navigator.share) { navigator.share({ text }).catch(() => {}); } else if (navigator.clipboard?.writeText) { navigator.clipboard.writeText(text).then(() => showT("Summary copied — paste it anywhere", "success")).catch(() => showT("Could not copy summary", "error")); } else { showT("Sharing not supported here", "error"); } };
    const acc = "#E07A5F", grn = "#6BAA75", ind = "#7B8CDE", gld = "#FBBF24";
    const ccL = { background: "var(--card)", border: "1px solid var(--border)", borderRadius: 20 };
    const secHd = { fontFamily: "var(--font-h)", fontSize: 11, color: "var(--muted)", fontWeight: 600, letterSpacing: "0.5px" };
    const icoBtn = { width: 36, height: 36, borderRadius: "50%", border: "1px solid var(--border)", background: "var(--card)", color: "var(--muted)", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", padding: 0, flexShrink: 0 };
    const shO = { position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)", zIndex: 200, display: "flex", alignItems: "flex-end", justifyContent: "center" };
    const shI = { background: "var(--card)", borderRadius: "20px 20px 0 0", padding: "20px 18px calc(env(safe-area-inset-bottom, 0px) + 24px)", width: "100%", maxWidth: 430, maxHeight: "88vh", overflowY: "auto", textAlign: "left", borderTop: "1px solid var(--border)" };
    const shHd = (t, close) => <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 14 }}><div style={{ fontFamily: "var(--font-h)", fontSize: 15, fontWeight: 700, color: "var(--text)" }}>{t}</div><button onClick={close} style={{ background: "none", border: "none", color: "var(--muted)", cursor: "pointer", display: "flex", padding: 4 }}><IconX size={16} /></button></div>;
    return <div style={{ textAlign: "left", padding: "10px 16px calc(env(safe-area-inset-bottom, 0px) + 120px)", maxWidth: 520, margin: "0 auto" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 14 }}><button className="evPress" onClick={() => sV("list")} style={{ display: "flex", alignItems: "center", gap: 4, background: "var(--card)", border: "1px solid var(--border)", borderRadius: 20, padding: "8px 14px 8px 10px", color: "var(--ts)", fontFamily: "var(--font-h)", fontSize: 12, fontWeight: 600, cursor: "pointer" }}><IconChevronLeft size={14} />Events</button><div style={{ display: "flex", gap: 8 }}><button className="evPress" onClick={shareSummary} title="Share summary" style={icoBtn}><ShareNetwork size={15} /></button><button className="evPress" onClick={openEdit} title="Edit event" style={icoBtn}><IconPencil size={15} /></button><button className="evPress" onClick={() => sEvDelConfirm(sel.id)} title="Delete event" style={{ ...icoBtn, color: "var(--danger)", borderColor: "#D4726A40" }}><Trash size={15} /></button></div></div>
      <div style={{ position: "relative", overflow: "hidden", borderRadius: 24, padding: 18, background: "linear-gradient(150deg, #2b2b3a, #18181f)", marginBottom: 14, animation: "evSlideUp 0.4s ease both" }}>
        <div style={{ position: "absolute", top: -60, right: -40, width: 200, height: 200, borderRadius: "50%", background: "radial-gradient(circle, rgba(224,122,95,0.22), transparent 70%)", pointerEvents: "none" }} />
        <div style={{ position: "relative", display: "flex", alignItems: "flex-start", gap: 12 }}><div style={{ width: 42, height: 42, borderRadius: 14, background: "rgba(224,122,95,0.16)", display: "flex", alignItems: "center", justifyContent: "center", color: acc, flexShrink: 0 }}><EvIcon id={sel.emoji} size={22} /></div><div style={{ flex: 1, minWidth: 0 }}><div style={{ fontFamily: "var(--font-h)", fontSize: 17, fontWeight: 700, color: "#fff", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{sel.name}</div><div style={{ fontSize: 11, color: "rgba(255,255,255,0.5)", marginTop: 3, fontFamily: "var(--font-b)" }}>{fmtDate(sel.date)} · <span style={{ color: sel.status === "active" ? gld : "#7ED99B", fontWeight: 600 }}>{sel.status === "active" ? "Active" : "Done"}</span>{isGroup && <span> · Group</span>}</div></div>{sel.status === "active" ? <button className="evPress" onClick={() => pendingCnt > 0 ? sDoneConfirm(true) : oMD(sel.id)} style={{ display: "flex", alignItems: "center", gap: 4, padding: "7px 12px", border: "none", borderRadius: 18, background: "rgba(107,170,117,0.22)", color: "#7ED99B", fontFamily: "var(--font-h)", fontSize: 11, fontWeight: 700, cursor: "pointer", flexShrink: 0 }}><IconCheck size={12} />Done</button> : <button className="evPress" onClick={() => oRO(sel.id)} style={{ display: "flex", alignItems: "center", gap: 4, padding: "7px 12px", border: "none", borderRadius: 18, background: "rgba(251,191,36,0.18)", color: gld, fontFamily: "var(--font-h)", fontSize: 11, fontWeight: 700, cursor: "pointer", flexShrink: 0 }}><IconClock size={12} />Reopen</button>}</div>
        <div style={{ position: "relative", marginTop: 16 }}><div style={{ fontSize: 10, color: "rgba(255,255,255,0.45)", fontFamily: "var(--font-h)", fontWeight: 600, letterSpacing: "1.2px" }}>{isGroup ? "GROUP TOTAL" : "NET SPENT"}</div><div style={{ fontFamily: "var(--font-h)", fontSize: 34, fontWeight: 800, color: "#fff", lineHeight: 1.15, margin: "2px 0 4px" }}><AnimNum value={isGroup ? grpTotal : ns} /></div><div style={{ fontSize: 11.5, color: "rgba(255,255,255,0.55)", fontFamily: "var(--font-b)" }}>{isGroup ? <>Your share <strong style={{ color: "#fff" }}>{fmt(grpShare)}</strong> · {allParts.length} people</> : <>Total paid <strong style={{ color: "#fff" }}>{fmt(tp)}</strong> · {eExps.length} {eExps.length === 1 ? "entry" : "entries"}</>}</div></div>
        {eExps.length > 0 && (() => { const m = {}; eExps.forEach(e => { m[e.categoryId] = (m[e.categoryId] || 0) + e.amount; }); const rows = Object.entries(m).map(([cid, amt]) => ({ cat: cats.find(c => c.id === cid) || { id: cid, name: "Other", color: "#8A8A9A" }, amt })).sort((a, b) => b.amt - a.amt); const top = rows.slice(0, 3), rest = rows.length - top.length; return <div style={{ position: "relative", marginTop: 14 }}><div style={{ display: "flex", height: 5, borderRadius: 3, overflow: "hidden", gap: 2, marginBottom: 7 }}>{rows.map(r => <div key={r.cat.id} style={{ width: `${Math.max(2, r.amt / tp * 100)}%`, background: r.cat.color, borderRadius: 3 }} />)}</div><div style={{ display: "flex", flexWrap: "wrap", gap: "3px 12px" }}>{top.map(r => <span key={r.cat.id} style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 10, color: "rgba(255,255,255,0.6)", fontFamily: "var(--font-b)" }}><span style={{ width: 6, height: 6, borderRadius: "50%", background: r.cat.color, flexShrink: 0 }} />{r.cat.name} <strong style={{ color: "rgba(255,255,255,0.85)" }}>{fmt(r.amt)}</strong></span>)}{rest > 0 && <span style={{ fontSize: 10, color: "rgba(255,255,255,0.45)" }}>+{rest} more</span>}</div></div>; })()}
      </div>
      {sel.status === "active" && <div style={{ display: "flex", gap: 8, marginBottom: 14, animation: "evSlideUp 0.4s 0.05s ease both" }}><button className="evPress" onClick={() => { sEEditId(null); resetSplitUI(); sAddSheet("expense"); }} style={{ flex: 1, padding: "12px 6px", borderRadius: 14, border: `1.5px solid ${tint(acc, "40")}`, background: tint(acc, "14"), color: acc, fontFamily: "var(--font-h)", fontSize: 12.5, fontWeight: 700, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", gap: 5 }}><IconPlus size={14} />Expense</button><button className="evPress" onClick={() => { sEIouEditId(null); sSN(""); sSA(""); sSD("owed"); sSPNote(""); sAddSheet("split"); }} style={{ flex: 1, padding: "12px 6px", borderRadius: 14, border: `1.5px solid ${tint(grn, "40")}`, background: tint(grn, "14"), color: grn, fontFamily: "var(--font-h)", fontSize: 12.5, fontWeight: 700, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", gap: 5 }}><ArrowsLeftRight size={14} />Split</button>{!isGroup && <button className="evPress" onClick={() => sAddSheet("bill")} style={{ flex: 1, padding: "12px 6px", borderRadius: 14, border: `1.5px solid ${tint(ind, "40")}`, background: tint(ind, "14"), color: ind, fontFamily: "var(--font-h)", fontSize: 12.5, fontWeight: 700, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", gap: 5 }}><Receipt size={14} />Bill Split</button>}</div>}
      {eSp.length > 0 && <div style={{ display: "flex", gap: 8, marginBottom: 14, animation: "evSlideUp 0.4s 0.08s ease both" }}><div style={{ ...ccL, flex: 1, borderRadius: 16, padding: "11px 14px" }}><div style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 9, color: acc, letterSpacing: "0.8px", fontFamily: "var(--font-h)", fontWeight: 700 }}><IconArrowUp size={10} />YOU OWE</div><div style={{ fontFamily: "var(--font-h)", fontSize: 18, fontWeight: 700, color: acc, marginTop: 3 }}><AnimNum value={tO} /></div></div><div style={{ ...ccL, flex: 1, borderRadius: 16, padding: "11px 14px" }}><div style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 9, color: grn, letterSpacing: "0.8px", fontFamily: "var(--font-h)", fontWeight: 700 }}><IconArrowDown size={10} />OWED TO YOU</div><div style={{ fontFamily: "var(--font-h)", fontSize: 18, fontWeight: 700, color: grn, marginTop: 3 }}><AnimNum value={tI} /></div></div></div>}
      {eExps.length === 0 && eSp.length === 0 && <div style={{ ...ccL, textAlign: "center", padding: "28px 20px", marginBottom: 14, animation: "evSlideUp 0.4s 0.1s ease both" }}><div style={{ display: "flex", justifyContent: "center", marginBottom: 8, color: "var(--muted)", opacity: 0.6 }}><Compass size={30} /></div><div style={{ fontFamily: "var(--font-h)", fontSize: 14, fontWeight: 600, color: "var(--text)" }}>Nothing logged yet</div><div style={{ fontSize: 11.5, color: "var(--muted)", marginTop: 4, fontFamily: "var(--font-b)" }}>{sel.status === "active" ? "Use the buttons above to add the first expense." : "No spending was recorded for this event."}</div></div>}
      {isGroup && allParts.length > 1 && <div style={{ ...ccL, padding: "14px 16px 6px", marginBottom: 14, animation: "evSlideUp 0.4s 0.1s ease both" }}><div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 4 }}><span style={secHd}>BALANCES</span><span style={{ fontSize: 10.5, color: "var(--muted)", fontFamily: "var(--font-b)" }}>your share {fmt(grpShare)}</span></div>{allParts.map(p => { const paid = grpPaid[p] || 0, bal = grpBal[p] || 0; const settledP = Math.abs(bal) < 0.01; const av = avatarColor(p); const note = untrackedNote(p); const uRows = p === "You" ? [] : untrackedRows(p); return <div key={p} style={{ display: "flex", alignItems: "center", gap: 11, padding: "10px 0", borderBottom: "1px solid var(--border)", animation: "evRowIn 0.35s ease both" }}><div style={{ width: 34, height: 34, borderRadius: "50%", background: tint(av, "1C"), color: av, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 11, fontWeight: 700, fontFamily: "var(--font-h)", flexShrink: 0 }}>{initials(p)}</div><div style={{ flex: 1, minWidth: 0 }}><div style={{ fontSize: 13.5, fontWeight: 600, color: "var(--text)", fontFamily: "var(--font-h)" }}>{p}</div><div style={{ fontSize: 10.5, color: "var(--muted)", marginTop: 1, fontFamily: "var(--font-b)" }}>paid {fmt(paid)} · share {fmt(grpShareMap[p] ?? grpShare)}</div>{note && <div style={{ fontSize: 10, color: "#F4A261", marginTop: 2, fontFamily: "var(--font-b)", lineHeight: 1.35 }}>{note}</div>}{uRows.map(({ debtor, creditor, amt }) => <div key={creditor} style={{ display: "flex", flexWrap: "wrap", gap: 5, marginTop: 4 }}><button onClick={() => onResolveEdge(sel.id, debtor, creditor, amt, "settled")} title={`${debtor} and ${creditor} squared this up themselves — stop listing it`} style={{ border: "1px solid var(--border)", borderRadius: 7, padding: "3px 8px", background: "var(--card)", color: "var(--muted)", fontFamily: "var(--font-h)", fontSize: 9.5, fontWeight: 600, cursor: "pointer" }}>They settled it</button><button onClick={() => onResolveEdge(sel.id, debtor, creditor, amt, "covered")} title={`Pay ${creditor} the ${fmt(amt)} yourself, and ${debtor} owes you instead — as two real IOUs`} style={{ border: "1px solid #F4A261", borderRadius: 7, padding: "3px 8px", background: tint("#F4A261", "14"), color: "#F4A261", fontFamily: "var(--font-h)", fontSize: 9.5, fontWeight: 700, cursor: "pointer" }}>I&apos;ll cover it</button></div>)}</div><div style={{ textAlign: "right", flexShrink: 0 }}>{settledP ? <span style={{ fontSize: 11, color: "var(--muted)", display: "inline-flex", alignItems: "center", gap: 3 }}><IconCheck size={11} />settled</span> : <><div style={{ fontFamily: "var(--font-h)", fontSize: 14.5, fontWeight: 700, color: bal > 0 ? grn : acc }}>{fmt(Math.abs(bal))}</div><div style={{ fontSize: 8.5, letterSpacing: "0.8px", color: bal > 0 ? grn : acc, fontFamily: "var(--font-h)", fontWeight: 600 }}>{bal > 0 ? "GETS BACK" : "OWES"}</div></>}</div></div>; })}{suggested.length > 0 && <div style={{ padding: "10px 0 8px" }}><div style={{ ...secHd, marginBottom: 8 }}>SETTLE UP</div>{suggested.map((g, i) => { const involvesYou = g.from === "You" || g.to === "You"; const openSu = () => { const who = g.from === "You" ? g.to : g.from; const ioNet = iouNetOf[who] || 0; const hasIncoming = evExpIous.some(x => (x.name || "").toLowerCase() === who.toLowerCase() && !x.settled && !x.skipped && x.direction === "owed"); sSuTgt({ ...g, who, ioNet, hasIncoming }); sSuW(defaultSettleWalletId(ioNet > 0 ? "owed" : "owe", wl, isUpiLite) || "bank"); sSuAmt(String(Math.abs(ioNet))); sSuForgive(false); }; return <div key={i} role={involvesYou ? "button" : undefined} tabIndex={involvesYou ? 0 : undefined} onKeyDown={involvesYou ? e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openSu(); } } : undefined} onClick={involvesYou ? openSu : undefined} className={involvesYou ? "evPress" : undefined} style={{ display: "flex", alignItems: "center", gap: 8, padding: "10px 12px", marginBottom: 6, borderRadius: 12, background: involvesYou ? tint(ind, "12") : "var(--bg)", border: `1px solid ${involvesYou ? tint(ind, "35") : "var(--border)"}`, cursor: involvesYou ? "pointer" : "default", animation: "evRowIn 0.35s ease both", animationDelay: `${Math.min(i, 8) * 0.05}s` }}><span title={g.from} style={{ fontSize: 12.5, fontWeight: 600, fontFamily: "var(--font-h)", color: g.from === "You" ? acc : "var(--text)", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{g.from}</span><span style={{ display: "inline-flex", animation: "evNudge 1.6s ease-in-out infinite", color: "var(--muted)", flexShrink: 0 }}><ArrowRight size={12} /></span><span title={g.to} style={{ fontSize: 12.5, fontWeight: 600, fontFamily: "var(--font-h)", color: g.to === "You" ? grn : "var(--text)", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{g.to}</span><span style={{ marginLeft: "auto", fontFamily: "var(--font-h)", fontSize: 13.5, fontWeight: 700, color: "var(--text)", flexShrink: 0, whiteSpace: "nowrap" }}>{fmt(g.amt)}</span>{involvesYou && <span style={{ fontSize: 10, fontWeight: 700, color: ind, fontFamily: "var(--font-h)", display: "inline-flex", alignItems: "center", gap: 2 }}>Settle<IconChevronRight size={11} /></span>}</div>; })}</div>}</div>}
      {eExps.length > 0 && <div style={{ ...ccL, padding: "14px 16px 6px", marginBottom: 14, animation: "evSlideUp 0.4s 0.13s ease both" }}><div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 4 }}><span style={secHd}>EXPENSES</span><span style={{ fontSize: 10.5, color: "var(--muted)", fontFamily: "var(--font-b)" }}>{eExps.length}</span></div>{[...eExps].reverse().map((e, xi, arr) => { const cat = trendCatOf(e.categoryId, cats); return <div key={e.id} style={{ display: "flex", alignItems: "center", gap: 11, padding: "10px 0", borderBottom: xi < arr.length - 1 ? "1px solid var(--border)" : "none", animation: "evRowIn 0.35s ease both", animationDelay: `${Math.min(xi, 8) * 0.04}s` }}><div style={{ width: 34, height: 34, borderRadius: 11, background: tint((cat.color || "#999"), "16"), display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}><DI2 id={cat.id} accent={cat.neon || cat.color} size={17} /></div><div style={{ flex: 1, minWidth: 0 }}><div style={{ fontSize: 13.5, fontWeight: 600, color: "var(--text)", fontFamily: "var(--font-h)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{cat.name}</div>{e.note && <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 1, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", fontFamily: "var(--font-b)" }}>{e.note}</div>}{isGroup && e.paidBy && e.paidBy !== "me" && <div style={{ fontSize: 10, color: ind, marginTop: 1, fontFamily: "var(--font-h)", fontWeight: 600 }}>paid by {e.paidBy}</div>}</div><span style={{ fontFamily: "var(--font-h)", fontWeight: 700, fontSize: 14, color: acc, flexShrink: 0 }}>−{fmt(e.amount)}</span>{sel.status === "active" && <button className="evPress" onClick={() => openEditExp(e)} title="Edit expense" style={{ background: "none", border: "none", color: "var(--muted)", cursor: "pointer", opacity: 0.5, flexShrink: 0, padding: 2, display: "flex" }}><IconPencil size={14} /></button>}{sel.status === "active" && <button className="evPress" onClick={() => sExpDelId(e.id)} title="Delete expense" style={{ background: "none", border: "none", color: "var(--muted)", cursor: "pointer", opacity: 0.5, flexShrink: 0, padding: 2, display: "flex" }}><IconX size={14} /></button>}</div>; })}</div>}
      {eSp.length > 0 && <div style={{ ...ccL, padding: "14px 16px 6px", marginBottom: 14, animation: "evSlideUp 0.4s 0.16s ease both" }}><div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 4 }}><span style={secHd}>SPLITS</span><span style={{ fontSize: 10.5, color: "var(--muted)", fontFamily: "var(--font-b)" }}>{eSp.length}</span></div>{(() => { const pend = eSp.filter(x => !x.settled), doneSp = eSp.filter(x => x.settled); const rows = showSettled ? [...pend, ...doneSp] : pend; return <>{rows.map((s, si) => { const settledOrSkip = s.settled || s.skipped; return <div key={s.id} style={{ padding: "12px 2px", borderBottom: (si < rows.length - 1 || doneSp.length > 0) ? "1px solid var(--border)" : "none", opacity: s.settled ? 0.55 : 1, animation: "evRowIn 0.35s ease both", animationDelay: `${Math.min(si, 8) * 0.04}s` }}><div style={{ display: "flex", alignItems: "center", gap: 11 }}><div style={{ width: 34, height: 34, borderRadius: "50%", background: tint(s.skipped ? "#F4A261" : s.settled || s.direction !== "owe" ? grn : acc, "16"), display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0, color: s.skipped ? "#F4A261" : s.settled || s.direction !== "owe" ? grn : acc }}>{s.skipped ? <IconPlayerSkipForward size={15} /> : s.settled ? <CheckCircle size={16} weight="fill" /> : s.direction === "owe" ? <ArrowUpRight size={15} /> : <ArrowDownLeft size={15} />}</div><div style={{ flex: 1, minWidth: 0 }}><div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 10 }}><span style={{ fontSize: 14, fontWeight: 700, color: "var(--text)", fontFamily: "var(--font-h)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", minWidth: 0 }}>{s.name}</span><span style={{ fontFamily: "var(--font-h)", fontWeight: 700, fontSize: 15, color: s.skipped ? "#F4A261" : s.direction === "owe" ? acc : grn, textDecoration: s.skipped ? "line-through" : "none", flexShrink: 0, fontVariantNumeric: "tabular-nums" }}>{fmt(s.amount)}</span></div><div style={{ fontSize: 10.5, color: "var(--muted)", marginTop: 2, fontFamily: "var(--font-b)", lineHeight: 1.4 }}>{s.skipped ? `Skipped${(paidBySplit[s.id] || 0) > 0.005 ? ` · ${fmt(remainForSplit(s))} written off` : ""}` : s.settled ? "Settled" : s.direction === "owe" ? "You owe" : "Owes you"}{!s.settled && (paidBySplit[s.id] || 0) > 0.005 && <span style={{ color: ind, fontWeight: 600 }}> · {fmt(paidBySplit[s.id])} paid, {fmt(remainForSplit(s))} left</span>}{!s.settled && staleIds.has(s.id) && <span style={{ color: acc, fontWeight: 600 }}> · pending 2+ days</span>}</div>{s.note && <div style={{ fontSize: 10, color: "var(--muted)", marginTop: 2, fontStyle: "italic", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", fontFamily: "var(--font-b)" }}>{s.note}</div>}</div></div><div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 7, marginTop: 9, marginLeft: 45 }}>{!s.settled && !s.groupId && <button className="evPress" onClick={() => openEditSplit(s)} title="Edit IOU" style={{ border: "1px solid var(--border)", background: "var(--bg)", borderRadius: 10, padding: "6px 10px", color: "var(--muted)", cursor: "pointer", flexShrink: 0, display: "flex", alignItems: "center", gap: 4, fontSize: 11, fontFamily: "var(--font-h)", fontWeight: 600 }}><IconPencil size={13} />Edit</button>}{!s.settled && <button className="evPress" onClick={() => sSTgt(s)} style={{ border: "none", background: s.direction === "owe" ? acc : grn, borderRadius: 10, padding: "6px 14px", fontSize: 11.5, fontWeight: 700, fontFamily: "var(--font-h)", color: "#fff", cursor: "pointer", flexShrink: 0, display: "flex", alignItems: "center", gap: 4 }}><IconCheck size={13} />Settle</button>}{!s.settled && <button className="evPress" onClick={() => oSK(s.id)} title="Skip — write off without payment" style={{ border: "1px solid #F4A26140", background: "#F4A26112", borderRadius: 10, padding: "6px 10px", color: "#F4A261", cursor: "pointer", flexShrink: 0, display: "flex", alignItems: "center", gap: 4, fontSize: 11, fontFamily: "var(--font-h)", fontWeight: 600 }}><IconPlayerSkipForward size={13} />Skip</button>}{s.skipped && <button className="evPress" onClick={() => oUnskip(s.id)} title="Restore — undo skip, back to pending" style={{ border: "1px solid #6BAA7540", background: "#6BAA7512", borderRadius: 10, padding: "6px 10px", color: "var(--pos)", cursor: "pointer", flexShrink: 0, display: "flex", alignItems: "center", gap: 4, fontSize: 11, fontFamily: "var(--font-h)", fontWeight: 600 }}><IconHistory size={13} />Restore</button>}<button className="evPress" onClick={() => oDS(s.id)} title="Delete IOU" style={{ background: "none", border: "1px solid var(--border)", borderRadius: 10, color: "var(--muted)", cursor: "pointer", flexShrink: 0, padding: "6px 8px", display: "flex", alignItems: "center", opacity: settledOrSkip ? 0.6 : 1 }}><IconX size={14} /></button></div></div>; })}{doneSp.length > 0 && <button className="evPress" onClick={() => sShowSettled(v => !v)} style={{ width: "100%", background: "none", border: "none", padding: "10px 0", display: "flex", alignItems: "center", justifyContent: "center", gap: 5, color: "var(--muted)", fontSize: 10.5, fontFamily: "var(--font-h)", fontWeight: 600, cursor: "pointer" }}>{showSettled ? "Hide" : "Show"} {doneSp.length} settled<IconChevronRight size={12} style={{ transform: showSettled ? "rotate(90deg)" : "none", transition: "transform 0.2s" }} /></button>}</>; })()}</div>}
      {addSheet === "expense" && <div style={shO} onClick={() => { sEEditId(null); sAddSheet(null); }}><div onClick={e => e.stopPropagation()} style={shI}>{shHd(eEditId ? "Edit Expense" : "Add Expense", () => { sEEditId(null); sAddSheet(null); })}<div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 12 }}>{cats.map(c => <button key={c.id} onClick={() => sEC(c.id)} style={{ padding: "7px 12px", borderRadius: 10, fontSize: 12, fontFamily: "var(--font-b)", border: `1.5px solid ${ec === c.id ? c.color : "var(--border)"}`, background: ec === c.id ? tint(c.color, "18") : "var(--bg)", color: ec === c.id ? c.color : "var(--ts)", cursor: "pointer", fontWeight: ec === c.id ? 600 : 400, display: "flex", alignItems: "center", gap: 4 }}><DI2 id={c.id} accent={c.neon || c.color} size={14} />{c.name}</button>)}</div>{isGroup && <div style={{ marginBottom: 12 }}><label style={ls}>Paid by</label><div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>{["me", ...(sel.participants || [])].map(p => { const label = p === "me" ? "You" : p; return <button key={p} onClick={() => sEPaidBy(p)} style={{ padding: "8px 14px", borderRadius: 10, fontSize: 12, fontFamily: "var(--font-h)", border: `1.5px solid ${ePaidBy === p ? ind : "var(--border)"}`, background: ePaidBy === p ? tint(ind, "18") : "var(--bg)", color: ePaidBy === p ? ind : "var(--ts)", cursor: "pointer", fontWeight: ePaidBy === p ? 600 : 400 }}>{label}</button>; })}</div></div>}{(!isGroup || ePaidBy === "me") && <><label style={ls}>Paid From</label><div style={{ display: "flex", gap: 6, marginBottom: 12 }}>{wl.map(w => <button key={w.id} onClick={() => sEW(w.id)} style={{ flex: 1, minWidth: 0, padding: "9px 4px", borderRadius: 10, border: `1.5px solid ${ew === w.id ? w.color : "var(--border)"}`, background: ew === w.id ? tint(w.color, "15") : "var(--bg)", fontSize: 12, fontWeight: ew === w.id ? 600 : 500, fontFamily: "var(--font-h)", color: ew === w.id ? w.color : "var(--muted)", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", gap: 4 }}><DI2 id={w.id} accent={w.neon || w.color} size={12} />{w.name}</button>)}</div></>}<div style={{ display: "flex", gap: 8, marginBottom: 14 }}><input type="number" inputMode="decimal" value={ea} onChange={e => sEA(e.target.value)} placeholder="₹" style={{ ...is, width: 90, flexShrink: 0 }} /><input value={en} onChange={e => sEN(e.target.value)} placeholder="Note (optional)" style={{ ...is, flex: 1, minWidth: 0 }} /></div>{isGroup && (sel.participants || []).filter((v, i, arr) => v && v.trim() && arr.findIndex(x => x.toLowerCase() === v.toLowerCase()) === i).length > 0 && (() => { const allP = ["You", ...(sel.participants || []).filter((v, i, arr) => v && v.trim() && arr.findIndex(x => x.toLowerCase() === v.toLowerCase()) === i)]; const included = allP.filter(p => !eSplitExcl.has(p)); const amtNum = (() => { const n = parseAmount(ea); return Number.isFinite(n) && n > 0 ? n : 0; })(); const eq = distributeAmount(amtNum, Math.max(1, included.length)); const customSum = included.reduce((s, p) => { const n = parseAmount(eSplitAmts[p] ?? ""); return s + (Number.isFinite(n) && n > 0 ? n : 0); }, 0); const toggle = p => sESplitExcl(prev => { const n = new Set(prev); n.has(p) ? n.delete(p) : n.add(p); return n; }); const off = roundMoney(amtNum - customSum); return <div style={{ marginBottom: 14 }}><label style={ls}>Split between</label><div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 10 }}>{allP.map(p => { const on = !eSplitExcl.has(p); return <button key={p} onClick={() => toggle(p)} style={{ padding: "6px 11px", borderRadius: 10, fontSize: 12, fontFamily: "var(--font-h)", border: `1.5px solid ${on ? grn : "var(--border)"}`, background: on ? tint(grn, "18") : "var(--bg)", color: on ? grn : "var(--muted)", cursor: "pointer", fontWeight: on ? 600 : 400, textDecoration: on ? "none" : "line-through" }}>{p}</button>; })}</div><div style={{ display: "flex", gap: 6, marginBottom: 8 }}>{[["equal", "Equal"], ["custom", "Custom"]].map(([m, lbl]) => <button key={m} onClick={() => sESplitMode(m)} style={{ flex: 1, padding: "7px", borderRadius: 9, fontSize: 11.5, fontFamily: "var(--font-h)", border: `1.5px solid ${eSplitMode === m ? ind : "var(--border)"}`, background: eSplitMode === m ? tint(ind, "18") : "var(--bg)", color: eSplitMode === m ? ind : "var(--muted)", cursor: "pointer", fontWeight: 600 }}>{lbl}</button>)}</div>{eSplitMode === "equal" ? <div style={{ fontSize: 11, color: "var(--muted)", fontFamily: "var(--font-b)" }}>{included.length > 0 ? `${fmt(eq[0] || 0)} each · ${included.length} ${included.length === 1 ? "person" : "people"}` : "Pick at least one person"}</div> : <div>{included.map(p => <div key={p} style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}><span style={{ flex: 1, fontSize: 12, fontFamily: "var(--font-h)", color: "var(--text)" }}>{p}</span><input type="number" inputMode="decimal" value={eSplitAmts[p] ?? ""} onChange={e => sESplitAmts(prev => ({ ...prev, [p]: e.target.value }))} placeholder="₹" style={{ ...is, width: 90, marginBottom: 0 }} /></div>)}<div style={{ fontSize: 10.5, fontFamily: "var(--font-h)", fontWeight: 600, color: Math.abs(off) > 0.05 ? acc : grn, marginTop: 2 }}>{fmt(customSum)} / {fmt(amtNum)}{Math.abs(off) > 0.05 ? ` · ${off > 0 ? "short" : "over"} ${fmt(Math.abs(off))}` : " ✓"}</div></div>}</div>; })()}<button className="evPress" onClick={() => { if ((eEditId ? saveExpEdit() : addExp()) === true) sAddSheet(null); }} style={{ width: "100%", padding: 14, border: "none", borderRadius: 12, background: acc, color: "#fff", fontFamily: "var(--font-h)", fontSize: 14, fontWeight: 700, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", gap: 6 }}>{eEditId ? <><IconCheck size={15} />Save Changes</> : <><IconPlus size={15} />Add Expense</>}</button></div></div>}
      {addSheet === "split" && <div style={shO} onClick={() => { sEIouEditId(null); sAddSheet(null); }}><div onClick={e => e.stopPropagation()} style={shI}>{shHd(eIouEditId ? "Edit Split" : "Add Split", () => { sEIouEditId(null); sAddSheet(null); })}<div style={{ display: "flex", gap: 6, marginBottom: 12 }}>{["owed", "owe"].map(d => <button key={d} onClick={() => sSD(d)} style={{ flex: 1, minWidth: 0, padding: "10px 6px", borderRadius: 10, fontSize: 12, fontFamily: "var(--font-h)", border: `1.5px solid ${sd === d ? (d === "owe" ? acc : grn) : "var(--border)"}`, background: sd === d ? (d === "owe" ? tint(acc, "18") : tint(grn, "18")) : "var(--bg)", color: sd === d ? (d === "owe" ? acc : grn) : "var(--muted)", cursor: "pointer", fontWeight: sd === d ? 600 : 500, display: "flex", alignItems: "center", justifyContent: "center", gap: 5 }}>{d === "owe" ? <ArrowUpRight size={13} /> : <ArrowDownLeft size={13} />}{d === "owe" ? "I owe them" : "They owe me"}</button>)}</div><input value={sn} onChange={e => sSN(e.target.value)} placeholder="Friend name" style={{ ...is, marginBottom: 10 }} /><div style={{ display: "flex", gap: 8, marginBottom: 14 }}><input type="number" inputMode="decimal" value={sa} onChange={e => sSA(e.target.value)} placeholder="₹" style={{ ...is, width: 90, flexShrink: 0 }} /><input value={spNote} onChange={e => sSPNote(e.target.value)} placeholder="Note (optional)" style={{ ...is, flex: 1, minWidth: 0 }} /></div><button className="evPress" onClick={() => { if (addSplit() === true) sAddSheet(null); }} style={{ width: "100%", padding: 14, border: "none", borderRadius: 12, background: grn, color: "#fff", fontFamily: "var(--font-h)", fontSize: 14, fontWeight: 700, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", gap: 6 }}>{eIouEditId ? <><IconCheck size={15} />Save</> : <><IconPlus size={15} />Add Split</>}</button></div></div>}
      {/* Bill Splitter is solo-event only: in group events the per-expense
          "Paid by" flow already creates the IOUs, and the BALANCES card
          reconciles only against those + settlements — splitter-made IOUs
          would double-track the same money. */}
      {addSheet === "bill" && !isGroup && <div style={shO} onClick={() => { sBsS(1); sBsT(""); sBsP([{ name: "", amount: "" }]); sBsN(""); sAddSheet(null); }}><div onClick={e => e.stopPropagation()} style={shI}>{(() => {
        const totalNum = (() => { const n = parseAmount(bsTotal); return Number.isFinite(n) && n > 0 ? n : 0; })(), validPpl = bsPpl.filter(p => p.name.trim()), hc = validPpl.length + 1;
        const equalShares = distributeAmount(totalNum, hc);
        const custOT = bsPpl.reduce((s, p) => s + ((Number.isFinite(parseAmount(p.amount)) ? parseAmount(p.amount) : 0)), 0), custMy = Math.max(0, totalNum - custOT);
        // Every mode resolves to ONE array of rupee shares, You at index 0 —
        // equal and exact-₹ included. Keeping four parallel derivations is how
        // a mode ends up splitting to a total the expense does not match.
        const otherWeights = validPpl.map(p => { const n = parseAmount(p.amount); return Number.isFinite(n) && n > 0 ? n : 0; });
        const weighted = bsMode === "percent" || bsMode === "shares";
        const shares = weighted
          ? distributeByWeights(totalNum, splitWeights(bsMode, { mine: bsMine, others: otherWeights }))
          : bsMode === "equal" ? equalShares : [custMy, ...otherWeights];
        const otherShares = shares.slice(1);
        const myShare = shares[0] || 0;
        const issue = weighted
          ? splitIssue(bsMode, { total: totalNum, mine: bsMine, others: otherWeights })
          : (totalNum <= 0 ? "Enter the bill total" : !validPpl.length ? "Add at least one person" : (bsMode === "custom" && !(custOT > 0 && custOT <= totalNum)) ? (custOT > totalNum ? "Those amounts exceed the bill" : "Enter what each person owes") : null);
        const canSub = !issue;
        const bsReset = () => { sBsT(""); sBsP([{ name: "", amount: "" }]); sBsN(""); sBsS(1); };
        const bsClose = () => { bsReset(); sAddSheet(null); };
        const bsSubmit = () => { if (!canSub || !sel) return; const gid = uid(); if (totalNum > 0) { const ok = oE({ amount: totalNum, categoryId: bsCat, walletId: bsW, note: bsNote || `Bill split — paid by you (your share ${fmt(myShare)})`, date: localDateKey(), eventId: sel.id, groupId: gid }); if (ok === false) return } validPpl.forEach((p, idx) => { const amt = roundMoney(otherShares[idx] || 0); if (amt > 0) oS({ id: uid(), name: p.name.trim(), amount: amt, direction: "owed", settled: false, eventId: sel.id, groupId: gid }) }); sBsS(3); setTimeout(() => { bsReset(); sAddSheet(c => c === "bill" ? null : c); }, 1600) };
        if (bsStep === 3) return <div style={{ textAlign: "center", padding: "22px 0 10px" }}><div style={{ display: "flex", justifyContent: "center", marginBottom: 8, color: grn }}><CheckCircle size={36} weight="fill" /></div><div style={{ fontFamily: "var(--font-h)", fontSize: 14, color: grn, fontWeight: 700 }}>Split recorded</div><div style={{ fontSize: 12, color: "var(--muted)", marginTop: 4, fontFamily: "var(--font-b)" }}>Full bill paid. Your final share is {fmt(myShare)}.</div></div>;
        if (bsStep === 2) { const cat = cats.find(c => c.id === bsCat) || cats[0]; return <>{shHd("Confirm Split", bsClose)}<div style={{ background: tint(acc, "10"), borderRadius: 12, padding: "12px 14px", marginBottom: 10 }}><div style={{ fontSize: 10, color: "var(--muted)", fontFamily: "var(--font-h)", fontWeight: 600, letterSpacing: "0.8px", marginBottom: 6 }}>PAID NOW</div><div style={{ display: "flex", alignItems: "center", gap: 10 }}><DI2 id={cat?.id} accent={cat?.neon || cat?.color} size={20} /><div style={{ flex: 1, minWidth: 0, fontSize: 13, fontFamily: "var(--font-h)", fontWeight: 600, color: "var(--text)" }}>Full bill from {wl.find(w => w.id === bsW)?.name || "wallet"}</div><div style={{ fontSize: 17, fontWeight: 700, fontFamily: "var(--font-h)", color: acc }}>−{fmt(totalNum)}</div></div></div><div style={{ background: tint(grn, "10"), borderRadius: 12, padding: "10px 14px", marginBottom: 14, display: "flex", justifyContent: "space-between", fontSize: 12.5, fontFamily: "var(--font-h)", color: "var(--ts)" }}><span>Your final share</span><span style={{ fontWeight: 700, color: acc }}>{fmt(myShare)}</span></div><div style={{ marginBottom: 16 }}><div style={{ fontSize: 10, color: "var(--muted)", fontFamily: "var(--font-h)", fontWeight: 600, letterSpacing: "0.8px", marginBottom: 6 }}>THEY OWE YOU</div>{validPpl.map((p, i) => { const amt = bsMode === "equal" ? otherShares[i] : roundMoney((Number.isFinite(parseAmount(p.amount)) ? parseAmount(p.amount) : 0)); return <div key={i} style={{ display: "flex", justifyContent: "space-between", padding: "8px 0", borderBottom: "1px solid var(--border)" }}><span style={{ fontSize: 13, fontFamily: "var(--font-h)", color: "var(--text)" }}>{p.name}</span><span style={{ fontSize: 13, fontFamily: "var(--font-h)", fontWeight: 600, color: grn }}>{fmt(amt)}</span></div> })}</div><div style={{ display: "flex", gap: 8 }}><button className="evPress" onClick={() => sBsS(1)} style={{ flex: 1, padding: 13, border: "1.5px solid var(--border)", borderRadius: 12, background: "transparent", color: "var(--muted)", fontFamily: "var(--font-h)", fontSize: 13, cursor: "pointer" }}>Back</button><button className="evPress" onClick={bsSubmit} style={{ flex: 2, padding: 13, border: "none", borderRadius: 12, background: grn, color: "#fff", fontFamily: "var(--font-h)", fontSize: 13, fontWeight: 700, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", gap: 5 }}><IconCheck size={14} />Confirm</button></div></>; }
        return <>{shHd("Bill Splitter", bsClose)}<div style={{ display: "flex", gap: 6, marginBottom: 14 }}>{[{ id: "equal", label: "Equal" }, { id: "percent", label: "%" }, { id: "shares", label: "Shares" }, { id: "custom", label: "Exact ₹" }].map(m => <button key={m.id} onClick={() => sBsM(m.id)} style={{ flex: 1, minWidth: 0, padding: "10px 4px", borderRadius: 10, fontSize: 11.5, fontFamily: "var(--font-h)", border: `1.5px solid ${bsMode === m.id ? ind : "var(--border)"}`, background: bsMode === m.id ? tint(ind, "18") : "var(--bg)", color: bsMode === m.id ? ind : "var(--muted)", cursor: "pointer", fontWeight: 600 }}>{m.label}</button>)}</div><label style={ls}>Total Bill (₹)</label><input type="number" inputMode="decimal" value={bsTotal} onChange={e => sBsT(e.target.value)} placeholder="0" style={{ ...is, marginBottom: 12, fontSize: 22, fontWeight: 700, fontFamily: "var(--font-h)", textAlign: "center" }} /><label style={ls}>Note (optional)</label><input value={bsNote} onChange={e => sBsN(e.target.value)} placeholder="What was this bill for?" style={{ ...is, marginBottom: 12 }} />{bsMode === "shares" && <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10, padding: "9px 12px", background: "var(--bg)", borderRadius: 10, border: "1px solid var(--border)" }}><span style={{ flex: 1, fontSize: 12, fontFamily: "var(--font-h)", fontWeight: 600, color: "var(--text)" }}>Your shares</span><input type="number" inputMode="numeric" min="0" value={bsMine} onChange={e => sBsMine(e.target.value)} style={{ ...is, width: 72, flexShrink: 0, textAlign: "center", marginBottom: 0 }} /></div>}<label style={ls}>People (excluding you){bsMode === "percent" ? " · %" : bsMode === "shares" ? " · shares" : ""}</label>{bsPpl.map((p, i) => <div key={i} style={{ display: "flex", gap: 6, marginBottom: 8, alignItems: "center" }}><input value={p.name} onChange={e => sBsP(pp => pp.map((x, idx) => idx === i ? { ...x, name: e.target.value } : x))} placeholder="Name" style={{ ...is, flex: 1, minWidth: 0 }} />{bsMode !== "equal" && <input type="number" inputMode="decimal" min="0" value={p.amount} onChange={e => sBsP(pp => pp.map((x, idx) => idx === i ? { ...x, amount: e.target.value } : x))} placeholder={bsMode === "percent" ? "%" : bsMode === "shares" ? "×" : "₹"} title={bsMode === "percent" ? "Their share of the bill, in percent" : bsMode === "shares" ? "How many shares they carry" : "Exactly what they owe"} style={{ ...is, width: 72, flexShrink: 0, textAlign: "center" }} />}{bsMode !== "equal" && p.name.trim() && !(Number.isFinite(parseAmount(p.amount)) && parseAmount(p.amount) > 0) && <span style={{ fontSize: 10, color: acc, flexShrink: 0, fontFamily: "var(--font-h)", fontWeight: 600 }}>{bsMode === "custom" ? "₹0!" : "0"}</span>}{bsPpl.length > 1 && <button onClick={() => sBsP(pp => pp.filter((_, idx) => idx !== i))} style={{ background: "none", border: "none", color: "var(--muted)", cursor: "pointer", opacity: 0.5, display: "flex", padding: 2 }}><IconX size={14} /></button>}</div>)}<button className="evPress" onClick={() => sBsP(p => [...p, { name: "", amount: "" }])} style={{ background: "none", border: "1.5px dashed var(--border)", borderRadius: 10, padding: "9px 14px", fontSize: 12, color: "var(--muted)", cursor: "pointer", fontFamily: "var(--font-h)", marginBottom: 12, width: "100%", display: "flex", alignItems: "center", justifyContent: "center", gap: 5 }}><IconPlus size={13} />Add person</button>{totalNum > 0 && validPpl.length > 0 && <div style={{ background: "var(--bg)", borderRadius: 10, padding: "10px 14px", marginBottom: 12, border: "1px solid var(--border)" }}>{bsMode === "equal" ? <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, fontFamily: "var(--font-h)", color: "var(--ts)" }}><span>Per person ({hc})</span><span style={{ fontWeight: 600 }}>{fmt(equalShares[0] || 0)}</span></div> : bsMode === "custom" ? <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, fontFamily: "var(--font-h)", color: custOT > totalNum ? acc : "var(--ts)" }}><span>Others total</span><span style={{ fontWeight: 600 }}>{fmt(custOT)} / {fmt(totalNum)}{custOT > totalNum ? " (over!)" : ""}</span></div> : <div>{validPpl.map((p, i) => <div key={i} style={{ display: "flex", justifyContent: "space-between", fontSize: 12, fontFamily: "var(--font-h)", color: "var(--ts)", marginBottom: 3 }}><span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{p.name.trim()}{bsMode === "percent" ? ` · ${otherWeights[i] || 0}%` : ` · ×${otherWeights[i] || 0}`}</span><span style={{ fontWeight: 600, flexShrink: 0, marginLeft: 8 }}>{fmt(otherShares[i] || 0)}</span></div>)}</div>}<div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, fontFamily: "var(--font-h)", color: acc, fontWeight: 700, marginTop: 6 }}><span>Your share</span><span>{fmt(myShare)}</span></div></div>}<label style={ls}>Category</label><div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 12 }}>{cats.map(c => <button key={c.id} onClick={() => sBsC(c.id)} style={{ padding: "7px 12px", borderRadius: 10, fontSize: 12, fontFamily: "var(--font-b)", border: `1.5px solid ${bsCat === c.id ? c.color : "var(--border)"}`, background: bsCat === c.id ? tint(c.color, "18") : "var(--bg)", color: bsCat === c.id ? c.color : "var(--ts)", cursor: "pointer", fontWeight: bsCat === c.id ? 600 : 400, display: "flex", alignItems: "center", gap: 4 }}><DI2 id={c.id} accent={c.neon || c.color} size={14} />{c.name}</button>)}</div><label style={ls}>Paid From</label><div style={{ display: "flex", gap: 6, marginBottom: 14 }}>{wl.map(w => <button key={w.id} onClick={() => sBsW(w.id)} style={{ flex: 1, minWidth: 0, padding: "9px 4px", borderRadius: 10, border: `1.5px solid ${bsW === w.id ? w.color : "var(--border)"}`, background: bsW === w.id ? tint(w.color, "15") : "var(--bg)", fontSize: 12, fontWeight: bsW === w.id ? 600 : 500, fontFamily: "var(--font-h)", color: bsW === w.id ? w.color : "var(--muted)", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", gap: 4 }}><DI2 id={w.id} accent={w.neon || w.color} size={12} />{w.name}</button>)}</div>{issue && totalNum > 0 && validPpl.length > 0 && <div style={{ fontSize: 11.5, color: acc, fontFamily: "var(--font-h)", fontWeight: 600, textAlign: "center", marginBottom: 8 }}>{issue}</div>}<button className="evPress" onClick={() => { if (canSub) sBsS(2) }} disabled={!canSub} style={{ width: "100%", padding: 14, border: "none", borderRadius: 12, background: canSub ? grn : "var(--border)", color: "#fff", fontFamily: "var(--font-h)", fontSize: 13, fontWeight: 700, cursor: canSub ? "pointer" : "default", opacity: canSub ? 1 : 0.6, display: "flex", alignItems: "center", justifyContent: "center", gap: 5 }}>Review Split<ArrowRight size={13} /></button></>;
      })()}</div></div>}
      {doneConfirm && <div style={shO} onClick={() => sDoneConfirm(false)}><div onClick={e => e.stopPropagation()} style={shI}><div style={{ fontFamily: "var(--font-h)", fontSize: 16, fontWeight: 700, color: "var(--text)", marginBottom: 8 }}>Mark event done?</div><div style={{ fontSize: 13, color: "var(--muted)", fontFamily: "var(--font-b)", marginBottom: 20, lineHeight: 1.6 }}>{pendingCnt} unsettled IOU{pendingCnt === 1 ? "" : "s"} remain in this event. They stay visible and can still be settled later — and you can reopen the event any time.</div><div style={{ display: "flex", gap: 10 }}><button className="evPress" onClick={() => sDoneConfirm(false)} style={{ flex: 1, padding: 13, border: "1.5px solid var(--border)", borderRadius: 12, background: "transparent", color: "var(--muted)", fontFamily: "var(--font-h)", fontSize: 13, fontWeight: 600, cursor: "pointer" }}>Cancel</button><button className="evPress" onClick={() => { oMD(sel.id); sDoneConfirm(false); }} style={{ flex: 1, padding: 13, border: "none", borderRadius: 12, background: grn, color: "#fff", fontFamily: "var(--font-h)", fontSize: 13, fontWeight: 700, cursor: "pointer" }}>Mark Done</button></div></div></div>}
      {/* Event settle-up. Three things here are load-bearing, and all three were
          wrong: (1) the amount is the TRACKED IOU net with this person, not the
          fair-share simplifier's figure — the simplifier can route a debt through
          a participant the IOU ledger has no row for, so the button promised one
          number while settleEventNet moved another; (2) `expectCash` is passed, so
          any residual drift is refused instead of silently banked (CLAUDE.md: no
          settle path skips that check); (3) the wallet defaults through
          defaultSettleWalletId and hides UPI Lite when money is coming IN — it
          used to default to wallets[0] (UPI Lite), which settleEventNet rejects
          outright, so "X pays you" failed on every first tap. */}
      {suTgt && (() => {
        // Direction comes from the IOU net, not the simplifier's arrow: the two
        // can point opposite ways once a debt is routed through a third
        // participant, and it is the IOU net that decides what actually moves.
        const youPay = (suTgt.ioNet ?? 0) < 0;
        const due = roundMoney(Math.abs(suTgt.ioNet ?? suTgt.amt));
        const entered = parseAmount(suAmt);
        const zeroed = Number.isFinite(entered) && roundMoney(entered) === 0;
        const partial = Number.isFinite(entered) && entered > 0 && roundMoney(entered) < due - 0.005;
        const writeOffAll = zeroed && suForgive;
        const payAmt = zeroed ? "0" : (partial ? suAmt : "");
        const moves = zeroed ? 0 : roundMoney(Math.min(Number.isFinite(entered) && entered > 0 ? entered : due, due));
        const blockUpi = !zeroed && settleWritesIncoming({ net: suTgt.ioNet ?? 0, hasOwedItems: suTgt.hasIncoming, partial });
        const walletOpts = blockUpi ? wl.filter(w => !isUpiLite(w)) : wl;
        const effW = walletOpts.some(w => w.id === suW) ? suW : (walletOpts[0]?.id ?? suW);
        const mismatch = suTgt.ioNet != null && Math.abs(due - roundMoney(suTgt.amt)) > 0.011;
        return <div style={shO} onClick={() => sSuTgt(null)}><div onClick={e => e.stopPropagation()} style={shI}>
          <div style={{ fontFamily: "var(--font-h)", fontSize: 16, fontWeight: 700, color: "var(--text)", marginBottom: 8 }}>Settle up with {suTgt.who}</div>
          {due <= 0.005 ? <div style={{ fontSize: 13, color: "var(--muted)", fontFamily: "var(--font-b)", marginBottom: 18, lineHeight: 1.6 }}>No tracked IOUs left with <strong style={{ color: "var(--text)" }}>{suTgt.who}</strong> in this event — the balance above comes from shares that route through someone else, so there is nothing here to settle.</div> : <>
            <div style={{ fontSize: 13, color: "var(--muted)", fontFamily: "var(--font-b)", marginBottom: mismatch ? 8 : 16, lineHeight: 1.6 }}>{youPay ? <>You pay <strong style={{ color: "var(--text)" }}>{suTgt.who}</strong></> : <><strong style={{ color: "var(--text)" }}>{suTgt.who}</strong> pays you</>} <strong style={{ color: "var(--text)", fontFamily: "var(--font-h)" }}>{fmt(due)}</strong> — pay the full amount to clear it in one move, enter less to settle part of it, or enter 0 to write it off.</div>
            {mismatch && <div style={{ fontSize: 11, color: "#F4A261", fontFamily: "var(--font-b)", marginBottom: 16, lineHeight: 1.5 }}>The balance above says {fmt(roundMoney(suTgt.amt))}, but only {fmt(due)} of it is a tracked IOU between you and {suTgt.who}. The rest is squared up through another participant, so only {fmt(due)} can be settled here.</div>}
            <label style={ls}>Amount</label>
            <input type="number" inputMode="decimal" value={suAmt} onChange={e => { sSuAmt(e.target.value); sSuForgive(false); }} placeholder="₹" style={{ ...is, marginBottom: 6 }} />
            <div style={{ fontSize: 10.5, color: "var(--muted)", fontFamily: "var(--font-b)", marginBottom: 12 }}>Full balance {fmt(due)}{partial && !suForgive ? ` · ${fmt(roundMoney(due - roundMoney(entered)))} will stay pending` : ""}</div>
            {(partial || zeroed) && <button className="evPress" onClick={() => sSuForgive(f => !f)} aria-pressed={suForgive} style={{ display: "flex", alignItems: "center", gap: 7, marginBottom: 16, width: "100%", background: suForgive ? "#F4A26118" : "transparent", border: `1.5px solid ${suForgive ? "#F4A261" : "var(--border)"}`, borderRadius: 9, padding: "9px 11px", cursor: "pointer", color: suForgive ? "#F4A261" : "var(--muted)", fontFamily: "var(--font-h)", fontSize: 11.5, fontWeight: 600, textAlign: "left" }}><span style={{ width: 14, height: 14, borderRadius: 4, border: `1.5px solid ${suForgive ? "#F4A261" : "var(--muted)"}`, background: suForgive ? "#F4A261" : "transparent", display: "inline-flex", alignItems: "center", justifyContent: "center", color: "#fff", fontSize: 10, flexShrink: 0 }}>{suForgive ? "✓" : ""}</span>{zeroed ? `Write off the whole ${fmt(due)} — nothing changes hands` : `Write off the remaining ${fmt(roundMoney(due - roundMoney(entered)))} — full and final`}</button>}
            {!zeroed && <><label style={ls}>{youPay ? "Pay from" : "Receive into"}</label><div style={{ display: "flex", gap: 6, marginBottom: 18 }}>{walletOpts.map(w => <button key={w.id} className="evPress" onClick={() => sSuW(w.id)} style={{ flex: 1, minWidth: 0, padding: "10px 4px", borderRadius: 10, border: `1.5px solid ${effW === w.id ? w.color : "var(--border)"}`, background: effW === w.id ? tint(w.color, "15") : "var(--bg)", fontSize: 12, fontWeight: effW === w.id ? 600 : 500, fontFamily: "var(--font-h)", color: effW === w.id ? w.color : "var(--muted)", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", gap: 4 }}><DI2 id={w.id} accent={w.neon || w.color} size={12} />{w.name}</button>)}</div></>}
          </>}
          <div style={{ display: "flex", gap: 10 }}>
            <button className="evPress" onClick={() => sSuTgt(null)} style={{ flex: 1, padding: 13, border: "1.5px solid var(--border)", borderRadius: 12, background: "transparent", color: "var(--muted)", fontFamily: "var(--font-h)", fontSize: 13, fontWeight: 600, cursor: "pointer" }}>{due <= 0.005 ? "Close" : "Cancel"}</button>
            {due > 0.005 && <button className="evPress" disabled={zeroed && !suForgive} onClick={ev => { if (ev.currentTarget.disabled) return; const expect = zeroed ? 0 : ((suTgt.ioNet ?? 0) < 0 ? -moves : moves); const ok = oSEN(sel.id, suTgt.who, effW, payAmt, { forgiveRemainder: (partial || zeroed) && suForgive, expectCash: expect }); if (ok !== false) sSuTgt(null); }} style={{ flex: 2, padding: 13, border: "none", borderRadius: 12, background: zeroed && !suForgive ? "var(--bg)" : writeOffAll ? "#F4A261" : grn, color: zeroed && !suForgive ? "var(--muted)" : "#fff", fontFamily: "var(--font-h)", fontSize: 13, fontWeight: 700, cursor: zeroed && !suForgive ? "not-allowed" : "pointer", display: "flex", alignItems: "center", justifyContent: "center", gap: 5 }}><IconCheck size={14} />{zeroed && !suForgive ? "Enter an amount, or tick write-off" : writeOffAll ? `Write off ${fmt(due)}` : `Settle ${fmt(moves)}${partial && suForgive ? " & close" : ""}`}</button>}
          </div>
        </div></div>;
      })()}
      {editOpen && <div style={shO} onClick={() => sEditOpen(false)}><div onClick={e => e.stopPropagation()} style={shI}>{shHd("Edit Event", () => sEditOpen(false))}<label style={ls}>Name</label><input value={enName} onChange={e => sEnName(e.target.value)} style={{ ...is, marginBottom: 12 }} /><label style={ls}>Icon</label><div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 12 }}>{EI.map(id => <button key={id} className="evPress" onClick={() => sEnIcon(id)} style={{ width: 38, height: 38, borderRadius: 10, display: "flex", alignItems: "center", justifyContent: "center", border: `1.5px solid ${enIcon === id ? acc : "var(--border)"}`, background: enIcon === id ? tint(acc, "15") : "var(--bg)", cursor: "pointer", color: enIcon === id ? acc : "var(--muted)" }}><EvIcon id={id} size={18} /></button>)}</div><label style={ls}>Date</label><input type="date" value={enDate} onChange={e => sEnDate(e.target.value)} style={{ ...is, marginBottom: 12 }} />{isGroup && <><label style={ls}>Participants</label><div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 8 }}>{enParts.map(p => { const locked = partActive(p); return <span key={p} title={locked ? "Has expenses or IOUs in this event — can't be removed" : undefined} style={{ display: "inline-flex", alignItems: "center", gap: 5, padding: "7px 11px", borderRadius: 10, fontSize: 12, border: "1.5px solid var(--border)", background: "var(--bg)", color: "var(--text)", fontFamily: "var(--font-b)" }}>{p}{locked ? <span style={{ fontSize: 9, color: "var(--muted)", letterSpacing: "0.5px" }}>in use</span> : <button onClick={() => sEnParts(pp => pp.filter(x => x !== p))} style={{ background: "none", border: "none", color: "var(--muted)", cursor: "pointer", padding: 0, display: "flex" }}><IconX size={12} /></button>}</span>; })}</div><div style={{ display: "flex", gap: 6, marginBottom: 6 }}><input value={enNew} onChange={e => sEnNew(e.target.value)} onKeyDown={e => { if (e.key === "Enter") addEnPart(); }} placeholder="Add person" style={{ ...is, flex: 1, minWidth: 0 }} /><button className="evPress" onClick={addEnPart} style={{ padding: "10px 15px", border: "none", borderRadius: 10, background: acc, color: "#fff", cursor: "pointer", display: "flex", alignItems: "center", flexShrink: 0 }}><IconPlus size={15} /></button></div><div style={{ fontSize: 10.5, color: "var(--muted)", marginBottom: 14, lineHeight: 1.5, fontFamily: "var(--font-b)" }}>People with recorded expenses or IOUs can't be removed. Adding or removing people changes how totals are shared.</div></>}<button className="evPress" onClick={() => { const nid = uid(); oC({ id: nid, name: sel.name, emoji: sel.emoji, date: localDateKey(), status: "active", type: sel.type, participants: [...(sel.participants || [])] }); sEditOpen(false); goDetail(nid); showT("Event duplicated — fresh copy, no expenses", "success"); }} style={{ width: "100%", padding: 11, marginBottom: 12, border: "1.5px dashed var(--border)", borderRadius: 10, background: "transparent", color: "var(--muted)", fontFamily: "var(--font-h)", fontSize: 12, fontWeight: 600, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", gap: 6 }}><IconPlus size={13} />Duplicate as new event</button><div style={{ display: "flex", gap: 10 }}><button className="evPress" onClick={() => sEditOpen(false)} style={{ flex: 1, padding: 13, border: "1.5px solid var(--border)", borderRadius: 12, background: "transparent", color: "var(--muted)", fontFamily: "var(--font-h)", fontSize: 13, fontWeight: 600, cursor: "pointer" }}>Cancel</button><button className="evPress" onClick={saveEdit} style={{ flex: 2, padding: 13, border: "none", borderRadius: 12, background: acc, color: "#fff", fontFamily: "var(--font-h)", fontSize: 13, fontWeight: 700, cursor: "pointer" }}>Save Changes</button></div></div></div>}
      {stgt && <SettleM split={stgt} remaining={remainForSplit(stgt)} wallets={wl} onConfirm={(wid, amount, date, opts) => { const r = oSS(stgt.id, wid, amount, date, opts); if (r === false) return false; sSTgt(null); return true; }} onClose={() => sSTgt(null)} />}{expDelId && (() => { const exp = ex.find(e => e.id === expDelId); if (!exp) return null; const cat = cats.find(c => c.id === exp.categoryId); const linked = exp.groupId ? sp.filter(s => s.groupId === exp.groupId && !s.deleted_at).length : 0; return <div style={shO} onClick={() => sExpDelId(null)}><div onClick={e => e.stopPropagation()} style={shI}><div style={{ fontFamily: "var(--font-h)", fontSize: 16, fontWeight: 700, color: "var(--text)", marginBottom: 8 }}>Delete this expense?</div><div style={{ fontSize: 13, color: "var(--muted)", fontFamily: "var(--font-b)", marginBottom: 20, lineHeight: 1.6 }}>{cat?.name || "Expense"}{exp.note ? ` · ${exp.note}` : ""} — {fmt(exp.amount)}.{linked > 0 ? ` Also removes ${linked} linked split${linked === 1 ? "" : "s"} from this group expense.` : ""} You can undo right after.</div><div style={{ display: "flex", gap: 10 }}><button className="evPress" onClick={() => sExpDelId(null)} style={{ flex: 1, padding: 13, border: "1.5px solid var(--border)", borderRadius: 12, background: "transparent", color: "var(--muted)", fontFamily: "var(--font-h)", fontSize: 13, fontWeight: 600, cursor: "pointer" }}>Cancel</button><button className="evPress" onClick={() => { oDE(expDelId); sExpDelId(null); }} style={{ flex: 1, padding: 13, border: "none", borderRadius: 12, background: "#c0524a", color: "#fff", fontFamily: "var(--font-h)", fontSize: 13, fontWeight: 700, cursor: "pointer" }}>Delete</button></div></div></div>; })()}{confirmOverlay}</div>
  }

  const active = [...evs.filter(e => e.status === "active")].sort((a, b) => (b.date || "").localeCompare(a.date || "")), done = [...evs.filter(e => e.status === "completed")].sort((a, b) => (b.date || "").localeCompare(a.date || ""));
  const totalNs = evs.reduce((s, ev) => s + netSpent(ev.id), 0), unsettledCnt = evs.filter(ev => sp.some(s => s.eventId === ev.id && !s.settled)).length;
  // Search over events. Until now the only way back to a trip from six months
  // ago was to scroll — the ONE search box in the app lived in History and
  // covered transactions only. An event is findable by its name, anyone who was
  // on it, anything logged inside it, and any amount it contains (its own total
  // or any single expense), with the same AND-token rules History uses.
  const evQ = evSearch.trim();
  const tabEvsAll = evTab === "active" ? active : evTab === "past" ? done : [...active, ...done];
  // A search deliberately spans EVERY tab: looking for a past trip from the
  // Active tab and getting nothing reads as "it is gone", not "wrong tab".
  const tabEvs = evQ ? [...active, ...done].filter(e => matchesMulti(evRows.get(e.id) || { text: [e.name] }, evQ)) : tabEvsAll;
  const MONTH_N = ["January","February","March","April","May","June","July","August","September","October","November","December"];
  const grouped = Object.entries(tabEvs.reduce((acc, ev) => { const d = ev.date ? new Date(ev.date + "T12:00:00") : null; const k = d ? `${MONTH_N[d.getMonth()]} ${d.getFullYear()}` : "Unknown"; if (!acc[k]) acc[k] = []; acc[k].push(ev); return acc; }, {}));
  return <div className="nmEvH" style={{ position: "relative", background: pC, display: "flex", flexDirection: "column", overflow: "hidden" }}><TopoBg /><div style={{ position: "relative", zIndex: 10, padding: "max(20px, calc(env(safe-area-inset-top, 0px) + 14px)) 24px 16px", display: "flex", alignItems: "center", justifyContent: "space-between" }}><div><div style={{ fontFamily: "'Playfair Display', Georgia, serif", fontSize: 26, color: inkC, letterSpacing: "-0.3px", fontWeight: 400 }}>Events</div><div style={{ fontSize: 11, color: mutC, letterSpacing: "1.2px", textTransform: "uppercase", marginTop: 2 }}>Track shared spending</div></div></div><div style={{ position: "relative", zIndex: 10, margin: "0 20px 20px", background: stripC, borderRadius: 14, padding: "14px 18px", display: "flex", justifyContent: "space-between", alignItems: "center" }}><div style={{ textAlign: "center" }}><div style={{ fontSize: 15, fontWeight: 500, color: "#C9A84C", fontFamily: "'Playfair Display', Georgia, serif" }}>{evs.length}</div><div style={{ fontSize: 10, color: "rgba(255,255,255,0.4)", letterSpacing: "0.8px", textTransform: "uppercase", marginTop: 2 }}>Events</div></div><div style={{ width: 1, height: 28, background: "rgba(255,255,255,0.1)" }} /><div style={{ textAlign: "center" }}><div style={{ fontSize: 15, fontWeight: 500, color: "#C9A84C", fontFamily: "'Playfair Display', Georgia, serif" }}>{fmt(totalNs)}</div><div style={{ fontSize: 10, color: "rgba(255,255,255,0.4)", letterSpacing: "0.8px", textTransform: "uppercase", marginTop: 2 }}>Total</div></div><div style={{ width: 1, height: 28, background: "rgba(255,255,255,0.1)" }} /><div style={{ textAlign: "center" }}><div style={{ fontSize: 15, fontWeight: 500, color: "#C9A84C", fontFamily: "'Playfair Display', Georgia, serif" }}>{unsettledCnt}</div><div style={{ fontSize: 10, color: "rgba(255,255,255,0.4)", letterSpacing: "0.8px", textTransform: "uppercase", marginTop: 2 }}>Unsettled</div></div></div><div style={{ position: "relative", zIndex: 10, margin: "0 20px 12px" }}><div style={{ display: "flex", alignItems: "center", gap: 8, background: stoneC, borderRadius: 10, padding: "0 10px" }}><IconSearch size={14} color={mutC} /><input value={evSearch} onChange={e => sEvSearch(e.target.value)} placeholder="Search events, people, amounts…" style={{ flex: 1, minWidth: 0, border: "none", outline: "none", background: "transparent", padding: "10px 0", fontSize: 12.5, fontFamily: "var(--font-b)", color: inkC }} />{evSearch && <button onClick={() => sEvSearch("")} aria-label="Clear search" style={{ background: "none", border: "none", cursor: "pointer", color: mutC, display: "flex", padding: 2 }}><IconX size={14} /></button>}</div>{evQ && <div style={{ fontSize: 11, color: mutC, fontFamily: "var(--font-h)", marginTop: 6 }}>{tabEvs.length} {tabEvs.length === 1 ? "event" : "events"} across all tabs</div>}</div><div style={{ position: "relative", zIndex: 10, display: "flex", margin: "0 20px 20px", background: stoneC, borderRadius: 10, padding: 3, opacity: evQ ? 0.45 : 1 }}>{[["active","Active"],["past","Past"],["all","All"]].map(([t,l]) => <div key={t} onClick={() => sEvTab(t)} style={{ flex: 1, textAlign: "center", padding: 8, fontSize: 12, fontWeight: 500, color: evTab === t ? inkC : mutC, borderRadius: 8, cursor: "pointer", background: evTab === t ? pC : "transparent", boxShadow: evTab === t ? "0 1px 4px rgba(0,0,0,0.1)" : "none", letterSpacing: "0.5px", transition: "all 0.2s" }}>{l}</div>)}</div><div style={{ position: "relative", zIndex: 10, flex: 1, overflowY: "auto" }}>{tabEvs.length === 0 ? <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", padding: "40px 40px 20px", gap: 12, opacity: 0, animation: "evFadeIn 0.6s 0.3s ease both" }}><svg style={{ opacity: 0.15, marginBottom: 8 }} width="80" height="80" viewBox="0 0 80 80" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="40" cy="40" r="36" stroke="#2C2416" strokeWidth="1.5"/><circle cx="40" cy="40" r="28" stroke="#2C2416" strokeWidth="1"/><circle cx="40" cy="40" r="3" fill="#2C2416"/><path d="M40 20L44 38L40 36L36 38Z" fill="#C4603A"/><path d="M40 60L36 42L40 44L44 42Z" fill="#2C2416" opacity="0.4"/><path d="M20 40L38 36L36 40L38 44Z" fill="#2C2416" opacity="0.4"/><path d="M60 40L42 44L44 40L42 36Z" fill="#2C2416" opacity="0.4"/><text x="40" y="14" textAnchor="middle" fontFamily="sans-serif" fontSize="7" fill="#2C2416" opacity="0.6">N</text><text x="40" y="70" textAnchor="middle" fontFamily="sans-serif" fontSize="7" fill="#2C2416" opacity="0.6">S</text><text x="14" y="43" textAnchor="middle" fontFamily="sans-serif" fontSize="7" fill="#2C2416" opacity="0.6">W</text><text x="67" y="43" textAnchor="middle" fontFamily="sans-serif" fontSize="7" fill="#2C2416" opacity="0.6">E</text></svg><div style={{ fontFamily: "'Playfair Display', Georgia, serif", fontSize: 16, color: inkC, opacity: 0.6, textAlign: "center" }}>No {evTab === "all" ? "" : evTab + " "}events</div><div style={{ fontSize: 12, color: mutC, textAlign: "center", lineHeight: 1.6 }}>Add an event to start tracking shared costs with friends or family</div></div> : grouped.map(([month, mEvs]) => <div key={month}><div style={{ padding: "0 24px 12px", fontSize: 10, letterSpacing: "1.8px", textTransform: "uppercase", color: mutC, display: "flex", alignItems: "center", gap: 10 }}>{month}<div style={{ flex: 1, height: 1, background: "linear-gradient(to right, rgba(156,143,122,0.3), transparent)" }} /></div>{mEvs.map((ev, ei) => { const ns = netSpent(ev.id), isDone = ev.status === "completed", ps = sp.filter(s => s.eventId === ev.id && !s.settled).length, stalePs = (staleByEvent[ev.id] || []).length; return <div key={ev.id} onClick={() => goDetail(ev.id)} style={{ margin: "0 20px 12px", background: cardC, borderRadius: 16, padding: "16px 18px", display: "flex", alignItems: "center", gap: 14, boxShadow: "0 2px 12px rgba(44,36,22,0.07), 0 1px 3px rgba(44,36,22,0.05)", border: stalePs > 0 ? "1.5px solid var(--danger)" : "1px solid rgba(224,217,206,0.8)", cursor: "pointer", animation: "evSlideUp 0.4s ease both", animationDelay: `${ei * 0.06}s` }}><div style={{ width: 42, height: 42, borderRadius: 12, background: "linear-gradient(135deg, #F5EFE4, #EDE5D4)", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0, border: "1px solid rgba(184,150,62,0.15)" }}><EvIcon id={ev.emoji} size={20} /></div><div style={{ flex: 1, minWidth: 0 }}><div style={{ fontSize: 15, fontWeight: 500, color: inkC, letterSpacing: "-0.1px", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{ev.name}</div><div style={{ fontSize: 12, color: mutC, marginTop: 2 }}>{fmtDate(ev.date)}{!isDone && ps > 0 ? ` · ${ps} pending` : ""}{stalePs > 0 && <span style={{ color: "var(--danger)", fontWeight: 600 }}> · {stalePs} stale 2+ days</span>}</div></div><div style={{ textAlign: "right", flexShrink: 0 }}><div style={{ fontFamily: "'Playfair Display', Georgia, serif", fontSize: 17, color: inkC, fontWeight: 500 }}>{fmt(ns)}</div><div style={{ display: "inline-flex", alignItems: "center", gap: 4, marginTop: 4, background: isDone ? "rgba(90,122,90,0.1)" : "rgba(184,150,62,0.1)", color: isDone ? "#5A7A5A" : "#B8963E", fontSize: 10, fontWeight: 500, letterSpacing: "0.5px", padding: "3px 8px", borderRadius: 20, border: `1px solid ${isDone ? "rgba(90,122,90,0.2)" : "rgba(184,150,62,0.2)"}` }}>{isDone ? "✓ done" : "active"}</div></div><button onClick={e => { e.stopPropagation(); sEvDelConfirm(ev.id); }} style={{ background: "none", border: "none", color: mutC, cursor: "pointer", padding: "2px 4px", opacity: 0.4, flexShrink: 0, display: "flex" }}><IconX size={14} /></button></div>; })}</div>)}</div><button onClick={() => { sND(localDateKey()); sV("create"); }} style={{ position: "relative", zIndex: 10, margin: "16px 20px 20px", background: terraC, borderRadius: 14, padding: 16, display: "flex", alignItems: "center", justifyContent: "center", gap: 8, color: "white", fontSize: 14, fontWeight: 500, cursor: "pointer", border: "none", boxShadow: "0 4px 16px rgba(196,96,58,0.3)", letterSpacing: "0.3px", width: "calc(100% - 40px)" }}><svg width="16" height="16" viewBox="0 0 24 24" fill="none"><path d="M12 5V19M5 12H19" stroke="white" strokeWidth="2" strokeLinecap="round"/></svg>New Event</button>{confirmOverlay}</div>;
}

function NI({ type: t, active: a }) {
  const c = a ? "var(--neg)" : "var(--muted)";
  if (t === "dashboard") return <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke={c} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="5" rx="1.5" /><rect x="14" y="11" width="7" height="10" rx="1.5" /><rect x="3" y="13" width="7" height="8" rx="1.5" /></svg>;
  if (t === "add") return <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke={c} strokeWidth="2.5" strokeLinecap="round"><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></svg>;
  if (t === "events") return <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke={c} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="18" rx="2" /><line x1="16" y1="2" x2="16" y2="6" /><line x1="8" y1="2" x2="8" y2="6" /><line x1="3" y1="10" x2="21" y2="10" /><circle cx="12" cy="16" r="2" /></svg>;
  if (t === "history") return <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke={c} strokeWidth="2" strokeLinecap="round"><path d="M12 8v4l3 3" /><circle cx="12" cy="12" r="9" /></svg>;
  if (t === "settings") return <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke={c} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" /></svg>;
  if (t === "calendar") return <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke={c} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="18" rx="2" /><line x1="3" y1="10" x2="21" y2="10" /><line x1="8" y1="2" x2="8" y2="6" /><line x1="16" y1="2" x2="16" y2="6" /></svg>;
  return null
}

// Clean card style
const cc = { background: "var(--card)", border: "1px solid var(--border)", borderRadius: 20, boxShadow: "0 2px 16px rgba(0,0,0,0.04)" };

export default function Nomad() {
  const [module, setModule] = useState("finance");
  const [showSetup, setShowSetup] = useState(false);
  const [backendOpen, sBackendOpen] = useState(false);
  const [ntfyOpen, sNtfyOpen] = useState(false);
  const [ntfyCfg, sNtfyCfg] = useState(getNtfyConfig);
  const [ntfyTesting, sNtfyTesting] = useState(false);
  // Web Push (device) state: checking → unsupported | denied | off | on
  const [pushState, sPushState] = useState("checking");
  const [pushBusy, sPushBusy] = useState(false);
  useEffect(() => {
    if (!isPushSupported()) { sPushState("unsupported"); return; }
    if (Notification.permission === "denied") { sPushState("denied"); return; }
    getCurrentSubscription().then(s => sPushState(s ? "on" : "off")).catch(() => sPushState("off"));
  }, []);
  const [haptics, sHaptics] = useState(hapticsEnabled());
  const [reportOpen, sReportOpen] = useState(false);
  const [reportEmail, sReportEmail] = useState("");
  const [reportFreq, sReportFreq] = useState("monthly");
  const [reportCustomDays, sReportCustomDays] = useState(14);
  const [reportSendHour, sReportSendHour] = useState(6);
  const [reportIncExp, sReportIncExp] = useState(true);
  const [reportIncInc, sReportIncInc] = useState(true);
  const [reportIncTr, sReportIncTr] = useState(false);
  const [reportSelCats, sReportSelCats] = useState([]);
  const [reportActive, sReportActive] = useState(true);
  const [reportSendDow, sReportSendDow] = useState(1);
  const [reportSendDom, sReportSendDom] = useState(1);
  const [reportSaving, sReportSaving] = useState(false);
  const [reportScheduleId, sReportScheduleId] = useState(null);
  const [dbSetupModal, sDbSetupModal] = useState(false);
  const [dbSetupToken, sDbSetupToken] = useState("");
  const [dbSetupRunning, sDbSetupRunning] = useState(false);
  const [trendPeriod, sTrendPeriod] = useState("month");
  const [recCats, sRecCats] = useState(RC);
  const [tab, sTab] = useState(() => { try { return new URLSearchParams(window.location.search).has("add") ? "add" : "dashboard"; } catch { return "dashboard"; } }), [ex, sEx] = useState([]), [inc, sInc] = useState([]), [tr, sTr] = useState([]), [stl, sStl] = useState([]), [cats, sCats] = useState(DC), [isrc, sIsrc] = useState(DI), [sp, sSp] = useState([]), [evs, sEvs] = useState([]), [rec, sRec] = useState([]), [fm, sFm] = useState(localDateKey().slice(0, 7)), [loaded, sL] = useState(false), [ld, sLd] = useState(false), [dm, sDm] = useState(false), [toasts, sToasts] = useState([]), [nn, sNN] = useState(""), [ne2, sNE2] = useState("📁"), [nc, sNC] = useState("#E07A5F"), [mt, sMt] = useState("expense"), [clr, sClr] = useState(false), [nukeTxt, sNukeTxt] = useState(""), [addSeg, sAddSeg] = useState("log"), [calW, sCalW] = useState(null), [recountW, sRecountW] = useState(null), [ledgerW, sLedgerW] = useState(null), [wsb, sWsb] = useState({});
  // Snoozed bills: { recurringId: "YYYY-MM-DD" }. Held in STATE, not read from
  // localStorage at each render, so every surface that states "this bill is
  // due" — the dashboard card, the notification centre and the push digest —
  // reacts to a snooze from the same value. It used to be parsed inline inside
  // the dashboard's due-bill block and nowhere else.
  const [recSnooze, sRecSnooze] = useState(() => { try { return JSON.parse(localStorage.getItem("nomad-rec-snooze") || "{}"); } catch { return {}; } });
  const snoozeBill = useCallback((id, untilKey) => {
    sRecSnooze(prev => { const next = { ...prev, [id]: untilKey }; try { localStorage.setItem("nomad-rec-snooze", JSON.stringify(next)); } catch { /* quota */ } return next; });
  }, []);
  const [pendingSync, sPendingSync] = useState(getPendingSyncCount());
  const [deadLetterCount, sDeadLetterCount] = useState(getDeadLetterCount());
  const [calLog, sCalLog] = useState(() => { try { return JSON.parse(localStorage.getItem("nomad-cal-log") || "[]"); } catch { return []; } });
  // First-seen timestamp per active split id. `createdAt` is NOT persisted to
  // Supabase (not in COLS.splits, no DB column), so it's lost on every reload —
  // which made the "IOU pending 2+ days" banner fire for every synced split.
  // This local map records when each unsettled split was first observed, giving
  // a reliable age fallback without a DB migration.
  const [splitSeen, sSplitSeen] = useState(() => { try { return JSON.parse(localStorage.getItem("nomad-split-seen-v1") || "{}"); } catch { return {}; } });
  const [dlBanner, sDlBanner] = useState(() => getDeadLetterCount() > 0);
  const [localBanner, sLocalBanner] = useState(localMode);
  const [online, sOnline] = useState(typeof navigator === "undefined" ? true : navigator.onLine);
  const [staleData, sStaleData] = useState(false);
  const [swUpdate, sSwUpdate] = useState(false);
  // The Events screens are a fixed-height column (their list scrolls inside
  // it), so every sticky banner stacked above them — the local-only nudge that
  // every new user sees, offline, stale data, update ready — pushed the bottom
  // of that column, and its New Event / Create button, under the tab bar.
  // Publish the banners' combined height so the column can subtract it.
  useEffect(() => { try { const h = [...document.querySelectorAll("[data-nmb]")].reduce((t, el) => t + el.offsetHeight + 10, 0); const v = h + "px"; const st = document.documentElement.style; if (st.getPropertyValue("--nmb") !== v) st.setProperty("--nmb", v); } catch { /* measuring is best-effort */ } });
  const [manageXp, sManageXp] = useState(false);
  const [recAllOpen, sRecAllOpen] = useState(false); // partial-collapse for the Settings → Recurring bill list
  const [recDelConfirm, sRecDelConfirm] = useState(null);
  const [recEditId, sRecEditId] = useState(null);
  const [recDelItems, sRecDelItems] = useState(null);
  const [recDelLoading, sRecDelLoading] = useState(false);
  const [csvPreview, sCsvPreview] = useState(null);
  const [ledgerPreview, sLedgerPreview] = useState(null);
  const [ledgerLoading, sLedgerLoading] = useState(false);
  // Bank reconcile: recon = { walletId, rows, matchedCount, alreadyCount, closing }
  // where rows are the statement entries NOT found in NOMAD, each carrying
  // { selected, categoryId, cleanNote, ai } review state.
  const [recon, sRecon] = useState(null);
  const [reconWallet, sReconWallet] = useState(null);
  const [reconAiBusy, sReconAiBusy] = useState(false);
  const [reconOcrBusy, sReconOcrBusy] = useState(false);
  const [budgets, sBudgets] = useState({});
  // Period / overall cap / rollover. A SIBLING of `budgets` rather than a new
  // shape for it, so a device on an older build keeps reading the numbers it
  // understands and simply ignores this key.
  const [budgetCfg, sBudgetCfg] = useState(() => { try { return normalizeBudgetCfg(JSON.parse(localStorage.getItem("nomad-budget-cfg") || "null")); } catch { return normalizeBudgetCfg(null); } });
  useEffect(() => { try { localStorage.setItem("nomad-budget-cfg", JSON.stringify(budgetCfg)); } catch { /* quota */ } }, [budgetCfg]);
  // Untracked participant-to-participant edges the user has closed — "they
  // sorted it out" or "I covered it". Intent data, not ledger data: the IOUs
  // that "cover" writes are the real record, and this only stops the
  // fair-share derivation from counting the same edge twice.
  const [edgeResolved, sEdgeResolved] = useState(() => { try { const v = JSON.parse(localStorage.getItem("nomad-untracked-v1") || "{}"); return v && typeof v === "object" ? v : {}; } catch { return {}; } });
  useEffect(() => { try { localStorage.setItem("nomad-untracked-v1", JSON.stringify(edgeResolved)); } catch { /* quota */ } }, [edgeResolved]);
  const [expPeriodKind, sExpPeriodKind] = useState("month");
  const [budgetSettingsOpen, sBudgetSettingsOpen] = useState(false);
  // Savings goals: manual set-aside trackers — contributions are markers only
  // and never move wallet balances. localStorage nomad-goals-v1 + user_prefs.
  const [goals, sGoals] = useState([]);
  const [goalSettingsOpen, sGoalSettingsOpen] = useState(false);
  const [newGoalName, sNewGoalName] = useState(""), [newGoalTarget, sNewGoalTarget] = useState(""), [newGoalDate, sNewGoalDate] = useState("");
  const [goalAddAmt, sGoalAddAmt] = useState({});
  const [scoreOpen, sScoreOpen] = useState(false);
  const [hSearch, sHSearch] = useState(""), [hMinAmt, sHMinAmt] = useState(""), [hMaxAmt, sHMaxAmt] = useState(""), [hDateFrom, sHDateFrom] = useState(""), [hDateTo, sHDateTo] = useState(""), [hType, sHType] = useState("all"), [hWallet, sHWallet] = useState(""), [hShowFilters, sHShowFilters] = useState(false), [hTimeline, sHTimeline] = useState(false), [hCalDay, sHCalDay] = useState(null);
  const [bulkMode, sBulkMode] = useState(false);
  const [bulkSel, sBulkSel] = useState(new Set());
  const [autoRules, sAutoRules] = useState(() => { try { return JSON.parse(localStorage.getItem("nomad-auto-rules") || "[]"); } catch { return []; } });
  const [autoRulesOpen, sAutoRulesOpen] = useState(false);
  // Learned category model (src/categoryModel.js). localStorage ONLY, and
  // deliberately NOT in the user_prefs sync blob: it is DERIVED data. Expenses
  // already sync, so a fresh device rebuilds an equivalent model from them via
  // the backfill below — which keeps the synced blob small and keeps this out of
  // the prefs adopt/baseline logic entirely. Only the correction signal is
  // device-local, and that regenerates the first time you correct something.
  const [catModel, sCatModel] = useState(() => { try { const raw = JSON.parse(localStorage.getItem("nomad-cat-model-v1") || "null"); return raw && raw.v === CAT_MODEL_VERSION ? raw : emptyModel(); } catch { return emptyModel(); } });
  useEffect(() => { try { localStorage.setItem("nomad-cat-model-v1", JSON.stringify(catModel)); } catch { /* quota */ } }, [catModel]);
  // Backfill from history the first time there is no model. Without this the
  // feature is useless for the first few weeks — which is exactly long enough to
  // conclude it is broken — while the labelled examples needed to make it good
  // have been sitting in `ex` the whole time. Explicit Settings rules are folded
  // in on top as strong priors so migrating never loses one.
  //
  // The backfill waits for EXPENSES, not merely for `loaded`. `loaded` flips on
  // the localStorage paint, and on a fresh device the Supabase pull lands after
  // it — so the old guard (`!ex.length && !autoRules.length` → return, anything
  // else → latch) would seed a model from a couple of Settings rules, mark the
  // job done, and never look at the history that arrived a moment later. The
  // user then has a model that knows three keywords and nothing about the
  // hundreds of expenses it was supposed to learn from. Rules are folded in
  // when the real backfill runs; they also keep working as a hard override in
  // the note handler regardless, so nothing is lost by waiting.
  const catSeedRef = useRef(false);
  useEffect(() => {
    if (!loaded || catSeedRef.current || !ex.length) return;
    catSeedRef.current = true;
    if (modelSize(catModel) > 0) return; // a persisted model already carries this history
    sCatModel(seedFromRules(buildFromHistory(ex, { validCategoryIds: new Set(cats.map(c => c.id)) }), autoRules));
  }, [loaded, ex, autoRules, cats, catModel]);
  // Every saved expense is a labelled example. `wrongCategoryId` (set by the Add
  // form when you overrode what it filled in) is the correction signal — the one
  // the old rule table threw away entirely.
  const learnCategory = useCallback(entry => { sCatModel(m => learnCat(m, entry)); }, []);
  const [subSugOpen, sSubSugOpen] = useState(false);
  // Per-payment wallet override for a due recurring bill: payRec = bill id in
  // "choose wallet" mode, payRecWal = the wallet picked for THIS payment. The
  // bill's saved walletId stays the default; this just overrides per cycle.
  const [payRec, sPayRec] = useState(null), [payRecWal, sPayRecWal] = useState(null);
  // …and the amount actually paid. Electricity, phone and card bills vary every
  // month; the stored amount is an estimate, and "Paid" used to book exactly
  // that estimate, leaving you to find and edit the expense afterwards.
  const [payRecAmt, sPayRecAmt] = useState("");
  const [newRuleKw, sNewRuleKw] = useState(""), [newRuleCat, sNewRuleCat] = useState("");
  const [editingCat, sEditingCat] = useState(null); // {id, name} for inline rename
  const [wallets, sWallets] = useState(() => { try { const s = localStorage.getItem("nomad-wallets-v1"); return s ? JSON.parse(s) : WALLETS; } catch { return WALLETS; } });
  const [aiNarr, sAiNarr] = useState(() => { try { const s = localStorage.getItem("nomad-ai-narrative"); if (!s) return null; const p = JSON.parse(s); if (Date.now() - p.ts > 86400000) return null; return p; } catch { return null; } });
  const [aiNarrLoading, sAiNarrLoading] = useState(false);
  const [narPeriod, sNarPeriod] = useState("month");
  const [aiOpen, sAiOpen] = useState(false);
  // Cross-device prefs sync capability: "unknown" until load() probes the
  // user_prefs table, then "on" (table exists) or "off" (not migrated → stay
  // localStorage-only, never attempt writes so un-migrated users see no errors).
  const [prefsSync, sPrefsSync] = useState("unknown");
  const prefsSaveRef = useRef(null);
  // Snapshot of the prefs blob we last loaded-from / pushed-to the server. The
  // save effect pushes ONLY when the current blob differs from this — otherwise
  // it would re-upload categories on EVERY load (prefsSync flips unknown→on each
  // refresh), perpetually showing "Syncing 1 change" for a no-op. load() seeds
  // this ref with the remote/seeded baseline so the on-load run is a no-op.
  const lastPrefsRef = useRef(null);
  // Push categories / income sources to user_prefs (debounced) ONLY when they
  // actually changed. Gated on prefsSync==="on" so it's a no-op until the table
  // is confirmed present. A single JSONB row keyed "nomad".
  useEffect(() => {
    if (!loaded || prefsSync !== "on" || !SB_ENABLED) return;
    const blob = JSON.stringify({ categories: cats, incomeSources: isrc, autoRules, budgets, budgetCfg, goals, edgeResolved });
    if (blob === lastPrefsRef.current) return; // nothing changed since last sync — don't re-queue
    if (prefsSaveRef.current) clearTimeout(prefsSaveRef.current);
    prefsSaveRef.current = setTimeout(() => {
      lastPrefsRef.current = blob;
      sbUpsert("user_prefs", [{ key: "nomad", value: { categories: cats, incomeSources: isrc, autoRules, budgets, budgetCfg, goals, edgeResolved }, updated_at: new Date().toISOString() }], "user_prefs:nomad");
    }, 1200);
    return () => { if (prefsSaveRef.current) clearTimeout(prefsSaveRef.current); };
  }, [cats, isrc, autoRules, budgets, budgetCfg, goals, edgeResolved, loaded, prefsSync]);
  const [recDelOpen, sRecDelOpen] = useState(false);
  const [wDelAsk, sWDelAsk] = useState(null); // wallet awaiting removal confirmation
  const [delAsk, sDelAsk] = useState(null); // { id, type, title, body } — History's delete confirmation
  const [lrMigrating, sLrMigrating] = useState(false);
  const [chatOpen, sChatOpen] = useState(false);
  const [chatMsgs, sChatMsgs] = useState([]);
  const [chatInput, sChatInput] = useState("");
  const [chatLoading, sChatLoading] = useState(false);
  // What the spinner says. Answering is two sequential AI round trips now
  // (question → query spec, then computed facts → prose), so a single static
  // "crunching…" left the longest wait in the app completely unexplained.
  const [chatStage, sChatStage] = useState("");
  const [chatMic, sChatMic] = useState(false);
  const chatRecRef = useRef(null);
  const chatScrollRef = useRef(null);
  // Keep the transcript pinned to the newest message as it streams in.
  useEffect(() => { const el = chatScrollRef.current; if (el) el.scrollTop = el.scrollHeight; }, [chatMsgs, chatLoading, chatOpen]);
  const [lionMsg, sLionMsg] = useState(""); const [lionMsgLoading, sLionMsgLoading] = useState(false);
  const [walletsMgrOpen, sWalletsMgrOpen] = useState(false);
  const [newWalletName, sNewWalletName] = useState(""), [newWalletColor, sNewWalletColor] = useState("#A78BFA"), [newWalletUL, sNewWalletUL] = useState(false);
  const toastTimersRef = useRef({});
  const showT = (msg, type = "info") => {
    // Haptic echo of the outcome (success/error only — the util ignores
    // info/warn so on-load reminders stay silent, and throttles bursts).
    hapticForToast(type);
    // Dedupe identical toasts so a cascade (e.g. 11 sync-rejected from the
    // same load) collapses into a single chip with a "×N" counter. Each
    // bump resets the dismissal timer so the user has time to read.
    sToasts(prev => {
      const existing = prev.find(t => t.msg === msg && t.type === type);
      if (existing) {
        if (toastTimersRef.current[existing.id]) clearTimeout(toastTimersRef.current[existing.id]);
        toastTimersRef.current[existing.id] = setTimeout(() => {
          sToasts(p => p.filter(t => t.id !== existing.id));
          delete toastTimersRef.current[existing.id];
        }, 2500);
        return prev.map(t => t.id === existing.id ? { ...t, count: (t.count || 1) + 1 } : t);
      }
      const id = Date.now() + Math.random();
      toastTimersRef.current[id] = setTimeout(() => {
        sToasts(p => p.filter(t => t.id !== id));
        delete toastTimersRef.current[id];
      }, 2000);
      return [...prev, { id, msg, type }];
    });
  };
  const dismissToast = (id) => {
    if (toastTimersRef.current[id]) { clearTimeout(toastTimersRef.current[id]); delete toastTimersRef.current[id]; }
    sToasts(prev => prev.filter(t => t.id !== id));
  };

  // Persist custom wallets
  useEffect(() => { localStorage.setItem("nomad-wallets-v1", JSON.stringify(wallets)); }, [wallets]);

  // No-log-in-3-days reminder (runs once after data loads)
  useEffect(() => {
    if (!loaded) return;
    const lastKey = "nomad-last-log-nudge";
    const today = localDateKey();
    if (localStorage.getItem(lastKey) === today) return; // already nudged today
    const allDates = [...ex, ...inc].map(t => t.date).filter(Boolean).sort();
    if (allDates.length === 0) return;
    const last = allDates[allDates.length - 1];
    const diff = Math.floor((new Date(today) - new Date(last)) / 86400000);
    // Opening the app shows no toasts — what it has to say on entry goes to
    // the notification centre (bell, top right) and nowhere else.
    if (diff >= 3) { sNotifs(pushNotifications([{ id: `no-log-${today}`, kind: "info", title: `No transactions in ${diff} days`, body: "Log what you've spent to keep your balances right.", meta: { go: "add" } }])); localStorage.setItem(lastKey, today); }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded]);

  // (The once-a-day "N pending IOUs" entry toast is gone: the notification
  // centre already lists every outstanding IOU per person via buildReminders.)

  useEffect(() => subscribePendingSync(sPendingSync), []);

  // The manifest "Log expense" shortcut lands on /?add=1 — strip the flag once
  // consumed so a later pull-to-refresh doesn't yank the user back to Add.
  useEffect(() => { try { if (new URLSearchParams(window.location.search).has("add")) window.history.replaceState(null, "", window.location.pathname); } catch { /* URL API unavailable — harmless */ } }, []);

  // Warm every lazy chunk once first paint is done: the SW can only serve
  // offline what has been fetched at least once, so idle-prefetching keeps the
  // offline story identical to the old single-bundle build.
  useEffect(() => {
    const warm = () => { import("./CatDonut"); import("./CalendarView"); import("./IOUWallet"); import("./Routine"); import("./CredentialSetup"); };
    if ("requestIdleCallback" in window) window.requestIdleCallback(warm, { timeout: 3000 }); else setTimeout(warm, 1500);
  }, []);

  // Columns this database turned out not to have. Kept per page load so the
  // "your schema is behind" nudge fires once per column instead of on every save.
  const schemaWarnedRef = useRef(new Set());

  useEffect(() => subscribeSyncDrops((info) => {
    if (info.kind === "storage") { showT("Storage full — clear some data or export and reset", "error"); return; }
    // The write LANDED — just without columns this database doesn't have. Not
    // an error: saying "schema missing 'type'" in red for a change that saved
    // fine is what made a successful skip look like a failure.
    if (info.kind === "schema-stale") {
      const fresh = (info.columns || []).filter(c => !schemaWarnedRef.current.has(c));
      if (!fresh.length) return;
      fresh.forEach(c => schemaWarnedRef.current.add(c));
      const cols = fresh.map(c => `'${c}'`).join(", ");
      showT(`Saved — but your database has no ${cols} column. Re-run nomad_setup.sql to store it.`, "info");
      return;
    }
    if (info.kind === "conflict") { showT("Sync conflict — a newer version exists; local change discarded", "error"); return; }
    if (info.kind === "dead-letter") { sDeadLetterCount(getDeadLetterCount()); sDlBanner(true); showT("Change failed after 3 retries — moved to failed queue (see Sync Status)", "error"); sNotifs(pushNotifications([{ id: `sync-dead-${localDateKey()}`, kind: "sync", title: "A change failed to sync", body: "Retried 3 times, then moved to the failed queue. Tap to open Sync Status.", meta: { go: "sync" } }])); return; }
    if (info.kind === "rejected") {
      if (info.status === 404) { showT("Supabase table missing — run nomad_setup.sql in your SQL editor", "error"); return; }
      // PostgREST schema-cache errors mean the DB is missing a column the
      // client is sending. PGRST204 = column not in schema cache;
      // 42703 = undefined_column. Tell the user exactly which column and
      // point them at the migration so they can act on it.
      if (info.status === 400 && (info.code === "PGRST204" || info.code === "42703")) {
        const colMatch = typeof info.message === "string" ? info.message.match(/'([^']+)'\s+column/i) : null;
        const col = colMatch ? colMatch[1] : null;
        showT(col ? `Schema missing '${col}' — re-run nomad_setup.sql in your SQL editor` : "Database schema out of date — re-run nomad_setup.sql in your SQL editor", "error");
        return;
      }
      const code = info.status === 0 ? "blocked" : info.status;
      showT(`Sync rejected (${code}) — change couldn't be saved`, "error");
    }
  }), []);

  useEffect(() => {
    const handler = () => sNotifs(pushNotifications([{ id: `db-paused-${localDateKey()}`, kind: "sync", title: "Supabase project is paused", body: "Visit supabase.com/dashboard to unpause it.", meta: { go: "sync" } }]));
    window.addEventListener("nomad-db-paused", handler);
    return () => window.removeEventListener("nomad-db-paused", handler);
  }, []);

  useEffect(() => { window.scrollTo(0, 0); }, [tab]);

  useEffect(() => {
    if (!loaded || !SB_ENABLED) return;
    const userKey = SB_URL.replace("https://", "").split(".")[0];
    const seenKey = `nomad-last-seen-sent-${userKey}`;
    fetch(`${SB_URL}/rest/v1/report_schedules?user_id=eq.${userKey}&select=last_sent_at,email&limit=1`, { headers: sbH })
      .then(r => r.ok ? r.json() : [])
      .then(d => {
        const row = d[0];
        if (!row?.last_sent_at) return;
        const seen = localStorage.getItem(seenKey);
        if (!seen) {
          localStorage.setItem(seenKey, row.last_sent_at);
          return;
        }
        if (seen === row.last_sent_at) return;
        const age = Date.now() - new Date(row.last_sent_at).getTime();
        if (age < 86400000) sNotifs(pushNotifications([{ id: `report-${row.last_sent_at}`, kind: "info", title: `Report emailed to ${row.email}`, body: "Your scheduled report went out." }]));
        localStorage.setItem(seenKey, row.last_sent_at);
      }).catch(() => { });
  }, [loaded]);

  // One shape for a reminder → notification, shared by the once-a-day push
  // below and the live reconcile above it, so an entry's id/kind/target can't
  // drift between "created" and "still live?".
  const notifFromReminder = (r, todayStr) => {
    const isIou = r.id.startsWith("owe-");
    return {
      id: `${r.id}-${todayStr}`,
      kind: isIou ? "iou" : "bill",
      title: r.msg,
      body: isIou ? "Tap to open and settle up" : "Tap to open your recurring bills",
      // Where tapping the row should take you.
      meta: isIou ? { go: "iou", person: r.id.slice(4) } : { go: "recurring" },
    };
  };


  useEffect(() => {
    if (!loaded) return;
    const todayStr = localDateKey();
    const reminders = checkBillReminders(rec, sp, todayStr, getRecurringDueDate, isRecurringDueToday, stl, recSnooze);
    if (reminders.length === 0) return;
    // Durable copy FIRST — the toast is a 4-second glance, the notification
    // centre is where you go back to read what you missed. Ids are day-scoped
    // so today's nudge can't stack on remount but tomorrow's still lands.
    // No toast: on entry these live only in the notification centre.
    sNotifs(pushNotifications(reminders.map(r => notifFromReminder(r, todayStr))));
    // Mirror the reminders to the notification shade + ntfy as ONE coalesced
    // digest. A per-reminder fan-out flooded the shade with N separate entries
    // on the first open of the day; a single digest (fixed tag, so re-fires
    // replace instead of stack) carries the same information in one card.
    // checkBillReminders de-dupes to once/day, so this shows at most once a
    // day per device. Fire-and-forget; publishNtfy no-ops when unconfigured.
    const warnCount = reminders.filter(r => r.type === "warn").length;
    const digestTitle = warnCount > 0 ? `${warnCount} payment${warnCount !== 1 ? "s" : ""} need attention` : "Bill reminders";
    const MAX_DIGEST_LINES = 6;
    const digestBody = reminders.slice(0, MAX_DIGEST_LINES).map(r => "• " + r.msg).join("\n") + (reminders.length > MAX_DIGEST_LINES ? `\n+${reminders.length - MAX_DIGEST_LINES} more` : "");
    const nc = getNtfyConfig();
    if (isNtfyConfigured(nc)) {
      publishNtfy(nc, { title: digestTitle, message: digestBody, type: warnCount > 0 ? "warn" : "info" });
    }
    // System notification (shade) when permission granted — works in every
    // mode incl. local-only, no server involved: the SW shows it directly.
    if (typeof Notification !== "undefined" && Notification.permission === "granted" && "serviceWorker" in navigator) {
      navigator.serviceWorker.ready.then(reg => {
        reg.showNotification(digestTitle, { body: digestBody, icon: "/icon-192.png", badge: "/icon-192.png", tag: "nomad-reminders" }).catch(() => { });
      }).catch(() => { });
    }
  }, [loaded, rec, sp, stl, recSnooze]);

  useEffect(() => {
    const handleOnline = () => { sOnline(true); flushSyncQueue().catch(() => { }); };
    const handleOffline = () => sOnline(false);
    const handleStorage = (e) => { if (e.key === "nomad-v5" && e.newValue !== e.oldValue) sStaleData(true); };
    // Update banner keys off a WAITING service worker (the SW no longer
    // skipWaiting()s, so controllerchange won't fire until the user accepts).
    // Uses navigator.serviceWorker.ready, NOT getRegistration(): registration
    // happens in main.jsx on window load, which can land AFTER this mount
    // effect — getRegistration() would resolve undefined on a first visit and
    // this listener would never attach for the whole session. ready resolves
    // once the registration exists. Covers all three phases of an update:
    // already waiting, currently installing, and one that starts later
    // (updatefound) while the app is open.
    if ("serviceWorker" in navigator) navigator.serviceWorker.ready.then(reg => { const watch = w => { if (!w) return; const fire = () => { if (w.state === "installed" && navigator.serviceWorker.controller) sSwUpdate(true); }; fire(); w.addEventListener("statechange", fire); }; if (reg.waiting) sSwUpdate(true); watch(reg.installing); reg.addEventListener("updatefound", () => watch(reg.installing)); }).catch(() => {});
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    window.addEventListener("storage", handleStorage);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("storage", handleStorage);
    };
  }, []);

  // load() runs on mount AND can be invoked manually (Settings → Force resync).
  // Declared at component scope (not inside useEffect) so the button handler
  // can call it with the latest closures.
  const load = async ({ skipLocal = false } = {}) => {
    if (!skipLocal) {
      // Show local data instantly — zero startup delay
      loadLocalBackup({ sEx, sInc, sTr, sStl, sCats, sIsrc, sSp, sRec, sEvs, sDm, sWsb, sRecCats });
      sL(true);
    }
    if (!SB_ENABLED || (typeof navigator !== "undefined" && !navigator.onLine)) return false;
      // Flush any pending offline writes before reading remote state, so newly
      // added rows (especially ones still in the queue from the previous tab
      // session) commit before we mirror Supabase back into local state.
      try { await flushSyncQueue(); } catch { /* keep going on flush failure */ }
      // Background refresh — replace with authoritative Supabase data
      try {
        const [dbEx, dbInc, dbTr, dbStl, dbSp, dbRec, dbWsb, dbEvs, delEx, delInc, delTr, delSp, delRec, delEvs] = await Promise.all([
          sbGet("expenses"), sbGet("incomes"), sbGet("transfers"), sbGet("settlements"),
          sbGet("splits"), sbGet("recurring"), sbGet("wallet_balances"), sbGet("events"),
          // Tombstones — soft-deleted IDs so deletes made on other devices
          // propagate here instead of being resurrected from the local backup.
          sbGetDeleted("expenses"), sbGetDeleted("incomes"), sbGetDeleted("transfers"),
          sbGetDeleted("splits"), sbGetDeleted("recurring"), sbGetDeleted("events"),
        ]);
        const delIds = (rows) => new Set((rows || []).map(r => r.id).filter(id => id != null));
        const hadRemoteFailure = [dbEx, dbInc, dbTr, dbStl, dbSp, dbRec, dbWsb, dbEvs].some(x => x === null);
        if (hadRemoteFailure) return false;
        // First-time connect: migrate local data up to Supabase
        // Include wallet_balances: an account with only calibrated balances and
        // zero transactions must NOT be treated as a first-time connect, else a
        // fresh device returns early before applying the remote balances.
        const sbHasData = [dbEx, dbInc, dbTr, dbStl, dbSp, dbRec, dbEvs, dbWsb].some(x => x && x.length > 0);
        if (!sbHasData) {
          try {
            const localRaw = localStorage.getItem("nomad-v5");
            if (localRaw) {
              const ld = JSON.parse(localRaw);
              const hasLocal = ["expenses", "incomes", "transfers", "settlements", "splits", "recurring", "events"].some(k => ld[k]?.length > 0);
              if (hasLocal) {
                const exL = ld.expenses || [], incL = ld.incomes || [], trL = ld.transfers || [];
                const stlL = ld.settlements || [], spL = ld.splits || [], recL = ld.recurring || [], evsL = ld.events || [];
                if (exL.length) sbUpsert("expenses", exL.map(e => toSB(e, COLS.expenses)));
                if (incL.length) sbUpsert("incomes", incL.map(i => toSB(i, COLS.incomes)));
                if (trL.length) sbUpsert("transfers", trL.map(t => toSB(t, COLS.transfers)));
                if (stlL.length) sbUpsert("settlements", stlL.map(s => toSB(s, COLS.settlements)));
                if (spL.length) sbUpsert("splits", spL.map(s => toSB(s, COLS.splits)));
                if (recL.length) sbUpsert("recurring", recL.map(r => toSB(r, COLS.recurring)));
                if (evsL.length) sbUpsert("events", evsL.map(e => toSB(e, COLS.events)));
                if (ld.walletStartBal) Object.entries(ld.walletStartBal).forEach(([wid, bal]) => sbUpsert("wallet_balances", [{ wallet_id: wid, balance: bal }], `wallet_balances:${wid}`));
              }
            }
          } catch { }
          return true; // local data already rendered, nothing to replace
        }
        // Merge remote with local via the dedicated reconcile helper.
        // mergeRemote(): never drops a locally-known row unless it's been
        // explicitly deleted or has a fresher remote copy. See syncMerge.js
        // for the full rules. Orphans (locally-known rows missing from remote
        // with no queue entry) are returned separately so we can self-heal
        // them via a fresh upsert below.
        const localBackup = (() => { try { return JSON.parse(localStorage.getItem("nomad-v5") || "{}"); } catch { return {}; } })();
        const normalizedEvs = (dbEvs || []).map(e => ({ ...e, participants: Array.isArray(e?.participants) ? e.participants.filter(p => typeof p === "string") : [] }));
        const deps = { isPendingDelete, isPendingUpsert };
        const exM  = mergeRemote({ table: "expenses",  remote: dbEx,           local: localBackup.expenses,   ...deps, remoteDeletedIds: delIds(delEx) });
        const incM = mergeRemote({ table: "incomes",   remote: dbInc,          local: localBackup.incomes,    ...deps, remoteDeletedIds: delIds(delInc) });
        const trM  = mergeRemote({ table: "transfers", remote: dbTr,           local: localBackup.transfers,  ...deps, remoteDeletedIds: delIds(delTr) });
        const spM  = mergeRemote({ table: "splits",    remote: dbSp,           local: localBackup.splits,     ...deps, remoteDeletedIds: delIds(delSp) });
        const recM = mergeRemote({ table: "recurring", remote: dbRec,          local: localBackup.recurring,  ...deps, remoteDeletedIds: delIds(delRec) });
        const evsM = mergeRemote({ table: "events",    remote: normalizedEvs,  local: localBackup.events,     ...deps, remoteDeletedIds: delIds(delEvs) });
        // hardDeleted: settlements are the one table sbDeleteRow hard-deletes, so
        // the server keeps no tombstone and a row missing remotely is ambiguous.
        const stlM = mergeRemote({ table: "settlements", remote: dbStl,         local: localBackup.settlements, ...deps, hardDeleted: true });
        // Apply via FUNCTIONAL updates merged against the LIVE state unioned
        // with the backup — never the backup alone. The Promise.all above can
        // take seconds; anything the user logs in that window exists only in
        // live state (its POST is in flight, so it's not in the offline queue,
        // and the 800ms-debounced nomad-v5 write may not have fired). Setting
        // exM.next directly would wipe those rows from state, and the next
        // debounced backup would then persist the wiped state — entries
        // silently vanish exactly when several are logged in quick succession.
        const applyMerge = (setter, table, remote, backupRows, deletedIds, opts = {}) =>
          setter(prev => mergeRemote({ table, remote, local: unionById(prev, backupRows), ...deps, remoteDeletedIds: deletedIds, ...opts }).next);
        applyMerge(sEx,  "expenses",   dbEx,          localBackup.expenses,    delIds(delEx));
        applyMerge(sInc, "incomes",    dbInc,         localBackup.incomes,     delIds(delInc));
        applyMerge(sTr,  "transfers",  dbTr,          localBackup.transfers,   delIds(delTr));
        applyMerge(sStl, "settlements", dbStl,        localBackup.settlements, undefined, { hardDeleted: true });
        applyMerge(sSp,  "splits",     dbSp,          localBackup.splits,      delIds(delSp));
        applyMerge(sRec, "recurring",  dbRec,         localBackup.recurring,   delIds(delRec));
        applyMerge(sEvs, "events",     normalizedEvs, localBackup.events,      delIds(delEvs));
        // Self-heal: rows in local but missing from BOTH remote and the
        // offline queue were almost certainly lost to a silently-rejected
        // upsert (4xx, dead-letter exhaustion, etc.). Re-queue them so they
        // make it back to Supabase. Restricted to recently-created rows so
        // we never resurrect intentionally-deleted ancient items.
        const heal = (table, cols, orphans) => orphans.filter(r => isRecentRow(r)).forEach(r => sbUpsert(table, [toSB(r, cols)], `${table}:heal:${r.id}`));
        heal("expenses",  COLS.expenses,  exM.orphans);
        heal("incomes",   COLS.incomes,   incM.orphans);
        heal("transfers", COLS.transfers, trM.orphans);
        heal("splits",    COLS.splits,    spM.orphans);
        heal("recurring", COLS.recurring, recM.orphans);
        heal("events",    COLS.events,    evsM.orphans);
        // Settlement orphans are only the ones that never reached Supabase (no
        // DB-owned created_at) — see mergeRemote's hardDeleted branch. Healing
        // the rest re-uploaded settlements another device had deleted.
        heal("settlements", COLS.settlements, stlM.orphans);
        // Same race guard for wallet start balances: a recalibration whose
        // wallet_balances upsert is still queued (offline / 5xx-retry) must not
        // be reverted by the stale remote read — keep the local value for those.
        if (dbWsb?.length) { sWsb(prev => { const wb = {}; wallets.forEach(w => { wb[w.id] = 0; }); dbWsb.forEach(r => { wb[r.wallet_id] = r.balance; }); Object.keys(prev || {}).forEach(wid => { if (hasPendingDedupeKey(`wallet_balances:${wid}`)) wb[wid] = prev[wid]; }); return wb; }); }
        // Cross-device prefs (categories / income sources / write-off tags) via
        // the user_prefs JSONB table. Best-effort: if the table isn't migrated the
        // GET 4xxs and we stay localStorage-only (prefsSync "off" → the save effect
        // halts, so un-migrated users see no errors). Remote prefs are authoritative
        // when present and not pending a local upsert — a category added on another
        // device follows you here; the write-off map is UNIONED (local edits win on
        // key conflict) so tags from both devices survive. Equality-guarded so a
        // 60s background pull doesn't churn state when nothing changed.
        let appliedRemotePrefs = false;
        try {
          const rp = await fetchWithTimeout(`${SB_URL}/rest/v1/user_prefs?key=eq.nomad&select=value&limit=1`, { headers: sbH });
          if (rp.ok) {
            sPrefsSync("on");
            const pv = (await rp.json())[0]?.value || null;
            if (pv && !hasPendingDedupeKey("user_prefs:nomad")) {
              if (Array.isArray(pv.categories) && pv.categories.length) { appliedRemotePrefs = true; if (JSON.stringify(pv.categories) !== JSON.stringify(cats)) sCats(pv.categories); }
              if (Array.isArray(pv.incomeSources) && pv.incomeSources.length) { appliedRemotePrefs = true; if (JSON.stringify(pv.incomeSources) !== JSON.stringify(isrc)) sIsrc(pv.incomeSources); }
              if (Array.isArray(pv.autoRules) && pv.autoRules.length) { if (JSON.stringify(pv.autoRules) !== JSON.stringify(autoRules)) sAutoRules(pv.autoRules); }
              // Budgets/goals adopt EMPTY remote values too (unlike categories):
              // clearing all budgets or deleting the last goal on another device
              // must propagate here. Only a row that predates the feature (key
              // absent entirely) leaves local state untouched.
              if (pv.budgets && typeof pv.budgets === "object" && !Array.isArray(pv.budgets)) { if (JSON.stringify(pv.budgets) !== JSON.stringify(budgets)) sBudgets(pv.budgets); } if (pv.budgetCfg && typeof pv.budgetCfg === "object") { const nc = normalizeBudgetCfg(pv.budgetCfg); if (JSON.stringify(nc) !== JSON.stringify(budgetCfg)) sBudgetCfg(nc); } if (pv.edgeResolved && typeof pv.edgeResolved === "object" && !Array.isArray(pv.edgeResolved)) { if (JSON.stringify(pv.edgeResolved) !== JSON.stringify(edgeResolved)) sEdgeResolved(pv.edgeResolved); }
              if (Array.isArray(pv.goals)) { if (JSON.stringify(pv.goals) !== JSON.stringify(goals)) sGoals(pv.goals); }
            }
            // First connect with no prefs row yet: seed it from local setup so the
            // other devices can pull it.
            if (!pv) { const lp0 = (() => { try { return JSON.parse(localStorage.getItem("nomad-v5") || "{}"); } catch { return {}; } })(); const lr0 = (() => { try { return JSON.parse(localStorage.getItem("nomad-auto-rules") || "[]"); } catch { return []; } })(); const lb0 = (() => { try { const b = JSON.parse(localStorage.getItem("nomad-budgets") || "{}"); return b && typeof b === "object" && !Array.isArray(b) ? b : {}; } catch { return {}; } })(); const lg0 = (() => { try { const g = JSON.parse(localStorage.getItem("nomad-goals-v1") || "[]"); return Array.isArray(g) ? g : []; } catch { return []; } })(); sbUpsert("user_prefs", [{ key: "nomad", value: { categories: lp0.categories || cats, incomeSources: lp0.incomeSources || isrc, autoRules: lr0, budgets: lb0, goals: lg0 }, updated_at: new Date().toISOString() }], "user_prefs:nomad"); }
            // Baseline the save-effect guard to the synced blob so the post-load
            // render doesn't re-push identical prefs (the phantom "Syncing 1 change").
            { const wasPending = hasPendingDedupeKey("user_prefs:nomad"); const baseCats = (pv && !wasPending && Array.isArray(pv.categories) && pv.categories.length) ? pv.categories : cats; const baseSrc = (pv && !wasPending && Array.isArray(pv.incomeSources) && pv.incomeSources.length) ? pv.incomeSources : isrc; const baseRules = (pv && !wasPending && Array.isArray(pv.autoRules) && pv.autoRules.length) ? pv.autoRules : autoRules; const lsB = (() => { try { const b = JSON.parse(localStorage.getItem("nomad-budgets") || "{}"); return b && typeof b === "object" && !Array.isArray(b) ? b : {}; } catch { return {}; } })(); const lsG = (() => { try { const g = JSON.parse(localStorage.getItem("nomad-goals-v1") || "[]"); return Array.isArray(g) ? g : []; } catch { return []; } })(); const baseBudgets = (!pv || wasPending) ? lsB : ((pv.budgets && typeof pv.budgets === "object" && !Array.isArray(pv.budgets)) ? pv.budgets : {}); const baseGoals = (!pv || wasPending) ? lsG : (Array.isArray(pv.goals) ? pv.goals : []); lastPrefsRef.current = JSON.stringify({ categories: baseCats, incomeSources: baseSrc, autoRules: baseRules, budgets: baseBudgets, goals: baseGoals }); }
          } else if (rp.status === 400 || rp.status === 404) {
            sPrefsSync("off");
          }
        } catch { /* network — capability stays as-is */ }
        // Local-only prefs restore from the nomad-v5 backup — ONLY on the initial
        // mount load (never a background re-pull, which would race the 800ms backup
        // debounce and revert a just-made change), and only for prefs not already
        // adopted from remote user_prefs above.
        if (!skipLocal) {
          try {
            const lp = JSON.parse(localStorage.getItem("nomad-v5") || "{}");
            if (lp.darkMode !== undefined) sDm(lp.darkMode);
            if (!appliedRemotePrefs) {
              if (lp.categories?.length) sCats(lp.categories);
              if (lp.incomeSources?.length) sIsrc(lp.incomeSources);
            }
          } catch { }
        }
        return true;
      } catch { /* network error — local data stays */ return false; }
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, []);
  // Cross-device live pull. An open tab fetched remote ONCE on mount, so a row
  // added on another device never appeared here until a full reload — the core
  // "new entries missing on other device" symptom. Re-pull on tab refocus and on
  // a periodic timer. load({skipLocal:true}) flushes the offline write queue
  // first (so our own queued writes propagate too) then re-fetches + merges;
  // mergeRemote keeps any pending-upsert local row, so a background pull can
  // never clobber an in-flight edit. loadRef tracks the latest closure so the
  // interval doesn't fire a stale merge.
  const loadRef = useRef(null);
  useEffect(() => { loadRef.current = load; });
  useEffect(() => {
    if (!SB_ENABLED) return;
    const pull = () => { if ((typeof navigator === "undefined" || navigator.onLine) && (typeof document === "undefined" || document.visibilityState === "visible")) loadRef.current?.({ skipLocal: true }); };
    const onVis = () => { if (document.visibilityState === "visible") pull(); };
    const id = setInterval(pull, 60000);
    document.addEventListener("visibilitychange", onVis);
    return () => { clearInterval(id); document.removeEventListener("visibilitychange", onVis); };
  }, []);
  // Keep localStorage in sync as offline backup (debounced 800ms)
  const backupDebounceRef = useRef(null);
  useEffect(() => {
    if (!loaded) return;
    if (backupDebounceRef.current) clearTimeout(backupDebounceRef.current);
    backupDebounceRef.current = setTimeout(() => {
      try { localStorage.setItem("nomad-v5", JSON.stringify({ expenses: ex, incomes: inc, transfers: tr, settlements: stl, categories: cats, incomeSources: isrc, splits: sp, events: evs, recurring: rec, darkMode: dm, walletStartBal: wsb, recCats, _modified: Date.now() })) } catch { showT("Storage full — export a backup to preserve your data", "error"); }
    }, 800);
  }, [ex, inc, tr, stl, cats, isrc, sp, evs, rec, dm, wsb, recCats, loaded]);

  useEffect(() => { try { const b = JSON.parse(localStorage.getItem("nomad-budgets") || "{}"); sBudgets(b); } catch { /* ignore */ } }, []);
  useEffect(() => { try { localStorage.setItem("nomad-budgets", JSON.stringify(budgets)); } catch { /* quota */ } }, [budgets]);
  useEffect(() => { try { const g = JSON.parse(localStorage.getItem("nomad-goals-v1") || "[]"); if (Array.isArray(g)) sGoals(g); } catch { /* ignore */ } }, []);
  useEffect(() => { try { localStorage.setItem("nomad-goals-v1", JSON.stringify(goals)); } catch { /* quota */ } }, [goals]);
  useEffect(() => { try { localStorage.setItem("nomad-auto-rules", JSON.stringify(autoRules)); } catch { /* quota */ } }, [autoRules]);

  const allM = useMemo(() => { const s = new Set(); ex.forEach(e => s.add(mk(e.date))); inc.forEach(i => s.add(mk(i.date))); return [...s].sort() }, [ex, inc]);
  const addDefaults = useMemo(() => suggestAddDefaults(ex, { validCategoryIds: new Set(cats.map(c => c.id)), validWalletIds: new Set(wallets.map(w => w.id)) }), [ex, cats, wallets]);
  // Everyone you've split with, most-recent-first, soft-deleted IOUs excluded —
  // the search pool behind the Add-form split picker AND the New-IOU name field.
  // Was an inline `[...new Set(sp.map(...))].slice(0, 12)`: insertion-ordered (so
  // the suggestions led with whoever loaded first), kept suggesting people whose
  // only IOU had been deleted, and hard-capped at 12, which made person #13
  // unreachable from the picker entirely.
  const splitPeopleList = useMemo(() => peopleFromSplits(sp), [sp]);
  // Duolingo-style logging streak (src/streak.js): all manual log types count,
  // "no spend" confirmations count, earned freezes forgive missed days, and a
  // pending today never breaks the trail. Derived by replay — only the
  // no-spend list + last-celebrated milestone persist (nomad-streak-v1).
  const [streakStore, sStreakStore] = useState(loadStreakStore);
  // The row being edited from History, or null. `blocked` carries the reason an
  // entry cannot be edited here rather than hiding the pencil — a disabled-looking
  // row with no explanation is worse than a sheet that says why.
  const [editTxTgt, sEditTxTgt] = useState(null);
  const openEditTx = useCallback((it) => {
    if (!it) return;
    if (it.type === "settlement" || it.type === "split") { showT("Settle records are edited from the IOU wallet", "info"); return; }
    // A group expense owns IOUs. Changing its amount has to regenerate every
    // split and wipe their settlements — that is saveExpEdit's job in the
    // Events tab, and doing it from a history row would leave the IOUs quoting
    // the old number while the expense showed the new one.
    const linked = it.type === "expense" && it.groupId ? sp.filter(x => x.groupId === it.groupId && !x.deleted_at).length : 0;
    sEditTxTgt({ item: it, blocked: linked > 0 ? `This expense is split with ${linked} ${linked === 1 ? "person" : "people"}. Editing it has to rebuild those IOUs, so open it from its event — the pencil there regenerates the splits with the new amount.` : null });
  }, [sp]);
  // Close out a participant-to-participant debt NOMAD does not record.
  //
  //   "settled"  — they squared it up between themselves. Nothing moves: no
  //                cash touched YOUR wallets, so writing a settlement row for
  //                it would credit a wallet the money never reached. The edge
  //                simply stops being listed.
  //   "covered"  — you pay the creditor and the debtor owes you instead. That
  //                IS recordable, as two ordinary IOUs, and every existing
  //                settle surface can then act on it. The edge is resolved in
  //                the same breath so the fair-share derivation counts the
  //                money once, not twice.
  const resolveUntrackedEdge = useCallback((eventId, debtor, creditor, amount, mode) => {
    if (mode === "covered") {
      const rows = coverEdgeSplits(eventId, debtor, creditor, amount, { uid, date: localDateKey() });
      if (!rows.length) return;
      sSp(p => [...p, ...rows]);
      sbUpsert("splits", rows.map(r => ({ ...toSB(r, COLS.splits), deleted_at: null })));
      showT(`You owe ${creditor} ${fmt(amount)} · ${debtor} owes you ${fmt(amount)}`, "success");
    } else {
      showT(`${debtor} → ${creditor} marked settled between them`, "info");
    }
    sEdgeResolved(prev => resolveEdge(prev, eventId, debtor, creditor, mode));
  }, []);
  const [streakOpen, sStreakOpen] = useState(false);
  // Notification centre (src/notifications.js). Reminders live here durably;
  // action confirmations stay toast-only. `notifs` is a mirror of the
  // localStorage list — every mutating helper returns the fresh list, so the
  // two can't drift.
  const [notifs, sNotifs] = useState(getNotifications);
  const [notifOpen, sNotifOpen] = useState(false);
  const notifUnread = unreadCount(notifs);
  // Person to auto-open in the IOU wallet after a notification deep-link.
  const [iouFocus, sIouFocus] = useState(null);
  // A notification is a piece of work — tapping it should take you to where
  // that work happens, not just mark it read. `meta.go` is set when the entry
  // is created (notifFromReminder / the budget + sync pushes).
  const goNotif = (n) => {
    const go = n.meta?.go;
    if (!go) return;
    sNotifOpen(false);
    sNotifs(markAllRead());
    if (go === "iou") { sIouFocus(n.meta.person || null); sAddSeg("iou"); sTab("add"); return; }
    if (go === "recurring") { sTab("dashboard"); return; }
    if (go === "budget") { sTab("settings"); sBudgetSettingsOpen(true); return; }
    if (go === "sync") { sTab("settings"); return; }
    if (go === "add") { sAddSeg("log"); sTab("add"); return; }
  };
  const [streakNudgeGone, sStreakNudgeGone] = useState(() => { try { return localStorage.getItem("nomad-streak-nudge") === localDateKey(); } catch { return false; } });
  const streakInfo = useMemo(() => computeStreak({
    txDates: [...ex, ...inc, ...tr, ...stl].map(t => t.date),
    noSpendDays: streakStore.noSpendDays,
  }), [ex, inc, tr, stl, streakStore]);
  const finStreak = streakInfo.current;
  const markNoSpendToday = () => {
    const today = localDateKey();
    if (streakStore.noSpendDays.includes(today) || streakInfo.todayLogged) return;
    hapticLight();
    sStreakStore(saveStreakStore({ ...streakStore, noSpendDays: [...streakStore.noSpendDays, today] }));
    showT("Day accounted for — trail unbroken", "success");
  };
  const finScore = useMemo(() => computeFinanceScore({ expenses: ex.filter(e => !isTrackedExp(e)), incomes: inc, recurring: rec }), [ex, inc, rec]);
  const subSuggestions = useMemo(() => { const cutoff = new Date(); cutoff.setDate(cutoff.getDate() - 90); const cutStr = localDateKey(cutoff); const recNames = new Set(rec.map(r => r.name.toLowerCase().trim())); const groups = {}; ex.filter(e => !e.deleted_at && !isTrackedExp(e) && (e.date || "") >= cutStr).forEach(e => { const k = (e.note || "").toLowerCase().trim(); if (!k || k.length < 3) return; if (!groups[k]) groups[k] = []; groups[k].push(e); }); return Object.values(groups).filter(g => g.length >= 2).map(g => { const amounts = g.map(e => e.amount); const avgAmt = roundMoney(amounts.reduce((s, a) => s + a, 0) / amounts.length); const name = g[0].note || ""; if (recNames.has(name.toLowerCase().trim())) return null; return { name, categoryId: g[0].categoryId, walletId: g[0].walletId || "bank", count: g.length, avgAmt }; }).filter(Boolean).sort((a, b) => b.count - a.count).slice(0, 5); }, [ex, rec]);
  const flt = useMemo(() => fm === "all" ? { expenses: ex, incomes: inc, settlements: stl } : { expenses: ex.filter(e => mk(e.date) === fm), incomes: inc.filter(i => mk(i.date) === fm), settlements: stl.filter(s => mk(s.date) === fm) }, [ex, inc, stl, fm]);
  // Hero In/Out is pinned to the current calendar month — the month chips live
  // only in History now, so the dashboard must not silently follow `fm`.
  const heroM = localDateKey().slice(0, 7);
  const tI = inc.filter(i => mk(i.date) === heroM).reduce((s, i) => s + i.amount, 0), tE = Math.max(0, ex.filter(e => mk(e.date) === heroM && !isTrackedExp(e)).reduce((s, e) => s + e.amount, 0) + stl.filter(s => s.direction === "owe" && mk(s.date) === heroM).reduce((s, x) => s + settlementNetAmount(x), 0) - stl.filter(s => s.direction === "owed" && mk(s.date) === heroM).reduce((s, x) => s + settlementNetAmount(x), 0));
  const historyItems = useMemo(() => {
    const searching = hSearch.trim() !== "";
    let items = searching
      ? [...ex.map(e => ({ ...e, type: "expense" })), ...inc.map(i => ({ ...i, type: "income" })), ...tr.map(t => ({ ...t, type: "transfer" })), ...stl.map(s => ({ ...s, type: "settlement" }))]
      : [...flt.expenses.map(e => ({ ...e, type: "expense" })), ...flt.incomes.map(i => ({ ...i, type: "income" })), ...(fm === "all" ? tr : tr.filter(t => mk(t.date) === fm)).map(t => ({ ...t, type: "transfer" })), ...(fm === "all" ? stl : stl.filter(s => mk(s.date) === fm)).map(s => ({ ...s, type: "settlement" }))];
    // Search: every token must hit the row's text OR its AMOUNT (see txSearch.js).
    // The old filter looked at note/category/source/split/event names only, so
    // "105" reported 0 results with a ₹105 row on the calendar right above it.
    // Wallet names and the type label are searchable now too.
    if (searching) { items = items.filter(it => matchesQuery({ amount: it.amount, text: [it.note, cats.find(c => c.id === it.categoryId)?.name, isrc.find(s => s.id === it.sourceId)?.name, it.splitName, evs.find(e => e.id === it.eventId)?.name, wallets.find(w => w.id === it.walletId)?.name, wallets.find(w => w.id === it.fromWallet)?.name, wallets.find(w => w.id === it.toWallet)?.name, it.type, it.type === "expense" && isFix(it) ? "recurring fixed" : ""] }, hSearch)); }
    if (hMinAmt !== "") { const m = parseAmount(hMinAmt); if (Number.isFinite(m)) items = items.filter(it => it.amount >= m); }
    if (hMaxAmt !== "") { const m = parseAmount(hMaxAmt); if (Number.isFinite(m)) items = items.filter(it => it.amount <= m); }
    if (hDateFrom) items = items.filter(it => it.date >= hDateFrom);
    if (hDateTo) items = items.filter(it => it.date <= hDateTo);
    if (hType === "recurring") items = items.filter(it => it.type === "expense" && isFix(it));
    else if (hType !== "all") items = items.filter(it => it.type === hType);
    if (hWallet) items = items.filter(it => it.walletId === hWallet || it.fromWallet === hWallet || it.toWallet === hWallet);
    return items.sort(historySortCompare);
  }, [flt, ex, inc, tr, stl, fm, hSearch, hMinAmt, hMaxAmt, hDateFrom, hDateTo, hType, hWallet, cats, isrc, evs, wallets]);
  // What the list actually renders: settlements made together (same person, day,
  // direction — e.g. a partial/net settle that pays down several IOUs at once)
  // collapse into one expandable summary card so History isn't flooded with rows.
  // Bulk-select and timeline need flat per-row items, so skip grouping there.
  // historyItems stays flat (bulk delete + result count read it directly).
  const renderItems = useMemo(() => {
    if (bulkMode || hTimeline) return historyItems;
    const groups = new Map(); const out = [];
    for (const it of historyItems) {
      // Receipt line-items share one groupId (no eventId) — collapse into one
      // purchase card so History shows the ₹total the bank actually saw.
      if (it.type === "expense" && it.groupId && !it.eventId) {
        const key = "exg|" + it.groupId;
        const g = groups.get(key);
        if (g) g.items.push(it);
        else { const c = { __group: true, __itemGroup: true, type: "expense", date: it.date, walletId: it.walletId, groupId: it.groupId, items: [it], id: "exg_" + it.groupId }; groups.set(key, c); out.push(c); }
        continue;
      }
      if (it.type !== "settlement") { out.push(it); continue; }
      // Key deliberately EXCLUDES direction: a net settle records one row per
      // IOU, and when someone both owes you and is owed by you those rows point
      // opposite ways while only their NET ever reaches the wallet. Keyed by
      // direction, History filed them as two unrelated cards — "Rakesh paid back
      // ₹74.50" next to "Paid Rakesh ₹32.50" — so reconciling against a bank
      // statement read as if the gross had landed. One card per person, day and
      // wallet, showing the net, is what the wallet actually did.
      const key = `${(it.splitName || "").trim().toLowerCase()}|${it.date}|${it.walletId || ""}`;
      const g = groups.get(key);
      if (g) g.items.push(it);
      else { const c = { __group: true, type: "settlement", direction: it.direction, splitName: it.splitName, date: it.date, walletId: it.walletId, items: [it], id: "sg_" + key }; groups.set(key, c); out.push(c); }
    }
    return out.map(o => {
      if (!o.__group) return o;
      if (o.items.length === 1) return o.items[0];
      if (o.type !== "settlement") return { ...o, amount: roundMoney(o.items.reduce((t, s) => t + s.amount, 0)) };
      const cash = settlementsCash(o.items);
      const netted = o.items.some(s => s.direction === "owed") && o.items.some(s => s.direction === "owe");
      return { ...o, __netted: netted, direction: cash < 0 ? "owe" : "owed", amount: roundMoney(Math.abs(cash)) };
    });
  }, [historyItems, bulkMode, hTimeline]);
  const timelineData = useMemo(() => {
    // Only consumed by history rows when the timeline toggle is ON — skip the
    // full ledger walk entirely while it's off (every tx edit re-runs this memo).
    if (!hTimeline) return {};
    const all = [...ex.map(e => ({ ...e, type: "expense" })), ...inc.map(i => ({ ...i, type: "income" })), ...tr.map(t => ({ ...t, type: "transfer" })), ...stl.map(s => ({ ...s, type: "settlement" }))].sort((a, b) => { const dd = new Date(a.date) - new Date(b.date); if (dd !== 0) return dd; return new Date(a.created_at || a.createdAt || a.updated_at || 0) - new Date(b.created_at || b.createdAt || b.updated_at || 0); });
    const wDelta = (tx, wId) => { if (tx.type === "expense") return (tx.walletId || "upi_lite") === wId ? -tx.amount : 0; if (tx.type === "income") return (tx.walletId || "bank") === wId ? tx.amount : 0; if (tx.type === "transfer") { if (tx.fromWallet === wId) return -tx.amount; if (tx.toWallet === wId) return tx.amount; return 0; } if (tx.type === "settlement") return tx.walletId === wId ? (tx.direction === "owed" ? tx.amount : -tx.amount) : 0; return 0; };
    // Calibrations shift wsb by `gap` at a specific point in time. For each
    // transaction, transactions PRIOR to a calibration's ts must use the
    // pre-calibration wsb (current wsb minus all gaps from calibrations
    // recorded after the transaction). Otherwise a fresh calibration would
    // retroactively rewrite the entire past timeline.
    const calsByWallet = {};
    calLog.forEach(c => { if (!calsByWallet[c.wId]) calsByWallet[c.wId] = []; calsByWallet[c.wId].push(c); });
    const txTs = (tx) => { const t = tx.created_at || tx.createdAt || tx.updated_at; return t ? new Date(t).getTime() : new Date(tx.date + "T23:59:59").getTime(); };
    // Single forward pass: Σ wDelta over all[0..i] is a running prefix sum per
    // wallet (accumulated in the same j-ascending order the old per-tx
    // slice().reduce() used, so results are bit-identical) — O(n·wallets)
    // instead of O(n²·wallets).
    const map = {};
    const prefix = {};
    wallets.forEach(w => { prefix[w.id] = 0; });
    all.forEach((tx) => {
      const after = {}, before = {};
      const tts = txTs(tx);
      wallets.forEach(w => {
        const cals = calsByWallet[w.id] || [];
        const futureGapSum = cals.filter(c => c.ts > tts).reduce((s, c) => s + (c.gap || 0), 0);
        const histStartBal = (wsb[w.id] || 0) - futureGapSum;
        const d = wDelta(tx, w.id);
        prefix[w.id] += d;
        const aft = histStartBal + prefix[w.id];
        after[w.id] = aft;
        before[w.id] = aft - d;
      });
      map[tx.id] = { before, after };
    });
    return map;
  }, [ex, inc, tr, stl, wsb, wallets, calLog, hTimeline]);

  // One derivation for every budget surface — the dashboard card, the breach
  // notifications and the Settings editor. `budgetStatus` stays the per-category
  // list those already consume; `budgetTotal` is the new overall cap.
  const budgetView = useMemo(() => computeBudgets({ budgets, cfg: budgetCfg, expenses: ex, settlements: stl, splits: sp, categories: cats, today: localDateKey() }), [budgets, budgetCfg, ex, stl, sp, cats]);
  const budgetStatus = budgetView.lines;
  const budgetTotal = budgetView.total;

  // Keep the notification centre honest: an entry is a CLAIM ("Rent is due",
  // "You owe ₹117.5 — Rakesh") and the moment you pay the bill or settle the
  // person it becomes false. Recompute what's genuinely outstanding on every
  // change to the underlying data and drop whatever no longer holds — leaving
  // stale rows would repeat the exact bug that started all this.
  //
  // Deliberately placed after budgetStatus so the breach check reuses that one
  // derivation (it counts settlements against a split's category too) rather
  // than growing a second copy that can drift.
  useEffect(() => {
    if (!loaded) return;
    const todayStr = localDateKey();
    // Full reminder objects, not just ids — so an entry that's still true but
    // now says a different number (₹300 → ₹60 after a partial settle) gets
    // rewritten rather than left quoting money you've already paid.
    const live = buildReminders(rec, sp, todayStr, getRecurringDueDate, isRecurringDueToday, stl, recSnooze)
      .map(r => notifFromReminder(r, todayStr));
    const cm = todayStr.slice(0, 7);
    budgetStatus.forEach(b => { if (b.spent >= b.lim) live.push({ id: `budget-${b.cid}-${cm}` }); });
    if (budgetTotal?.over) live.push({ id: `budget-total-${cm}` });
    if (deadLetterCount > 0) live.push({ id: `sync-dead-${todayStr}` });
    sNotifs(reconcileNotifications(live));
  }, [loaded, rec, sp, stl, budgetStatus, budgetTotal, deadLetterCount, recSnooze]);


  // Settlements that the user PAID OUT count as real spending, categorized by
  // the linked split's categoryId (snapshot on the settlement, or fetched from
  // the split as a fallback for older rows). Mapped to expense-shape so the
  // spending-breakdown, per-day/per-week chart, and spending-by-category
  // aggregations can include them without forking their logic.
  const settlementsAsExpenses = useMemo(() => {
    const splitCatById = new Map((sp || []).map(x => [x.id, x.categoryId]));
    const splitCat = (id) => splitCatById.get(id);
    return (stl || []).filter(s => s.direction === "owe").map(s => ({
      id: s.id,
      date: s.date,
      // Net of any overpay: the extra you handed over is tracked in the
      // write-off ledger (repaid extra), not as category spending.
      amount: settlementNetAmount(s),
      categoryId: s.categoryId || splitCat(s.splitId) || "other",
      note: s.note || ("Paid " + s.splitName),
      walletId: s.walletId,
      __settlement: true,
    }));
  }, [stl, sp]);
  const exAll = useMemo(() => [...ex.filter(e => !isTrackedExp(e)), ...settlementsAsExpenses], [ex, settlementsAsExpenses]);
  // Spending by Category's drill-down rows are read-only: editing lives in History.
  // Received IOU repayments, passed to the history calendar so its SPENT header
  // can be net (mirrors the hero's Out — gross spend minus money friends repaid).
  const settlementsInAsRefunds = useMemo(() => (stl || []).filter(s => s.direction === "owed").map(s => ({ date: s.date, amount: settlementNetAmount(s) })), [stl]);

  // Keep the first-seen map in sync with active splits: backfill new ids, prune
  // settled/skipped/deleted/removed ones so it can't grow unbounded.
  useEffect(() => {
    sSplitSeen(prev => {
      const now = Date.now();
      const active = (sp || []).filter(s => s && s.id != null && !s.settled && !s.deleted_at && !s.skipped);
      const next = {};
      let changed = false;
      active.forEach(s => {
        if (prev[s.id]) { next[s.id] = prev[s.id]; }
        else { const t = s.createdAt ? new Date(s.createdAt).getTime() : NaN; next[s.id] = Number.isFinite(t) ? t : now; changed = true; }
      });
      if (!changed && Object.keys(prev).length === Object.keys(next).length) return prev;
      try { localStorage.setItem("nomad-split-seen-v1", JSON.stringify(next)); } catch { /* quota */ }
      return next;
    });
  }, [sp]);
  // Stale split detection — IOUs older than 2 days that aren't settled/skipped/deleted.
  // Age source, in priority: in-memory createdAt → linked event.date → first-seen
  // timestamp (splitSeen). Unknown age is NOT treated as stale, so a synced split
  // whose createdAt was dropped on reload can never falsely show "pending 2+ days".
  const staleSplits = useMemo(() => {
    const cutoffMs = Date.now() - 2 * 24 * 60 * 60 * 1000;
    return (sp || []).filter(s => {
      if (s.settled || s.deleted_at || s.skipped) return false;
      let t = null;
      if (s.date) { const x = new Date(s.date + "T12:00:00").getTime(); if (Number.isFinite(x)) t = x; }
      if (t == null && s.createdAt) { const x = new Date(s.createdAt).getTime(); if (Number.isFinite(x)) t = x; }
      if (t == null && s.eventId) { const ev = evs.find(e => e.id === s.eventId); if (ev?.date) { const x = new Date(ev.date + "T00:00:00").getTime(); if (Number.isFinite(x)) t = x; } }
      if (t == null && Number.isFinite(splitSeen[s.id])) t = splitSeen[s.id];
      if (t == null) return false;
      return t < cutoffMs;
    });
  }, [sp, evs, splitSeen]);
  const stalePersonal = useMemo(() => staleSplits.filter(s => !s.eventId), [staleSplits]);
  const staleByEvent = useMemo(() => { const m = {}; staleSplits.forEach(s => { if (s.eventId) (m[s.eventId] = m[s.eventId] || []).push(s); }); return m; }, [staleSplits]);
  // Bad-debt ledger: aggregate the UNPAID remainder of every skipped IOU. A
  // skipped "owed" IOU is money owed to you that you've written off (a loss); a
  // skipped "owe" IOU is a debt of yours that was forgiven (a gain). The
  // write-offs themselves are non-cash — they never touched a wallet — so
  // they're surfaced as their own ledger rather than folded into wallet
  // balances or the spending/savings score. Settlement `excess` (an overpay:
  // owed ₹11.66, they sent ₹12) is the same rounding noise flowing BACK, so it
  // offsets this ledger: excess received (`recovered`) shrinks `lost`, excess
  // you paid out (`overpaid`) shrinks `forgiven` — both floored at zero. The
  // excess cash itself is already in the wallet via the settlement amount.
  // `items` lists each written-off / forgiven IOU (person, note, date, what
  // was left) so the card can say WHICH ones, not just how much in total.
  const writeOffs = useMemo(() => {
    let lost = 0, forgiven = 0, recovered = 0, overpaid = 0;
    const items = [];
    (sp || []).forEach(s => {
      if (!s || !s.skipped || s.deleted_at) return;
      const paid = (stl || []).filter(x => x.splitId === s.id).reduce((t, x) => t + settlementNetAmount(x), 0);
      const rem = roundMoney((s.amount || 0) - paid);
      if (rem <= 0.005) return;
      if (s.direction === "owed") lost = roundMoney(lost + rem); else forgiven = roundMoney(forgiven + rem);
      items.push({ id: s.id, name: s.name, note: s.note || "", date: s.date || "", direction: s.direction === "owed" ? "owed" : "owe", amount: roundMoney(s.amount || 0), paid: roundMoney(paid), rem, eventName: s.eventId ? (evs.find(e => e.id === s.eventId)?.name || "") : "" });
    });
    items.sort((a, b) => (b.date || "").localeCompare(a.date || ""));
    (stl || []).forEach(x => {
      const e = roundMoney(Number(x.excess) || 0);
      if (e <= 0.005) return;
      if (x.direction === "owed") recovered = roundMoney(recovered + e); else overpaid = roundMoney(overpaid + e);
    });
    const lostNet = Math.max(0, roundMoney(lost - recovered));
    const forgivenNet = Math.max(0, roundMoney(forgiven - overpaid));
    return { lost: lostNet, forgiven: forgivenNet, recovered, overpaid, net: roundMoney(forgivenNet - lostNet), items };
  }, [sp, stl, evs]);
  const [woOpen, sWoOpen] = useState(false);

  const wBal = useMemo(() => { const b = {}; wallets.forEach(w => { b[w.id] = roundMoney(wsb[w.id] || 0); }); inc.forEach(i => { const w = i.walletId || "bank"; if (b[w] !== undefined) b[w] = roundMoney(b[w] + i.amount) }); ex.forEach(e => { const w = e.walletId || "upi_lite"; if (b[w] !== undefined) b[w] = roundMoney(b[w] - e.amount) }); tr.forEach(t => { if (b[t.fromWallet] !== undefined) b[t.fromWallet] = roundMoney(b[t.fromWallet] - t.amount); if (b[t.toWallet] !== undefined) b[t.toWallet] = roundMoney(b[t.toWallet] + t.amount) }); stl.forEach(s => { if (b[s.walletId] !== undefined) { if (s.direction === "owed") b[s.walletId] = roundMoney(b[s.walletId] + s.amount); else b[s.walletId] = roundMoney(b[s.walletId] - s.amount) } }); return b }, [ex, inc, tr, stl, wsb, wallets]);
  // Per-wallet net movement over the trailing 7 days (drives the wallet-tile
  // trend badge) — mirrors wBal's accumulation rules (unknown wallets ignored,
  // settlements use raw amount). If wBal changes, change this too.
  const wWeek = useMemo(() => { const cut = localDateKey(new Date(Date.now() - 7 * 864e5)); const d = {}; wallets.forEach(w => { d[w.id] = 0 }); const add = (wid, a) => { if (d[wid] !== undefined) d[wid] = roundMoney(d[wid] + a) }; inc.forEach(i => { if (i.date >= cut) add(i.walletId || "bank", Number(i.amount) || 0) }); ex.forEach(e => { if (e.date >= cut) add(e.walletId || "upi_lite", -(Number(e.amount) || 0)) }); tr.forEach(t => { if (t.date >= cut) { add(t.fromWallet, -(Number(t.amount) || 0)); add(t.toWallet, Number(t.amount) || 0) } }); stl.forEach(s => { if (s.date >= cut) add(s.walletId, s.direction === "owed" ? (Number(s.amount) || 0) : -(Number(s.amount) || 0)) }); return d }, [ex, inc, tr, stl, wallets]);
  const mBal = roundMoney(Object.values(wBal).reduce((s, v) => s + v, 0));
  // Terrain hero inputs — signed total-balance deltas + outflows, mirroring
  // wBal's accumulation rules exactly (rows on unknown wallets don't move the
  // total, transfers between two known wallets cancel, settlements use raw
  // s.amount like wBal does). If wBal changes, change this too.
  const terrainData = useMemo(() => {
    const ids = new Set(wallets.map(w => w.id));
    const deltas = [], spends = [];
    inc.forEach(i => { if (ids.has(i.walletId || "bank")) deltas.push({ date: i.date, amount: Number(i.amount) || 0 }); });
    ex.forEach(e => { if (ids.has(e.walletId || "upi_lite")) { const a = Number(e.amount) || 0; deltas.push({ date: e.date, amount: -a }); spends.push({ date: e.date, amount: a }); } });
    tr.forEach(t => { const f = ids.has(t.fromWallet), g = ids.has(t.toWallet); if (f && !g) deltas.push({ date: t.date, amount: -(Number(t.amount) || 0) }); else if (!f && g) deltas.push({ date: t.date, amount: Number(t.amount) || 0 }); });
    stl.forEach(s => { if (!ids.has(s.walletId)) return; const a = Number(s.amount) || 0; if (s.direction === "owed") deltas.push({ date: s.date, amount: a }); else { deltas.push({ date: s.date, amount: -a }); spends.push({ date: s.date, amount: a }); } });
    return { deltas, spends };
  }, [ex, inc, tr, stl, wallets]);
  const balTrail = useMemo(() => balanceTrail(mBal, terrainData.deltas, { days: 30 }), [mBal, terrainData]);
  const runway = useMemo(() => runwayInfo(mBal, terrainData.spends), [mBal, terrainData]);
  // Per-wallet verification state. NOMAD can't read your bank, so "verified"
  // means "you recently confirmed the real balance here and nothing has piled
  // up since". A wallet goes stale on the first new txn OR after time
  // (3 days), and shows "drift" when your LAST reconcile found a non-zero gap
  // (i.e. you'd been missing entries — patch the balance AND add what's missing).
  const VFY_STALE_TX = 1, VFY_STALE_DAYS = 3, VFY_GAP_TOL = 1;
  const walletVerify = useMemo(() => {
    const out = {};
    wallets.forEach(w => {
      const logs = calLog.filter(l => l.wId === w.id).sort((a, b) => b.ts - a.ts);
      const last = logs[0] || null;
      // Count activity since the last reconcile — or all activity when the wallet
      // was never reconciled. A never-verified wallet shouldn't park in a dead
      // "Verify" forever: once it has any activity it escalates to "stale"
      // ("Check") to nudge a first reconcile; only a truly empty wallet stays "new".
      const sinceTs = last ? last.ts : 0;
      const sinceDate = last ? last.date : null;
      // A txn is "new since verify" if it happened after the reconcile. Rows added
      // this session carry a precise created_at; rows reloaded from Supabase don't
      // (the core tables have no created_at column), so fall back to the txn DATE
      // and compare days — NOT a 23:59:59 stamp, which would make a same-day txn
      // that already existed at reconcile time falsely un-verify the wallet.
      const isNewSince = (t) => {
        const precise = t.created_at || t.createdAt || t.updated_at;
        if (precise) return new Date(precise).getTime() > sinceTs;
        if (!t.date) return false;
        return last ? t.date > sinceDate : true;
      };
      let newTx = 0;
      const cnt = (arr, hit) => arr.forEach(t => { if (hit(t) && isNewSince(t)) newTx++; });
      cnt(ex, t => (t.walletId || "upi_lite") === w.id);
      cnt(inc, t => (t.walletId || "bank") === w.id);
      cnt(tr, t => t.fromWallet === w.id || t.toWallet === w.id);
      cnt(stl, t => t.walletId === w.id);
      if (!last) { out[w.id] = { state: newTx > 0 ? "stale" : "new", last: null, newTx, days: null }; return; }
      const days = Math.floor((Date.now() - last.ts) / 86400000);
      let state;
      if (Math.abs(last.gap || 0) >= VFY_GAP_TOL) state = "drift";
      else if (newTx >= VFY_STALE_TX || days >= VFY_STALE_DAYS) state = "stale";
      else state = "ok";
      out[w.id] = { state, last, newTx, days };
    });
    return out;
  }, [wallets, calLog, ex, inc, tr, stl]);
  // Lion message: fetch once after data loads, then refresh at most every 10
  // min. Previously fired on every `ex.length` change → spammed /api/ai-chat
  // each time the user added or deleted any transaction.
  const lastLionFetchRef = useRef(0);
  useEffect(() => {
    if (!loaded) return;
    const now = Date.now();
    if (now - lastLionFetchRef.current < 10 * 60 * 1000) return;
    lastLionFetchRef.current = now;
    sLionMsgLoading(true);
    const cm = localDateKey().slice(0, 7);
    const totalInc = inc.reduce((s, i) => s + i.amount, 0);
    const myEx = ex.filter(e => !isTrackedExp(e));
    const totalExp = myEx.reduce((s, e) => s + e.amount, 0);
    const catTotals = {};
    myEx.forEach(e => { catTotals[e.categoryId] = (catTotals[e.categoryId] || 0) + e.amount; });
    const topCats = Object.entries(catTotals).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([id, amt]) => ({ name: cats.find(c => c.id === id)?.name || id, amount: amt, pct: totalExp > 0 ? Math.round(amt / totalExp * 100) : 0 }));
    const wBals = wallets.map(w => ({ name: w.name, balance: roundMoney(wBal[w.id] || 0) }));
    const LION_ANGLES = ["Channel a disappointed but loving parent", "Be a dramatic Bollywood narrator", "Sound like Gordon Ramsay reviewing my finances", "Be an overly enthusiastic life coach", "Be cryptic like a fortune cookie", "Sound like a cricket commentator calling my spending", "Be a strict school teacher grading my money habits", "Be a bewildered stock market analyst", "Sound like a proud desi dad comparing me to neighbours", "Be a suspenseful movie trailer narrator"];
    const angle = LION_ANGLES[Math.floor(Math.random() * LION_ANGLES.length)];
    fetch("/api/ai-chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question: `Give me ONE witty line (max 15 words) as my cheeky lion finance mascot. Style: ${angle}. Use actual numbers from my data — no generic filler!`, context: { month: cm, totalIncome: totalInc, totalExpense: totalExp, topCategories: topCats, walletBalances: wBals, recurringCount: rec.filter(r => r.active !== false).length, streak: finStreak } }) })
      .then(r => r.json())
      .then(d => { if (d.answer) sLionMsg(d.answer.replace(/^["']|["']$/g, "").slice(0, 120)); sLionMsgLoading(false); })
      .catch(() => { sLionMsg(TIPS[Math.floor(Math.random() * TIPS.length)]); sLionMsgLoading(false); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded]);

  const dance = () => { sLd(true); setTimeout(() => sLd(false), 1800) };
  // Streak milestone celebration — once per milestone (lastCelebrated guards
  // re-fires across re-renders/devices reloading the same day).
  useEffect(() => {
    const m = streakInfo.milestoneToday;
    if (!m || m <= streakStore.lastCelebrated) return;
    sStreakStore(s => saveStreakStore({ ...s, lastCelebrated: m }));
    dance();
    sNotifs(pushNotifications([{ id: `streak-${m}-${localDateKey()}`, kind: "streak", title: `${m}-day trail — milestone reached!`, body: "Keep logging every day to keep it going." }]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [streakInfo.milestoneToday]);
  const toSB = (obj, keys) => Object.fromEntries(keys.map(k => [k, obj[k] ?? null]));
  // Compute historical balance up to and including a given date for a wallet
  const balanceOnDate = (walletId, date) => {
    // wsb is the *current* starting balance (post-calibration). Calibrations
    // shift it by `gap` at a specific timestamp — so for any `date` before a
    // calibration's ts, we must subtract gaps from calibrations stamped AFTER
    // that date. Without this, a backdated balance check sees an inflated
    // (or deflated) historical balance and either rejects valid expenses or
    // accepts overdrafts. Same correction the timeline-data memo already does.
    const dayEnd = new Date(date + "T23:59:59").getTime();
    const futureGapSum = (calLog || []).filter(c => c.wId === walletId && c.ts > dayEnd).reduce((s, c) => s + (c.gap || 0), 0);
    const start = (wsb[walletId] || 0) - futureGapSum;
    const incSum = inc.filter(i => (i.walletId || "bank") === walletId && i.date <= date).reduce((s, i) => s + i.amount, 0);
    const exSum = ex.filter(e => (e.walletId || "upi_lite") === walletId && e.date <= date).reduce((s, e) => s + e.amount, 0);
    const trIn = tr.filter(t => t.toWallet === walletId && t.date <= date).reduce((s, t) => s + t.amount, 0);
    const trOut = tr.filter(t => t.fromWallet === walletId && t.date <= date).reduce((s, t) => s + t.amount, 0);
    const stlAdj = stl.filter(s => s.walletId === walletId && s.date <= date).reduce((s, x) => s + (x.direction === "owed" ? x.amount : -x.amount), 0);
    return roundMoney(start + incSum - exSum + trIn - trOut + stlAdj);
  };

  // UPI Lite spend limits (UPI_LITE_DAILY_SPEND / UPI_LITE_MONTHLY_SPEND in financeUtils)
  const upiLiteUsage = (date, walletId = "upi_lite") => {
    const mk = String(date || "").slice(0, 7);
    const day = ex.filter(e => e.walletId === walletId && e.date === date).reduce((s, e) => s + e.amount, 0);
    const month = ex.filter(e => e.walletId === walletId && String(e.date || "").slice(0, 7) === mk).reduce((s, e) => s + e.amount, 0);
    // IOU settlements paid OUT of this wallet (direction "owe") are real debits
    // too — include them or the daily/monthly UPI Lite cap can be silently blown
    // by settling IOUs from UPI Lite (settlements bypass the expenses array).
    const stDay = (stl || []).filter(s => s.walletId === walletId && s.direction === "owe" && s.date === date).reduce((t, s) => t + s.amount, 0);
    const stMonth = (stl || []).filter(s => s.walletId === walletId && s.direction === "owe" && String(s.date || "").slice(0, 7) === mk).reduce((t, s) => t + s.amount, 0);
    return { day: roundMoney(day + stDay), month: roundMoney(month + stMonth) };
  };

  // `balanceDelta` is for BATCH imports only: wBal/balanceOnDate come from
  // state that doesn't update until the next render, so every entry in a
  // tight loop would otherwise be validated against the PRE-batch balance
  // (and store a stale balBefore). Callers thread the net effect of the
  // batch entries already accepted so each one sees the balance the previous
  // ones left behind — as if they'd been typed one at a time.
  // EVERY saved expense is a labelled example, so the learning lives HERE, not
  // in the Add form. It used to sit in AddPage's submit, which meant the model
  // only ever saw expenses typed into that one form — quick-add taps, event and
  // bill-split expenses, receipt line items, CSV imports and "mark bill paid"
  // all wrote real (note → category) pairs and taught it nothing. The doc said
  // "every saved expense teaches it"; only one path did.
  //
  // `wrongCategoryId` is the correction signal, passed by the Add form when you
  // saved a category different from the one it filled in for you. It is worth
  // far more than an ordinary example, which is why it has to ride along with
  // the write instead of being learned separately (learning twice would count
  // the same expense twice).
  const addE = (data, { balanceDelta = 0, silent = false, wrongCategoryId = null } = {}) => {
    const learnFrom = (rec) => { if (rec.categoryId) learnCategory({ note: rec.note, categoryId: rec.categoryId, walletId: rec.walletId, amount: rec.amount, ...(wrongCategoryId && wrongCategoryId !== rec.categoryId ? { wrongCategoryId } : {}) }); };
    const amt = roundMoney(data.amount);
    if (amt <= 0) { showT("Enter a valid amount", "error"); return false }
    if (amt > 10000000) { showT("Amount too large (max ₹1 crore)", "error"); return false }
    if (typeof data.note === "string" && data.note.length > 500) data = { ...data, note: data.note.slice(0, 500) };
    if (data.paidBy && data.paidBy !== "me") {
      const rec = { id: uid(), type: "expense", ...data, amount: amt, walletId: "__tracked__", created_at: new Date().toISOString() };
      sEx(p => [rec, ...p]);
      sbUpsert("expenses", [toSB(rec, COLS.expenses)]);
      learnFrom(rec);
      showT(online ? "Expense tracked" : "Expense saved offline", "success");
      return true;
    }
    const w = wallets.find(x => x.id === data.walletId);
    const today = localDateKey();
    const isBackdated = data.date && data.date < today;
    // Use historical balance for backdated, current for today/future
    const b = roundMoney((isBackdated ? balanceOnDate(data.walletId, data.date) : (wBal[data.walletId] || 0)) + balanceDelta);
    if (b < amt) { showT(isBackdated ? `${w?.name} only had ${fmt(b)} on ${data.date} (need ${fmt(amt)})` : `Not enough in ${w?.name} (have ${fmt(b)}, need ${fmt(amt)})`, "error"); return false }
    // UPI Lite cap warnings
    if (isUpiLite(data.walletId, wallets)) {
      const u = upiLiteUsage(data.date || today, data.walletId);
      if (roundMoney(u.day + amt) > UPI_LITE_DAILY_SPEND) { showT(`UPI Lite daily limit ${fmt(UPI_LITE_DAILY_SPEND)} reached (${fmt(u.day)} used)`, "error"); return false }
      if (roundMoney(u.month + amt) > UPI_LITE_MONTHLY_SPEND) { showT(`UPI Lite monthly cap ₹1L exceeded`, "error"); return false }
      if (roundMoney(u.day + amt) > UPI_LITE_DAILY_SPEND * 0.9) { showT(`Heads up: UPI Lite at ${fmt(u.day + amt)} today (daily limit ${fmt(UPI_LITE_DAILY_SPEND)})`, "info") }
    }
    const rec = { id: uid(), type: "expense", ...data, amount: amt, balBefore: b, created_at: new Date().toISOString() };
    sEx(p => [rec, ...p]);
    sbUpsert("expenses", [toSB(rec, COLS.expenses)]);
    learnFrom(rec);
    dance();
    // Judged by the SAME computeBudgets the budget card uses, so the alert
    // honours the budget's period (a weekly ₹1000 limit is not breached by
    // ₹1000 spread over a month), its rollover, and ignores a backdated
    // expense that falls outside the current period.
    if (budgets[data.categoryId] > 0) { const one = { [data.categoryId]: budgets[data.categoryId] }; const bNow = computeBudgets({ budgets: one, cfg: budgetCfg, expenses: [rec, ...ex], settlements: stl, splits: sp, categories: cats }).lines[0]; const bWas = computeBudgets({ budgets: one, cfg: budgetCfg, expenses: ex, settlements: stl, splits: sp, categories: cats }).lines[0]; if (bNow && bWas && bNow.spent > bWas.spent) { const cm = localDateKey().slice(0, 7); const tot = bNow.spent, lim = bNow.lim; const cn = bNow.cat?.name || data.categoryId; const per = budgetPeriodLabel(normalizeBudgetCfg(budgetCfg).period).toLowerCase(); if (tot >= lim) { showT(`${cn} budget exceeded! ${fmt(tot)} / ${fmt(lim)}`, "error"); sNotifs(pushNotifications([{ id: `budget-${data.categoryId}-${cm}`, kind: "budget", title: `${cn} budget exceeded`, body: `${fmt(tot)} spent of a ${fmt(lim)} limit ${per}. Tap to adjust.`, meta: { go: "budget" } }])); } else if (tot >= lim * 0.8) showT(`${cn} at ${Math.round(tot / lim * 100)}% of budget (${fmt(lim)})`, "info"); } }
    // The OVERALL cap ("I'm allowed ₹30,000 this month, all in") had no alert
    // at all — only a bar on the budget card — so crossing it was silent. It
    // speaks on the crossing (80% and 100%), judged by the same computeBudgets.
    if (normalizeBudgetCfg(budgetCfg).total > 0) { const tArgs = { budgets: {}, cfg: budgetCfg, settlements: stl, splits: sp, categories: cats }; const tNow = computeBudgets({ ...tArgs, expenses: [rec, ...ex] }).total, tWas = computeBudgets({ ...tArgs, expenses: ex }).total; if (tNow && tWas && tNow.spent > tWas.spent) { const per = budgetPeriodLabel(normalizeBudgetCfg(budgetCfg).period).toLowerCase(); if (tNow.spent >= tNow.lim && tWas.spent < tWas.lim) { showT(`Overall budget exceeded — ${fmt(tNow.spent)} of ${fmt(tNow.lim)} ${per}`, "error"); sNotifs(pushNotifications([{ id: `budget-total-${localDateKey().slice(0, 7)}`, kind: "budget", title: "Overall budget exceeded", body: `${fmt(tNow.spent)} spent of your ${fmt(tNow.lim)} limit ${per}. Tap to adjust.`, meta: { go: "budget" } }])); } else if (tNow.spent >= tNow.lim * 0.8 && tWas.spent < tWas.lim * 0.8) showT(`${Math.round(tNow.spent / tNow.lim * 100)}% of your overall budget used ${per} (${fmt(tNow.left)} left)`, "info"); } }
    if (!silent) showT(online ? "Expense added" : "Expense saved offline", "success");
    return silent ? rec : true;
  };
  const addI = (data, { balanceDelta = 0 } = {}) => { const amt = roundMoney(data.amount); if (isUpiLite(data.walletId, wallets)) { showT("UPI Lite is for spending only", "error"); return false } if (amt <= 0) { showT("Enter a valid amount", "error"); return false } if (amt > 10000000) { showT("Amount too large (max ₹1 crore)", "error"); return false } if (typeof data.note === "string" && data.note.length > 500) data = { ...data, note: data.note.slice(0, 500) }; const isBackdated = data.date && data.date < localDateKey(); const balBefore = roundMoney((isBackdated ? balanceOnDate(data.walletId, data.date) : (wBal[data.walletId] || 0)) + balanceDelta); const rec = { id: uid(), type: "income", ...data, amount: amt, balBefore, created_at: new Date().toISOString() }; sInc(p => [rec, ...p]); sbUpsert("incomes", [toSB(rec, COLS.incomes)]); dance(); showT(online ? "Income added" : "Income saved offline", "success"); return true };
  const addT = data => { const amt = roundMoney(data.amount); if (amt <= 0) { showT("Enter an amount above zero", "error"); return false } if (amt > 10000000) { showT("Amount too large (max ₹1 crore)", "error"); return false } if (!data.fromWallet || !data.toWallet) { showT("Pick a source and a destination wallet", "error"); return false } if (data.fromWallet === data.toWallet) { showT("Source and destination must be different wallets", "error"); return false } const isBackdated = data.date && data.date < localDateKey(); const fromBalBefore = roundMoney(isBackdated ? balanceOnDate(data.fromWallet, data.date) : (wBal[data.fromWallet] || 0)); if (fromBalBefore < amt) { showT(`Insufficient balance`, "error"); return false } if (typeof data.note === "string" && data.note.length > 500) data = { ...data, note: data.note.slice(0, 500) }; const toBalBefore = roundMoney(isBackdated ? balanceOnDate(data.toWallet, data.date) : (wBal[data.toWallet] || 0)); if (isUpiLite(data.toWallet, wallets) && exceedsUpiLiteBalance(toBalBefore, amt)) { showT(`UPI Lite max balance is ${fmt(UPI_LITE_MAX_BALANCE)} (RBI rule)`, "error"); return false } const rec = { id: uid(), type: "transfer", ...data, amount: amt, fromBalBefore, toBalBefore, created_at: new Date().toISOString() }; sTr(p => [rec, ...p]); sbUpsert("transfers", [toSB(rec, COLS.transfers)]); dance(); showT(online ? "Transfer done" : "Transfer queued offline", "success"); return true };
  const settle = (sid, wid, payAmt, date, opts = {}) => {
    const s = sp.find(x => x.id === sid);
    if (!s) return false;
    const today = localDateKey();
    const day = date && date <= today ? date : today;
    const prevPaid = stl.filter(x => x.splitId === sid).reduce((t, x) => t + settlementNetAmount(x), 0);
    const remaining = roundMoney(s.amount - prevPaid);
    if (remaining < -0.005) { showT(`Over-settled — ${fmt(prevPaid)} paid against ${fmt(s.amount)} IOU. Check sync issues in Settings.`, "error"); return false; }
    const hasPayAmt = payAmt != null && payAmt !== "";
    const payNum = hasPayAmt ? parseAmount(payAmt) : null;
    if (hasPayAmt && (!Number.isFinite(payNum) || payNum <= 0)) { showT("Enter a valid amount", "error"); return false; }
    // Overpay allowed: real payments don't always match the IOU to the paisa
    // (owed ₹11.66, friend sends ₹12). `amount` stays the cash that actually
    // moved so wallets match the bank; the surplus is carried as `excess` and
    // reconciled only in the write-off ledger (recovered / repaid extra).
    const amount = hasPayAmt ? roundMoney(payNum) : remaining;
    if (amount <= 0 || remaining <= 0.005) { showT("Already fully settled", "info"); return false; }
    const excess = roundMoney(Math.max(0, amount - remaining));
    if (s.direction === "owe") {
      const b = roundMoney(day < today ? balanceOnDate(wid, day) : (wBal[wid] || 0));
      if (b < amount) { showT(`Not enough — need ${fmt(amount)}, have ${fmt(b)}`, "error"); return false }
      if (isUpiLite(wid, wallets)) {
        const u = upiLiteUsage(day, wid);
        if (roundMoney(u.day + amount) > UPI_LITE_DAILY_SPEND) { showT(`UPI Lite daily limit ${fmt(UPI_LITE_DAILY_SPEND)} reached (${fmt(u.day)} used)`, "error"); return false }
        if (roundMoney(u.month + amount) > UPI_LITE_MONTHLY_SPEND) { showT(`UPI Lite monthly cap ₹1L exceeded`, "error"); return false }
        if (roundMoney(u.day + amount) > UPI_LITE_DAILY_SPEND * 0.9) { showT(`Heads up: UPI Lite at ${fmt(u.day + amount)} today (daily limit ${fmt(UPI_LITE_DAILY_SPEND)})`, "info") }
      }
    }
    if (s.direction === "owed" && isUpiLite(wid, wallets)) { showT("UPI Lite cannot receive money", "error"); return false }
    const rec = { id: uid(), type: "settlement", splitName: s.name, splitId: s.id, amount, direction: s.direction, walletId: wid, date: day, createdAt: new Date().toISOString(), ...(excess > 0.005 && { excess }), ...(s.categoryId && { categoryId: s.categoryId }), ...(s.note && { note: s.note }), ...(s.groupId && { groupId: s.groupId }), ...(s.eventId && { eventId: s.eventId }) };
    sStl(p => [...p, rec]);
    sbUpsert("settlements", [toSB(rec, COLS.settlements)]);
    const newTotal = roundMoney(prevPaid + settlementNetAmount(rec));
    const fullySettled = newTotal >= s.amount - 0.005;
    if (fullySettled) { sSp(p => p.map(x => x.id === sid ? { ...x, settled: true } : x)); sbUpsert("splits", [{ id: sid, settled: true }], `splits:${sid}`); showT(online ? (excess > 0.005 ? `Fully settled ✓ · ${fmt(excess)} extra offsets write-offs` : "Fully settled ✓") : "Settlement queued offline", "success"); }
    // "Full and final": an underpay accepted as settling the whole IOU. The
    // unpaid remainder is written off via the skip flag, so it lands in the
    // write-off ledger (and stays reversible through the skipped IOU's Restore).
    else if (opts.forgiveRemainder) { sSp(p => p.map(x => x.id === sid ? { ...x, settled: true, skipped: true } : x)); sbUpsert("splits", [{ id: sid, settled: true, skipped: true }], `splits:${sid}`); showT(`Paid ${fmt(amount)} · ${fmt(roundMoney(s.amount - newTotal))} written off`, "success"); }
    else { showT(`Paid ${fmt(amount)} · ${fmt(roundMoney(s.amount - newTotal))} still remaining`, "success"); }
    return true;
  };
  // Settle a person's whole balance with a single net movement. When someone
  // both owes you and is owed by you, the two sides cancel — only the net needs
  // to actually change hands. We record an offsetting settlement against every
  // pending IOU (so each links/categorizes correctly) but validate wallet funds
  // against the NET, so you only need the net amount on hand to clear everything.
  // sources: null → personal IOUs only (original behavior). { general, eventIds } →
  // ATOMIC cross-source settle for the wallet's "Settle everything": general (when
  // general is true) + each listed event's expense-derived IOUs, netted and
  // validated in ONE pass against ONE wallet snapshot. Looping the per-source
  // handlers instead would validate every payout against the same stale wBal
  // (it's a useMemo — no re-render happens between synchronous calls in a click
  // handler), letting two payouts jointly overdraw a wallet — and would stack
  // one toast per source.
  // opts.forgiveRemainder — "full and final" for a NET settle: pay what
  // actually changed hands, then write off whatever is still outstanding with
  // this person (in scope) so they are genuinely cleared. Without it a partial
  // net left a stranded remainder that could only be closed by skipping each
  // leftover IOU one at a time. Same semantics as the per-IOU settle's
  // forgiveRemainder: leftovers become settled+skipped, so they land in the
  // write-off ledger and stay reversible via each IOU's Restore.
  // Bail-out for the cash invariant below. The settle sheet promised a number
  // and the user tapped it; if the records we are about to write would move
  // anything else, we write NOTHING and say what the balance really is now.
  // Silently moving the other number is what put a gross "paid back" credit in
  // a bank that only ever received the net.
  // "Write it all off": the settle sheets send an explicit amount of 0 together
  // with forgiveRemainder. Zero is NOT the same as an empty amount (which means
  // "settle the whole net"), and it used to fall through to exactly that — so
  // typing 0 recorded the full net as if it had been paid.
  const isFullWriteOff = (opts, hasPayAmt, payNum) =>
    !!opts.forgiveRemainder && hasPayAmt && Number.isFinite(payNum) && roundMoney(payNum) === 0;
  const refuseStaleSettle = (expected, actual) => { showT(`Amounts don't line up — this would move ${fmt(Math.abs(roundMoney(actual)))}, not ${fmt(Math.abs(roundMoney(expected)))}. Reopen settle up.`, "error"); return false; };
  const settleNet = (name, wid, payAmt, sources = null, opts = {}) => {
    const remOf = s => roundMoney(s.amount - stl.filter(x => x.splitId === s.id).reduce((t, x) => t + settlementNetAmount(x), 0));
    const nameLc = String(name || "").trim().toLowerCase();
    const evSet = sources ? new Set(sources.eventIds || []) : null;
    // Event scope is by MEMBERSHIP only — manually-added event IOUs (no
    // groupId) settle here too, so "Settle everything" really means the whole
    // person and its amount equals the header net. Their settlement records
    // are byte-identical to what the per-row Record button writes (splitId +
    // eventId, no groupId), so the Events-tab ledger is unaffected.
    // settleEventNet stays strict (expense-derived only) because the event
    // BALANCES card and its SETTLE UP rows are derived from exactly that set.
    const inScope = s => !s.eventId ? (sources ? sources.general !== false : true) : (evSet ? evSet.has(s.eventId) : false);
    const items = sp.filter(s => (s.name || "").trim().toLowerCase() === nameLc && !s.deleted_at && !s.settled && !s.skipped && inScope(s)).map(s => ({ s, rem: remOf(s) })).filter(x => x.rem > 0.005);
    if (!items.length) { showT("Nothing pending to settle", "info"); return false; }
    const net = roundMoney(items.reduce((t, x) => t + (x.s.direction === "owed" ? x.rem : -x.rem), 0));
    const hasPayAmt = payAmt != null && payAmt !== "";
    const payNum = hasPayAmt ? parseAmount(payAmt) : null;
    // FULL WRITE-OFF: an amount of exactly zero with the write-off toggle on.
    // Nothing changes hands, so NO settlement row is written — a settlement is
    // the record of cash moving through a wallet, and inventing one for money
    // that never moved is what puts a credit in a bank the bank never saw.
    // Every in-scope IOU is closed straight into the write-off ledger, and each
    // stays individually reversible through its Restore button.
    if (isFullWriteOff(opts, hasPayAmt, payNum)) {
      if (!cashMatchesExpectation(opts.expectCash, 0)) return refuseStaleSettle(opts.expectCash, 0);
      const offIds = items.map(x => x.s.id);
      sSp(p => p.map(x => offIds.includes(x.id) ? { ...x, settled: true, skipped: true } : x));
      offIds.forEach(id => sbUpsert("splits", [{ id, settled: true, skipped: true }], `splits:${id}`));
      showT(`${fmt(Math.abs(net))} written off with ${name} — nothing changed hands`, online ? "success" : "info");
      return true;
    }
    if (hasPayAmt && (!Number.isFinite(payNum) || payNum <= 0)) { showT("Enter a valid amount", "error"); return false; }
    const today = localDateKey();
    const mkRec = (x, amt) => ({ id: uid(), type: "settlement", splitName: x.s.name, splitId: x.s.id, amount: amt, direction: x.s.direction, walletId: wid, date: today, createdAt: new Date().toISOString(), ...(x.s.categoryId && { categoryId: x.s.categoryId }), ...(x.s.note && { note: x.s.note }), ...(x.s.groupId && { groupId: x.s.groupId }), ...(x.s.eventId && { eventId: x.s.eventId }) });
    // Partial: pay down the net direction only, up to the capped amount. The
    // remainder (and any opposite-direction IOUs) stay pending for a later settle.
    if (hasPayAmt && roundMoney(payNum) < Math.abs(net) - 0.005) {
      const dir = net > 0 ? "owed" : "owe";
      if (settleWritesIncoming({ net, hasOwedItems: true, partial: true }) && isUpiLite(wid, wallets)) { showT("UPI Lite cannot receive money — pick another wallet", "error"); return false; }
      let cap = roundMoney(Math.min(payNum, Math.abs(net)));
      if (dir === "owe") {
        const b = roundMoney(wBal[wid] || 0);
        if (b < cap) { showT(`Not enough — need ${fmt(cap)}, ${wallets.find(w => w.id === wid)?.name || "wallet"} has ${fmt(b)}`, "error"); return false; }
        if (isUpiLite(wid, wallets)) { const u = upiLiteUsage(today, wid); if (roundMoney(u.day + cap) > UPI_LITE_DAILY_SPEND) { showT(`UPI Lite daily limit ${fmt(UPI_LITE_DAILY_SPEND)} reached (${fmt(u.day)} used)`, "error"); return false; } if (roundMoney(u.month + cap) > UPI_LITE_MONTHLY_SPEND) { showT("UPI Lite monthly cap ₹1L exceeded", "error"); return false; } }
      }
      const recs = []; const doneIds = []; const paidById = {};
      // General IOUs pay down before event IOUs so a partial amount clears the
      // person's direct debts first (matches the wallet's stated allocation).
      const ordered = items.filter(i => i.s.direction === dir).sort((a, b) => (a.s.eventId ? 1 : 0) - (b.s.eventId ? 1 : 0));
      for (const x of ordered) {
        if (cap <= 0.005) break;
        const pay = roundMoney(Math.min(x.rem, cap));
        recs.push(mkRec(x, pay));
        paidById[x.s.id] = pay;
        if (pay >= x.rem - 0.005) doneIds.push(x.s.id);
        cap = roundMoney(cap - pay);
      }
      const paid = roundMoney(recs.reduce((t, r) => t + r.amount, 0));
      { const cash = settlementsCash(recs); if (!cashMatchesExpectation(opts.expectCash, cash)) return refuseStaleSettle(opts.expectCash, cash); }
      sStl(p => [...p, ...recs]);
      sbUpsert("settlements", recs.map(r => toSB(r, COLS.settlements)));
      if (doneIds.length) { sSp(p => p.map(x => doneIds.includes(x.id) ? { ...x, settled: true } : x)); doneIds.forEach(id => sbUpsert("splits", [{ id, settled: true }], `splits:${id}`)); }
      // Full and final: everything still outstanding in scope — the unpaid tail
      // of this direction AND any opposite-direction IOUs the net cancelled on
      // paper but never actually moved — is written off in one go.
      if (opts.forgiveRemainder) {
        const offIds = items.filter(x => roundMoney(x.rem - (paidById[x.s.id] || 0)) > 0.005).map(x => x.s.id);
        if (offIds.length) {
          sSp(p => p.map(x => offIds.includes(x.id) ? { ...x, settled: true, skipped: true } : x));
          offIds.forEach(id => sbUpsert("splits", [{ id, settled: true, skipped: true }], `splits:${id}`));
        }
        showT(`Paid ${fmt(paid)} to ${name} · ${fmt(roundMoney(Math.abs(net) - paid))} written off`, online ? "success" : "info");
        return true;
      }
      showT(`Settled ${fmt(paid)} with ${name} · ${fmt(roundMoney(Math.abs(net) - paid))} left`, online ? "success" : "info");
      return true;
    }
    // Full net settle: owe/owed cancel, only the net moves. An entered amount
    // ABOVE the net is an overpay (owed ₹11.66, they send ₹12): the surplus is
    // carried as `excess` on one settlement record of the net's direction, so
    // the wallet gains the real cash while every split still reconciles on the
    // net portion. The excess offsets the write-off ledger.
    const youPay = net < -0.005;
    const absNet = Math.abs(net);
    const excess = hasPayAmt && absNet > 0.005 ? roundMoney(Math.max(0, payNum - absNet)) : 0;
    const gross = roundMoney(absNet + excess);
    const hasIncoming = settleWritesIncoming({ net, hasOwedItems: items.some(x => x.s.direction === "owed") });
    if (hasIncoming && isUpiLite(wid, wallets)) { showT("UPI Lite cannot receive money — pick another wallet", "error"); return false; }
    if (youPay) {
      const b = roundMoney(wBal[wid] || 0);
      if (b < gross) { showT(`Not enough — need ${fmt(gross)}, ${wallets.find(w => w.id === wid)?.name || "wallet"} has ${fmt(b)}`, "error"); return false; }
      if (isUpiLite(wid, wallets)) { const u = upiLiteUsage(today, wid); if (roundMoney(u.day + gross) > UPI_LITE_DAILY_SPEND) { showT(`UPI Lite daily limit ${fmt(UPI_LITE_DAILY_SPEND)} reached (${fmt(u.day)} used)`, "error"); return false; } if (roundMoney(u.month + gross) > UPI_LITE_MONTHLY_SPEND) { showT("UPI Lite monthly cap ₹1L exceeded", "error"); return false; } }
    }
    const recs = items.map(x => mkRec(x, x.rem));
    if (excess > 0.005) { const dir = net > 0 ? "owed" : "owe"; const host = recs.find(r => r.direction === dir); if (host) { host.amount = roundMoney(host.amount + excess); host.excess = excess; } }
    { const cash = settlementsCash(recs); if (!cashMatchesExpectation(opts.expectCash, cash)) return refuseStaleSettle(opts.expectCash, cash); }
    const ids = items.map(x => x.s.id);
    sStl(p => [...p, ...recs]);
    sbUpsert("settlements", recs.map(r => toSB(r, COLS.settlements)));
    sSp(p => p.map(x => ids.includes(x.id) ? { ...x, settled: true } : x));
    ids.forEach(id => sbUpsert("splits", [{ id, settled: true }], `splits:${id}`));
    const extraNote = excess > 0.005 ? ` · ${fmt(excess)} extra offsets write-offs` : "";
    showT(absNet < 0.005 ? `Settled up with ${name} ✓` : youPay ? `Paid net ${fmt(-net)} to ${name} ✓${extraNote}` : `Received net ${fmt(net)} from ${name} ✓${extraNote}`, online ? "success" : "info");
    return true;
  };
  // Event-scoped sibling of settleNet: settles a participant's EXPENSE-derived
  // IOUs inside ONE event (the "Settle Up" suggestion in the group ledger). It
  // deliberately ignores manually-added split IOUs — those have their own per-IOU
  // Settle button — and only touches the auto-IOUs created by addExp (groupId
  // matches an event expense), so the suggestion's amount, the settlement, and the
  // event BALANCES card all line up. Records keep their eventId + groupId so the
  // card's `iouNetOf` picks them up. An optional payAmt settles part of the net.
  // opts.forgiveRemainder mirrors settleNet's — write off the unpaid tail of a
  // partial event settle instead of stranding it.
  const settleEventNet = (eventId, name, wid, payAmt, opts = {}) => {
    const remOf = s => roundMoney(s.amount - stl.filter(x => x.splitId === s.id).reduce((t, x) => t + settlementNetAmount(x), 0));
    // eventExpenseKeys, not a set of expense ids: the Bill-split sheet stamps a
    // fresh uid on the expense AND its IOUs, so an id-only scope silently
    // dropped every bill-split IOU and this handler refused a row the wallet
    // was showing as pending.
    const keys = eventExpenseKeys(ex, eventId);
    const items = eventExpenseIous(sp, keys, eventId, name).filter(s => !s.settled && !s.skipped).map(s => ({ s, rem: remOf(s) })).filter(x => x.rem > 0.005);
    if (!items.length) { showT(`No pending IOUs with ${name} in this event`, "info"); return false; }
    const net = roundMoney(items.reduce((t, x) => t + (x.s.direction === "owed" ? x.rem : -x.rem), 0));
    const hasPayAmt = payAmt != null && payAmt !== "";
    const payNum = hasPayAmt ? parseAmount(payAmt) : null;
    // FULL WRITE-OFF: an amount of exactly zero with the write-off toggle on.
    // Nothing changes hands, so NO settlement row is written — a settlement is
    // the record of cash moving through a wallet, and inventing one for money
    // that never moved is what puts a credit in a bank the bank never saw.
    // Every in-scope IOU is closed straight into the write-off ledger, and each
    // stays individually reversible through its Restore button.
    if (isFullWriteOff(opts, hasPayAmt, payNum)) {
      if (!cashMatchesExpectation(opts.expectCash, 0)) return refuseStaleSettle(opts.expectCash, 0);
      const offIds = items.map(x => x.s.id);
      sSp(p => p.map(x => offIds.includes(x.id) ? { ...x, settled: true, skipped: true } : x));
      offIds.forEach(id => sbUpsert("splits", [{ id, settled: true, skipped: true }], `splits:${id}`));
      showT(`${fmt(Math.abs(net))} written off with ${name} — nothing changed hands`, online ? "success" : "info");
      return true;
    }
    if (hasPayAmt && (!Number.isFinite(payNum) || payNum <= 0)) { showT("Enter a valid amount", "error"); return false; }
    const today = localDateKey();
    const mkRec = (x, amt) => ({ id: uid(), type: "settlement", splitName: x.s.name, splitId: x.s.id, amount: amt, direction: x.s.direction, walletId: wid, date: today, createdAt: new Date().toISOString(), eventId, ...(x.s.categoryId && { categoryId: x.s.categoryId }), ...(x.s.note && { note: x.s.note }), ...(x.s.groupId && { groupId: x.s.groupId }) });
    // Partial: pay down the net direction only, up to the capped amount. The
    // remainder (and any opposite-direction IOUs) stay pending for a later settle.
    if (hasPayAmt && roundMoney(payNum) < Math.abs(net) - 0.005) {
      const dir = net > 0 ? "owed" : "owe";
      if (settleWritesIncoming({ net, hasOwedItems: true, partial: true }) && isUpiLite(wid, wallets)) { showT("UPI Lite cannot receive money — pick another wallet", "error"); return false; }
      let cap = roundMoney(Math.min(payNum, Math.abs(net)));
      if (dir === "owe") {
        const b = roundMoney(wBal[wid] || 0);
        if (b < cap) { showT(`Not enough — need ${fmt(cap)}, ${wallets.find(w => w.id === wid)?.name || "wallet"} has ${fmt(b)}`, "error"); return false; }
        if (isUpiLite(wid, wallets)) { const u = upiLiteUsage(today, wid); if (roundMoney(u.day + cap) > UPI_LITE_DAILY_SPEND) { showT(`UPI Lite daily limit ${fmt(UPI_LITE_DAILY_SPEND)} reached (${fmt(u.day)} used)`, "error"); return false; } if (roundMoney(u.month + cap) > UPI_LITE_MONTHLY_SPEND) { showT("UPI Lite monthly cap ₹1L exceeded", "error"); return false; } }
      }
      const recs = []; const doneIds = []; const paidById = {};
      for (const x of items.filter(i => i.s.direction === dir)) {
        if (cap <= 0.005) break;
        const pay = roundMoney(Math.min(x.rem, cap));
        recs.push(mkRec(x, pay));
        paidById[x.s.id] = pay;
        if (pay >= x.rem - 0.005) doneIds.push(x.s.id);
        cap = roundMoney(cap - pay);
      }
      const paid = roundMoney(recs.reduce((t, r) => t + r.amount, 0));
      { const cash = settlementsCash(recs); if (!cashMatchesExpectation(opts.expectCash, cash)) return refuseStaleSettle(opts.expectCash, cash); }
      sStl(p => [...p, ...recs]);
      sbUpsert("settlements", recs.map(r => toSB(r, COLS.settlements)));
      if (doneIds.length) { sSp(p => p.map(x => doneIds.includes(x.id) ? { ...x, settled: true } : x)); doneIds.forEach(id => sbUpsert("splits", [{ id, settled: true }], `splits:${id}`)); }
      if (opts.forgiveRemainder) {
        const offIds = items.filter(x => roundMoney(x.rem - (paidById[x.s.id] || 0)) > 0.005).map(x => x.s.id);
        if (offIds.length) {
          sSp(p => p.map(x => offIds.includes(x.id) ? { ...x, settled: true, skipped: true } : x));
          offIds.forEach(id => sbUpsert("splits", [{ id, settled: true, skipped: true }], `splits:${id}`));
        }
        showT(`Paid ${fmt(paid)} to ${name} · ${fmt(roundMoney(Math.abs(net) - paid))} written off`, online ? "success" : "info");
        return true;
      }
      showT(`Settled ${fmt(paid)} with ${name} · ${fmt(roundMoney(Math.abs(net) - paid))} left`, online ? "success" : "info");
      return true;
    }
    // Full net settle: clear every expense IOU (owe/owed cancel) in one move.
    const youPay = net < -0.005;
    const hasIncoming = settleWritesIncoming({ net, hasOwedItems: items.some(x => x.s.direction === "owed") });
    if (hasIncoming && isUpiLite(wid, wallets)) { showT("UPI Lite cannot receive money — pick another wallet", "error"); return false; }
    if (youPay) {
      const b = roundMoney(wBal[wid] || 0);
      if (b < -net) { showT(`Not enough — net is ${fmt(-net)}, ${wallets.find(w => w.id === wid)?.name || "wallet"} has ${fmt(b)}`, "error"); return false; }
      if (isUpiLite(wid, wallets)) { const u = upiLiteUsage(today, wid); if (roundMoney(u.day + (-net)) > UPI_LITE_DAILY_SPEND) { showT(`UPI Lite daily limit ${fmt(UPI_LITE_DAILY_SPEND)} reached (${fmt(u.day)} used)`, "error"); return false; } if (roundMoney(u.month + (-net)) > UPI_LITE_MONTHLY_SPEND) { showT("UPI Lite monthly cap ₹1L exceeded", "error"); return false; } }
    }
    const recs = items.map(x => mkRec(x, x.rem));
    { const cash = settlementsCash(recs); if (!cashMatchesExpectation(opts.expectCash, cash)) return refuseStaleSettle(opts.expectCash, cash); }
    const ids = items.map(x => x.s.id);
    sStl(p => [...p, ...recs]);
    sbUpsert("settlements", recs.map(r => toSB(r, COLS.settlements)));
    sSp(p => p.map(x => ids.includes(x.id) ? { ...x, settled: true } : x));
    ids.forEach(id => sbUpsert("splits", [{ id, settled: true }], `splits:${id}`));
    showT(Math.abs(net) < 0.005 ? `Settled up with ${name} ✓` : youPay ? `Paid net ${fmt(-net)} to ${name} ✓` : `Received net ${fmt(net)} from ${name} ✓`, online ? "success" : "info");
    return true;
  };
  const undoBuffersRef = useRef(new Map()); // toastId -> buffer

  const undoDelete = (toastId) => {
    const buf = undoBuffersRef.current.get(toastId);
    if (!buf) return;
    if (buf.type === "expense") {
      sEx(p => [buf.exp, ...p]);
      sbUpsert("expenses", [{ ...toSB(buf.exp, COLS.expenses), deleted_at: null }]);
      // `deleted_at: null` is not optional here. sbDelete("splits", …) is a SOFT
      // delete, and sbGet filters splits on deleted_at IS NULL — so re-upserting
      // the row without clearing the flag restored it on screen and left it
      // deleted on the server. The 60s background pull then dropped the IOUs
      // again, a minute after Undo appeared to have brought them back. The event
      // and split undo branches below always cleared it; this one did not.
      if (buf.splits?.length) { sSp(p => [...p, ...buf.splits]); sbUpsert("splits", buf.splits.map(s => ({ ...toSB(s, COLS.splits), deleted_at: null }))); }
      if (buf.settlements?.length) { sStl(p => [...p, ...buf.settlements]); sbUpsert("settlements", buf.settlements.map(s => toSB(s, COLS.settlements))); }
    } else if (buf.type === "income") { sInc(p => [buf.exp, ...p]); sbUpsert("incomes", [{ ...toSB(buf.exp, COLS.incomes), deleted_at: null }]); }
    else if (buf.type === "transfer") { sTr(p => [buf.exp, ...p]); sbUpsert("transfers", [{ ...toSB(buf.exp, COLS.transfers), deleted_at: null }]); }
    // Restore the split's flags to what they were BEFORE the delete, not a blanket
    // settled:true — undoing the deletion of a PARTIAL payment (₹60 of ₹300) used
    // to close the IOU outright, hiding ₹240 that was never paid.
    else if (buf.type === "settlement") { sStl(p => [...p, buf.exp]); sbUpsert("settlements", [toSB(buf.exp, COLS.settlements)]); if (buf.exp.splitId && buf.splitFlags) { const f = buf.splitFlags; sSp(p => p.map(x => x.id === buf.exp.splitId ? { ...x, settled: f.settled, skipped: f.skipped } : x)); sbUpsert("splits", [{ id: buf.exp.splitId, settled: f.settled, skipped: f.skipped }], `splits:${buf.exp.splitId}`); } }
    else if (buf.type === "recurring") { sRec(p => [buf.exp, ...p]); sbUpsert("recurring", [{ ...toSB(buf.exp, COLS.recurring), deleted_at: null }]); }
    else if (buf.type === "event") { sEvs(p => [buf.exp, ...p]); sbUpsert("events", [{ ...toSB(buf.exp, COLS.events), deleted_at: null }]); if (buf.splits?.length) { sSp(p => [...p, ...buf.splits]); sbUpsert("splits", buf.splits.map(s => ({ ...toSB(s, COLS.splits), deleted_at: null }))); } if (buf.settlements?.length) { sStl(p => [...p, ...buf.settlements]); sbUpsert("settlements", buf.settlements.map(s => toSB(s, COLS.settlements))); } }
    else if (buf.type === "split") { sSp(p => [...p, buf.exp]); sbUpsert("splits", [{ ...toSB(buf.exp, COLS.splits), deleted_at: null }]); if (buf.settlements?.length) { sStl(p => [...p, ...buf.settlements]); sbUpsert("settlements", buf.settlements.map(s => toSB(s, COLS.settlements))); } }
    else if (buf.type === "skip") { sSp(p => p.map(x => x.id === buf.id ? { ...x, settled: false, skipped: false } : x)); sbUpsert("splits", [{ id: buf.id, settled: false, skipped: false }], `splits:${buf.id}`); }
    // Undo of an ADD (one-tap quick log) — take the expense back out.
    else if (buf.type === "unadd") { sEx(p => p.filter(e => e.id !== buf.id)); sbDelete("expenses", buf.id); }
    // Undo and the recycle bin are two ways to reverse the SAME delete, so
    // undoing has to take the row back out of the bin. Leaving it there lets
    // you "restore" a row that is already live and fork a duplicate.
    const TRASH_TBL = { expense: "expenses", income: "incomes", transfer: "transfers", recurring: "recurring", event: "events", split: "splits" };
    if (TRASH_TBL[buf.type] && buf.exp?.id) removeTrash(localStorage, TRASH_TBL[buf.type], buf.exp.id);
    (buf.splits || []).forEach(x => removeTrash(localStorage, "splits", x.id));
    undoBuffersRef.current.delete(toastId);
    dismissToast(toastId);
    showT(buf.type === "unadd" ? "Removed" : "Restored", "success");
  };

  const showUndoToast = (msg, buffer) => {
    hapticMedium(); // a delete is significant — give it weight beyond the info toast
    const id = Date.now() + Math.random();
    undoBuffersRef.current.set(id, buffer);
    sToasts(prev => [...prev, { id, msg, type: "info", undo: true }]);
    setTimeout(() => {
      sToasts(prev => prev.filter(t => t.id !== id));
      undoBuffersRef.current.delete(id);
    }, 5000);
  };

  // ── EDIT A LOGGED TRANSACTION ────────────────────────────────────────────
  // History could only DELETE. Fixing a wrong amount or category meant deleting
  // and re-adding, which throws away the row's created_at (so it jumps to the
  // top of history and out of its place in the balance trail) and, for an
  // expense, teaches the category model a deletion it never learned from.
  //
  // An edit has to clear the same gates the add path does — it can overdraw a
  // wallet, blow a UPI Lite cap, or move money into a wallet that cannot
  // receive it, exactly as an add can. The balance check runs through
  // `overdrawnBy`, which removes the row's OLD effect before applying the new
  // one; checking the new amount against the live balance would double-count
  // the row's own spend and refuse edits that are actually affordable.
  const editTx = (id, type, patch) => {
    const list = type === "expense" ? ex : type === "income" ? inc : type === "transfer" ? tr : null;
    if (!list) { showT("This kind of entry can't be edited", "error"); return false; }
    const before = list.find(r => r.id === id);
    if (!before) { showT("Entry not found", "error"); return false; }

    const amt = roundMoney(parseAmount(patch.amount));
    if (!Number.isFinite(amt) || amt <= 0) { showT("Enter a valid amount", "error"); return false; }
    if (amt > 10000000) { showT("Amount too large (max ₹1 crore)", "error"); return false; }
    const note = typeof patch.note === "string" ? patch.note.slice(0, 500) : before.note;
    const date = patch.date || before.date;

    const after = { ...before, ...patch, amount: amt, note, date };
    if (type === "transfer") {
      if (!after.fromWallet || !after.toWallet) { showT("Pick a source and a destination wallet", "error"); return false; }
      if (after.fromWallet === after.toWallet) { showT("Source and destination must be different wallets", "error"); return false; }
      if (isUpiLite(after.toWallet, wallets) && exceedsUpiLiteBalance(roundMoney((wBal[after.toWallet] || 0) - (walletDeltas(before)[after.toWallet] || 0)), amt)) { showT(`UPI Lite max balance is ${fmt(UPI_LITE_MAX_BALANCE)} (RBI rule)`, "error"); return false; }
    }
    if (type === "income" && isUpiLite(after.walletId, wallets)) { showT("UPI Lite is for spending only", "error"); return false; }

    const short = overdrawnBy(wBal, before, after, wallets);
    if (short) { showT(`Not enough in ${short.name} — short by ${fmt(short.shortBy)}`, "error"); return false; }

    // UPI Lite spend caps, counted with this row's own old spend removed so
    // re-saving an unchanged row can never trip its own limit.
    if (type === "expense" && isUpiLite(after.walletId, wallets)) {
      const u = upiLiteUsage(date, after.walletId);
      const mine = (before.walletId === after.walletId && before.date === date) ? (Number(before.amount) || 0) : 0;
      if (roundMoney(u.day - mine + amt) > UPI_LITE_DAILY_SPEND) { showT(`UPI Lite daily limit ${fmt(UPI_LITE_DAILY_SPEND)} reached`, "error"); return false; }
      if (roundMoney(u.month - (String(before.date || "").slice(0, 7) === String(date).slice(0, 7) && before.walletId === after.walletId ? (Number(before.amount) || 0) : 0) + amt) > UPI_LITE_MONTHLY_SPEND) { showT("UPI Lite monthly cap ₹1L exceeded", "error"); return false; }
    }

    const setter = type === "expense" ? sEx : type === "income" ? sInc : sTr;
    const table = type === "expense" ? "expenses" : type === "income" ? "incomes" : "transfers";
    const cols = type === "expense" ? COLS.expenses : type === "income" ? COLS.incomes : COLS.transfers;
    setter(p => p.map(r => (r.id === id ? after : r)));
    sbUpsert(table, [toSB(after, cols)]);
    // A corrected category is the strongest teaching signal there is — the user
    // is telling the model, after the fact, what this merchant actually was.
    if (type === "expense" && after.categoryId) learnCategory({ note: after.note, categoryId: after.categoryId, walletId: after.walletId, amount: after.amount, ...(before.categoryId && before.categoryId !== after.categoryId ? { wrongCategoryId: before.categoryId } : {}) });
    showT(online ? "Entry updated" : "Update saved offline", "success");
    return true;
  };

  const delItem = useCallback((id, type) => {
    if (type === "expense") {
      const exp = ex.find(e => e.id === id);
      if (!exp) return;
      const splits = exp.groupId ? sp.filter(s => s.groupId === exp.groupId) : [];
      const settlements = exp.groupId ? stl.filter(s => s.groupId === exp.groupId) : [];
      sEx(p => p.filter(e => e.id !== id));
      sbDelete("expenses", id);
      putTrash(localStorage, "expenses", exp);
      if (splits.length) putTrash(localStorage, "splits", splits);
      if (exp.groupId) {
        sSp(p => p.filter(s => s.groupId !== exp.groupId));
        sStl(p => p.filter(s => s.groupId !== exp.groupId));
        splits.forEach(s => sbDelete("splits", s.id));
        settlements.forEach(s => sbDeleteRow("settlements", s.id));
      }
      showUndoToast("Expense deleted", { type: "expense", exp, splits, settlements });
    } else if (type === "income") {
      const exp = inc.find(i => i.id === id); if (!exp) return;
      sInc(p => p.filter(i => i.id !== id)); sbDelete("incomes", id); putTrash(localStorage, "incomes", exp);
      showUndoToast("Income deleted", { type: "income", exp });
    } else if (type === "transfer") {
      const exp = tr.find(t => t.id === id); if (!exp) return;
      sTr(p => p.filter(t => t.id !== id)); sbDelete("transfers", id); putTrash(localStorage, "transfers", exp);
      showUndoToast("Transfer deleted", { type: "transfer", exp });
    } else if (type === "settlement") {
      const stlRec = stl.find(s => s.id === id); if (!stlRec) return;
      // Snapshot the linked split's flags so Undo can put them back exactly.
      const linked = stlRec.splitId ? sp.find(x => x.id === stlRec.splitId) : null;
      const splitFlags = linked ? { settled: !!linked.settled, skipped: !!linked.skipped } : null;
      sStl(p => p.filter(s => s.id !== id)); sbDeleteRow("settlements", id);
      // Reopen the IOU on BOTH flags. Clearing `settled` alone left a
      // "full and final" IOU (settled + skipped, closed with a write-off for the
      // unpaid tail) sitting at { settled: false, skipped: true } — a
      // combination nothing else in the app ever writes. It read as a write-off
      // of the WHOLE amount, since the payment that justified the partial had
      // just been deleted, and the row vanished from the wallet's active list
      // with only Restore to get it back. Payment and write-off were one
      // action, so removing the payment removes the write-off with it. Undo is
      // unaffected — it restores the exact prior flags from `splitFlags`.
      if (stlRec.splitId) { sSp(p => p.map(x => x.id === stlRec.splitId ? { ...x, settled: false, skipped: false } : x)); sbUpsert("splits", [{ id: stlRec.splitId, settled: false, skipped: false }], `splits:${stlRec.splitId}`); }
      showUndoToast("Settlement deleted", { type: "settlement", exp: stlRec, splitFlags });
    } else if (type === "split") {
      const s = sp.find(x => x.id === id); if (!s) return;
      // Its settlements go WITH it. A settlement is the record of cash that
      // moved in or out of a wallet; leaving them behind when the IOU is gone
      // leaves that cash in the wallet with nothing left to explain it, and no
      // screen can trace it back — the wallet just silently disagrees with the
      // bank. Undo restores both.
      const settlements = stl.filter(x => x.splitId === id);
      sSp(p => p.filter(x => x.id !== id)); sbDelete("splits", id); putTrash(localStorage, "splits", s);
      if (settlements.length) { sStl(p => p.filter(x => x.splitId !== id)); settlements.forEach(x => sbDeleteRow("settlements", x.id)); }
      showUndoToast(settlements.length ? `IOU deleted · ${settlements.length} payment${settlements.length === 1 ? "" : "s"} reversed` : "IOU deleted", { type: "split", exp: s, settlements });
    }
  }, [ex, sp, stl, inc, tr]);
  // Skip = write-off without payment; undo-able. Unskip restores a skipped IOU to pending.
  // Both single-sourced so Events + IOUWallet stay consistent (and reversible).
  const skipSplit = useCallback(id => { const s = sp.find(x => x.id === id); if (!s) return; sSp(p => p.map(x => x.id === id ? { ...x, settled: true, skipped: true } : x)); sbUpsert("splits", [{ id, settled: true, skipped: true }], `splits:${id}`); showUndoToast("IOU skipped — written off", { type: "skip", id }); }, [sp]);
  // Edit a logged IOU from the IOU wallet. An IOU a shared expense created keeps
  // its amount and direction (they derive from the expense and its other
  // splits — change them by editing the expense in Events); the amount can
  // never drop below what has already been paid; a direction can't flip once
  // a payment is recorded, since that payment went the other way.
  const editSplit = useCallback((id, patch = {}) => {
    const s = sp.find(x => x.id === id); if (!s) return false;
    const paid = roundMoney(stl.filter(x => x.splitId === id).reduce((t, x) => t + settlementNetAmount(x), 0));
    const fromExpense = !!s.groupId && ex.some(e => !e.deleted_at && (e.id === s.groupId || e.groupId === s.groupId));
    const amount = patch.amount != null ? roundMoney(Number(patch.amount)) : s.amount;
    if (!(amount > 0)) { showT("Enter an amount above zero", "error"); return false; }
    if (fromExpense && Math.abs(amount - s.amount) > 0.005) { showT("This IOU came from a shared expense — change its amount by editing that expense in Events", "error"); return false; }
    if (amount < paid - 0.005) { showT(`${fmt(paid)} is already paid on this IOU — the amount can't go below that`, "error"); return false; }
    const direction = patch.direction && patch.direction !== s.direction && !fromExpense && paid <= 0.005 ? patch.direction : s.direction;
    const next = { ...s, amount, direction, note: String(patch.note ?? s.note ?? "").slice(0, 500), date: patch.date || s.date || null, settled: paid > 0.005 && paid >= amount - 0.005 };
    sSp(p => p.map(x => x.id === id ? next : x));
    sbUpsert("splits", [toSB(next, COLS.splits)], `splits:${id}`);
    showT(next.settled ? "IOU updated — fully paid now" : "IOU updated", "success");
    return true;
  }, [sp, stl, ex]);
  const unskipSplit = useCallback(id => { const s = sp.find(x => x.id === id); if (!s) return; sSp(p => p.map(x => x.id === id ? { ...x, settled: false, skipped: false } : x)); sbUpsert("splits", [{ id, settled: false, skipped: false }], `splits:${id}`); showT("IOU restored to pending", "success"); }, [sp]);
  const addRec = r => { sRec(p => [...p, r]); sbUpsert("recurring", [toSB(r, COLS.recurring)]); showT(r.name + " added as recurring", "success"); };
  const addCust = () => { if (!nn.trim()) return; const id = nn.trim().toLowerCase().replace(/\s+/g, "_") + "_" + uid(), item = { id, name: nn.trim(), emoji: ne2, color: nc }; if (mt === "expense") sCats(p => [...p, item]); else sIsrc(p => [...p, item]); sNN(""); sNE2("📁"); sNC("#E07A5F") };
  const handleCal = (wId, desired, note = "") => {
    if (isUpiLite(wId, wallets) && desired > UPI_LITE_MAX_BALANCE) {
      showT(`UPI Lite max balance is ${fmt(UPI_LITE_MAX_BALANCE)} (RBI rule)`, "error");
      return;
    }
    if (desired < 0) {
      showT("Balance cannot be negative", "error");
      return;
    }
    const cur = roundMoney(wBal[wId] || 0);
    const gap = roundMoney(desired - cur);
    const wName = wallets.find(w => w.id === wId)?.name || wId;
    const start = wsb[wId] || 0, newStart = start + (desired - cur);
    // gap === 0 is a verification (balance already matches): skip the no-op
    // balance write, but STILL record it in the cal-log below so walletVerify
    // clears "Drift" and stamps "Verified" — the cal-log IS the verification
    // record. gap !== 0 is a real reconcile, so persist the new start balance.
    if (gap !== 0) {
      sWsb(p => ({ ...p, [wId]: newStart }));
      sbUpsert("wallet_balances", [{ wallet_id: wId, balance: newStart }], `wallet_balances:${wId}`);
    }
    try {
      const prev = JSON.parse(localStorage.getItem("nomad-cal-log") || "[]");
      const entry = { wId, wName, date: localDateKey(), before: cur, after: roundMoney(desired), gap, note: note.trim(), ts: Date.now() };
      const updated = [entry, ...prev].slice(0, 50);
      localStorage.setItem("nomad-cal-log", JSON.stringify(updated));
      sCalLog(updated);
    } catch { }
    showT(gap === 0 ? `✓ ${wName} verified — balance in sync` : `${gap > 0 ? "Added" : "Removed"} ${fmt(Math.abs(gap))} — reconciliation logged`, "success");
  };
  // Export period — the CSV is all-time by design (it is the "give it to an AI"
  // dump), but a spreadsheet or a statement is almost always about ONE period.
  const expPeriod = (kind) => {
    const t = new Date(), y = t.getFullYear(), m = t.getMonth();
    if (kind === "month") return { from: localDateKey(new Date(y, m, 1)), to: localDateKey(new Date(y, m + 1, 0)), label: `${["January","February","March","April","May","June","July","August","September","October","November","December"][m]} ${y}` };
    if (kind === "last") return { from: localDateKey(new Date(y, m - 1, 1)), to: localDateKey(new Date(y, m, 0)), label: `${["January","February","March","April","May","June","July","August","September","October","November","December"][(m + 11) % 12]} ${m === 0 ? y - 1 : y}` };
    if (kind === "year") return { from: localDateKey(new Date(y, 0, 1)), to: localDateKey(new Date(y, 11, 31)), label: String(y) };
    return { from: null, to: null, label: "All time" };
  };
  const exportArgs = (kind) => { const p = expPeriod(kind); return { expenses: ex, incomes: inc, transfers: tr, settlements: stl, splits: sp, wallets, categories: cats, sources: isrc, events: evs, balances: wBal, from: p.from, to: p.to, today: localDateKey(), periodLabel: p.label }; };
  const saveBlob = (data, type, filename) => { const a = document.createElement("a"); const url = URL.createObjectURL(new Blob([data], { type })); a.href = url; a.download = filename; a.click(); setTimeout(() => URL.revokeObjectURL(url), 4000); };
  const expSheet = (kind) => { const p = expPeriod(kind); saveBlob(buildWorkbook(exportArgs(kind)), "application/vnd.ms-excel", `nomad_${p.label.toLowerCase().replace(/\s+/g, "_")}.xls`); showT("Spreadsheet downloaded", "success"); };
  // Opened rather than downloaded: the browser's own print dialog is what turns
  // it into a PDF, and there is no way to invoke that on a file the user has to
  // find and open first. A blocked popup is reported instead of failing silently.
  const expStatement = (kind) => {
    const html = buildStatementHtml(exportArgs(kind));
    const win = window.open("", "_blank");
    if (!win) { showT("Allow pop-ups to open the statement", "error"); return; }
    win.document.write(html); win.document.close();
    win.addEventListener("load", () => { try { win.focus(); win.print(); } catch { /* user can print manually */ } });
  };
  const expCSV = () => { saveBlob(buildFlatCsv({ expenses: ex, incomes: inc, transfers: tr, settlements: stl, wallets, categories: cats, sources: isrc }), "text/csv;charset=utf-8", `nomad_${localDateKey()}.csv`); showT("CSV downloaded", "success"); };
  // recCats, budgetCfg, edgeResolved and the reconcile log used to be left out,
  // so restoring on a new phone lost custom bill categories (bills showed raw
  // ids), budget periods / the overall cap / rollover, and re-opened every
  // group debt you had marked settled between other people.
  const expBackup = () => { const data = JSON.stringify({ expenses: ex, incomes: inc, transfers: tr, settlements: stl, categories: cats, incomeSources: isrc, splits: sp, events: evs, recurring: rec, recCats, darkMode: dm, walletStartBal: wsb, wallets, autoRules, budgets, budgetCfg, goals, edgeResolved, calLog, _v: "nomad-v10", _date: new Date().toISOString() }, null, 2); saveBlob(data, "application/json", `nomad_backup_${localDateKey()}.json`); showT("Backup downloaded", "success") };
  // True when a row's receipt_url holds at least one locally-stored data: URL —
  // either the whole value, or one element of a JSON-array of URLs. Single source
  // of truth for the Local Receipts count, the migrate filter, and the discard
  // filter (they used to each inline their own copy and drift apart).
  const rowHasLocalReceipt = (row) => {
    const u = row?.receipt_url;
    if (typeof u !== "string") return false;
    if (u.startsWith("data:")) return true;
    try { const arr = JSON.parse(u); return Array.isArray(arr) && arr.some(x => typeof x === "string" && x.startsWith("data:")); }
    catch { return false; }
  };
  // Convert a `data:` URL back to a File so it can be re-uploaded via uploadReceipt.
  const dataUrlToFile = (dataUrl) => {
    const [meta, b64] = String(dataUrl).split(",");
    const mime = (meta.match(/data:([^;]+)/)?.[1]) || "application/octet-stream";
    const bin = atob(b64);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    const name = mime === "application/pdf" ? "receipt.pdf" : "receipt.jpg";
    return new File([arr], name, { type: mime });
  };
  // Re-upload locally-stored receipts (data: URLs) to Cloudinary. Receipts attached
  // while offline or during a Cloudinary outage stay as data: URLs forever because
  // the sync queue replays the expense row as-is — it doesn't retry the upload.
  // Manual trigger from Settings → Local Receipts card.
  const migrateLocalReceipts = async () => {
    if (!_creds.cloudName) { showT("Configure Cloudinary first", "error"); return; }
    if (lrMigrating) return;
    sLrMigrating(true);
    let migrated = 0, failed = 0;
    let firstError = ""; // Cloudinary error message to surface in toast
    const processRow = async (row, table, setState, cols) => {
      let urls;
      try { urls = JSON.parse(row.receipt_url); if (!Array.isArray(urls)) urls = [row.receipt_url]; }
      catch { urls = [row.receipt_url]; }
      const newUrls = await Promise.all(urls.map(async (u) => {
        if (typeof u !== "string" || !u.startsWith("data:")) return u;
        let file;
        try { file = dataUrlToFile(u); }
        catch { if (!firstError) firstError = "Receipt image data is corrupt — can't re-upload. Use 'Discard local copy' to clear it."; console.warn("Migration: corrupt data URL on row", row.id); return u; }
        try {
          return await uploadReceipt(file, { throwOnFail: true });
        } catch (e) {
          if (!firstError) firstError = e?.message || "Upload failed";
          console.warn("Migration upload failed:", e?.message || e);
          return u;
        }
      }));
      const anyUpdated = newUrls.some((u, i) => u !== urls[i] && !u.startsWith("data:"));
      if (!anyUpdated) { failed++; return; }
      const final = newUrls.length === 1 ? newUrls[0] : JSON.stringify(newUrls);
      // Persist the FULL row (same write path as addE/addI) so the new Cloudinary
      // URL reliably reaches Supabase. The old code sent a partial {id,receipt_url}
      // upsert and ignored its result — when that write didn't stick, the next
      // load() (mergeRemote always prefers the remote row) overwrote the local
      // cloud URL back to the stored data: URL and the nag card came right back.
      // Verify the write succeeded before counting the receipt migrated.
      setState(prev => prev.map(x => x.id === row.id ? { ...x, receipt_url: final } : x));
      if (SB_ENABLED) {
        const wr = await sbUpsert(table, [toSB({ ...row, receipt_url: final }, cols)]);
        if (!wr.ok && !wr.queued) { if (!firstError) firstError = "Image uploaded but the database update failed — check connection and retry."; failed++; return; }
      }
      // Only count a row migrated when EVERY receipt on it is now a remote URL.
      // A multi-page row where one page still won't upload keeps its data: URL,
      // so it stays in the Local Receipts count — calling it "migrated" would
      // contradict the card. Count those as failed so the toast matches reality.
      const stillLocal = newUrls.some(u => typeof u === "string" && u.startsWith("data:"));
      if (stillLocal) { if (!firstError) firstError = "Some receipt pages couldn't upload — re-run or discard the rest."; failed++; }
      else migrated++;
    };
    const localEx = ex.filter(rowHasLocalReceipt);
    const localInc = inc.filter(rowHasLocalReceipt);
    if (localEx.length + localInc.length === 0) { sLrMigrating(false); showT("No local receipts to migrate", "info"); return; }
    for (const r of localEx) await processRow(r, "expenses", sEx, COLS.expenses);
    for (const r of localInc) await processRow(r, "incomes", sInc, COLS.incomes);
    sLrMigrating(false);
    const total = migrated + failed;
    if (migrated > 0 && failed === 0) showT(`Migrated ${migrated} receipt${migrated === 1 ? "" : "s"} to Cloudinary`, "success");
    else if (migrated > 0) showT(`Migrated ${migrated} of ${total} · ${failed} failed: ${firstError || "unknown error"}`, "info");
    else showT(`All ${failed} migration attempt${failed === 1 ? "" : "s"} failed: ${firstError || "unknown error"}`, "error");
  };
  // Escape hatch for receipts that won't re-upload (corrupt base64, or an
  // oversized PDF Cloudinary keeps rejecting) — without this the nag card was
  // stuck forever. Strips only the data: URLs from each row and KEEPS any
  // Cloudinary URL already present, so a receipt that's genuinely in the cloud
  // keeps its cloud copy and just sheds the redundant local blob. Pure-local
  // receipts (never uploaded) lose the image; the transaction itself is untouched.
  const discardLocalReceipts = () => {
    const localEx = ex.filter(rowHasLocalReceipt);
    const localInc = inc.filter(rowHasLocalReceipt);
    const n = localEx.length + localInc.length;
    if (n === 0) return;
    if (!window.confirm(`Remove ${n} locally-stored receipt image${n === 1 ? "" : "s"}?\n\nReceipts already uploaded to Cloudinary keep their cloud copy. Any image that was never uploaded will be lost — the transaction stays.`)) return;
    const strip = (row, table, setState, cols) => {
      let urls;
      try { urls = JSON.parse(row.receipt_url); if (!Array.isArray(urls)) urls = [row.receipt_url]; }
      catch { urls = [row.receipt_url]; }
      const kept = urls.filter(u => typeof u === "string" && !u.startsWith("data:"));
      const final = kept.length === 0 ? null : kept.length === 1 ? kept[0] : JSON.stringify(kept);
      setState(prev => prev.map(x => x.id === row.id ? { ...x, receipt_url: final } : x));
      if (SB_ENABLED) sbUpsert(table, [toSB({ ...row, receipt_url: final }, cols)]);
    };
    localEx.forEach(r => strip(r, "expenses", sEx, COLS.expenses));
    localInc.forEach(r => strip(r, "incomes", sInc, COLS.incomes));
    showT(`Cleared ${n} local receipt${n === 1 ? "" : "s"}`, "success");
  };
  const impCsv = (file) => { const r = new FileReader(); r.onerror = () => showT("Failed to read CSV file", "error"); r.onload = e => { const rows = parseBankCsv(e.target.result); if (rows.length === 0) { showT("No valid rows found — check CSV format", "error"); return; } const matched = rows.map(row => { const note = (row.note || "").toLowerCase(); const rule = autoRules.find(ru => note.includes(ru.keyword.toLowerCase())); return rule ? { ...row, categoryId: rule.categoryId } : row; }); const autoCount = matched.filter(row => row.categoryId).length; sCsvPreview(matched); showT(`Parsed ${rows.length} rows${autoCount ? ` · ${autoCount} auto-categorized` : ""} — review and confirm`, "info"); }; r.readAsText(file); };
  // Running per-wallet balance for batch imports — see the addE balanceDelta
  // comment. Backdated entries are validated against balanceOnDate(entry.date),
  // so only batch entries dated on/before that date count toward their delta;
  // today/future entries check live wBal, so every accepted batch entry counts.
  // Default wallet for every import path (CSV, ledger photo, statement
  // reconcile) — never UPI Lite, which cannot take a single income row.
  const importWalletId = defaultImportWalletId(wallets, w => isUpiLite(w, wallets));
  const makeBatchTracker = () => {
    const applied = [];
    return {
      deltaFor: (walletId, date, isBackdated) => roundMoney(applied.filter(x => x.walletId === walletId && (!isBackdated || x.date <= date)).reduce((s, x) => s + x.amt, 0)),
      record: (walletId, date, amt) => applied.push({ walletId, date, amt }),
    };
  };
  const confirmCsvImport = () => { if (!csvPreview?.length) return; let imported = 0; const batch = makeBatchTracker(), today = localDateKey(); const defWallet = importWalletId; const defCat = cats[0]?.id || "food"; const defSrc = isrc[0]?.id || "allowance"; let skipped = 0; csvPreview.forEach(row => { const amount = roundMoney(Number(row.amount) || 0); const isBackdated = row.date < today; const balanceDelta = batch.deltaFor(defWallet, row.date, isBackdated); const ok = row.type === "income" ? addI({ id: uid(), amount, sourceId: defSrc, walletId: defWallet, date: row.date, note: (row.note || "").slice(0, 500) }, { balanceDelta }) : addE({ id: uid(), amount, categoryId: row.categoryId || defCat, walletId: defWallet, date: row.date, note: (row.note || "").slice(0, 500) }, { balanceDelta }); if (ok !== false) { imported++; batch.record(defWallet, row.date, row.type === "income" ? amount : -amount); } else skipped++; }); sCsvPreview(null); showT(`Imported ${imported} transaction${imported === 1 ? "" : "s"}${skipped ? ` · ${skipped} skipped (see the messages above)` : ""} — recategorize as needed`, skipped && !imported ? "error" : "success"); };
  // --- Bank statement reconcile: parse CSV → deterministic match against the
  // wallet's ledger (expenses + incomes + transfers + settlements) → review UI
  // shows only the rows NOMAD has no record of. AI pass is optional and only
  // sees the leftovers. Imported refs (UTR/cheque) persist so re-uploading the
  // same statement is a no-op.
  const reconWalletId = reconWallet || importWalletId;
  // Shared reconcile core: statement rows (from CSV parse, PDF OCR, or a chat
  // attachment) → deterministic match → recon review state. Returns a summary
  // for callers that narrate the result themselves (chat) instead of toasting.
  const runRecon = (rows, { toast = true } = {}) => {
    if (!rows || rows.length === 0) { if (toast) showT("No valid rows found — check the file format", "error"); return null; }
    const wid = reconWalletId;
    if (!wid) { if (toast) showT("Add a wallet first", "error"); return null; }
    const ledger = buildLedger({ expenses: ex, incomes: inc, transfers: tr, settlements: stl, walletId: wid });
    const { matched, missing, alreadyImported } = reconcile(rows, ledger, { importedRefs: loadImportedRefs(wid) });
    if (!missing.length) { sRecon(null); if (toast) showT(`All caught up — ${matched.length} matched${alreadyImported.length ? `, ${alreadyImported.length} previously imported` : ""}, nothing missing`, "success"); return { walletId: wid, total: rows.length, matched: matched.length, missing: 0, already: alreadyImported.length, missingRows: [] }; }
    // Candidates for the optional AI pass: unconsumed ledger entries within
    // ±10 days of the missing rows — wide enough to catch date-drifted logs.
    const usedEntries = new Set(matched.map(m => m.entry));
    const t = d => new Date(d + "T12:00:00").getTime();
    const lo = Math.min(...missing.map(x => t(x.date))) - 10 * 86400000, hi = Math.max(...missing.map(x => t(x.date))) + 10 * 86400000;
    const candidates = ledger.filter(l => !usedEntries.has(l) && t(l.date) >= lo && t(l.date) <= hi).slice(0, 200).map(l => ({ id: l.id, date: l.date, amount: l.amount, type: `${l.kind} ${l.dir}`, note: l.note }));
    const review = missing.map(row => { const note = (row.note || "").toLowerCase(); const rule = autoRules.find(ru => note.includes(ru.keyword.toLowerCase())); return { ...row, selected: true, categoryId: rule ? rule.categoryId : null, cleanNote: null, ai: null }; });
    sRecon({ walletId: wid, rows: review, candidates, matchedCount: matched.length, alreadyCount: alreadyImported.length, closing: statementClosingBalance(rows) });
    if (toast) showT(`${matched.length} matched · ${missing.length} missing — review below`, "info");
    return { walletId: wid, total: rows.length, matched: matched.length, missing: missing.length, already: alreadyImported.length, missingRows: missing };
  };
  // Statement file → rows. Ordered so the paths that CANNOT fail on a flaky
  // network / down AI provider run first:
  // 1. CSV                → parseBankCsv on-device (no network).
  // 2. Text PDF, GPay/UPI → pdfjs text extraction + parseUpiStatement, both
  //                        fully on-device. This is the primary PDF path — a
  //                        GPay statement now parses with ZERO server calls.
  // 3. Text PDF, other    → extracted text to /api/ai-analyze `statement-parse`
  //                        (any text provider, not just Gemini).
  // 4. Scanned PDF/image  → Gemini vision OCR (`type: "statement"`), the only
  //                        path that can read pixels.
  const parseStatementText = async (text) => {
    // Cap client-side to what the server reads anyway (24 KB) — a 12-page
    // statement over a slow mobile link shouldn't upload more than that.
    const res = await fetch("/api/ai-analyze", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mode: "statement-parse", text: String(text).slice(0, 24000) }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Couldn't read the statement");
    return (data.rows || []).map(r => ({ date: r.date, amount: r.amount, type: r.type, note: r.note || "", ref: r.ref || "" }));
  };
  const statementVisionOcr = async (file, { isPdf }) => {
    let b64, mimeType;
    if (isPdf) {
      const dataUrl = await new Promise((resolve, reject) => { const r = new FileReader(); r.onerror = () => reject(new Error("Failed to read PDF file")); r.onload = () => resolve(r.result); r.readAsDataURL(file); });
      [, b64] = String(dataUrl).split(",");
      mimeType = "application/pdf";
    } else {
      // Screenshot / photo of a statement — compress to 1400px JPEG so a
      // full-page screenshot stays under the 2.8 MB backend limit.
      b64 = await new Promise((resolve, reject) => {
        const url = URL.createObjectURL(file);
        const img = new Image();
        img.onload = () => {
          const scale = Math.min(1, 1400 / Math.max(img.width, img.height));
          const c = document.createElement("canvas");
          c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
          c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
          URL.revokeObjectURL(url);
          resolve(c.toDataURL("image/jpeg", 0.75).split(",")[1]);
        };
        img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Couldn't read that image.")); };
        img.src = url;
      });
      mimeType = "image/jpeg";
    }
    if (!b64 || b64.length > 2_800_000) throw new Error(isPdf ? "PDF too large — export a shorter date range or use CSV." : "Image too large — try a smaller screenshot.");
    const res = await fetch("/api/food-vision", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type: "statement", imageBase64: b64, mimeType }) });
    const data = await res.json().catch(() => ({}));
    // Append the first provider error so a failure is diagnosable from the
    // chat bubble (e.g. "gemini HTTP 429: quota") instead of a dead generic.
    if (!res.ok) throw new Error((data.error || "Statement OCR failed") + (Array.isArray(data.details) && data.details[0] ? ` (${String(data.details[0]).slice(0, 120)})` : ""));
    return (data.rows || []).map(r => ({ date: r.date, amount: r.amount, type: r.type, note: r.note || "", ref: r.ref || "" }));
  };
  // Shared text→rows pipeline for any statement that yields plain text (PDF
  // extraction, HTML exports). Returns rows, or null when the text is unusable
  // so the caller can pick its own fallback (vision OCR for PDFs, error for HTML).
  const statementRowsFromText = async (text, kindLabel) => {
    if (!looksLikeText(text)) return null;
    // Deterministic GPay/UPI-layout parse: no network, no AI, can't be down.
    const localRows = parseUpiStatement(text);
    if (localRows.length >= 3) return localRows;
    // Not a recognised UPI layout (or barely matched) → AI text parse. If
    // the providers are down but the local pass DID find something, prefer
    // those few real rows over dying.
    try {
      const rows = await parseStatementText(text);
      if (rows.length) return rows;
    } catch (e) {
      if (localRows.length) return localRows;
      // Real text was extracted but no parser could read it — say that,
      // instead of letting a later fallback fail with a misleading error.
      throw new Error(`I could read the ${kindLabel}'s text but not its transaction layout (${e?.message || "parse failed"}). A CSV export will work.`);
    }
    return localRows.length ? localRows : null;
  };
  const statementFileToRows = async (file) => {
    const isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name || "");
    const isImage = /^image\//.test(file.type || "") || /\.(png|jpe?g|webp|heic)$/i.test(file.name || "");
    const isHtml = /\.html?$/i.test(file.name || "") || file.type === "text/html";
    if (isImage && !isPdf) return statementVisionOcr(file, { isPdf: false });
    if (isHtml) {
      // BHIM / bank "Transaction History" HTML exports: tables → text lines.
      const rows = await statementRowsFromText(htmlStatementToText(await file.text()), "HTML file");
      if (rows) return rows;
      throw new Error("I couldn't find transaction text in that HTML file. A CSV export will work best.");
    }
    if (!isPdf) return parseBankCsv(await file.text());
    // On-device text extraction first — works for the vast majority of
    // bank/UPI statements.
    const rows = await statementRowsFromText(await extractPdfText(file), "PDF");
    if (rows) return rows;
    // No usable text (scanned/image PDF) → vision OCR is the only option left.
    return statementVisionOcr(file, { isPdf: true });
  };
  const impRecon = async (file) => {
    if (reconOcrBusy) return;
    sReconOcrBusy(true);
    try { runRecon(await statementFileToRows(file)); }
    catch (err) { showT(err.message || "Failed to read statement", "error"); }
    finally { sReconOcrBusy(false); }
  };
  const patchReconRow = (i, patch) => sRecon(p => { if (!p) return p; const next = [...p.rows]; next[i] = { ...next[i], ...patch }; return { ...p, rows: next }; });
  const reconAi = async () => {
    if (!recon?.rows.length || reconAiBusy) return;
    sReconAiBusy(true);
    try {
      const res = await fetch("/api/ai-analyze", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mode: "reconcile", rows: recon.rows.map(x => ({ date: x.date, amount: x.amount, type: x.type, note: redact(x.note || "") })), candidates: recon.candidates.map(c => ({ ...c, note: redact(c.note || "") })), categories: cats.map(c => ({ id: c.id, name: c.name })) }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "AI reconcile failed");
      sRecon(p => { if (!p) return p; const next = [...p.rows]; (data.results || []).forEach(v => { const cur = next[v.index]; if (!cur) return; next[v.index] = { ...cur, ai: v, selected: v.verdict === "matched" ? false : cur.selected, categoryId: cur.categoryId || v.categoryId || null, cleanNote: v.cleanNote || cur.cleanNote }; }); return { ...p, rows: next }; });
      const provs = Array.isArray(data.providers) && data.providers.length ? data.providers.join(" + ") : null;
      showT(provs ? `AI consensus (${provs}) done — likely matches unticked, categories suggested` : "AI review done — likely matches unticked, categories suggested", "success");
    } catch (err) { showT(err.message || "AI reconcile failed", "error"); }
    finally { sReconAiBusy(false); }
  };
  // Chat attachment → reconcile. The lion narrates the deterministic result;
  // the full tick-and-import review (with consensus AI) lives in Settings.
  const handleChatFile = async (file) => {
    if (!file || chatLoading) return;
    sChatMsgs(p => [...p, { role: "user", content: `📎 ${file.name} — find transactions missing from NOMAD` }]);
    sChatLoading(true);
    try {
      const isCsv = /\.csv$/i.test(file.name || "") || file.type === "text/csv";
      const isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name || "");
      const isImage = /^image\//.test(file.type || "") || /\.(png|jpe?g|webp|heic)$/i.test(file.name || "");
      const isHtml = /\.html?$/i.test(file.name || "") || file.type === "text/html";
      if (!isCsv && !isPdf && !isImage && !isHtml) throw new Error("Attach your bank/UPI statement as a **CSV**, **PDF**, **HTML export**, or **screenshot** and I'll compare it against everything you've logged.");
      const rows = await statementFileToRows(file);
      if (!rows.length) { sChatMsgs(p => [...p, { role: "assistant", content: "I couldn't read any transactions from that file. A **CSV export** from your bank works best. PDFs and screenshots also work — just make sure the transactions are clearly visible." }]); return; }
      const sum = runRecon(rows, { toast: false });
      if (!sum) { sChatMsgs(p => [...p, { role: "assistant", content: "Add a wallet first, then I can reconcile against it." }]); return; }
      const wName = wallets.find(w => w.id === sum.walletId)?.name || "your wallet";
      const already = sum.already ? `, ${sum.already} previously imported` : "";
      if (sum.missing === 0) {
        sChatMsgs(p => [...p, { role: "assistant", content: `**All caught up!** I checked ${sum.total} statement row${sum.total === 1 ? "" : "s"} against **${wName}**: ${sum.matched} matched${already} — nothing missing. 🦁` }]);
      } else {
        const lines = sum.missingRows.slice(0, 8).map(x => `• ${x.date} · ${x.type === "income" ? "+" : "−"}${fmt(x.amount)} · ${x.note || "—"}`).join("\n");
        const more = sum.missing > 8 ? `\n…and ${sum.missing - 8} more` : "";
        sChatMsgs(p => [...p, { role: "assistant", content: `I compared ${sum.total} statement row${sum.total === 1 ? "" : "s"} against **${wName}**: **${sum.matched} matched**, **${sum.missing} missing** from NOMAD${already}.\n\nMissing:\n${lines}${more}\n\nOpen the review to tick & import. The **AI review** button there asks every configured AI provider and majority-votes the verdicts.`, action: "recon" }]);
      }
    } catch (err) {
      // fetch()'s bare TypeError reads like a bug to users; name the culprit.
      const msg = /failed to fetch|networkerror|load failed/i.test(err?.message || "") ? "The upload didn't reach the server — your connection dropped mid-way. Try again on a steadier network." : (err.message || "Couldn't process that file — try again or use the Settings → Reconcile uploader.");
      sChatMsgs(p => [...p, { role: "assistant", content: msg }]);
    } finally { sChatLoading(false); }
  };
  const confirmRecon = () => {
    if (!recon) return;
    const sel = recon.rows.filter(x => x.selected);
    if (!sel.length) { showT("Nothing ticked to import", "info"); return; }
    let imported = 0; const batch = makeBatchTracker(), today = localDateKey();
    const wid = recon.walletId, defCat = cats[0]?.id || "food", defSrc = isrc[0]?.id || "allowance", refs = [];
    sel.forEach(row => {
      const amount = roundMoney(Number(row.amount) || 0);
      const isBackdated = row.date < today;
      const balanceDelta = batch.deltaFor(wid, row.date, isBackdated);
      const note = (row.cleanNote || row.note || "").slice(0, 500);
      const ok = row.type === "income" ? addI({ id: uid(), amount, sourceId: defSrc, walletId: wid, date: row.date, note }, { balanceDelta }) : addE({ id: uid(), amount, categoryId: row.categoryId || defCat, walletId: wid, date: row.date, note }, { balanceDelta });
      if (ok !== false) { imported++; batch.record(wid, row.date, row.type === "income" ? amount : -amount); if (row.ref) refs.push(row.ref); }
    });
    if (refs.length) saveImportedRefs(wid, refs);
    sRecon(null);
    showT(`Reconciled — imported ${imported} missing transaction${imported === 1 ? "" : "s"}`, "success");
  };
  const impLedger = async (file) => {
    if (ledgerLoading) return;
    sLedgerLoading(true); sLedgerPreview(null);
    try {
      // Compress to 800px JPEG (same as scanReceipt) so phone photos don't
      // blow the 2.8 MB backend limit. PDFs sent through unchanged — only
      // images need compression.
      const isPdf = file?.type === "application/pdf";
      let imageBase64, mimeType;
      if (isPdf) {
        const dataUrl = await new Promise((resolve, reject) => { const r = new FileReader(); r.onerror = reject; r.onload = () => resolve(r.result); r.readAsDataURL(file); });
        const [, b64] = String(dataUrl).split(",");
        imageBase64 = b64;
        mimeType = "application/pdf";
      } else {
        const url = URL.createObjectURL(file);
        try {
          const compressed = await new Promise((resolve, reject) => {
            const img = new Image();
            img.onload = () => {
              if (!img.width || !img.height) { reject(new Error("Image has zero dimensions.")); return; }
              const scale = Math.min(1, 800 / Math.max(img.width, img.height));
              const w = Math.round(img.width * scale);
              const h = Math.round(img.height * scale);
              const canvas = document.createElement("canvas");
              canvas.width = w; canvas.height = h;
              canvas.getContext("2d").drawImage(img, 0, 0, w, h);
              resolve(canvas.toDataURL("image/jpeg", 0.7));
            };
            img.onerror = () => reject(new Error("Image load failed."));
            img.src = url;
          });
          imageBase64 = compressed.replace(/^data:image\/jpeg;base64,/, "");
          mimeType = "image/jpeg";
        } finally { URL.revokeObjectURL(url); }
      }
      const r = await fetch("/api/food-vision", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type: "ledger", imageBase64, mimeType }) });
      const d = await apiJson(r);
      if (!r.ok) throw new Error(d.error || "Ledger OCR failed");
      if (!Array.isArray(d.entries) || d.entries.length === 0) { showT("No entries detected in photo", "info"); return; }
      sLedgerPreview(d.entries);
      showT(`Found ${d.entries.length} entries — review and confirm`, "info");
    } catch (e) {
      showT(e.message || "Failed to read photo", "error");
    } finally {
      sLedgerLoading(false);
    }
  };
  const confirmLedgerImport = () => {
    if (!ledgerPreview?.length) return;
    let imported = 0;
    const batch = makeBatchTracker(), today = localDateKey();
    ledgerPreview.forEach(en => {
      const amount = roundMoney(Number(en.amount) || 0);
      if (amount <= 0 || !en.date) return;
      const dateOk = /^\d{4}-\d{2}-\d{2}$/.test(en.date) ? en.date : localDateKey();
      const noteStr = (en.note || "").slice(0, 500);
      const wid = importWalletId;
      const balanceDelta = batch.deltaFor(wid, dateOk, dateOk < today);
      const ok = en.type === "income"
        ? addI({ id: uid(), amount, sourceId: isrc[0]?.id || "allowance", walletId: wid, date: dateOk, note: noteStr }, { balanceDelta })
        : addE({ id: uid(), amount, categoryId: cats[0]?.id || "food", walletId: wid, date: dateOk, note: noteStr }, { balanceDelta });
      if (ok !== false) { imported++; batch.record(wid, dateOk, en.type === "income" ? amount : -amount); }
    });
    sLedgerPreview(null);
    showT(`Imported ${imported} of ${ledgerPreview.length} entries — recategorize as needed`, "success");
  };
  // Any wallet can be removed — the built-in UPI Lite, Bank and Cash too — once
  // nothing points at it. Rows written before wallets were editable carry NO
  // walletId and are read as UPI Lite (an expense) or Bank (an income), so
  // those count against the default they fall back to. At least one wallet
  // that can RECEIVE money has to stay, or income would have nowhere to land.
  const askRemoveWallet = (w) => {
    const refCount = ex.filter(e => (e.walletId || "upi_lite") === w.id).length + inc.filter(i => (i.walletId || "bank") === w.id).length + tr.filter(t => t.fromWallet === w.id || t.toWallet === w.id).length + stl.filter(s => s.walletId === w.id).length + rec.filter(r => !r.deleted_at && r.walletId === w.id).length;
    const bal = roundMoney(wBal[w.id] || 0);
    if (refCount > 0 || bal !== 0) { showT(`"${w.name}" has ${refCount} transaction${refCount === 1 ? "" : "s"}${bal !== 0 ? ` and ${fmt(bal)} balance` : ""}. Move the balance out and reassign or delete those first.`, "error"); return; }
    const rest = wallets.filter(x => x.id !== w.id);
    if (!rest.length) { showT("Keep at least one wallet", "error"); return; }
    if (!rest.some(x => !isUpiLite(x, wallets))) { showT("Keep at least one wallet that can receive money — UPI Lite is spend-only", "error"); return; }
    sWDelAsk(w);
  };
  // History's ✕ asks first. A stray tap on a phone used to delete the row on
  // the spot; Undo existed, but only for the few seconds its toast was up.
  const askDeleteTx = useCallback((id, type) => {
    const row = type === "expense" ? ex.find(e => e.id === id) : type === "income" ? inc.find(i => i.id === id) : type === "transfer" ? tr.find(t => t.id === id) : type === "settlement" ? stl.find(s => s.id === id) : type === "split" ? sp.find(s => s.id === id) : null;
    const kind = { expense: "expense", income: "income", transfer: "transfer", settlement: "settlement", split: "IOU" }[type] || "entry";
    const what = row ? [row.amount != null ? fmt(row.amount) : null, row.note || row.name || (type === "expense" ? cats.find(c => c.id === row.categoryId)?.name : type === "income" ? isrc.find(c => c.id === row.sourceId)?.name : null)].filter(Boolean).join(" · ") : "";
    const linked = type === "expense" && row?.groupId ? sp.filter(s => s.groupId === row.groupId).length : 0;
    const body = (what ? `${what}. ` : "") + (linked ? `Its ${linked} IOU${linked === 1 ? "" : "s"} will be deleted too. ` : "") + "You can restore it from Recently Deleted in Settings for 30 days.";
    sDelAsk({ id, type, title: `Delete this ${kind}?`, body });
  }, [ex, inc, tr, stl, sp, cats, isrc]);
  // Server tombstones UNIONed with the local bin. sbGetDeleted returns null
  // without credentials, which is why this section was permanently empty in
  // local-only mode; the local bin also covers cloud deletes still sitting in
  // the offline queue, which no tombstone table knows about yet.
  const recDelSeq = useRef(0);
  const loadRecentlyDeleted = async ({ quiet = false } = {}) => { const seq = ++recDelSeq.current; if (!quiet) sRecDelLoading(true); const [dEx, dInc, dTr, dRec, dEvs, dSp] = await Promise.all([sbGetDeleted("expenses"), sbGetDeleted("incomes"), sbGetDeleted("transfers"), sbGetDeleted("recurring"), sbGetDeleted("events"), sbGetDeleted("splits")]); const server = [...(dEx || []).map(i => ({ ...i, _tbl: "expenses" })), ...(dInc || []).map(i => ({ ...i, _tbl: "incomes" })), ...(dTr || []).map(i => ({ ...i, _tbl: "transfers" })), ...(dRec || []).map(i => ({ ...i, _tbl: "recurring" })), ...(dEvs || []).map(i => ({ ...i, _tbl: "events" })), ...(dSp || []).map(i => ({ ...i, _tbl: "splits" }))]; if (seq !== recDelSeq.current) return; const live = new Set([...ex, ...inc, ...tr, ...rec, ...evs, ...sp].map(r => r.id)); sRecDelItems(mergeTrash(server, listTrash(localStorage)).filter(i => !live.has(i.id))); sRecDelLoading(false); };
  // Recently Deleted used to load ONCE per session (only while its list was
  // still null), so a delete made after the first open never showed up there
  // until a hard refresh, and an undone delete stayed listed. While the
  // section is open it now re-reads whenever a table gains or loses a row;
  // opening it always re-reads too.
  useEffect(() => {
    if (!recDelOpen) return;
    const t = setTimeout(() => loadRecentlyDeleted({ quiet: recDelItems !== null }), 250);
    return () => clearTimeout(t);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recDelOpen, ex.length, inc.length, tr.length, rec.length, evs.length, sp.length]);
  const restoreDeleted = (item) => { const { _tbl, ...row } = item; clearVersion(_tbl, row.id); sbWrite(`${SB_URL}/rest/v1/${_tbl}?id=eq.${row.id}`, { method: "PATCH", body: { deleted_at: null } }); const clean = { ...row, deleted_at: null }; if (_tbl === "expenses") sEx(p => [...p, clean]); else if (_tbl === "incomes") sInc(p => [...p, clean]); else if (_tbl === "transfers") sTr(p => [...p, clean]); else if (_tbl === "recurring") sRec(p => [...p, clean]); else if (_tbl === "events") sEvs(p => [...p, clean]); else if (_tbl === "splits") sSp(p => [...p, clean]); removeTrash(localStorage, _tbl, row.id); sRecDelItems(p => p ? p.filter(i => i.id !== row.id) : p); showT("Restored", "success"); };
  const loadReportSchedule = () => {
    if (!SB_ENABLED) return;
    const userKey = SB_URL.replace("https://", "").split(".")[0];
    fetch(`${SB_URL}/rest/v1/report_schedules?user_id=eq.${userKey}&select=*&limit=1`, { headers: sbH })
      .then(r => r.ok ? r.json() : [])
      .then(d => {
        if (!d[0]) return;
        const s = d[0];
        sReportScheduleId(s.id ?? null);
        sReportEmail(s.email ?? "");
        sReportFreq(s.frequency ?? "monthly");
        sReportCustomDays(s.custom_days ?? 14);
        sReportSendHour(s.send_hour ?? 6);
        sReportIncExp(s.include_expenses ?? true);
        sReportIncInc(s.include_incomes ?? true);
        sReportIncTr(s.include_transfers ?? false);
        sReportSelCats(s.selected_categories ?? []);
        sReportActive(s.is_active ?? false);
        sReportSendDow(s.send_day_of_week ?? 1);
        sReportSendDom(s.send_day_of_month ?? 1);
      })
      .catch(() => { });
  };
  const _doSaveSchedule = async () => {
    const userId = SB_URL.replace("https://", "").split(".")[0];
    const now = new Date();
    const next = new Date(now);
    // Compare against IST current hour (UTC+5:30)
    const nowISTH = Math.floor(((now.getUTCHours() * 60 + now.getUTCMinutes() + 330) % 1440) / 60);
    if (reportFreq === "weekly") {
      const dow = reportSendDow;
      let diff = dow - now.getUTCDay();
      if (diff < 0 || (diff === 0 && nowISTH >= reportSendHour)) diff += 7;
      next.setUTCDate(next.getUTCDate() + diff);
    } else if (reportFreq === "monthly") {
      const dom = Math.min(reportSendDom, new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate());
      next.setUTCDate(dom);
      if (now.getUTCDate() > dom || (now.getUTCDate() === dom && nowISTH >= reportSendHour)) next.setUTCMonth(next.getUTCMonth() + 1);
    } else if (reportFreq === "quarterly") {
      const dom = Math.min(reportSendDom, new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate());
      next.setUTCDate(dom);
      if (now.getUTCDate() > dom || (now.getUTCDate() === dom && nowISTH >= reportSendHour)) next.setUTCMonth(next.getUTCMonth() + 3);
    } else {
      next.setUTCDate(next.getUTCDate() + (reportCustomDays || 7));
    }
    // Convert IST send_hour to UTC (IST = UTC+5:30)
    const istMin = reportSendHour * 60 - 330;
    const utcMin = ((istMin % 1440) + 1440) % 1440;
    if (istMin < 0) next.setUTCDate(next.getUTCDate() - 1);
    next.setUTCHours(Math.floor(utcMin / 60), utcMin % 60, 0, 0);
    const payload = {
      user_id: userId,
      email: reportEmail.trim(),
      frequency: reportFreq,
      custom_days: reportFreq === "custom" ? (reportCustomDays || 7) : null,
      send_hour: reportSendHour,
      send_day_of_week: reportFreq === "weekly" ? reportSendDow : null,
      send_day_of_month: (reportFreq === "monthly" || reportFreq === "quarterly") ? reportSendDom : null,
      include_expenses: reportIncExp,
      include_incomes: reportIncInc,
      include_transfers: reportIncTr,
      selected_categories: reportSelCats.length ? reportSelCats : null,
      next_send_at: next.toISOString(),
      is_active: reportActive,
    };
    if (reportScheduleId) {
      return fetch(`${SB_URL}/rest/v1/report_schedules?id=eq.${reportScheduleId}`, {
        method: "PATCH",
        headers: { ...sbH, "Prefer": "return=minimal" },
        body: JSON.stringify(payload),
      });
    } else {
      const r = await fetch(`${SB_URL}/rest/v1/report_schedules`, {
        method: "POST",
        headers: { ...sbH, "Prefer": "return=representation" },
        body: JSON.stringify([payload]),
      });
      if (r.ok) {
        const created = await r.json().catch(() => []);
        if (created[0]?.id) sReportScheduleId(created[0].id);
      }
      return r;
    }
  };

  const saveReportSchedule = async () => {
    if (!reportEmail.trim()) { showT("Enter an email address", "error"); return; }
    if (!SB_ENABLED) { showT("Supabase not configured", "error"); return; }
    sReportSaving(true);
    try {
      const r = await _doSaveSchedule();
      if (r.ok) {
        showT("Report schedule saved", "success");
        const registryUrl = import.meta.env.VITE_SUPABASE_URL;
        const registryKey = import.meta.env.VITE_SUPABASE_ANON_KEY;
        if (registryUrl && registryKey) {
          fetch(`${registryUrl}/rest/v1/user_registry`, {
            method: "POST",
            headers: { "Content-Type": "application/json", "apikey": registryKey, "Authorization": `Bearer ${registryKey}`, "Prefer": "resolution=merge-duplicates" },
            body: JSON.stringify([{ supabase_url: SB_URL, anon_key: _creds.sbKey }])
          }).catch(() => { });
        }
      } else {
        // Check if this is a missing-table error (42P01 = relation does not exist)
        const errBody = await r.json().catch(() => ({}));
        const isMissingTable = errBody?.code === "42P01" || (errBody?.message ?? "").includes("does not exist");
        if (isMissingTable) {
          sDbSetupModal(true);
        } else {
          showT(`Failed to save (${r.status})`, "error");
        }
      }
    } catch { showT("Failed to save schedule", "error"); }
    sReportSaving(false);
  };

  // Persist ntfy prefs to the user's own Supabase (notification_prefs, one row
  // id='self') so the daily send-reports cron can push bill reminders when no
  // NOMAD tab is open. localStorage already holds the same config for the
  // client-side (app-open) leg. Also registers this Supabase in the owner's
  // user_registry so the cron knows to visit it.
  const syncNtfyToCloud = async (cfg) => {
    if (!SB_ENABLED) return { ok: true, localOnly: true };
    const r = await fetch(`${SB_URL}/rest/v1/notification_prefs`, {
      method: "POST",
      headers: { ...sbH, "Prefer": "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify([{ id: "self", enabled: !!cfg.enabled, ntfy_server: cfg.server || "https://ntfy.sh", ntfy_topic: cfg.topic || "", updated_at: new Date().toISOString() }]),
    });
    if (r.ok) {
      const registryUrl = import.meta.env.VITE_SUPABASE_URL;
      const registryKey = import.meta.env.VITE_SUPABASE_ANON_KEY;
      if (registryUrl && registryKey) {
        fetch(`${registryUrl}/rest/v1/user_registry`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "apikey": registryKey, "Authorization": `Bearer ${registryKey}`, "Prefer": "resolution=merge-duplicates" },
          body: JSON.stringify([{ supabase_url: SB_URL, anon_key: _creds.sbKey }]),
        }).catch(() => { });
      }
    }
    return { ok: r.ok, status: r.status, res: r };
  };

  const saveNtfy = async () => {
    const saved = saveNtfyConfig(ntfyCfg);
    sNtfyCfg(saved);
    if (!SB_ENABLED) { showT("Saved on this device — add Supabase for closed-app push", "info"); return; }
    try {
      const r = await syncNtfyToCloud(saved);
      if (r.ok) { showT(saved.enabled ? "Saved — daily cloud push is active" : "Notification settings saved", "success"); return; }
      const eb = r.res ? await r.res.json().catch(() => ({})) : {};
      const ebMsg = String(eb?.message ?? "");
      if (eb?.code === "42P01" || eb?.code === "PGRST205" || r.status === 404 || ebMsg.includes("does not exist") || ebMsg.includes("schema cache")) sDbSetupModal(true);
      else showT(`Saved locally — cloud sync failed (${r.status}${ebMsg ? ": " + ebMsg.slice(0, 120) : ""})`, "error");
    } catch { showT("Saved locally — cloud sync failed", "error"); }
  };

  // ── Web Push (device) handlers ─────────────────────────────────────────
  // Enable = browser permission + PushManager subscribe (src/webpush.js), then
  // store the subscription in the user's own Supabase so the daily cron can
  // push with the app closed. Without Supabase the subscription still works
  // for the test button and app-open notifications, but no daily digest.
  const enableDevicePush = async () => {
    sPushBusy(true);
    try {
      const sub = await subscribeDevice();
      if (SB_ENABLED) {
        const r = await fetch(`${SB_URL}/rest/v1/push_subscriptions`, {
          method: "POST",
          headers: { ...sbH, "Prefer": "resolution=merge-duplicates,return=minimal" },
          body: JSON.stringify([{ endpoint: sub.endpoint, subscription: sub, user_agent: (navigator.userAgent || "").slice(0, 200) }]),
        });
        if (!r.ok) {
          const eb = await r.json().catch(() => ({}));
          // PostgREST reports a missing table as 42P01, PGRST205 ("...in the
          // schema cache"), or a 404 depending on version — treat them all as
          // "run the DB setup" rather than a dead-end error toast.
          const ebMsg = String(eb?.message ?? "");
          if (eb?.code === "42P01" || eb?.code === "PGRST205" || r.status === 404 || ebMsg.includes("does not exist") || ebMsg.includes("schema cache")) { sDbSetupModal(true); return; }
          throw new Error(`Enabled on this device, but cloud save failed (${r.status}${eb?.code ? " " + eb.code : ""}${ebMsg ? ": " + ebMsg.slice(0, 140) : ""}) — daily reminders won't arrive until saved`);
        }
        fetch(`${SB_URL}/rest/v1/notification_prefs`, { method: "POST", headers: { ...sbH, "Prefer": "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify([{ id: "self" }]) }).catch(() => { });
        const registryUrl = import.meta.env.VITE_SUPABASE_URL;
        const registryKey = import.meta.env.VITE_SUPABASE_ANON_KEY;
        if (registryUrl && registryKey) {
          fetch(`${registryUrl}/rest/v1/user_registry`, { method: "POST", headers: { "Content-Type": "application/json", "apikey": registryKey, "Authorization": `Bearer ${registryKey}`, "Prefer": "resolution=merge-duplicates" }, body: JSON.stringify([{ supabase_url: SB_URL, anon_key: _creds.sbKey }]) }).catch(() => { });
        }
      }
      sPushState("on");
      showT(SB_ENABLED ? "Push enabled — tap Send test to verify" : "Enabled for this device — add Supabase to also get the daily digest with the app closed", "success");
    } catch (e) {
      if (typeof Notification !== "undefined" && Notification.permission === "denied") sPushState("denied");
      showT(e?.message || "Couldn't enable push", "error");
    } finally { sPushBusy(false); }
  };

  const testDevicePush = async () => {
    sPushBusy(true);
    try {
      const sub = await getCurrentSubscription();
      if (!sub) throw new Error("Not subscribed on this device — tap Enable first");
      await sendTestPush(sub);
      showT("Test sent — check your notification shade", "success");
    } catch (e) { showT(e?.message || "Test failed", "error"); }
    finally { sPushBusy(false); }
  };

  const disableDevicePush = async () => {
    sPushBusy(true);
    try {
      const endpoint = await unsubscribeDevice();
      if (endpoint && SB_ENABLED) {
        fetch(`${SB_URL}/rest/v1/push_subscriptions?endpoint=eq.${encodeURIComponent(endpoint)}`, { method: "DELETE", headers: sbH }).catch(() => { });
      }
      sPushState("off");
      showT("Push disabled on this device", "info");
    } catch { showT("Couldn't disable push", "error"); }
    finally { sPushBusy(false); }
  };

  const runDbSetup = async () => {
    if (!dbSetupToken.trim()) { showT("Enter your Supabase access token", "error"); return; }
    sDbSetupRunning(true);
    try {
      const r = await fetch(`/api/setup-user`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ supabase_url: SB_URL, access_token: dbSetupToken.trim() }),
      });
      if (r.ok) {
        showT("Database tables created!", "success");
        sDbSetupModal(false);
        sDbSetupToken("");
        sReportSaving(true);
        try {
          const r2 = await _doSaveSchedule();
          if (r2.ok) showT("Report schedule saved", "success");
          else showT("Tables created but save failed — try again", "error");
        } catch { showT("Tables created but save failed — try again", "error"); }
        sReportSaving(false);
      } else {
        const errBody = await r.json().catch(() => ({}));
        const detail = errBody?.detail || errBody?.error || `Status ${r.status}`;
        showT(`Setup failed: ${detail}`, "error");
      }
    } catch { showT("Setup request failed — check connection", "error"); }
    sDbSetupRunning(false);
  };
  const impBackup = (file) => { const r = new FileReader(); r.onerror = () => showT("Failed to read backup file", "error"); r.onload = (e) => { try { const d = JSON.parse(e.target.result); if (!d._v || !d._v.startsWith("nomad")) { showT("Invalid backup file", "error"); return } const arrFields = ["expenses", "incomes", "transfers", "settlements", "splits", "recurring", "events", "categories", "incomeSources"]; for (const f of arrFields) { if (d[f] !== undefined && !Array.isArray(d[f])) { showT(`Backup corrupt: ${f}`, "error"); return; } } sEx(d.expenses || []); sInc(d.incomes || []); sTr(d.transfers || []); sStl(d.settlements || []); sSp(d.splits || []); sRec(d.recurring || []); sEvs(d.events || []); if (d.categories?.length) sCats(d.categories); if (d.incomeSources?.length) sIsrc(d.incomeSources); if (d.darkMode !== undefined) sDm(d.darkMode); if (d.walletStartBal && typeof d.walletStartBal === "object") sWsb(d.walletStartBal); if (d.wallets?.length) sWallets(d.wallets); if (Array.isArray(d.autoRules)) sAutoRules(d.autoRules); if (d.budgets && typeof d.budgets === "object") sBudgets(d.budgets); if (Array.isArray(d.goals)) sGoals(d.goals); if (Array.isArray(d.recCats) && d.recCats.length) sRecCats(d.recCats); if (d.budgetCfg && typeof d.budgetCfg === "object") sBudgetCfg(normalizeBudgetCfg(d.budgetCfg)); if (d.edgeResolved && typeof d.edgeResolved === "object" && !Array.isArray(d.edgeResolved)) sEdgeResolved(d.edgeResolved); if (Array.isArray(d.calLog)) { sCalLog(d.calLog); try { localStorage.setItem("nomad-cal-log", JSON.stringify(d.calLog.slice(0, 50))); } catch { /* quota */ } } showT("Backup restored on this device", "success") } catch { showT("Failed to read file", "error") } }; r.readAsText(file) };

  if (showSetup) return <CredentialSetup onDone={() => window.location.reload()} onCancel={() => setShowSetup(false)} />;
  if (!loaded) return null;
  const theme = dm ? { "--bg": "#000000", "--card": "#0F0F0F", "--border": "#1F1F1F", "--text": "#E5E7EB", "--ts": "#9CA3AF", "--muted": "#6B7280", "--nav-bg": "rgba(0,0,0,0.95)", "--neu-bg": "#161616", "--neu-lt": "#242424", "--neu-dk": "#000000", "--pos": "#6BAA75", "--neg": "#E07A5F", "--danger": "#D4726A", "--acc": "#7B8CDE", "--acc2": "#A78BFA", "--warn": "#FBBF24", "--gold": "#C9A96E" } : { "--bg": "#F2F0EB", "--card": "#FFF", "--border": "rgba(0,0,0,0.06)", "--text": "#1A1A2E", "--ts": "#4A4A5A", "--muted": "#8A8A9A", "--nav-bg": "rgba(242,240,235,0.92)", "--neu-bg": "#F2F0EB", "--neu-lt": "#FFFFFF", "--neu-dk": "#D4CFC6", "--pos": "#6BAA75", "--neg": "#E07A5F", "--danger": "#D4726A", "--acc": "#7B8CDE", "--acc2": "#A78BFA", "--warn": "#FBBF24", "--gold": "#C9A96E" };

  return <div className="nmClip" style={{ ...theme, fontFamily: "var(--font-b)", background: "var(--bg)", color: "var(--text)", minHeight: "100vh", width: "100%", maxWidth: 430, margin: "0 auto", padding: "0 0 calc(110px + env(safe-area-inset-bottom, 0px))", boxSizing: "border-box" }}><style>{`
@import url('https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&family=Nunito:wght@400;500;600;700;800&family=Playfair+Display:wght@400;500&family=Martian+Mono:wght@400;500;600&display=swap');
:root{--font-h:'Plus Jakarta Sans',sans-serif;--font-b:'Nunito',sans-serif;--font-m:'Martian Mono',monospace}
*{box-sizing:border-box;margin:0;padding:0;-webkit-tap-highlight-color:transparent}
html,body{overflow-x:hidden;overflow-x:clip;max-width:100%}
.nmClip{overflow-x:hidden;overflow-x:clip}
.nmEvH{height:calc(100vh - 90px - var(--nmb,0px));height:calc(100dvh - 90px - env(safe-area-inset-bottom,0px) - var(--nmb,0px));min-height:420px}
body{background:${dm ? "#000000" : "#F2F0EB"}}
input[type=date]{color-scheme:${dm ? "dark" : "light"}}input[type=number]::-webkit-inner-spin-button{-webkit-appearance:none}input[type=number]{-moz-appearance:textfield}
::-webkit-scrollbar{width:3px}::-webkit-scrollbar-thumb{background:var(--border);border-radius:2px}
button{transition:transform 0.1s ease,opacity 0.15s ease}button:active{transform:scale(0.96)}
@keyframes fi{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:translateY(0)}}
@keyframes fis{from{opacity:0;transform:scale(0.95)}to{opacity:1;transform:scale(1)}}
@keyframes ld{from{transform:translateY(-6px) rotate(-5deg)}to{transform:translateY(-4px) rotate(5deg)}}
@keyframes ti{from{opacity:0;transform:translateY(-16px)}to{opacity:1;transform:translateY(0)}}
@keyframes shimmer{0%{background-position:-200% 0}100%{background-position:200% 0}}
@keyframes pulse{0%,100%{opacity:1}50%{opacity:0.6}}
@keyframes nmSpin{to{transform:rotate(360deg)}}
@keyframes ripple{0%{transform:translate(-50%,-50%) scale(0.25);opacity:0.5}65%{opacity:0.18}100%{transform:translate(-50%,-50%) scale(2.8);opacity:0}}
@keyframes navsplash{0%{transform:translate(-50%,-50%) scale(0);opacity:0.55}100%{transform:translate(-50%,-50%) scale(2.6);opacity:0}}
@keyframes nmAur1{0%,100%{transform:translate3d(-18%,-12%,0) scale(1)}50%{transform:translate3d(46%,14%,0) scale(1.3)}}
@keyframes nmAur2{0%,100%{transform:translate3d(14%,10%,0) scale(1.2)}50%{transform:translate3d(-42%,-14%,0) scale(0.92)}}
@media (prefers-reduced-motion:reduce){.nm-aurora div{animation:none !important}}
.nm-hscroll::-webkit-scrollbar{height:0}.nm-hscroll{scrollbar-width:none}
@keyframes daySelGlow{0%{box-shadow:0 0 0 1px rgba(224,122,95,0.0)}30%{box-shadow:0 0 16px 3px rgba(224,122,95,0.42),0 0 0 2px rgba(224,122,95,0.85)}100%{box-shadow:0 0 6px 0 rgba(224,122,95,0.12),0 0 0 1.5px rgba(224,122,95,0.4)}}
.day-selected{border-radius:14px;background:linear-gradient(90deg,rgba(224,122,95,0.10),rgba(107,170,117,0.06));box-shadow:0 0 6px 0 rgba(224,122,95,0.12),0 0 0 1.5px rgba(224,122,95,0.4);animation:daySelGlow 1.15s cubic-bezier(0.34,1.56,0.64,1)}
.pe{animation:fi 0.3s ease-out}.pse{animation:fis 0.25s ease-out}
@keyframes nmDraw{to{stroke-dashoffset:0}}
@keyframes nmRise{from{opacity:0;transform:translateY(-10px)}to{opacity:1;transform:translateY(0)}}
@keyframes nmPop{from{opacity:0;transform:scale(0.4)}to{opacity:1;transform:scale(1)}}
@keyframes nmFadeIn{to{opacity:1}}
.nm-trail{stroke-dasharray:1400;stroke-dashoffset:1400;animation:nmDraw 1.5s cubic-bezier(0.4,0,0.2,1) 0.15s forwards}
.nm-band{opacity:0;animation:nmRise 0.9s ease-out forwards}
.nm-b1{animation-delay:0.5s}.nm-b2{animation-delay:0.62s}.nm-b3{animation-delay:0.74s}
.nm-pin{opacity:0;animation:nmPop 0.5s cubic-bezier(0.34,1.56,0.64,1) 1.5s forwards}
.nm-read{opacity:0;animation:nmFadeIn 0.6s ease-out 1.1s forwards}
@media (prefers-reduced-motion:reduce){.nm-trail{animation:none;stroke-dashoffset:0}.nm-band,.nm-pin,.nm-read{animation:none;opacity:1}}
.card-hover{transition:box-shadow 0.2s ease,transform 0.2s ease}
.card-hover:hover{box-shadow:0 4px 24px rgba(0,0,0,0.08);transform:translateY(-1px)}
`}</style>

    {(!online || pendingSync > 0) && <div data-nmb="" style={{ position: "sticky", top: 0, zIndex: 120, margin: "0 12px 10px", padding: "8px 12px", borderRadius: 14, background: online ? (dm ? "#2A2208" : "#FFF3D6") : (dm ? "#2B1210" : "#FDE7E4"), border: `1px solid ${online ? (dm ? "#6B5A1A" : "#F1C96B") : (dm ? "#6B2F28" : "#E7A39B")}`, color: online ? (dm ? "#E8C15A" : "#7A5600") : (dm ? "#E89B8B" : "#9F3E33"), fontSize: 11, fontFamily: "var(--font-h)", fontWeight: 600, letterSpacing: "0.01em", textAlign: "center" }}>{!online ? "Offline. Changes sync later." : `Saving ${getPendingSyncSummary().label || (pendingSync + " change" + (pendingSync === 1 ? "" : "s"))}…`}</div>}
    {localMode && localBanner && <div data-nmb="" style={{ position: "sticky", top: 0, zIndex: 120, margin: "0 12px 10px", padding: "8px 12px", borderRadius: 14, background: dm ? "#2A2208" : "#FFF3D6", border: `1px solid ${dm ? "#6B5A1A" : "#F1C96B"}`, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}><span style={{ fontSize: 11, fontFamily: "var(--font-h)", fontWeight: 600, color: dm ? "#E8C15A" : "#7A5600" }}>📦 Local-only mode. Add credentials for cloud sync + AI.</span><div style={{ display: "flex", gap: 6, flexShrink: 0 }}><button onClick={() => setShowSetup(true)} style={{ fontSize: 11, fontFamily: "var(--font-h)", fontWeight: 700, background: "#7C4A2A", border: "none", color: "#fff", borderRadius: 6, padding: "3px 8px", cursor: "pointer" }}>Setup</button><button onClick={() => sLocalBanner(false)} style={{ fontSize: 11, fontFamily: "var(--font-h)", fontWeight: 600, background: "none", border: "none", color: dm ? "#E8C15A" : "#7A5600", cursor: "pointer", opacity: 0.6 }}>✕</button></div></div>}
    {staleData && <div data-nmb="" style={{ position: "sticky", top: 0, zIndex: 120, margin: "0 12px 10px", padding: "8px 12px", borderRadius: 14, background: "#EDE9FE", border: "1px solid #A78BFA50", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}><span style={{ fontSize: 11, fontFamily: "var(--font-h)", fontWeight: 600, color: "#4C1D95" }}>Another tab updated data.</span><div style={{ display: "flex", gap: 6, flexShrink: 0 }}><button onClick={() => window.location.reload()} style={{ fontSize: 11, fontFamily: "var(--font-h)", fontWeight: 700, background: "#7C3AED", border: "none", color: "#fff", borderRadius: 6, padding: "3px 8px", cursor: "pointer" }}>Reload</button><button onClick={() => sStaleData(false)} style={{ fontSize: 11, fontFamily: "var(--font-h)", fontWeight: 600, background: "none", border: "none", color: "#4C1D95", cursor: "pointer", opacity: 0.6 }}>✕</button></div></div>}
    {swUpdate && <div data-nmb="" style={{ position: "sticky", top: 0, zIndex: 121, margin: "0 12px 10px", padding: "8px 12px", borderRadius: 14, background: "#ECFDF5", border: "1px solid #6BAA7550", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}><span style={{ fontSize: 11, fontFamily: "var(--font-h)", fontWeight: 600, color: "#065F46", display: "flex", alignItems: "center", gap: 6 }}><Confetti size={16} weight="fill" />App updated — reload to see changes.</span><div style={{ display: "flex", gap: 6, flexShrink: 0 }}><button onClick={() => { try { sessionStorage.setItem("nomad-sw-accept", "1"); } catch { /* storage blocked — fallback reload below still works */ } navigator.serviceWorker.getRegistration().then(reg => { if (reg?.waiting) reg.waiting.postMessage("SKIP_WAITING"); else window.location.reload(); }).catch(() => window.location.reload()); }} style={{ fontSize: 11, fontFamily: "var(--font-h)", fontWeight: 700, background: "var(--pos)", border: "none", color: "#fff", borderRadius: 6, padding: "3px 8px", cursor: "pointer" }}>Reload</button><button onClick={() => sSwUpdate(false)} style={{ fontSize: 11, fontFamily: "var(--font-h)", fontWeight: 600, background: "none", border: "none", color: "#065F46", cursor: "pointer", opacity: 0.6 }}>✕</button></div></div>}


    {(() => {
      if (module === "finance" && tab !== "dashboard") return null;
      return <div style={{ position: "sticky", top: 0, zIndex: 100, overflow: "hidden", background: dm ? "rgba(12,12,14,0.55)" : "rgba(242,240,235,0.55)", backdropFilter: "blur(16px) saturate(170%)", WebkitBackdropFilter: "blur(16px) saturate(170%)", borderBottom: `1px solid ${dm ? "rgba(255,255,255,0.07)" : "rgba(0,0,0,0.05)"}`, boxShadow: dm ? "0 10px 30px -14px rgba(0,0,0,0.6)" : "0 10px 30px -14px rgba(26,26,46,0.12)", padding: "12px 20px 10px", transition: "padding 0.2s" }}>
        <div className="nm-aurora" aria-hidden="true" style={{ position: "absolute", inset: "-50% -12%", pointerEvents: "none", opacity: dm ? 0.3 : 0.45, filter: "blur(22px)" }}><div style={{ position: "absolute", left: "-4%", top: 0, width: "58%", height: "170%", borderRadius: "50%", background: "radial-gradient(closest-side, rgba(56,189,248,0.6), rgba(74,222,128,0.32) 55%, transparent 75%)", animation: "nmAur1 16s ease-in-out infinite" }} /><div style={{ position: "absolute", right: "-4%", top: 0, width: "58%", height: "170%", borderRadius: "50%", background: "radial-gradient(closest-side, rgba(251,191,36,0.55), rgba(224,122,95,0.34) 55%, transparent 75%)", animation: "nmAur2 20s ease-in-out infinite" }} /></div>
        <div style={{ position: "relative", zIndex: 1, display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: SHOW_ROUTINE ? 10 : 0 }}>
          <div style={{ fontFamily: "'Plus Jakarta Sans',sans-serif", fontSize: 20, fontWeight: 700, color: dm ? "#E5E7EB" : "#1A1A2E", letterSpacing: "0.04em", lineHeight: 1 }}>NOMAD</div>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            {(streakInfo.current > 0 || streakInfo.todayLogged) && <button onClick={() => { hapticSelection(); sStreakOpen(true); }} title={streakInfo.atRisk ? "Streak at risk — log today" : "Logging streak"} style={{ display: "inline-flex", alignItems: "center", gap: 4, padding: "5px 10px", borderRadius: 100, border: `1px solid ${streakInfo.atRisk ? (dm ? "rgba(255,255,255,0.1)" : "rgba(0,0,0,0.08)") : "var(--warn)"}`, background: streakInfo.atRisk ? (dm ? "rgba(255,255,255,0.06)" : "rgba(255,255,255,0.55)") : "#FBBF2418", backdropFilter: "blur(8px)", WebkitBackdropFilter: "blur(8px)", cursor: "pointer" }}><PawPrint size={13} weight="fill" color={streakInfo.atRisk ? (dm ? "#6B7280" : "#9A9488") : "var(--warn)"} /><span style={{ fontFamily: "var(--font-h)", fontSize: 12, fontWeight: 800, color: streakInfo.atRisk ? (dm ? "#6B7280" : "#9A9488") : "var(--warn)", lineHeight: 1 }}>{streakInfo.current}</span>{streakInfo.freezesHeld > 0 && <span style={{ display: "inline-flex", alignItems: "center", gap: 1, lineHeight: 1 }}>{Array.from({ length: streakInfo.freezesHeld }, (_, i) => <Shield key={i} size={11} weight="fill" color="var(--acc)" />)}</span>}</button>}
            <span style={{ fontFamily: "var(--font-h)", fontSize: 11, color: dm ? "#9CA3AF" : "var(--muted)", fontWeight: 600, letterSpacing: "1.5px", padding: "5px 11px", borderRadius: 100, background: dm ? "rgba(255,255,255,0.06)" : "rgba(255,255,255,0.55)", border: `1px solid ${dm ? "rgba(255,255,255,0.08)" : "rgba(0,0,0,0.06)"}`, backdropFilter: "blur(8px)", WebkitBackdropFilter: "blur(8px)", lineHeight: 1 }}>{new Date().toLocaleDateString("en-US", { weekday: "short" }).toUpperCase()} · {new Date().getDate()} {new Date().toLocaleDateString("en-US", { month: "short" }).toUpperCase()}</span>
            {/* Notification centre. Unread count rides the bell as a dot so the
                chip row stays the same width whether or not anything is waiting. */}
            <button onClick={() => { hapticSelection(); sNotifOpen(true); }} aria-label={notifUnread > 0 ? `Notifications, ${notifUnread} unread` : "Notifications"} style={{ position: "relative", width: 32, height: 32, display: "inline-flex", alignItems: "center", justifyContent: "center", borderRadius: 100, border: `1px solid ${notifUnread > 0 ? "var(--neg)" : dm ? "rgba(255,255,255,0.08)" : "rgba(0,0,0,0.06)"}`, background: notifUnread > 0 ? "#E07A5F18" : dm ? "rgba(255,255,255,0.06)" : "rgba(255,255,255,0.55)", backdropFilter: "blur(8px)", WebkitBackdropFilter: "blur(8px)", cursor: "pointer", padding: 0, flexShrink: 0 }}>
              {notifUnread > 0 ? <BellRinging size={16} weight="fill" color="var(--neg)" /> : <Bell size={16} weight="regular" color={dm ? "#9CA3AF" : "var(--muted)"} />}
              {notifUnread > 0 && <span style={{ position: "absolute", top: 1, right: 1, minWidth: 14, height: 14, padding: "0 3px", borderRadius: 100, background: "var(--danger)", color: "#fff", fontFamily: "var(--font-h)", fontSize: 9, fontWeight: 800, lineHeight: "14px", textAlign: "center", boxShadow: `0 0 0 2px ${dm ? "#0C0C0E" : "#F2F0EB"}` }}>{notifUnread > 9 ? "9+" : notifUnread}</span>}
            </button>
          </div>
        </div>
        {SHOW_ROUTINE && <div style={{ position: "relative", zIndex: 1, display: "flex", gap: 8 }}>
          <button onClick={() => { hapticSelection(); setModule("finance") }} style={{ flex: 1, padding: "7px 0", borderRadius: 100, fontSize: 12, fontFamily: "var(--font-h)", fontWeight: 600, border: `1.5px solid ${module === "finance" ? "var(--neg)" : dm ? "rgba(255,255,255,0.12)" : "rgba(0,0,0,0.1)"}`, cursor: "pointer", background: module === "finance" ? "var(--neg)" : "transparent", color: module === "finance" ? "#fff" : dm ? "rgba(255,255,255,0.45)" : "rgba(0,0,0,0.35)", letterSpacing: "0.5px", transition: "all 0.2s" }}>Finance</button>
          <button onClick={() => { hapticSelection(); setModule("routine"); }} style={{ flex: 1, padding: "7px 0", borderRadius: 100, fontSize: 12, fontFamily: "var(--font-h)", fontWeight: 600, border: `1.5px solid ${module === "routine" ? "#EF9F27" : dm ? "rgba(255,255,255,0.12)" : "rgba(0,0,0,0.1)"}`, cursor: "pointer", background: module === "routine" ? "#EF9F27" : "transparent", color: module === "routine" ? "#fff" : dm ? "rgba(255,255,255,0.45)" : "rgba(0,0,0,0.35)", letterSpacing: "0.5px", transition: "all 0.2s" }}>Routine</button>
        </div>}
      </div>
    })()}

    {module === "routine" && <RoutineApp darkMode={dm} />}
    {module === "finance" && <div style={{ padding: "0 16px" }}>

      {tab === "history" && <div style={{ display: "flex", gap: 6, overflowX: "auto", padding: "12px 0 16px", scrollbarWidth: "none" }}><button onClick={() => { sFm("all"); sHCalDay(null); }} style={{ padding: "7px 16px", borderRadius: 20, fontSize: 12, fontFamily: "var(--font-h)", border: `1.5px solid ${fm === "all" ? "var(--neg)" : "var(--border)"}`, background: fm === "all" ? "var(--neg)" : "var(--card)", color: fm === "all" ? "#fff" : "var(--muted)", cursor: "pointer", whiteSpace: "nowrap", fontWeight: 500 }}>All</button>{allM.map(m => <button key={m} onClick={() => { sFm(m); sHCalDay(null); }} style={{ padding: "7px 16px", borderRadius: 20, fontSize: 12, fontFamily: "var(--font-h)", border: `1.5px solid ${fm === m ? "var(--pos)" : "var(--border)"}`, background: fm === m ? "var(--pos)" : "var(--card)", color: fm === m ? "#fff" : "var(--muted)", cursor: "pointer", whiteSpace: "nowrap", fontWeight: 500 }}>{ml(m)}</button>)}</div>}

      {tab === "dashboard" && <div className="pe">
        {/* DUE TODAY — above the hero on purpose. A bill that has to be paid
            today is the only thing on this screen with a deadline, and it used to
            sit below the balance readout and the wallet tiles, i.e. below the fold
            on a phone: you had to scroll past "where you stand" to find out that
            where you stand is about to change. Nothing else here is time-critical,
            so nothing else earns the top slot. */}
        {(() => {
          // Snooze comes from recSnooze (state), the same value buildReminders and
          // checkBillReminders read — this block used to parse localStorage itself,
          // which is how a snoozed bill vanished here and stayed "due" everywhere else.
          const tod = new Date(), todS = localDateKey(tod), due = rec.filter(r => isRecurringDueToday(r, todS) && !(recSnooze[r.id] && recSnooze[r.id] > todS));
          // Pay a due bill from the chosen wallet (the per-cycle override). The
          // bill's saved walletId is untouched, so next month it pre-selects the
          // same default again. addE returns false on a cap/validation block —
          // keep the picker open so the user can pick another wallet.
          // An income row records through addI (sourceId, no balance check —
          // money is arriving), a bill through addE. Everything after the write
          // is identical, which is why only the write differs here.
          // A bill only offers wallets that can cover the amount being paid
          // (re-checked as you edit it), so you never pick an empty wallet and
          // get refused after confirming.
          const payDue = (r, walletId) => { if (!walletId) { showT("No wallet has enough for this payment", "error"); return; } const inc = isRecIncome(r); const typed = String(payRecAmt).trim() === "" ? r.amount : parseAmount(payRecAmt); if (!Number.isFinite(typed) || typed <= 0) { showT("Enter the amount " + (inc ? "received" : "paid"), "error"); return; } const amt = roundMoney(typed); const ok = inc ? addI({ amount: amt, sourceId: r.categoryId, walletId, date: todS, note: r.name + " (recurring)" }) : addE({ amount: amt, categoryId: r.categoryId, walletId, date: todS, note: r.name + " (recurring)", recurring: true }); if (ok === false) return; const updated = { ...r, lastPaidDate: todS, lastSkippedDate: null }; sRec(p => p.map(x => x.id === r.id ? updated : x)); sbUpsert("recurring", [toSB(updated, COLS.recurring)], null, getVersion("recurring", r.id) ? { "If-Unmodified-Since": getVersion("recurring", r.id) } : {}); showT(inc ? `${r.name} received into ${wallets.find(w => w.id === walletId)?.name || "wallet"} — ${fmt(amt)}` : `${r.name} paid from ${wallets.find(w => w.id === walletId)?.name || "wallet"} — ${fmt(amt)}`, "success"); sPayRec(null); sPayRecWal(null); sPayRecAmt(""); };
          return due.length > 0 && <div style={{ marginTop: 6, marginBottom: 16 }}>{due.map(r => { const rInc = isRecIncome(r); const cat = resolveRecCategory(r.categoryId, rInc ? [isrc] : [RC, recCats], r.categoryName); const wal = wallets.find(w => w.id === r.walletId) || { name: r.walletId }; const picking = payRec === r.id; const needAmt = (() => { const n = String(payRecAmt).trim() === "" ? r.amount : parseAmount(payRecAmt); return roundMoney(Number.isFinite(n) && n > 0 ? n : r.amount); })(); const payOpts = rInc ? wallets.filter(w => !isUpiLite(w, wallets)) : wallets.filter(w => roundMoney(wBal[w.id] || 0) >= needAmt - 0.005); const shortCnt = rInc ? 0 : wallets.length - payOpts.length; const selWal = (payOpts.find(w => w.id === (payRecWal || r.walletId)) || payOpts[0])?.id || null; const accent = rInc ? "var(--pos)" : "var(--neg)"; return <div key={r.id} style={{ ...cc, borderLeft: `3px solid ${accent}`, borderRadius: 14, padding: "14px 16px", marginBottom: 8 }}><div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>{rInc ? <ArrowDownLeft size={16} color={accent} weight="bold" /> : <Warning size={16} color={accent} weight="fill" />}<div style={{ flex: 1 }}><div style={{ fontFamily: "var(--font-h)", fontSize: 13, fontWeight: 700, color: "var(--text)" }}>{(() => { const od = recurringDaysOverdue(r, todS); return <>{r.name} {rInc ? (od > 0 ? "expected" : "expected today") : (od > 0 ? "overdue" : "due today")} — {fmt(r.amount)}{od > 0 ? <span style={{ marginLeft: 6, padding: "2px 6px", borderRadius: 4, background: rInc ? "var(--muted)" : "var(--danger)", color: "#fff", fontSize: 10, fontWeight: 600 }}>{od}d {rInc ? "late" : "overdue"}</span> : null}</>; })()}</div><div style={{ fontSize: 11, color: "var(--muted)", marginTop: 2 }}>{rInc ? <>{cat.name} → {wal.name}</> : <>{wal.name} → {cat.name}</>}</div></div></div>{picking ? <div><div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}><label htmlFor={`recamt-${r.id}`} style={{ fontSize: 10, fontFamily: "var(--font-h)", color: "var(--muted)", fontWeight: 700, letterSpacing: "0.5px", flexShrink: 0 }}>{rInc ? "AMOUNT RECEIVED" : "AMOUNT PAID"}</label><div style={{ flex: 1, display: "flex", alignItems: "center", gap: 4, border: "1.5px solid var(--border)", borderRadius: 8, padding: "6px 10px", background: "var(--card)" }}><span style={{ fontFamily: "var(--font-h)", fontSize: 13, color: "var(--muted)" }}>₹</span><input id={`recamt-${r.id}`} aria-label={rInc ? "Amount received" : "Amount paid"} inputMode="decimal" value={payRecAmt} onChange={e => sPayRecAmt(e.target.value)} style={{ flex: 1, minWidth: 0, border: "none", outline: "none", background: "transparent", color: "var(--text)", fontFamily: "var(--font-h)", fontSize: 14, fontWeight: 700 }} /></div></div><div style={{ fontSize: 10, fontFamily: "var(--font-h)", color: "var(--muted)", fontWeight: 700, letterSpacing: "0.5px", marginBottom: 6 }}>{rInc ? "RECEIVE INTO" : "PAID FROM"}</div><div style={{ display: "flex", gap: 6, marginBottom: 8 }}>{payOpts.map(w => { const on = selWal === w.id; return <button key={w.id} onClick={() => sPayRecWal(w.id)} style={{ flex: 1, padding: "8px 4px", borderRadius: 9, display: "flex", flexDirection: "column", alignItems: "center", gap: 3, border: `2px solid ${on ? w.color : "var(--border)"}`, background: on ? tint(w.color, "15") : "var(--card)", cursor: "pointer" }}><DI2 id={w.id} accent={w.neon || w.color} size={15} /><span style={{ fontSize: 9, fontFamily: "var(--font-h)", fontWeight: on ? 700 : 500, color: on ? w.color : "var(--muted)" }}>{w.name}</span>{!rInc && <span style={{ fontSize: 8.5, fontFamily: "var(--font-h)", color: "var(--muted)", fontVariantNumeric: "tabular-nums" }}>{fmt(roundMoney(wBal[w.id] || 0))}</span>}</button>; })}</div>{!rInc && shortCnt > 0 && <div style={{ fontSize: 10, color: payOpts.length ? "var(--muted)" : "var(--danger)", fontFamily: "var(--font-h)", fontWeight: 600, marginBottom: 8, lineHeight: 1.4 }}>{payOpts.length ? `${shortCnt} wallet${shortCnt === 1 ? " doesn't" : "s don't"} have ${fmt(needAmt)}, so ${shortCnt === 1 ? "it's" : "they're"} hidden.` : `No wallet has ${fmt(needAmt)} right now. Add income or move money into a wallet first.`}</div>}{isUpiLite(wallets.find(w => w.id === selWal) || {}) && <div style={{ fontSize: 10, color: "#00B4D8", fontFamily: "var(--font-h)", fontWeight: 600, marginBottom: 8 }}>UPI Lite · holds ₹5,000 max — blocked if short, just pick another.</div>}<div style={{ display: "flex", gap: 6 }}><button disabled={!selWal} onClick={(ev) => { if (ev.currentTarget.disabled || !selWal) return; ev.currentTarget.disabled = true; payDue(r, selWal); ev.currentTarget.disabled = false; }} style={{ flex: 2, padding: "8px", border: "none", borderRadius: 8, opacity: selWal ? 1 : 0.45, background: "var(--pos)", color: "#fff", fontFamily: "var(--font-h)", fontSize: 12, fontWeight: 700, cursor: "pointer" }}>✓ {rInc ? "Confirm received" : "Confirm paid"}</button><button onClick={() => { sPayRec(null); sPayRecWal(null); sPayRecAmt(""); }} style={{ flex: 1, padding: "8px", border: "1.5px solid var(--border)", borderRadius: 8, background: "var(--card)", color: "var(--muted)", fontFamily: "var(--font-h)", fontSize: 12, fontWeight: 600, cursor: "pointer" }}>Cancel</button></div></div> : <div style={{ display: "flex", gap: 6 }}><button onClick={() => { sPayRec(r.id); sPayRecWal(r.walletId); sPayRecAmt(String(r.amount)); }} style={{ flex: 1, padding: "8px", border: "none", borderRadius: 8, background: "var(--pos)", color: "#fff", fontFamily: "var(--font-h)", fontSize: 12, fontWeight: 600, cursor: "pointer" }}>✓ {rInc ? "Received" : "Paid"}</button><button onClick={(ev) => { if (ev.currentTarget.disabled) return; ev.currentTarget.disabled = true; const updated = { ...r, lastSkippedDate: todS }; sRec(p => p.map(x => x.id === r.id ? updated : x)); sbUpsert("recurring", [toSB(updated, COLS.recurring)], null, getVersion("recurring", r.id) ? { "If-Unmodified-Since": getVersion("recurring", r.id) } : {}); showT("Skipped for this cycle", "info") }} style={{ flex: 1, padding: "8px", border: "1.5px solid var(--border)", borderRadius: 8, background: "var(--card)", color: "var(--muted)", fontFamily: "var(--font-h)", fontSize: 12, fontWeight: 600, cursor: "pointer" }}>Skip</button><button onClick={() => { snoozeBill(r.id, localDateKey(new Date(Date.now() + 864e5))); showT("Snoozed until tomorrow", "info") }} style={{ flex: 1, padding: "8px", border: "1.5px solid var(--border)", borderRadius: 8, background: "var(--card)", color: "var(--muted)", fontFamily: "var(--font-h)", fontSize: 12, fontWeight: 600, cursor: "pointer" }}>Snooze</button></div>}</div> })}</div>
        })()}
        <TerrainHero trail={balTrail} balance={mBal} income={tI} expense={tE} runway={runway} />
        <div style={{ fontFamily: "var(--font-m)", fontSize: 9, letterSpacing: "0.26em", textTransform: "uppercase", color: "var(--muted)", margin: "12px 0 8px", textAlign: "left" }}>What you carry</div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 10, marginBottom: 12 }}>{(() => { const tot = wallets.reduce((s, x) => s + Math.max(0, wBal[x.id] || 0), 0); return wallets.map(w => { const b = roundMoney(wBal[w.id] || 0); const share = tot > 0 && b > 0 ? Math.min(100, Math.round(b / tot * 100)) : 0; const v = walletVerify[w.id] || { state: "new" }; const cfg = { ok: { t: "✓ Verified", warn: false }, stale: { t: "Check", warn: true }, drift: { t: "Drift", warn: true }, new: { t: "Verify", warn: false } }[v.state]; const vTitle = v.state === "drift" ? `Last check was off by ${fmt(Math.abs(v.last.gap))} — tap to reconcile & find the missing entry` : v.state === "stale" ? `${v.newTx ? v.newTx + " new txn" + (v.newTx === 1 ? "" : "s") : v.days + "d"} ${v.last ? "since last verified" : "logged — never verified"} — tap to reconcile` : v.state === "ok" ? `Verified ${v.last.date}` : "Never verified — tap to set your real balance"; const ab = Math.abs(b), bi = Math.floor(ab), bd = ab - bi; const wk = wWeek[w.id] || 0, prior = roundMoney(b - wk); const tPct = Math.abs(wk) > 0.5 && prior > 1 ? Math.min(999, Math.max(-999, Math.round(wk / prior * 100))) : null; const lvl = 56 - (Math.max(share, 4) / 100) * 48; const ridge = `M0,${(lvl + 2).toFixed(1)} Q18,${(lvl - 4).toFixed(1)} 35,${(lvl + 1).toFixed(1)} Q55,${(lvl + 5).toFixed(1)} 70,${(lvl - 1).toFixed(1)} Q88,${(lvl - 5).toFixed(1)} 100,${(lvl + 2).toFixed(1)}`; return <div key={w.id} onClick={() => { hapticLight(); sCalW(w); }} title={vTitle} className="card-hover" style={{ position: "relative", borderRadius: 18, padding: "10px 11px 8px", display: "flex", flexDirection: "column", cursor: "pointer", overflow: "hidden", textAlign: "left", background: dm ? "rgba(255,255,255,0.055)" : "rgba(255,255,255,0.5)", backdropFilter: "blur(14px) saturate(150%)", WebkitBackdropFilter: "blur(14px) saturate(150%)", border: `1px solid ${dm ? "rgba(255,255,255,0.09)" : "rgba(255,255,255,0.75)"}`, boxShadow: dm ? "0 8px 20px -14px rgba(0,0,0,0.7), inset 0 1px 0 rgba(255,255,255,0.06)" : "0 8px 20px -14px rgba(26,26,46,0.25), inset 0 1px 0 rgba(255,255,255,0.8)" }}>{b > 0 && <svg viewBox="0 0 100 60" preserveAspectRatio="none" aria-hidden="true" style={{ position: "absolute", left: -2, right: -2, bottom: -1, width: "calc(100% + 4px)", height: 46, zIndex: 0 }}><path d={`${ridge} L100,60 L0,60 Z`} fill={w.color} fillOpacity={dm ? "0.16" : "0.13"} /><path d={ridge} fill="none" stroke={w.color} strokeOpacity="0.4" strokeWidth="1.2" /></svg>}{tPct !== null && tPct !== 0 && <span style={{ position: "absolute", top: 8, right: w.id === "cash" ? 24 : 9, zIndex: 2, fontFamily: "var(--font-m)", fontSize: 8.5, fontWeight: 600, color: tPct > 0 ? "var(--pos)" : "var(--neg)" }} title="Net movement, last 7 days">{tPct > 0 ? "▴" : "▾"}{Math.abs(tPct)}%</span>}{w.id === "cash" && <button onClick={e => { e.stopPropagation(); sRecountW(w); }} title="Count cash" style={{ position: "absolute", top: 5, right: 5, background: "none", border: "none", cursor: "pointer", color: "var(--muted)", fontSize: 12, padding: 2, lineHeight: 1, zIndex: 2 }}>⟳</button>}<div style={{ position: "relative", zIndex: 1, minWidth: 0 }}><span style={{ width: 24, height: 24, borderRadius: 8, background: `${tint(w.color, "24")}`, outline: `1px dashed ${tint(w.color, "59")}`, outlineOffset: 2, display: "flex", alignItems: "center", justifyContent: "center", marginBottom: 6 }}><DI2 id={w.id} accent={w.color} size={13} /></span><div style={{ fontFamily: "var(--font-h)", fontWeight: 600, fontSize: 9, letterSpacing: "0.1em", textTransform: "uppercase", color: "var(--muted)", marginBottom: 3, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{w.name}</div>{(() => { /* A third of a phone is ~80px of mono type: at a fixed 14.5px an ordinary Indian bank balance (₹2,35,788.22) was cut to "₹2,35,78…" — the one number on the tile, unreadable. The type now steps down with the length of the figure, and past six digits the paise make way for the rupees. */ const whole = `${b < 0 ? "−₹" : "₹"}${bi.toLocaleString("en-IN")}`; const L = whole.length; const fs = L <= 7 ? 14.5 : L <= 8 ? 13.5 : L <= 9 ? 12.5 : L <= 10 ? 11.5 : 10.5; const showPaise = bd > 0.004 && L <= 8; return <div title={fmt(b)} style={{ fontFamily: "var(--font-m)", fontVariantNumeric: "tabular-nums", fontSize: fs, fontWeight: 500, letterSpacing: "-0.05em", color: "var(--text)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", lineHeight: "20px" }}>{whole}{showPaise && <span style={{ fontSize: 9.5, color: "var(--muted)", fontWeight: 600 }}>{bd.toFixed(2).slice(1)}</span>}</div>; })()}<div style={{ display: "flex", alignItems: "center", gap: 5, marginTop: 6, paddingTop: 5, borderTop: "1px solid var(--border)" }}><span style={{ width: 5, height: 5, borderRadius: "50%", background: cfg.warn ? "var(--warn)" : w.color, flexShrink: 0 }} /><span style={{ fontFamily: "var(--font-m)", fontSize: 7.5, letterSpacing: "0.08em", textTransform: "uppercase", color: cfg.warn ? "var(--warn)" : "var(--muted)", fontWeight: cfg.warn ? 600 : 500, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{cfg.t}</span></div></div></div>; }); })()}</div>
        {streakInfo.atRisk && streakInfo.current >= 3 && !streakNudgeGone && new Date().getHours() >= 19 && <div style={{ ...cc, borderLeft: "3px solid var(--warn)", padding: "12px 14px", marginBottom: 14, display: "flex", alignItems: "center", gap: 10 }}><PawPrint size={18} weight="fill" color="var(--warn)" /><div style={{ flex: 1, minWidth: 0 }}><div style={{ fontFamily: "var(--font-h)", fontSize: 12.5, fontWeight: 700, color: "var(--text)" }}>{streakInfo.current}-day streak at risk</div><div style={{ fontSize: 11, color: "var(--muted)", marginTop: 2 }}>Log today's transactions — or confirm a no-spend day.{streakInfo.freezesHeld > 0 ? ` (${streakInfo.freezesHeld} shield${streakInfo.freezesHeld === 1 ? "" : "s"} in reserve)` : ""}</div></div><button onClick={markNoSpendToday} style={{ padding: "7px 10px", border: "none", borderRadius: 8, background: "var(--pos)", color: "#fff", fontFamily: "var(--font-h)", fontSize: 11, fontWeight: 700, cursor: "pointer", flexShrink: 0, whiteSpace: "nowrap" }}>No spend ✓</button><button onClick={() => { sStreakNudgeGone(true); try { localStorage.setItem("nomad-streak-nudge", localDateKey()); } catch { /* quota */ } }} style={{ background: "none", border: "none", color: "var(--muted)", cursor: "pointer", fontSize: 14, opacity: 0.5, flexShrink: 0, padding: "0 2px" }}>✕</button></div>}
        {loaded && ex.length === 0 && inc.length === 0 && <div style={{ ...cc, padding: "18px 20px", marginBottom: 14, borderLeft: "3px solid var(--acc)" }}><div style={{ fontFamily: "var(--font-h)", fontSize: 13, fontWeight: 700, color: "var(--text)", marginBottom: 6, display: "flex", alignItems: "center", gap: 6 }}><HandWaving size={16} weight="fill" />Welcome to NOMAD</div><div style={{ fontSize: 12, color: "var(--muted)", lineHeight: 1.6, marginBottom: 12 }}>Track expenses, income, and recurring bills.<br />Tap <strong>Add</strong> below to log your first transaction.</div><div style={{ display: "flex", gap: 8 }}><button onClick={() => sTab("add")} style={{ flex: 1, padding: "9px", border: "none", borderRadius: 9, background: "var(--neg)", color: "#fff", fontFamily: "var(--font-h)", fontSize: 12, fontWeight: 700, cursor: "pointer" }}>+ Add Expense</button><button onClick={() => sTab("settings")} style={{ padding: "9px 14px", border: "1.5px solid var(--border)", borderRadius: 9, background: "var(--card)", color: "var(--muted)", fontFamily: "var(--font-h)", fontSize: 12, fontWeight: 600, cursor: "pointer" }}>Settings</button></div></div>}


        <LionM balance={mBal} dancing={ld} aiMsg={lionMsg} aiLoading={lionMsgLoading} onTap={() => sChatOpen(true)} />
        {(() => { const sl = scoreLabel(finScore.score); return <div style={{ ...cc, padding: "10px 16px", marginBottom: 12 }}><div onClick={() => sScoreOpen(o => !o)} style={{ display: "flex", alignItems: "center", gap: 10, cursor: "pointer" }}><div style={{ width: 44, height: 44, borderRadius: "50%", border: `2.5px solid ${sl.color}`, background: tint(sl.color, "18"), display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}><span style={{ fontFamily: "var(--font-h)", fontSize: 15, fontWeight: 800, color: sl.color }}>{finScore.score}</span></div><div style={{ flex: 1 }}><div style={{ fontFamily: "var(--font-h)", fontSize: 12, fontWeight: 700, color: "var(--text)" }}>Health Score — {sl.label}</div><div style={{ fontSize: 10, color: "var(--muted)", marginTop: 2 }}>Savings · Bills · Spread · Logging</div></div><span style={{ fontSize: 10, color: "var(--muted)", transition: "transform 0.2s", display: "inline-block", transform: scoreOpen ? "rotate(0deg)" : "rotate(-90deg)" }}>▾</span></div>{scoreOpen && <div style={{ marginTop: 12, display: "flex", flexDirection: "column", gap: 8 }}>{[{ label: "Savings", score: finScore.breakdown.savings, max: 35, hint: "income vs spending" }, { label: "Bills", score: finScore.breakdown.bills, max: 25, hint: "recurring bills" }, { label: "Spread", score: finScore.breakdown.spread, max: 20, hint: "category diversity" }, { label: "Logging", score: finScore.breakdown.logging, max: 20, hint: "days tracked" }].map(({ label, score: sc, max, hint }) => { const pct = Math.round(sc / max * 100); const bc = pct >= 80 ? "var(--pos)" : pct >= 50 ? "var(--warn)" : "var(--neg)"; return <div key={label}><div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 3 }}><span style={{ fontSize: 11, fontFamily: "var(--font-h)", fontWeight: 600, color: "var(--text)" }}>{label}</span><span style={{ fontSize: 10, color: "var(--muted)" }}>{sc}/{max} · {hint}</span></div><div style={{ height: 4, borderRadius: 2, background: "var(--border)" }}><div style={{ height: "100%", width: `${pct}%`, background: bc, borderRadius: 2 }} /></div></div>; })}</div>}</div>; })()}
        {stalePersonal.length > 0 && (() => { const owed = stalePersonal.filter(s => s.direction === "owed"); const owe = stalePersonal.filter(s => s.direction === "owe"); const owedTot = owed.reduce((t, s) => t + (s.amount - (stl||[]).filter(x => x.splitId === s.id).reduce((u, x) => u + settlementNetAmount(x), 0)), 0); const oweTot = owe.reduce((t, s) => t + (s.amount - (stl||[]).filter(x => x.splitId === s.id).reduce((u, x) => u + settlementNetAmount(x), 0)), 0); return <div onClick={() => { sTab("add"); sAddSeg("iou"); }} style={{ ...cc, padding: "12px 14px", marginBottom: 12, border: "1.5px solid #F4A261", background: "#F4A26115", cursor: "pointer", display: "flex", alignItems: "center", gap: 10 }}><IconClock size={20} color="var(--danger)" style={{ flexShrink: 0 }} /><div style={{ flex: 1, minWidth: 0 }}><div style={{ fontFamily: "var(--font-h)", fontSize: 12, fontWeight: 700, color: "var(--danger)" }}>{stalePersonal.length} IOU{stalePersonal.length === 1 ? "" : "s"} pending 2+ days</div><div style={{ fontSize: 11, color: "var(--ts)", fontFamily: "var(--font-b)", marginTop: 2 }}>{owed.length > 0 && <span style={{ color: "var(--pos)" }}>Owed {fmt(owedTot)}</span>}{owed.length > 0 && owe.length > 0 && " · "}{owe.length > 0 && <span style={{ color: "var(--neg)" }}>You owe {fmt(oweTot)}</span>}</div></div><IconChevronRight size={18} color="var(--muted)" /></div>; })()}
        {/* IOU summary card — MUST mirror IOUWallet's personMap scope (personal IOUs + IOUs of explicitly ACTIVE events; completed / deleted / legacy-status events excluded) so this net and the wallet's Net tile always agree. */}
        {(() => { const activeEv = new Set(evs.filter(e => e.status === "active").map(e => e.id)); const paid = {}; (stl || []).forEach(x => { if (x.splitId != null) paid[x.splitId] = (paid[x.splitId] || 0) + settlementNetAmount(x); }); const remOf = s => roundMoney(s.amount - (paid[s.id] || 0)); const nameNet = {}; sp.filter(s => !s.deleted_at && !s.settled && !s.skipped && (!s.eventId || activeEv.has(s.eventId))).forEach(s => { const n = (s.name || "").trim().toLowerCase(); if (!n) return; nameNet[n] = (nameNet[n] || 0) + (s.direction === "owed" ? remOf(s) : -remOf(s)); }); const nets = Object.values(nameNet); const owedT = nets.filter(v => v > 0.5).reduce((t, v) => t + v, 0); const oweT = nets.filter(v => v < -0.5).reduce((t, v) => t - v, 0); const netT = roundMoney(owedT - oweT); const ppl = nets.filter(v => Math.abs(v) > 0.5).length; const near0 = Math.abs(netT) < 0.5; return <div onClick={() => { sTab("add"); sAddSeg("iou"); }} className="card-hover" style={{ ...cc, padding: "16px 18px", marginBottom: 14, cursor: "pointer", position: "relative", overflow: "hidden" }}><div style={{ position: "absolute", bottom: 0, right: 0, width: 60, height: 3, borderRadius: "3px 0 0 0", background: "var(--danger)" }} /><div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: ppl ? 12 : 0 }}><div style={{ fontFamily: "var(--font-h)", fontSize: 12, color: "var(--danger)", letterSpacing: "0.5px", fontWeight: 700 }}>IOUs · 1:1 Splits</div><div style={{ display: "flex", alignItems: "center", gap: 6 }}><span style={{ fontSize: 11, color: "var(--muted)", fontFamily: "var(--font-h)" }}>{ppl ? `${ppl} ${ppl === 1 ? "person" : "people"} · manage` : "All settled · add"}</span><IconChevronRight size={16} color="var(--muted)" /></div></div>{ppl > 0 && <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", gap: 12 }}><div><div style={{ fontSize: 9, color: "var(--muted)", fontFamily: "var(--font-h)", fontWeight: 600, letterSpacing: "0.5px" }}>NET</div><div style={{ fontFamily: "var(--font-h)", fontSize: 24, fontWeight: 800, color: near0 ? "var(--muted)" : netT >= 0 ? "var(--pos)" : "var(--neg)", lineHeight: 1.1 }}>{near0 ? "₹0" : (netT >= 0 ? "+" : "−") + fmt(Math.abs(netT)).slice(1)}</div></div><div style={{ display: "flex", gap: 14 }}><div style={{ textAlign: "right" }}><div style={{ fontSize: 9, color: "var(--pos)", fontFamily: "var(--font-h)", fontWeight: 600, letterSpacing: "0.5px" }}>OWED ↑</div><div style={{ fontFamily: "var(--font-h)", fontSize: 15, fontWeight: 700, color: "var(--pos)", marginTop: 2 }}>{fmt(owedT)}</div></div><div style={{ textAlign: "right" }}><div style={{ fontSize: 9, color: "var(--neg)", fontFamily: "var(--font-h)", fontWeight: 600, letterSpacing: "0.5px" }}>YOU OWE ↓</div><div style={{ fontFamily: "var(--font-h)", fontSize: 15, fontWeight: 700, color: "var(--neg)", marginTop: 2 }}>{fmt(oweT)}</div></div></div></div>}</div>; })()}
        {/* Only when something was ACTUALLY written off. Gating on recovered/overpaid
            too meant a lone ₹0.34 settle overpay — money that came back, not a
            write-off — raised a "Write-offs" card reading ₹0, ₹0 and "Net gain ₹0".
            Those two are offsets against this ledger; with no ledger to offset they
            have nothing to say, and they still show as sub-labels once it exists. */}
        {(writeOffs.lost > 0.005 || writeOffs.forgiven > 0.005) && <div style={{ ...cc, padding: "14px 16px", marginBottom: 14, position: "relative", overflow: "hidden" }}><div style={{ position: "absolute", bottom: 0, right: 0, width: 60, height: 3, borderRadius: "3px 0 0 0", background: "#F4A261" }} /><div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 10 }}><IconPlayerSkipForward size={14} color="#F4A261" /><div style={{ fontFamily: "var(--font-h)", fontSize: 12, color: "#F4A261", fontWeight: 700, letterSpacing: "0.5px" }}>Write-offs</div></div><div style={{ display: "flex", gap: 10 }}><div style={{ flex: 1, textAlign: "center", padding: "10px 8px", background: "#E07A5F10", borderRadius: 12, border: "1px solid #E07A5F20" }}><div style={{ fontSize: 9, color: "var(--neg)", fontFamily: "var(--font-h)", fontWeight: 600, letterSpacing: "0.5px", marginBottom: 3 }}>WRITTEN OFF</div><div style={{ fontSize: 16, fontWeight: 700, fontFamily: "var(--font-h)", color: "var(--neg)" }}>{fmt(writeOffs.lost)}</div><div style={{ fontSize: 9, color: "var(--muted)", fontFamily: "var(--font-b)", marginTop: 2 }}>{writeOffs.recovered > 0 ? `given up · ${fmt(writeOffs.recovered)} recovered` : "owed to you, given up"}</div></div><div style={{ flex: 1, textAlign: "center", padding: "10px 8px", background: "#6BAA7510", borderRadius: 12, border: "1px solid #6BAA7520" }}><div style={{ fontSize: 9, color: "var(--pos)", fontFamily: "var(--font-h)", fontWeight: 600, letterSpacing: "0.5px", marginBottom: 3 }}>FORGIVEN</div><div style={{ fontSize: 16, fontWeight: 700, fontFamily: "var(--font-h)", color: "var(--pos)" }}>{fmt(writeOffs.forgiven)}</div><div style={{ fontSize: 9, color: "var(--muted)", fontFamily: "var(--font-b)", marginTop: 2 }}>{writeOffs.overpaid > 0 ? `waived · ${fmt(writeOffs.overpaid)} repaid extra` : "your debt waived"}</div></div></div><div style={{ fontSize: 10.5, color: "var(--muted)", fontFamily: "var(--font-b)", marginTop: 8, textAlign: "center" }}>{Math.abs(writeOffs.net) < 0.005 ? "Net even — what you gave up and what was waived cancel out" : `Net ${writeOffs.net > 0 ? "gain" : "loss"} ${fmt(Math.abs(writeOffs.net))}`} · non-cash, excluded from wallet balances · settle overpays offset these</div>{writeOffs.items.length > 0 && <button onClick={() => sWoOpen(o => !o)} aria-expanded={woOpen} style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 4, width: "100%", marginTop: 10, padding: "8px", borderRadius: 10, border: "1px solid var(--border)", background: "transparent", color: "var(--text)", fontFamily: "var(--font-h)", fontSize: 11.5, fontWeight: 600, cursor: "pointer" }}>{woOpen ? "Hide the list" : `See all ${writeOffs.items.length}`}{woOpen ? <CaretUp size={12} weight="bold" /> : <CaretDown size={12} weight="bold" />}</button>}
          {woOpen && [["owed", "Written off", "Owed to you — you gave up on it", "var(--neg)"], ["owe", "Forgiven", "You owed it — they let it go", "var(--pos)"]].map(([dir, label, sub, col]) => { const rows = writeOffs.items.filter(w => w.direction === dir); if (!rows.length) return null; return <div key={dir} style={{ marginTop: 12, textAlign: "left" }}><div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", marginBottom: 6 }}><span style={{ fontFamily: "var(--font-h)", fontSize: 11, fontWeight: 700, color: col, letterSpacing: "0.4px" }}>{label.toUpperCase()} · {rows.length}</span><span style={{ fontFamily: "var(--font-b)", fontSize: 10, color: "var(--muted)" }}>{sub}</span></div>{rows.map(w => <div key={w.id} role="button" tabIndex={0} onClick={() => { sIouFocus(w.name || null); sAddSeg("iou"); sTab("add"); }} onKeyDown={e => { if (e.key === "Enter") { sIouFocus(w.name || null); sAddSeg("iou"); sTab("add"); } }} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, padding: "8px 0", borderTop: "1px dashed var(--border)", cursor: "pointer" }}><div style={{ minWidth: 0, flex: 1 }}><div style={{ fontFamily: "var(--font-h)", fontSize: 12.5, fontWeight: 600, color: "var(--text)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{w.name || "Someone"}{w.note ? <span style={{ fontWeight: 400, color: "var(--muted)" }}> · {w.note}</span> : null}</div><div style={{ fontFamily: "var(--font-b)", fontSize: 10, color: "var(--muted)", marginTop: 1 }}>{[w.date ? dl(w.date) : null, w.eventName, w.paid > 0.005 ? `${fmt(w.paid)} of ${fmt(w.amount)} was paid` : null].filter(Boolean).join(" · ")}</div></div><span style={{ fontFamily: "var(--font-h)", fontSize: 13, fontWeight: 700, color: col, flexShrink: 0, fontVariantNumeric: "tabular-nums" }}>{fmt(w.rem)}</span></div>)}</div>; })}</div>}
        {(() => { const accent = "var(--acc2)"; const NARR_DAYS = narPeriod === "week" ? 7 : narPeriod === "quarter" ? 90 : 30; const genNarrative = async () => { sAiNarrLoading(true); try { const cutoff = new Date(); cutoff.setDate(cutoff.getDate() - NARR_DAYS); const c = localDateKey(cutoff); const nEx = ex.filter(e => String(e.date || "") >= c); const nInc = inc.filter(i => String(i.date || "") >= c); if (nEx.length === 0 && nInc.length === 0) { showT(`No transactions in the last ${NARR_DAYS} days`, "info"); sAiNarrLoading(false); return; } const body = { mode: "narrative", period: `last ${NARR_DAYS} days`, expenses: redactTransactions(nEx), incomes: redactTransactions(nInc) }; const r = await fetch("/api/ai-analyze", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }); const data = await apiJson(r); if (!r.ok) throw new Error(data.error || "AI narrative failed"); const result = { headline: data.headline, body: data.body, highlights: data.highlights || [], period: narPeriod, ts: Date.now() }; sAiNarr(result); try { localStorage.setItem("nomad-ai-narrative", JSON.stringify(result)); } catch { /* quota */ } } catch (e) { showT(e.message || "AI narrative unavailable", "error"); } finally { sAiNarrLoading(false); } }; return <div style={{ ...cc, padding: "12px 14px", marginBottom: 14, borderLeft: `3px solid ${accent}` }}><div onClick={() => sAiOpen(o => !o)} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: aiOpen ? 10 : 0, cursor: "pointer" }}><div style={{ display: "flex", alignItems: "center", gap: 8, flex: 1, minWidth: 0 }}><Sparkle size={14} weight="fill" color={accent} /><div style={{ fontFamily: "var(--font-h)", fontSize: 12, color: accent, fontWeight: 700, letterSpacing: "0.5px" }}>AI Narrative</div>{aiNarr && <span style={{ fontSize: 9, color: "var(--muted)", fontFamily: "var(--font-h)", whiteSpace: "nowrap" }}>{aiNarr.period || ""} · {Math.round((Date.now() - aiNarr.ts) / 60000)}m</span>}</div><span style={{ fontSize: 10, color: "var(--muted)", transition: "transform 0.2s", display: "inline-block", transform: aiOpen ? "rotate(0deg)" : "rotate(-90deg)" }}>▾</span></div>{aiOpen && <><div style={{ display: "flex", gap: 4, marginBottom: 8 }}>{["week", "month", "quarter"].map(p => <button key={p} onClick={() => sNarPeriod(p)} style={{ flex: 1, padding: "6px 10px", borderRadius: 8, border: `1.5px solid ${narPeriod === p ? accent : "var(--border)"}`, background: narPeriod === p ? tint(accent, "18") : "var(--card)", color: narPeriod === p ? accent : "var(--muted)", fontFamily: "var(--font-h)", fontSize: 11, fontWeight: 600, cursor: "pointer", textTransform: "capitalize" }}>{p}</button>)}</div><button onClick={genNarrative} disabled={aiNarrLoading} style={{ width: "100%", padding: "9px", borderRadius: 9, border: `1.5px solid ${accent}`, background: aiNarrLoading ? "var(--border)" : tint(accent, "15"), color: accent, fontFamily: "var(--font-h)", fontSize: 12, fontWeight: 700, cursor: aiNarrLoading ? "default" : "pointer", marginBottom: aiNarr ? 10 : 0 }}>{aiNarrLoading ? "Writing…" : aiNarr ? `Regenerate ${narPeriod} narrative` : `Generate ${narPeriod} narrative`}</button>{aiNarr && <div style={{ padding: "9px 11px", background: "var(--bg)", borderRadius: 8, borderLeft: `2px solid ${accent}` }}>{aiNarr.headline && <div style={{ fontFamily: "var(--font-h)", fontSize: 12.5, fontWeight: 800, color: "var(--text)", marginBottom: 6 }}>{aiNarr.headline}</div>}{aiNarr.body && <div style={{ fontSize: 11.5, color: "var(--ts)", lineHeight: 1.55, marginBottom: (aiNarr.highlights || []).length ? 8 : 0, whiteSpace: "pre-line" }}>{aiNarr.body}</div>}{(aiNarr.highlights || []).length > 0 && <ul style={{ paddingLeft: 16, margin: 0 }}>{aiNarr.highlights.map((h, i) => <li key={i} style={{ fontSize: 11, color: "var(--ts)", marginBottom: 3, lineHeight: 1.4 }}>{h}</li>)}</ul>}</div>}</>}</div>; })()}
        {(() => { const cm = localDateKey().slice(0, 7), mE = exAll.filter(e => mk(e.date) === cm), fixT = mE.filter(isFix).reduce((s, e) => s + e.amount, 0), flxT = mE.filter(e => !isFix(e)).reduce((s, e) => s + e.amount, 0), tot = fixT + flxT, fixP = tot > 0 ? Math.round(fixT / tot * 100) : 0, flxP = 100 - fixP; return <div style={{ ...cc, padding: "16px 18px", marginBottom: 14, position: "relative", overflow: "hidden" }}><div style={{ position: "absolute", bottom: 0, right: 0, width: 60, height: 3, borderRadius: "3px 0 0 0", background: "var(--acc2)" }} /><div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}><div style={{ fontFamily: "var(--font-h)", fontSize: 12, color: "var(--acc2)", fontWeight: 700, letterSpacing: "0.5px" }}>Fixed vs Flexible</div><div style={{ fontSize: 10, color: "var(--muted)", fontFamily: "var(--font-h)" }}>This Month</div></div>{tot === 0 ? <p style={{ color: "var(--muted)", fontSize: 13, textAlign: "center", padding: "8px 0" }}>No expenses this month</p> : <><div style={{ height: 8, borderRadius: 4, background: "var(--warn)", overflow: "hidden", marginBottom: 10 }}><div style={{ height: "100%", width: `${fixP}%`, background: "var(--acc2)", borderRadius: 4 }} /></div><div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}><div style={{ display: "flex", alignItems: "center", gap: 6 }}><div style={{ width: 8, height: 8, borderRadius: 2, background: "var(--acc2)", flexShrink: 0 }} /><span style={{ fontSize: 12, fontFamily: "var(--font-h)", color: "var(--ts)" }}>Fixed</span></div><span style={{ fontSize: 12, fontFamily: "var(--font-h)", fontWeight: 600, color: "var(--text)" }}>{fmt(fixT)} <span style={{ color: "var(--muted)", fontWeight: 400 }}>({fixP}%)</span></span></div><div style={{ display: "flex", justifyContent: "space-between" }}><div style={{ display: "flex", alignItems: "center", gap: 6 }}><div style={{ width: 8, height: 8, borderRadius: 2, background: "var(--warn)", flexShrink: 0 }} /><span style={{ fontSize: 12, fontFamily: "var(--font-h)", color: "var(--ts)" }}>Flexible</span></div><span style={{ fontSize: 12, fontFamily: "var(--font-h)", fontWeight: 600, color: "var(--text)" }}>{fmt(flxT)} <span style={{ color: "var(--muted)", fontWeight: 400 }}>({flxP}%)</span></span></div></>}</div> })()}
        {(budgetStatus.length > 0 || budgetTotal) && <div style={{ ...cc, padding: "16px 18px", marginBottom: 14, position: "relative", overflow: "hidden" }}><div style={{ position: "absolute", bottom: 0, right: 0, width: 60, height: 3, borderRadius: "3px 0 0 0", background: "var(--acc)" }} /><div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}><div style={{ fontFamily: "var(--font-h)", fontSize: 12, color: "var(--acc)", fontWeight: 700, letterSpacing: "0.5px" }}>{budgetPeriodLabel(budgetView.period).replace("This ", "")[0].toUpperCase() + budgetPeriodLabel(budgetView.period).replace("This ", "").slice(1)} Budgets{budgetView.rollover ? " · rollover" : ""}</div><button onClick={() => { sTab("settings"); sBudgetSettingsOpen(true); }} style={{ fontSize: 10, color: "var(--acc)", fontFamily: "var(--font-h)", fontWeight: 600, background: "none", border: "none", cursor: "pointer", padding: 0 }}>Edit ›</button></div>{budgetTotal && (() => { const t = budgetTotal; const bc = t.pct >= 100 ? "var(--danger)" : t.pct >= 80 ? "var(--warn)" : "var(--pos)"; return <div style={{ marginBottom: 14, paddingBottom: 12, borderBottom: "1px solid var(--border)" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 5 }}>
            <span style={{ fontFamily: "var(--font-h)", fontSize: 12, fontWeight: 700, color: "var(--text)" }}>Everything</span>
            <span style={{ fontFamily: "var(--font-m)", fontSize: 11, color: t.over ? "var(--danger)" : "var(--muted)", fontVariantNumeric: "tabular-nums" }}>{fmt(t.spent)} / {fmt(t.lim)}</span>
          </div>
          <div style={{ height: 7, borderRadius: 4, background: "var(--bg)", overflow: "hidden" }}><div style={{ height: "100%", width: `${t.pct}%`, background: bc, borderRadius: 4, transition: "width 0.3s" }} /></div>
          <div style={{ fontSize: 10.5, color: t.over ? "var(--danger)" : "var(--muted)", fontFamily: "var(--font-h)", marginTop: 4 }}>{t.over ? `${fmt(-t.left)} over` : `${fmt(t.left)} left`}{t.carry > 0 ? ` · ${fmt(t.carry)} rolled over` : ""}</div>
        </div>; })()}{budgetStatus.map(({ cid, cat, spent, lim, pct, carry }) => { const bc = pct >= 100 ? "var(--danger)" : pct >= 80 ? "var(--warn)" : "var(--pos)"; return <div key={cid} style={{ marginBottom: 10 }}><div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4, alignItems: "center" }}><div style={{ display: "flex", alignItems: "center", gap: 6 }}><DI2 id={cid} accent={cat.neon || cat.color} size={14} /><span style={{ fontSize: 12, fontFamily: "var(--font-h)", color: "var(--text)", fontWeight: 600 }}>{cat.name}</span>{pct >= 100 && <span style={{ fontSize: 9, fontFamily: "var(--font-h)", fontWeight: 700, color: "var(--danger)", background: "#D4726A15", padding: "1px 5px", borderRadius: 3 }}>OVER</span>}</div><span style={{ fontSize: 11, fontFamily: "var(--font-h)", color: bc, fontWeight: 700 }}>{fmt(spent)} / {fmt(lim)}{carry > 0 ? <span style={{ color: "var(--muted)", fontWeight: 500 }} title={`${fmt(carry)} unspent last period`}> +{fmt(carry)}</span> : null}</span></div><div style={{ height: 5, borderRadius: 3, background: "var(--border)", overflow: "hidden" }}><div style={{ height: "100%", width: `${pct}%`, background: bc, borderRadius: 3 }} /></div></div>; })}</div>}
        {goals.length > 0 && <div style={{ ...cc, padding: "16px 18px", marginBottom: 14, position: "relative", overflow: "hidden" }}><div style={{ position: "absolute", bottom: 0, right: 0, width: 60, height: 3, borderRadius: "3px 0 0 0", background: "var(--gold)" }} /><div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}><div style={{ fontFamily: "var(--font-h)", fontSize: 12, color: "var(--gold)", fontWeight: 700, letterSpacing: "0.5px" }}>Savings Goals</div><button onClick={() => { sTab("settings"); sGoalSettingsOpen(true); }} style={{ fontSize: 10, color: "var(--gold)", fontFamily: "var(--font-h)", fontWeight: 600, background: "none", border: "none", cursor: "pointer", padding: 0 }}>Edit ›</button></div>{goals.map(g => { const p = goalProgress(g); const bc = p.done ? "var(--pos)" : "var(--gold)"; return <div key={g.id} style={{ marginBottom: 10 }}><div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4, alignItems: "center", gap: 8 }}><div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}><span style={{ fontSize: 12, fontFamily: "var(--font-h)", color: "var(--text)", fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{g.name}</span>{p.done && <span style={{ fontSize: 9, fontFamily: "var(--font-h)", fontWeight: 700, color: "var(--pos)", background: "#6BAA7515", padding: "1px 5px", borderRadius: 3, flexShrink: 0 }}>DONE</span>}{p.overdue && <span style={{ fontSize: 9, fontFamily: "var(--font-h)", fontWeight: 700, color: "var(--danger)", background: "#D4726A15", padding: "1px 5px", borderRadius: 3, flexShrink: 0 }}>PAST DUE</span>}</div><span style={{ fontSize: 11, fontFamily: "var(--font-h)", color: bc, fontWeight: 700, flexShrink: 0 }}>{fmt(p.saved)} / {fmt(p.target)}</span></div><div style={{ height: 5, borderRadius: 3, background: "var(--border)", overflow: "hidden" }}><div style={{ height: "100%", width: `${p.pct}%`, background: bc, borderRadius: 3 }} /></div>{!p.done && p.perMonth !== null && <div style={{ fontSize: 9.5, color: "var(--muted)", fontFamily: "var(--font-h)", fontWeight: 600, marginTop: 3 }}>{fmt(p.perMonth)}/mo to reach it by {new Date(p.targetDate + "T00:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}</div>}</div>; })}</div>}
        <SpendingBreakdown expenses={exAll} categories={cats} period={trendPeriod} onPeriodChange={sTrendPeriod} formatCurrency={fmt} darkMode={dm} />
        <CategoryBreakdown expenses={exAll} categories={cats} formatCurrency={fmt} />
        <CategorySpendCard expenses={exAll} categories={cats} formatCurrency={fmt} isFixed={isFix} />
        </div>}

      {tab === "add" && <div className="pse" style={{ paddingTop: 20 }}><div style={{ display: "flex", gap: 6, marginBottom: 16 }}>{[["log", "Log"], ["iou", "IOU · Splits"]].map(([s, lbl]) => <button key={s} onClick={() => sAddSeg(s)} style={{ flex: 1, padding: "9px", borderRadius: 10, fontSize: 12, fontFamily: "var(--font-h)", fontWeight: 600, cursor: "pointer", border: `1.5px solid ${addSeg === s ? "var(--neg)" : "var(--border)"}`, background: addSeg === s ? "var(--neg)" : "var(--card)", color: addSeg === s ? "#fff" : "var(--muted)" }}>{lbl}</button>)}</div>{addSeg === "log" && <AddPage categories={cats} incomeSources={isrc} recurringCats={recCats} onAddExpense={addE} onAddIncome={addI} onAddTransfer={addT} onAddRec={addRec} onError={showT} defaults={addDefaults} autoRules={autoRules} catModel={catModel} wallets={wallets} cloudinaryEnabled={!!_creds.cloudName} splitPeople={splitPeopleList} onAddSplits={rows => { if (!rows.length) return; sSp(p => [...p, ...rows]); sbUpsert("splits", rows.map(r => ({ ...toSB(r, COLS.splits), deleted_at: null }))); const tot = roundMoney(rows.reduce((s, r) => s + r.amount, 0)); showT(`${rows.length} IOU${rows.length === 1 ? "" : "s"} created · ${fmt(tot)} to collect`, "success"); }} />}{addSeg === "iou" && <IOUWallet splits={sp} settlements={stl} categories={cats} wallets={wallets} events={evs} expenses={ex} fmt={fmt} uid={uid} isUpiLite={isUpiLite} SettleModal={SettleM} onAdd={s => { const sr = { ...s, createdAt: new Date().toISOString() }; sSp(p => [...p, sr]); sbUpsert("splits", [toSB(sr, COLS.splits)]); }} onSettle={settle} onSettleNet={settleNet} onSettleEventNet={settleEventNet} focusPerson={iouFocus} onFocusHandled={() => sIouFocus(null)} onSkip={skipSplit} onUnskip={unskipSplit} onEdit={editSplit} onDelete={id => delItem(id, "split")} onRenamePerson={(from, to) => { const f = (from || "").trim().toLowerCase(); const t = (to || "").trim(); if (!f || !t) return; const affected = sp.filter(s => !s.deleted_at && (s.name || "").trim().toLowerCase() === f); if (!affected.length) return; sSp(p => p.map(s => (s.name || "").trim().toLowerCase() === f ? { ...s, name: t } : s)); sbUpsert("splits", affected.map(s => toSB({ ...s, name: t }, COLS.splits))); showT(`${affected.length} IOU${affected.length === 1 ? "" : "s"} now under "${t}"`, "success"); }} onError={msg => showT(msg, "error")} />}</div>}
      {tab === "events" && <div className="pse" style={{ background: "transparent", padding: 0 }}><Events events={evs} expenses={ex} splits={sp} settlements={stl} categories={cats} wallets={wallets} staleByEvent={staleByEvent} edgeResolved={edgeResolved} onResolveEdge={resolveUntrackedEdge} onCreate={ev => { sEvs(p => [...p, ev]); sbUpsert("events", [toSB(ev, COLS.events)]) }} onAddExp={addE} onAddSplit={s => { const sr = { ...s, createdAt: new Date().toISOString() }; sSp(p => [...p, sr]); sbUpsert("splits", [toSB(sr, COLS.splits)]); showT(sr.direction === "owe" ? `You owe ${sr.name} ${fmt(sr.amount)}` : `${sr.name} owes you ${fmt(sr.amount)}`, "info") }} onSettleSplit={settle} onSettleEventNet={settleEventNet} onDeleteSplit={id => delItem(id, "split")} onSkipSplit={skipSplit} onUnskipSplit={unskipSplit} onEditSplit={(id, patch) => { sSp(p => p.map(s => s.id === id ? { ...s, ...patch } : s)); sbUpsert("splits", [{ id, ...patch }]); }} onDeleteExp={id => delItem(id, "expense")} onEditExp={(id, patch, { keepIous = false } = {}) => { const exp = ex.find(e => e.id === id); if (!exp) return false; const gid = exp.groupId || exp.id; const wallet = patch.paidBy && patch.paidBy !== "me" ? "__tracked__" : (patch.walletId ?? exp.walletId); const updated = { ...exp, ...patch, walletId: wallet }; const amt = roundMoney(Number(updated.amount) || 0); if (amt > 10000000) { showT("Amount too large (max ₹1 crore)", "error"); return false; } const short = overdrawnBy(wBal, exp, updated, wallets); if (short) { showT(`Not enough in ${short.name} — short by ${fmt(short.shortBy)}`, "error"); return false; } if (isUpiLite(updated.walletId, wallets)) { const u = upiLiteUsage(updated.date, updated.walletId); const mine = exp.walletId === updated.walletId && exp.date === updated.date ? (Number(exp.amount) || 0) : 0; if (roundMoney(u.day - mine + amt) > UPI_LITE_DAILY_SPEND) { showT(`UPI Lite daily limit ${fmt(UPI_LITE_DAILY_SPEND)} reached`, "error"); return false; } } if (!keepIous) { const oldSplits = sp.filter(s => s.groupId === gid); const oldStls = stl.filter(s => s.groupId === gid || oldSplits.some(o => o.id === s.splitId)); sSp(p => p.filter(s => s.groupId !== gid)); sStl(p => p.filter(s => !oldStls.includes(s))); oldSplits.forEach(s => sbDelete("splits", s.id)); oldStls.forEach(s => sbDeleteRow("settlements", s.id)); } sEx(p => p.map(e => e.id === id ? updated : e)); sbUpsert("expenses", [toSB(updated, COLS.expenses)]); return true; }} onMarkDone={id => { sEvs(p => p.map(e => e.id === id ? { ...e, status: "completed" } : e)); sbUpsert("events", [{ id, status: "completed" }]) }} onReopen={id => { sEvs(p => p.map(e => e.id === id ? { ...e, status: "active" } : e)); sbUpsert("events", [{ id, status: "active" }]); showT("Event reopened", "info") }} onUpdate={ev => { sEvs(p => p.map(e => e.id === ev.id ? ev : e)); sbUpsert("events", [toSB(ev, COLS.events)]); showT("Event updated", "success") }} onToast={showT} onDelete={id => { const ev = evs.find(e => e.id === id); if (!ev) return; const evSplits = sp.filter(s => s.eventId === id && !s.deleted_at); const evStls = stl.filter(s => s.eventId === id); sEvs(p => p.filter(e => e.id !== id)); sbDelete("events", id); putTrash(localStorage, "events", ev); if (evSplits.length) { sSp(p => p.filter(s => s.eventId !== id)); evSplits.forEach(s => sbDelete("splits", s.id)); putTrash(localStorage, "splits", evSplits); } if (evStls.length) { sStl(p => p.filter(s => s.eventId !== id)); evStls.forEach(s => sbDeleteRow("settlements", s.id)); } showUndoToast(ev.name + " deleted", { type: "event", exp: ev, splits: evSplits, settlements: evStls }); }} dm={dm} /></div>}
      {tab === "history" && <div className="pe"><CalendarView compact expenses={exAll} incomes={inc} refunds={settlementsInAsRefunds} transfers={tr} categories={cats.concat(isrc)} wallets={wallets} viewMonth={fm === "all" ? null : fm} onMonthChange={m => { if (fm !== "all" && fm !== m) { sFm(m); sHCalDay(null); } }} selectedDay={hCalDay} onDayClick={d => { sHCalDay(d); if (d) { const dm = d.slice(0, 7); if (fm !== "all" && fm !== dm) sFm(dm); if (typeof document !== "undefined") { const scrollToDay = () => { const el = document.querySelector(`[data-history-date="${d}"]`); if (el) el.scrollIntoView({ block: "start", behavior: "smooth" }); }; requestAnimationFrame(() => requestAnimationFrame(scrollToDay)); } } }} />{(() => { // Counts only the HIDDEN filters behind the Filter button. The search box is
// right there on screen; counting it made "Filter 1" light up for a plain
// search and read as "something you can't see is suppressing your results".
const activeCount = [hMinAmt, hMaxAmt, hDateFrom, hDateTo, hType !== "all" ? "x" : "", hWallet].filter(Boolean).length; const q = hSearch.trim(); const searching = q !== ""; const clearAll = () => { sHSearch(""); sHMinAmt(""); sHMaxAmt(""); sHDateFrom(""); sHDateTo(""); sHType("all"); sHWallet(""); sHShowFilters(false); }; return <div style={{ marginBottom: 14 }}><div style={{ position: "relative", display: "flex", alignItems: "center", marginBottom: 8 }}><IconSearch size={16} stroke={2.2} style={{ position: "absolute", left: 12, color: searching ? "var(--neg)" : "var(--muted)", pointerEvents: "none" }} /><input value={hSearch} onChange={e => sHSearch(e.target.value)} placeholder="Search note, amount, category, wallet…" aria-label="Search transactions" style={{ ...is, marginBottom: 0, padding: "11px 38px 11px 36px", borderColor: searching ? "var(--neg)" : "var(--border)" }} />{searching && <button onClick={() => sHSearch("")} aria-label="Clear search" style={{ position: "absolute", right: 9, width: 22, height: 22, display: "inline-flex", alignItems: "center", justifyContent: "center", border: "none", borderRadius: "50%", background: "var(--border)", color: "var(--ts)", cursor: "pointer", padding: 0 }}><IconX size={12} stroke={3} /></button>}</div><div style={{ display: "flex", gap: 6, marginBottom: 8, flexWrap: "wrap" }}><button onClick={() => { sBulkMode(v => !v); sBulkSel(new Set()); }} style={{ flex: "1 1 auto", padding: "9px 12px", borderRadius: 10, border: `1.5px solid ${bulkMode ? "var(--neg)" : "var(--border)"}`, background: bulkMode ? "#E07A5F18" : "var(--card)", color: bulkMode ? "var(--neg)" : "var(--muted)", fontFamily: "var(--font-h)", fontSize: 12, fontWeight: 600, cursor: "pointer" }}>Select</button><button onClick={() => sHShowFilters(!hShowFilters)} style={{ flex: "1 1 auto", padding: "9px 12px", borderRadius: 10, border: `1.5px solid ${activeCount > 0 ? "var(--neg)" : "var(--border)"}`, background: activeCount > 0 ? "#E07A5F18" : "var(--card)", color: activeCount > 0 ? "var(--neg)" : "var(--muted)", fontFamily: "var(--font-h)", fontSize: 12, fontWeight: 600, cursor: "pointer", display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 5 }}>Filter{activeCount > 0 && <span style={{ background: "var(--neg)", color: "#fff", borderRadius: "50%", width: 16, height: 16, fontSize: 9, display: "inline-flex", alignItems: "center", justifyContent: "center", fontWeight: 700 }}>{activeCount}</span>}</button>{activeCount > 0 && <button onClick={clearAll} style={{ flex: "1 1 auto", padding: "9px 12px", borderRadius: 10, border: "1.5px solid var(--border)", background: "var(--card)", color: "var(--muted)", fontFamily: "var(--font-h)", fontSize: 11, fontWeight: 600, cursor: "pointer" }}>Clear</button>}<button onClick={() => sHTimeline(v => !v)} title="Timeline view" style={{ padding: "9px 12px", borderRadius: 10, border: `1.5px solid ${hTimeline ? "var(--acc2)" : "var(--border)"}`, background: hTimeline ? "#A78BFA18" : "var(--card)", color: hTimeline ? "var(--acc2)" : "var(--muted)", fontFamily: "var(--font-h)", fontSize: 12, fontWeight: 600, cursor: "pointer", flexShrink: 0, display: "inline-flex", alignItems: "center", justifyContent: "center" }}><Timer size={14} /></button></div>{hShowFilters && <div style={{ ...cc, padding: 14, marginBottom: 8 }}><div style={{ display: "flex", gap: 5, marginBottom: 10, flexWrap: "wrap" }}>{["all", "expense", "income", "transfer", "settlement", "recurring"].map(t => <button key={t} onClick={() => sHType(t)} style={{ padding: "6px 12px", borderRadius: 8, fontSize: 11, fontFamily: "var(--font-h)", fontWeight: 600, border: `1.5px solid ${hType === t ? "var(--acc)" : "var(--border)"}`, background: hType === t ? "#7B8CDE18" : "var(--card)", color: hType === t ? "var(--acc)" : "var(--muted)", cursor: "pointer" }}>{t.charAt(0).toUpperCase() + t.slice(1)}</button>)}</div><div style={{ display: "flex", gap: 5, marginBottom: 12, flexWrap: "wrap" }}><button onClick={() => sHWallet("")} style={{ padding: "6px 12px", borderRadius: 8, fontSize: 11, fontFamily: "var(--font-h)", fontWeight: 600, border: `1.5px solid ${hWallet === "" ? "#2DD4BF" : "var(--border)"}`, background: hWallet === "" ? "#2DD4BF18" : "var(--card)", color: hWallet === "" ? "#2DD4BF" : "var(--muted)", cursor: "pointer" }}>All wallets</button>{wallets.map(w => <button key={w.id} onClick={() => sHWallet(hWallet === w.id ? "" : w.id)} style={{ padding: "6px 12px", borderRadius: 8, fontSize: 11, fontFamily: "var(--font-h)", fontWeight: 600, border: `1.5px solid ${hWallet === w.id ? "#2DD4BF" : "var(--border)"}`, background: hWallet === w.id ? "#2DD4BF18" : "var(--card)", color: hWallet === w.id ? "#2DD4BF" : "var(--muted)", cursor: "pointer" }}>{w.name}</button>)}</div><div style={{ display: "flex", gap: 8, marginBottom: 10 }}><div style={{ flex: 1 }}><label style={{ ...ls, fontSize: 10 }}>Min ₹</label><input type="number" value={hMinAmt} onChange={e => sHMinAmt(e.target.value)} placeholder="0" style={{ ...is, padding: "8px 10px", marginBottom: 0 }} /></div><div style={{ flex: 1 }}><label style={{ ...ls, fontSize: 10 }}>Max ₹</label><input type="number" value={hMaxAmt} onChange={e => sHMaxAmt(e.target.value)} placeholder="∞" style={{ ...is, padding: "8px 10px", marginBottom: 0 }} /></div></div><div style={{ display: "flex", gap: 8 }}><div style={{ flex: 1 }}><label style={{ ...ls, fontSize: 10 }}>From Date</label><input type="date" value={hDateFrom} onChange={e => sHDateFrom(e.target.value)} style={{ ...is, padding: "8px 10px", marginBottom: 0 }} /></div><div style={{ flex: 1 }}><label style={{ ...ls, fontSize: 10 }}>To Date</label><input type="date" value={hDateTo} onChange={e => sHDateTo(e.target.value)} style={{ ...is, padding: "8px 10px", marginBottom: 0 }} /></div></div></div>}{(activeCount > 0 || searching) && <div style={{ fontSize: 11, color: "var(--muted)", fontFamily: "var(--font-h)", textAlign: "center", marginTop: 6, lineHeight: 1.6 }}><span style={{ fontWeight: 700, color: historyItems.length ? "var(--ts)" : "var(--neg)" }}>{historyItems.length} result{historyItems.length !== 1 ? "s" : ""}</span>{searching && " · searching every month"}{historyItems.length === 0 && searching && isAmountQuery(q) && <><br />Amounts match to the nearest rupee. For a range, use Filter → Min ₹ / Max ₹.</>}</div>}</div>; })()}{bulkMode && bulkSel.size > 0 && <div style={{ position: "sticky", top: 0, zIndex: 10, background: "var(--neg)", color: "#fff", padding: "10px 16px", display: "flex", alignItems: "center", justifyContent: "space-between", borderRadius: 10, marginBottom: 8 }}><span style={{ fontFamily: "var(--font-h)", fontSize: 13, fontWeight: 600 }}>{bulkSel.size} selected</span><div style={{ display: "flex", gap: 8 }}><button onClick={() => { [...bulkSel].forEach(id => { const it = historyItems.find(x => x.id === id); if (it) delItem(id, it.type); }); sBulkSel(new Set()); sBulkMode(false); showT(`Deleted ${bulkSel.size} items`, "success"); }} style={{ padding: "6px 14px", border: "none", borderRadius: 8, background: "#fff", color: "var(--neg)", fontFamily: "var(--font-h)", fontSize: 12, fontWeight: 700, cursor: "pointer" }}>Delete {bulkSel.size}</button><button onClick={() => { sBulkMode(false); sBulkSel(new Set()); }} style={{ padding: "6px 12px", border: "1.5px solid rgba(255,255,255,0.5)", borderRadius: 8, background: "transparent", color: "#fff", fontFamily: "var(--font-h)", fontSize: 12, cursor: "pointer" }}>Cancel</button></div></div>}
{renderItems.map(it => { const tlBal = hTimeline ? timelineData[it.id] : null; const hasSB = hTimeline && (it.balBefore !== undefined || it.fromBalBefore !== undefined); const showTL = tlBal || hasSB; const tlWallets = showTL ? (it.type === "transfer" ? [{ id: it.fromWallet }, { id: it.toWallet }] : [{ id: it.type === "expense" ? (it.walletId || "upi_lite") : it.type === "income" ? (it.walletId || "bank") : it.walletId }]) : []; return <div key={it.id} data-history-date={it.date} className={hCalDay === it.date ? "day-selected" : undefined} style={{ position: "relative", ...(hTimeline ? { paddingLeft: 28, marginBottom: 4 } : {}) }}>{hTimeline && <div style={{ position: "absolute", left: 10, top: 0, bottom: 0, width: 2, background: "var(--border)" }} />}{hTimeline && <div style={{ position: "absolute", left: 5, top: 22, width: 12, height: 12, borderRadius: "50%", background: it.type === "expense" ? "var(--neg)" : it.type === "income" ? "var(--pos)" : "var(--acc)", border: "2px solid var(--bg)", zIndex: 1 }} />}<div style={{ display: "flex", alignItems: "stretch", gap: 6 }}>{bulkMode && <div onClick={() => sBulkSel(p => { const n = new Set(p); n.has(it.id) ? n.delete(it.id) : n.add(it.id); return n; })} style={{ display: "flex", alignItems: "center", padding: "0 4px", cursor: "pointer", flexShrink: 0 }}><div style={{ width: 20, height: 20, borderRadius: 5, border: `2px solid ${bulkSel.has(it.id) ? "var(--neg)" : "var(--border)"}`, background: bulkSel.has(it.id) ? "var(--neg)" : "var(--card)", display: "flex", alignItems: "center", justifyContent: "center" }}>{bulkSel.has(it.id) && <span style={{ color: "#fff", fontSize: 11, fontWeight: 700 }}>✓</span>}</div></div>}<div style={{ flex: 1, minWidth: 0 }}><TxCard item={it} categories={cats} incomeSources={isrc} events={evs} onDelete={askDeleteTx} onEdit={openEditTx} recurringCats={recCats} wallets={wallets} />{showTL && <div style={{ display: "flex", gap: 6, flexWrap: "wrap", padding: "0 4px 10px 4px", marginTop: -4 }}>{tlWallets.map(tw => { const wName = wallets.find(w => w.id === tw.id)?.name || tw.id; let bef, aft; if (it.type === "transfer" && it.fromBalBefore !== undefined) { bef = tw.id === it.fromWallet ? it.fromBalBefore : (it.toBalBefore ?? 0); aft = tw.id === it.fromWallet ? roundMoney(it.fromBalBefore - it.amount) : roundMoney((it.toBalBefore ?? 0) + it.amount); } else if (it.balBefore !== undefined) { bef = it.balBefore; aft = roundMoney(it.balBefore + (it.type === "expense" ? -it.amount : it.amount)); } else { bef = tlBal?.before[tw.id] ?? 0; aft = tlBal?.after[tw.id] ?? 0; } return <div key={tw.id} style={{ fontSize: 10, fontFamily: "var(--font-h)", color: "var(--muted)", background: "var(--bg)", borderRadius: 6, padding: "3px 8px", display: "inline-flex", alignItems: "center", gap: 5, border: "1px solid var(--border)" }}><span style={{ fontWeight: 600, color: "var(--ts)", fontSize: 9 }}>{wName}</span><span>{fmt(bef)}</span><span style={{ opacity: 0.4, fontSize: 9 }}>→</span><span style={{ fontWeight: 700, color: bef > aft ? "var(--neg)" : bef < aft ? "var(--pos)" : "var(--muted)" }}>{fmt(aft)}</span></div>; })}</div>}</div></div></div>; })}{historyItems.length === 0 && <div style={{ textAlign: "center", padding: "60px 20px", color: "var(--muted)", fontSize: 14, lineHeight: 1.8 }}>{flt.expenses.length === 0 && flt.incomes.length === 0 ? <><div style={{ marginBottom: 12 }}><ClipboardText size={32} color="var(--muted)" /></div><div style={{ fontFamily: "var(--font-h)", fontSize: 15, fontWeight: 600, color: "var(--ts)", marginBottom: 6 }}>No transactions yet</div><div style={{ fontSize: 12, marginBottom: 20 }}>Log expenses, income, and transfers<br />to see your spending history here.</div><button onClick={() => sTab("add")} style={{ padding: "12px 28px", border: "none", borderRadius: 12, background: "var(--neg)", color: "#fff", fontFamily: "var(--font-h)", fontSize: 13, fontWeight: 700, cursor: "pointer" }}>+ Add First Transaction</button></> : hSearch.trim() ? <><div style={{ marginBottom: 10 }}><IconSearch size={28} stroke={1.8} color="var(--muted)" /></div><div style={{ fontFamily: "var(--font-h)", fontSize: 14.5, fontWeight: 700, color: "var(--ts)", marginBottom: 6 }}>No match for “{hSearch.trim()}”</div><div style={{ fontSize: 12, lineHeight: 1.7 }}>Searched notes, amounts, categories,<br />wallets and events across every month.</div></> : "No results match your filters."}</div>}</div>}

      {tab === "settings" && <div className="pe" style={{ paddingTop: 8 }}>
        <div style={{ ...cc, padding: "16px 18px", marginBottom: 14, display: "flex", alignItems: "center", justifyContent: "space-between" }}><div><div style={{ fontFamily: "var(--font-h)", fontSize: 13, color: "var(--text)", fontWeight: 600 }}>{dm ? <Moon size={16} weight="bold" /> : <Sun size={16} weight="bold" />} Dark Mode</div><div style={{ fontSize: 11, color: "var(--muted)", marginTop: 2 }}>{dm ? "Dark" : "Light"}</div></div><div onClick={() => sDm(!dm)} style={{ width: 48, height: 26, borderRadius: 13, background: dm ? "var(--neg)" : "var(--border)", cursor: "pointer", position: "relative" }}><div style={{ width: 20, height: 20, borderRadius: "50%", background: "#fff", position: "absolute", top: 3, left: dm ? 25 : 3, transition: "left 0.2s", boxShadow: "0 1px 3px rgba(0,0,0,0.15)" }} /></div></div>
        <div style={{ ...cc, padding: "14px 20px", marginBottom: 14, borderLeft: "3px solid var(--warn)" }}><div onClick={() => sWalletsMgrOpen(v => !v)} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer" }}><div style={{ display: "flex", alignItems: "center", gap: 8 }}><Wallet size={16} weight="fill" /><div style={{ fontFamily: "var(--font-h)", fontSize: 13, color: "var(--warn)", letterSpacing: "0.5px", fontWeight: 700 }}>Wallets</div></div><span style={{ fontSize: 11, color: "var(--warn)", fontWeight: 700 }}>{walletsMgrOpen ? "▲" : "▼"}</span></div>{walletsMgrOpen && <div style={{ marginTop: 16 }}><p style={{ fontSize: 11, color: "var(--muted)", marginBottom: 12, lineHeight: 1.6 }}>Add custom wallets (GPay, Credit Card, FD…), or remove one you don't use — the built-in UPI Lite, Bank and Cash included. A wallet can go once it has no transactions and a zero balance.</p>{wallets.map(w => <div key={w.id} style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 10px", background: "var(--bg)", borderRadius: 10, marginBottom: 6, border: `1px solid ${tint(w.color, "30")}` }}><div style={{ width: 10, height: 10, borderRadius: "50%", background: w.color, flexShrink: 0 }} />{editingCat?.id === ("wallet_" + w.id) ? <input value={editingCat.name} onChange={e => sEditingCat(p => ({ ...p, name: e.target.value }))} onBlur={() => { if (editingCat.name.trim()) { sWallets(p => p.map(x => x.id === w.id ? { ...x, name: editingCat.name.trim() } : x)); } sEditingCat(null); }} onKeyDown={e => { if (e.key === "Enter") e.target.blur(); if (e.key === "Escape") sEditingCat(null); }} autoFocus style={{ flex: 1, padding: "4px 8px", borderRadius: 6, border: "1.5px solid var(--warn)", background: "var(--bg)", color: "var(--text)", fontSize: 12, fontFamily: "var(--font-h)", outline: "none" }} /> : <span style={{ flex: 1, fontSize: 12, fontFamily: "var(--font-h)", color: "var(--text)", fontWeight: 500 }}>{w.name}{w.desc ? <span style={{ color: "var(--muted)", fontWeight: 400, marginLeft: 4 }}>· {w.desc}</span> : null}</span>}<button onClick={() => sEditingCat({ id: "wallet_" + w.id, name: w.name })} style={{ background: "none", border: "none", color: "var(--muted)", cursor: "pointer", fontSize: 12, padding: "2px 4px", opacity: 0.6 }}>✏</button>{wallets.length > 1 && <button aria-label={`Remove ${w.name}`} title="Remove wallet" onClick={() => askRemoveWallet(w)} style={{ background: "none", border: "none", color: "var(--muted)", cursor: "pointer", fontSize: 14, padding: "2px 6px", opacity: 0.5 }}>✕</button>}</div>)}<div style={{ borderTop: "1px solid var(--border)", marginTop: 12, paddingTop: 12 }}><label style={{ ...ls, fontSize: 10 }}>Add Wallet</label><div style={{ display: "flex", gap: 6, marginBottom: 8 }}><input value={newWalletName} onChange={e => sNewWalletName(e.target.value)} placeholder="Name (e.g. GPay)…" style={{ ...is, flex: 1, padding: "8px 10px", marginBottom: 0 }} /><input type="color" value={newWalletColor} onChange={e => sNewWalletColor(e.target.value)} style={{ width: 42, height: 42, border: "none", cursor: "pointer", borderRadius: 8, flexShrink: 0 }} /></div><label style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 8, fontSize: 11, color: "var(--muted)", fontFamily: "var(--font-h)", cursor: "pointer" }}><input type="checkbox" checked={newWalletUL} onChange={e => sNewWalletUL(e.target.checked)} style={{ cursor: "pointer" }} />UPI Lite-style (spend-only, ₹5K cap)</label><button onClick={() => { if (!newWalletName.trim()) return; const id = "w_" + newWalletName.trim().toLowerCase().replace(/\s+/g, "_") + "_" + Date.now().toString(36); sWallets(p => [...p, { id, name: newWalletName.trim(), color: newWalletColor, neon: newWalletColor, desc: newWalletUL ? "spend-only · ₹5000 cap" : "", upiLite: newWalletUL || undefined }]); sNewWalletName(""); sNewWalletColor("#A78BFA"); sNewWalletUL(false); showT(newWalletName.trim() + " wallet added", "success"); }} style={{ width: "100%", padding: "10px", border: "none", borderRadius: 10, background: "var(--warn)", color: "#000", fontFamily: "var(--font-h)", fontSize: 12, fontWeight: 700, cursor: "pointer" }}>+ Add Wallet</button></div></div>}</div>
        <div style={{ ...cc, padding: "14px 20px", marginBottom: 14, borderLeft: "3px solid var(--acc)", background: budgetSettingsOpen ? (dm ? "#7B8CDE0a" : "#7B8CDE08") : "var(--card)" }}><div onClick={() => sBudgetSettingsOpen(v => !v)} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer" }}><div style={{ display: "flex", alignItems: "center", gap: 8 }}><Target size={16} weight="fill" /><div style={{ fontFamily: "var(--font-h)", fontSize: 13, color: "var(--acc)", letterSpacing: "0.5px", fontWeight: 700 }}>Budgets</div></div><span style={{ fontSize: 11, color: "var(--acc)", fontWeight: 700 }}>{budgetSettingsOpen ? "▲" : "▼"}</span></div>{budgetSettingsOpen && <div style={{ marginTop: 16 }}>
          {/* Period, overall cap and rollover apply to EVERY line below, so they
              come first — the per-category numbers mean something different
              depending on all three. */}
          <div style={{ fontFamily: "var(--font-m)", fontSize: 9, letterSpacing: "0.16em", textTransform: "uppercase", color: "var(--muted)", marginBottom: 8 }}>Budget period</div>
          <div style={{ display: "flex", gap: 6, marginBottom: 14 }}>{BUDGET_PERIODS.map(pd => { const on = budgetCfg.period === pd; return <button key={pd} onClick={() => sBudgetCfg(c => ({ ...c, period: pd }))} style={{ flex: 1, padding: "8px", borderRadius: 10, fontSize: 12, fontFamily: "var(--font-h)", fontWeight: on ? 700 : 500, cursor: "pointer", border: `1.5px solid ${on ? "var(--acc)" : "var(--border)"}`, background: on ? tint("#7B8CDE", "1A") : "var(--card)", color: on ? "var(--acc)" : "var(--muted)", textTransform: "capitalize" }}>{pd}</button>; })}</div>

          <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12 }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 12, fontFamily: "var(--font-h)", fontWeight: 600, color: "var(--text)" }}>Overall cap</div>
              <div style={{ fontSize: 10.5, color: "var(--muted)", fontFamily: "var(--font-b)", marginTop: 1 }}>All spending, not just budgeted categories</div>
            </div>
            <input type="number" min="0" value={budgetCfg.total || ""} onChange={e => { const v = parseFloat(e.target.value) || 0; sBudgetCfg(c => ({ ...c, total: v > 0 ? v : 0 })); }} placeholder="₹ cap" style={{ width: 90, padding: "7px 10px", borderRadius: 8, border: `1.5px solid ${budgetCfg.total ? "var(--acc)" : "var(--border)"}`, background: "var(--bg)", color: "var(--text)", fontSize: 12, fontFamily: "var(--font-h)", textAlign: "right", outline: "none" }} />
          </div>

          <div onClick={() => sBudgetCfg(c => ({ ...c, rollover: !c.rollover }))} style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 16, cursor: "pointer" }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 12, fontFamily: "var(--font-h)", fontWeight: 600, color: "var(--text)" }}>Roll unspent budget over</div>
              <div style={{ fontSize: 10.5, color: "var(--muted)", fontFamily: "var(--font-b)", marginTop: 1 }}>Adds last {budgetCfg.period === "weekly" ? "week" : budgetCfg.period === "yearly" ? "year" : "month"}&apos;s leftover, capped at one period</div>
            </div>
            <div role="switch" aria-checked={budgetCfg.rollover} style={{ width: 40, height: 22, borderRadius: 11, background: budgetCfg.rollover ? "var(--acc)" : "var(--border)", position: "relative", flexShrink: 0, transition: "background 0.15s" }}><div style={{ width: 16, height: 16, borderRadius: "50%", background: "#fff", position: "absolute", top: 3, left: budgetCfg.rollover ? 21 : 3, transition: "left 0.15s" }} /></div>
          </div>
          <div style={{ height: 1, background: "var(--border)", marginBottom: 14 }} />
          <p style={{ fontSize: 11, color: "var(--muted)", marginBottom: 14, lineHeight: 1.6 }}>{budgetPeriodLabel(budgetCfg.period).replace("This ", "Per ")} spending limits per category. Leave 0 or empty for no limit.</p>{cats.map(c => { const lim = budgets[c.id] || ""; return <div key={c.id} style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 8 }}><DI2 id={c.id} accent={c.neon || c.color} size={16} /><span style={{ flex: 1, fontSize: 12, fontFamily: "var(--font-h)", color: "var(--text)", fontWeight: 500 }}>{c.name}</span><input type="number" min="0" value={lim} onChange={e => { const v = parseFloat(e.target.value) || 0; const nb = { ...budgets }; if (v <= 0) delete nb[c.id]; else nb[c.id] = v; sBudgets(nb); }} placeholder="₹ limit" style={{ width: 90, padding: "7px 10px", borderRadius: 8, border: `1.5px solid ${budgets[c.id] ? "var(--acc)" : "var(--border)"}`, background: "var(--bg)", color: "var(--text)", fontSize: 12, fontFamily: "var(--font-b)", textAlign: "right", outline: "none", boxSizing: "border-box" }} /></div>; })}{Object.keys(budgets).length > 0 && <button onClick={() => sBudgets({})} style={{ width: "100%", marginTop: 8, padding: "9px", border: "1.5px solid var(--danger)", borderRadius: 10, background: "#D4726A12", color: "var(--danger)", fontFamily: "var(--font-h)", fontSize: 12, cursor: "pointer", fontWeight: 600 }}>Clear All Budgets</button>}</div>}</div>
        <div style={{ ...cc, padding: "14px 20px", marginBottom: 14, borderLeft: "3px solid var(--gold)", background: goalSettingsOpen ? (dm ? "#C9A96E0a" : "#C9A96E08") : "var(--card)" }}><div onClick={() => sGoalSettingsOpen(v => !v)} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer" }}><div style={{ display: "flex", alignItems: "center", gap: 8 }}><Trophy size={16} weight="fill" /><div style={{ fontFamily: "var(--font-h)", fontSize: 13, color: "var(--gold)", letterSpacing: "0.5px", fontWeight: 700 }}>Savings Goals</div></div><span style={{ fontSize: 11, color: "var(--gold)", fontWeight: 700 }}>{goalSettingsOpen ? "▲" : "▼"}</span></div>{goalSettingsOpen && <div style={{ marginTop: 16 }}><p style={{ fontSize: 11, color: "var(--muted)", marginBottom: 14, lineHeight: 1.6 }}>Set money aside toward a target. Contributions are markers only — they never move wallet balances. Goals follow you across devices once cloud sync is on.</p>{goals.map(g => { const p = goalProgress(g); const bc = p.done ? "var(--pos)" : "var(--gold)"; const amtStr = goalAddAmt[g.id] || ""; const applyAmt = (sign) => { const v = roundMoney(parseFloat(amtStr) || 0); if (v <= 0) return; const next = roundMoney(Math.max(0, p.saved + sign * v)); sGoals(prev => prev.map(x => x.id === g.id ? { ...x, saved: next, updatedAt: new Date().toISOString() } : x)); sGoalAddAmt(prev => ({ ...prev, [g.id]: "" })); const np = goalProgress({ ...g, saved: next }); showT(sign > 0 ? (np.done ? `${g.name} complete! 🎉` : `${fmt(v)} set aside for ${g.name} — ${np.pct}%`) : `${fmt(v)} taken back from ${g.name}`, sign > 0 ? "success" : "info"); }; return <div key={g.id} style={{ padding: "10px 12px", background: "var(--bg)", borderRadius: 10, marginBottom: 8, border: "1px solid var(--border)" }}><div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 6 }}><div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}><span style={{ fontSize: 12.5, fontFamily: "var(--font-h)", color: "var(--text)", fontWeight: 700, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{g.name}</span>{p.done && <span style={{ fontSize: 9, fontFamily: "var(--font-h)", fontWeight: 700, color: "var(--pos)", background: "#6BAA7515", padding: "1px 5px", borderRadius: 3, flexShrink: 0 }}>DONE</span>}</div><div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}><span style={{ fontSize: 11, fontFamily: "var(--font-h)", color: bc, fontWeight: 700 }}>{fmt(p.saved)} / {fmt(p.target)}</span><button title={`Delete goal ${g.name}`} onClick={() => { sGoals(prev => prev.filter(x => x.id !== g.id)); showT(`${g.name} goal deleted`, "info"); }} style={{ background: "none", border: "none", color: "var(--muted)", cursor: "pointer", fontSize: 14, opacity: 0.5, padding: "2px 4px" }}>✕</button></div></div><div style={{ height: 5, borderRadius: 3, background: "var(--border)", overflow: "hidden", marginBottom: 6 }}><div style={{ height: "100%", width: `${p.pct}%`, background: bc, borderRadius: 3 }} /></div><div style={{ fontSize: 9.5, color: p.overdue ? "var(--danger)" : "var(--muted)", fontFamily: "var(--font-h)", fontWeight: 600, marginBottom: p.done ? 0 : 8 }}>{p.done ? `Target reached${p.saved > p.target ? ` — ${fmt(roundMoney(p.saved - p.target))} over` : ""}` : p.overdue ? `Target date passed — ${fmt(p.remaining)} still to go` : p.perMonth !== null ? `${fmt(p.remaining)} to go · ${fmt(p.perMonth)}/mo by ${new Date(p.targetDate + "T00:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}` : `${fmt(p.remaining)} to go`}</div>{!p.done && <div style={{ display: "flex", gap: 6 }}><input type="number" min="0" inputMode="decimal" value={amtStr} onChange={e => sGoalAddAmt(prev => ({ ...prev, [g.id]: e.target.value }))} placeholder="₹ amount" style={{ flex: 1, minWidth: 0, padding: "7px 10px", borderRadius: 8, border: "1.5px solid var(--border)", background: "var(--card)", color: "var(--text)", fontSize: 12, fontFamily: "var(--font-b)", outline: "none", boxSizing: "border-box" }} /><button onClick={() => applyAmt(1)} style={{ padding: "7px 12px", border: "none", borderRadius: 8, background: "var(--gold)", color: "#000", fontFamily: "var(--font-h)", fontSize: 11, fontWeight: 700, cursor: "pointer", flexShrink: 0 }}>+ Set aside</button>{p.saved > 0 && <button onClick={() => applyAmt(-1)} style={{ padding: "7px 10px", border: "1.5px solid var(--border)", borderRadius: 8, background: "var(--card)", color: "var(--muted)", fontFamily: "var(--font-h)", fontSize: 11, fontWeight: 600, cursor: "pointer", flexShrink: 0 }}>− Take back</button>}</div>}</div>; })}<div style={{ borderTop: goals.length ? "1px solid var(--border)" : "none", marginTop: goals.length ? 12 : 0, paddingTop: goals.length ? 12 : 0 }}><label style={{ ...ls, fontSize: 10 }}>New Goal</label><input value={newGoalName} onChange={e => sNewGoalName(e.target.value)} placeholder="Name (e.g. Goa trip, iPhone)…" style={{ ...is, padding: "8px 10px", marginBottom: 6 }} /><div style={{ display: "flex", gap: 6, marginBottom: 8 }}><input type="number" min="0" inputMode="decimal" value={newGoalTarget} onChange={e => sNewGoalTarget(e.target.value)} placeholder="₹ target" style={{ ...is, flex: 1, minWidth: 0, padding: "8px 10px", marginBottom: 0 }} /><input type="date" value={newGoalDate} onChange={e => sNewGoalDate(e.target.value)} title="Target date (optional)" style={{ ...is, flex: 1, minWidth: 0, padding: "8px 10px", marginBottom: 0 }} /></div><button onClick={() => { const t = roundMoney(parseFloat(newGoalTarget) || 0); const nm = newGoalName.trim(); if (!nm || t <= 0) { showT("Give the goal a name and a target above ₹0", "error"); return; } sGoals(p => [...p, { id: uid(), name: nm, target: t, saved: 0, targetDate: newGoalDate || null, createdAt: new Date().toISOString() }]); sNewGoalName(""); sNewGoalTarget(""); sNewGoalDate(""); showT(`Goal "${nm}" created — ${fmt(t)} target`, "success"); }} style={{ width: "100%", padding: "10px", border: "none", borderRadius: 10, background: "var(--gold)", color: "#000", fontFamily: "var(--font-h)", fontSize: 12, fontWeight: 700, cursor: "pointer" }}>+ Add Goal</button></div></div>}</div>
        <div style={{ ...cc, padding: "14px 20px", marginBottom: 14, borderLeft: "3px solid var(--pos)" }}><div onClick={() => sAutoRulesOpen(v => !v)} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer" }}><div style={{ display: "flex", alignItems: "center", gap: 8 }}><Lightning size={16} weight="fill" /><div style={{ fontFamily: "var(--font-h)", fontSize: 13, color: "var(--pos)", letterSpacing: "0.5px", fontWeight: 700 }}>Autocategorize Rules</div></div><span style={{ fontSize: 11, color: "var(--pos)", fontWeight: 700 }}>{autoRulesOpen ? "▲" : "▼"}</span></div>{autoRulesOpen && <div style={{ marginTop: 16 }}><p style={{ fontSize: 11, color: "var(--muted)", marginBottom: 12, lineHeight: 1.6 }}>When note matches a keyword, category is set automatically.</p>{autoRules.map((r, i) => <div key={i} style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}><span style={{ fontSize: 12, fontFamily: "var(--font-h)", flex: 1, color: "var(--text)", fontWeight: 500 }}>"{r.keyword}" → {cats.find(c => c.id === r.categoryId)?.name || r.categoryId}</span><button onClick={() => sAutoRules(p => p.filter((_, j) => j !== i))} style={{ background: "none", border: "none", color: "var(--muted)", cursor: "pointer", fontSize: 14, opacity: 0.5, padding: "2px 4px" }}>✕</button></div>)}<div style={{ display: "flex", gap: 6, marginTop: 10 }}><input value={newRuleKw} onChange={e => sNewRuleKw(e.target.value)} placeholder="keyword…" style={{ ...is, flex: 1, padding: "8px 10px", marginBottom: 0 }} /><select value={newRuleCat} onChange={e => sNewRuleCat(e.target.value)} style={{ flex: 1, padding: "8px 10px", borderRadius: 10, border: "1.5px solid var(--border)", background: "var(--bg)", color: "var(--text)", fontSize: 12, fontFamily: "var(--font-h)", outline: "none" }}><option value="">Pick category</option>{cats.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select><button onClick={() => { if (!newRuleKw.trim() || !newRuleCat) return; sAutoRules(p => [...p, { keyword: newRuleKw.trim().toLowerCase(), categoryId: newRuleCat }]); sNewRuleKw(""); sNewRuleCat(""); }} style={{ padding: "8px 14px", border: "none", borderRadius: 10, background: "var(--pos)", color: "#fff", fontFamily: "var(--font-h)", fontSize: 12, fontWeight: 600, cursor: "pointer" }}>Add</button></div></div>}</div>
        <div style={{ ...cc, padding: "14px 20px", marginBottom: 14, borderLeft: "3px solid var(--gold)", background: reportOpen ? (dm ? "#C9A96E0a" : "#C9A96E08") : "var(--card)" }}>
          <div onClick={() => { if (!reportOpen) loadReportSchedule(); sReportOpen(v => !v); }} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <Envelope size={16} weight="fill" />
              <div style={{ fontFamily: "var(--font-h)", fontSize: 13, color: "var(--gold)", letterSpacing: "0.5px", fontWeight: 700 }}>Email Reports</div>
            </div>
            <span style={{ fontSize: 11, color: "var(--gold)", fontWeight: 700 }}>{reportOpen ? "▲" : "▼"}</span>
          </div>
          {reportOpen && <div style={{ marginTop: 16 }}>
            {!SB_ENABLED && <div style={{ fontSize: 12, color: "var(--warn)", marginBottom: 12, fontFamily: "var(--font-h)", fontWeight: 600, background: "#FBBF2412", borderRadius: 8, padding: "8px 12px" }}>⚠️ Configure Supabase first</div>}

            {/* Email */}
            <label style={{ display: "block", fontSize: 11, fontWeight: 600, color: "var(--muted)", letterSpacing: "1px", marginBottom: 6, textTransform: "uppercase" }}>Email</label>
            <input type="email" value={reportEmail} onChange={e => sReportEmail(e.target.value)} placeholder="you@email.com" style={{ width: "100%", padding: "11px 14px", borderRadius: 10, border: "1.5px solid var(--border)", background: "var(--bg)", color: "var(--text)", fontSize: 13, fontFamily: "var(--font-b)", outline: "none", boxSizing: "border-box", marginBottom: 14 }} />

            {/* Frequency */}
            <label style={{ display: "block", fontSize: 11, fontWeight: 600, color: "var(--muted)", letterSpacing: "1px", marginBottom: 6, textTransform: "uppercase" }}>Frequency</label>
            <div style={{ display: "flex", gap: 6, marginBottom: reportFreq === "custom" ? 8 : 14, flexWrap: "wrap" }}>
              {["weekly", "monthly", "quarterly", "custom"].map(f => <button key={f} onClick={() => sReportFreq(f)} style={{ flex: 1, padding: "9px 4px", borderRadius: 10, fontSize: 11, fontFamily: "var(--font-h)", fontWeight: 600, border: `1.5px solid ${reportFreq === f ? "var(--gold)" : "var(--border)"}`, background: reportFreq === f ? "#C9A96E18" : "var(--card)", color: reportFreq === f ? "var(--gold)" : "var(--muted)", cursor: "pointer", minWidth: 60 }}>{f.charAt(0).toUpperCase() + f.slice(1)}</button>)}
            </div>
            {reportFreq === "custom" && <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 14, padding: "10px 14px", background: "var(--bg)", borderRadius: 10, border: "1px solid var(--border)" }}>
              <span style={{ fontSize: 13, color: "var(--muted)", fontFamily: "var(--font-h)" }}>Every</span>
              <input type="number" min="1" max="365" value={reportCustomDays} onChange={e => sReportCustomDays(Number(e.target.value))} style={{ width: 60, padding: "6px 10px", borderRadius: 8, border: "1.5px solid var(--gold)", background: "var(--bg)", color: "var(--gold)", fontSize: 14, fontWeight: 700, fontFamily: "var(--font-h)", textAlign: "center", outline: "none" }} />
              <span style={{ fontSize: 13, color: "var(--muted)", fontFamily: "var(--font-h)" }}>days</span>
            </div>}

            {reportFreq === "weekly" && <>
              <label style={{ display: "block", fontSize: 11, fontWeight: 600, color: "var(--muted)", letterSpacing: "1px", marginBottom: 6, textTransform: "uppercase" }}>Send Day</label>
              <div style={{ display: "flex", gap: 5, marginBottom: 14 }}>
                {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d, i) => <button key={i} onClick={() => sReportSendDow(i)} style={{ flex: 1, padding: "8px 2px", borderRadius: 8, fontSize: 11, fontFamily: "var(--font-h)", fontWeight: 600, border: `1.5px solid ${reportSendDow === i ? "var(--gold)" : "var(--border)"}`, background: reportSendDow === i ? "#C9A96E18" : "var(--card)", color: reportSendDow === i ? "var(--gold)" : "var(--muted)", cursor: "pointer" }}>{d}</button>)}
              </div>
            </>}

            {(reportFreq === "monthly" || reportFreq === "quarterly") && <>
              <label style={{ display: "block", fontSize: 11, fontWeight: 600, color: "var(--muted)", letterSpacing: "1px", marginBottom: 6, textTransform: "uppercase" }}>Send on Day of Month</label>
              <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 14, padding: "10px 14px", background: "var(--bg)", borderRadius: 10, border: "1px solid var(--border)" }}>
                <span style={{ fontSize: 13, color: "var(--muted)", fontFamily: "var(--font-h)" }}>Day</span>
                <input type="number" min="1" max="31" value={reportSendDom} onChange={e => sReportSendDom(Math.min(31, Math.max(1, Number(e.target.value))))} style={{ width: 60, padding: "6px 10px", borderRadius: 8, border: "1.5px solid var(--gold)", background: "var(--bg)", color: "var(--gold)", fontSize: 14, fontWeight: 700, fontFamily: "var(--font-h)", textAlign: "center", outline: "none" }} />
                <span style={{ fontSize: 13, color: "var(--muted)", fontFamily: "var(--font-h)" }}>of each month</span>
              </div>
            </>}

            {/* Send Time */}
            <label style={{ display: "block", fontSize: 11, fontWeight: 600, color: "var(--muted)", letterSpacing: "1px", marginBottom: 6, textTransform: "uppercase" }}>Send Time (IST)</label>
            <select value={reportSendHour} onChange={e => sReportSendHour(Number(e.target.value))} style={{ width: "100%", padding: "11px 14px", borderRadius: 10, border: "1.5px solid var(--border)", background: "var(--bg)", color: "var(--text)", fontSize: 13, fontFamily: "var(--font-h)", outline: "none", marginBottom: 14, cursor: "pointer" }}>
              {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{h === 0 ? "12:00 AM" : h < 12 ? `${h}:00 AM` : h === 12 ? "12:00 PM" : `${h - 12}:00 PM`} IST</option>)}
            </select>

            {/* Content */}
            <label style={{ display: "block", fontSize: 11, fontWeight: 600, color: "var(--muted)", letterSpacing: "1px", marginBottom: 8, textTransform: "uppercase" }}>Include in Report</label>
            <div style={{ display: "flex", flexDirection: "column", gap: 6, marginBottom: 14 }}>
              {[["Expenses", reportIncExp, sReportIncExp], ["Incomes", reportIncInc, sReportIncInc], ["Transfers", reportIncTr, sReportIncTr]].map(([label, val, setter]) => (
                <div key={label} onClick={() => setter(v => !v)} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "9px 12px", background: "var(--bg)", borderRadius: 10, border: `1px solid ${val ? "#C9A96E44" : "var(--border)"}`, cursor: "pointer" }}>
                  <span style={{ fontSize: 13, fontFamily: "var(--font-h)", fontWeight: 600, color: "var(--text)" }}>{label}</span>
                  <div style={{ width: 38, height: 20, borderRadius: 10, background: val ? "var(--gold)" : "var(--border)", position: "relative", flexShrink: 0 }}><div style={{ width: 14, height: 14, borderRadius: "50%", background: "#fff", position: "absolute", top: 3, left: val ? 21 : 3, transition: "left 0.2s" }} /></div>
                </div>
              ))}
            </div>

            {/* Category filter */}
            <label style={{ display: "block", fontSize: 11, fontWeight: 600, color: "var(--muted)", letterSpacing: "1px", marginBottom: 8, textTransform: "uppercase" }}>Categories <span style={{ fontWeight: 400, textTransform: "none", fontSize: 10 }}>(empty = all)</span></label>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 14 }}>
              {cats.map(c => { const on = reportSelCats.includes(c.id); return <button key={c.id} onClick={() => sReportSelCats(p => on ? p.filter(x => x !== c.id) : [...p, c.id])} style={{ padding: "6px 12px", borderRadius: 8, fontSize: 11, fontFamily: "var(--font-h)", fontWeight: 600, border: `1.5px solid ${on ? c.color : "var(--border)"}`, background: on ? tint(c.color, "22") : "var(--card)", color: on ? c.color : "var(--muted)", cursor: "pointer" }}>{c.name}</button>; })}
            </div>

            {/* Active + Save */}
            <div onClick={() => sReportActive(v => !v)} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12, padding: "10px 12px", background: "var(--bg)", borderRadius: 10, border: "1px solid var(--border)", cursor: "pointer" }}>
              <span style={{ fontSize: 13, fontFamily: "var(--font-h)", fontWeight: 600, color: "var(--text)" }}>Active</span>
              <div style={{ width: 44, height: 24, borderRadius: 12, background: reportActive ? "var(--gold)" : "var(--border)", position: "relative", flexShrink: 0 }}><div style={{ width: 18, height: 18, borderRadius: "50%", background: "#fff", position: "absolute", top: 3, left: reportActive ? 23 : 3, transition: "left 0.2s", boxShadow: "0 1px 3px rgba(0,0,0,0.2)" }} /></div>
            </div>
            <button onClick={saveReportSchedule} disabled={reportSaving} style={{ width: "100%", padding: "12px", border: "none", borderRadius: 10, background: reportSaving ? "#C9A96E88" : "var(--gold)", color: "#1a1a1a", fontFamily: "var(--font-h)", fontSize: 13, fontWeight: 700, cursor: reportSaving ? "not-allowed" : "pointer", marginBottom: 8 }}>{reportSaving ? "Saving…" : "Save Report Schedule"}</button>
            {reportScheduleId && <button onClick={async () => {
              if (!SB_ENABLED) return;
              sReportSaving(true);
              try {
                const r = await fetch("/api/send-now", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ supabase_url: SB_URL, anon_key: SB_KEY }),
                });
                const d = await r.json().catch(() => ({}));
                if (r.ok) showT(`Email sent to ${d.sentTo}`, "success");
                else showT(d.error || `Send failed (${r.status})`, "error");
              } catch { showT("Send failed — check connection", "error"); }
              sReportSaving(false);
            }} disabled={reportSaving} style={{ width: "100%", padding: "10px", border: "1.5px solid var(--acc)", borderRadius: 10, background: "#7B8CDE12", color: "var(--acc)", fontFamily: "var(--font-h)", fontSize: 12, fontWeight: 600, cursor: reportSaving ? "not-allowed" : "pointer" }}><Envelope size={13} weight="fill" style={{ marginRight: 5 }} />Send Now</button>}
          </div>}
        </div>
        <div style={{ ...cc, padding: 20, marginBottom: 14 }}>
          <div style={{ fontFamily: "var(--font-h)", fontSize: 12, color: "var(--muted)", marginBottom: 14, letterSpacing: "0.5px", fontWeight: 600 }}>Recurring ({rec.length})</div>
          {subSuggestions.length > 0 && <div style={{ marginBottom: 14, padding: "12px 14px", background: "var(--bg)", borderRadius: 10, border: "1px dashed var(--acc2)" }}><div onClick={() => sSubSugOpen(o => !o)} style={{ fontSize: 11, fontFamily: "var(--font-h)", fontWeight: 700, color: "var(--acc2)", marginBottom: subSugOpen ? 8 : 0, cursor: "pointer", display: "flex", justifyContent: "space-between", alignItems: "center" }}><span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}><Lightbulb size={12} weight="fill" />Possible recurring patterns ({subSuggestions.length})</span><span style={{ fontSize: 10, opacity: 0.7 }}>{subSugOpen ? "▲" : "▼"}</span></div>{subSugOpen && subSuggestions.map(s => { const c = cats.find(x => x.id === s.categoryId) || { name: s.categoryId, color: "#999" }; return <div key={s.name} style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}><div style={{ flex: 1, minWidth: 0 }}><div style={{ fontSize: 12, fontFamily: "var(--font-h)", fontWeight: 600, color: "var(--text)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{s.name}</div><div style={{ fontSize: 10, color: "var(--muted)" }}>{s.count}× in 90d · avg {fmt(s.avgAmt)} · {c.name}</div></div><button onClick={() => { addRec({ id: uid(), name: s.name, amount: s.avgAmt, categoryId: s.categoryId, walletId: s.walletId, frequency: "monthly", dayOfMonth: new Date().getDate(), startDate: localDateKey(), active: true }); showT(s.name + " added to recurring", "success"); }} style={{ padding: "5px 10px", border: "1.5px solid var(--acc2)", borderRadius: 8, background: "#A78BFA12", color: "var(--acc2)", fontFamily: "var(--font-h)", fontSize: 11, fontWeight: 600, cursor: "pointer", flexShrink: 0 }}>Promote ›</button></div>; })}</div>}
          {rec.length === 0 && <p style={{ fontSize: 12, color: "var(--muted)", textAlign: "center", padding: "12px 0", fontStyle: "italic" }}>No recurring expenses set up yet.</p>}
          {(recAllOpen ? rec : rec.slice(0, 3)).map(r => {
            const rInc = isRecIncome(r);
            const rc = resolveRecCategory(r.categoryId, rInc ? [isrc] : [RC, recCats], r.categoryName);
            const ordSuf = n => { const v = n % 100; if (v >= 11 && v <= 13) return "th"; const u = n % 10; return u === 1 ? "st" : u === 2 ? "nd" : u === 3 ? "rd" : "th"; };
            const fl = r.frequency === "monthly" ? `Every month on the ${r.dayOfMonth}${ordSuf(r.dayOfMonth)}` : r.frequency === "yearly" ? `Yearly on ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][(r.yearMonth || 1) - 1]} ${r.yearDay}` : `Every ${r.intervalDays} days`;
            const accent = rc.neon || rc.color;
            return (
              <div key={r.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 12px", background: "var(--bg)", borderRadius: 10, marginBottom: 6, border: "1px solid var(--border)", opacity: r.active ? 1 : 0.5 }}>
                <DI2 id={rc.id} accent={accent} size={18} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: 600, fontFamily: "var(--font-h)", color: "var(--text)", display: "flex", alignItems: "center", gap: 6 }}><span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r.name} — {rInc ? "+" : "−"}{fmt(r.amount)}</span>{rInc && <span style={{ flexShrink: 0, padding: "1px 6px", borderRadius: 4, background: tint("#6BAA75", "22"), color: "var(--pos)", fontSize: 9, fontWeight: 700, letterSpacing: "0.04em" }}>INCOME</span>}</div>
                  <div style={{ fontSize: 10, color: "var(--muted)", fontFamily: "var(--font-b)", marginTop: 1 }}>{fl}{(() => { const ts = localDateKey(), pd = r.lastPaidDate, sk = r.lastSkippedDate, due = getRecurringDueDate(r, ts); /* Badge tracks the cycle that is CURRENTLY due, not "an action happened this calendar month" — same fix as isRecurringCycleHandled. Comparing to today's month stamped "✓ Paid" on a bill whose new cycle was already outstanding again. For custom, the schedule re-anchors on the action itself, so the cycle is settled exactly when the next occurrence is still ahead. */ const settledCustom = !!due && due > ts; const paidNow = r.frequency === "custom" ? (settledCustom && !!pd && (!sk || pd >= sk)) : (!!due && !!pd && pd >= due); const skipNow = r.frequency === "custom" ? (settledCustom && !!sk && (!pd || sk > pd)) : (!!due && !!sk && sk >= due); if (!paidNow && !skipNow) return null; const resetCycle = () => { const updated = { ...r, lastPaidDate: null, lastSkippedDate: null }; sRec(p => p.map(x => x.id === r.id ? updated : x)); sbUpsert("recurring", [toSB(updated, COLS.recurring)]); showT(r.name + " cycle reset — will show as due again", "info"); }; return <span style={{ display: "inline-flex", alignItems: "center", gap: 3, marginLeft: 6 }}><span style={{ padding: "1px 5px", borderRadius: 3, background: paidNow ? "#6BAA7522" : "#FBBF2422", color: paidNow ? "var(--pos)" : "var(--warn)", fontFamily: "var(--font-h)", fontWeight: 600, fontSize: 9 }}>{paidNow ? "✓ Paid" : "Skipped"}</span><button onClick={resetCycle} style={{ background: "none", border: "none", color: "var(--muted)", fontSize: 10, cursor: "pointer", padding: "1px 3px", lineHeight: 1, opacity: 0.7 }} title="Reset this cycle">↺</button></span>; })()}</div>
                </div>
                {/* edit pencil */}
                <button onClick={() => { sRecDelConfirm(null); sRecEditId(r.id); }} style={{ background: "none", border: "none", padding: "4px 6px", cursor: "pointer", flexShrink: 0, opacity: 0.55, display: "flex", alignItems: "center" }}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--acc2)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" /><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" /></svg>
                </button>
                {/* active toggle */}
                <div onClick={() => { let updatedRow = null; sRec(prev => { const next = prev.map(x => x.id === r.id ? { ...x, active: !x.active } : x); updatedRow = next.find(x => x.id === r.id); return next; }); if (updatedRow) sbUpsert("recurring", [toSB(updatedRow, COLS.recurring)]); }} style={{ width: 36, height: 20, borderRadius: 10, background: r.active ? "var(--acc2)" : "var(--border)", cursor: "pointer", position: "relative", flexShrink: 0 }}>
                  <div style={{ width: 14, height: 14, borderRadius: "50%", background: "#fff", position: "absolute", top: 3, left: r.active ? 19 : 3, transition: "left 0.2s" }} />
                </div>
                {recDelConfirm === r.id
                  ? <div style={{ display: "flex", gap: 4, flexShrink: 0, alignItems: "center" }}>
                    <span style={{ fontSize: 10, color: "var(--danger)", fontFamily: "var(--font-h)", fontWeight: 600, whiteSpace: "nowrap" }}>Delete?</span>
                    <button onClick={() => sRecDelConfirm(null)} style={{ background: "none", border: "1px solid var(--border)", borderRadius: 6, padding: "3px 8px", fontSize: 10, color: "var(--muted)", cursor: "pointer", fontFamily: "var(--font-h)", fontWeight: 600 }}>No</button>
                    <button onClick={() => { sRec(p => p.filter(x => x.id !== r.id)); sbDelete("recurring", r.id); putTrash(localStorage, "recurring", r); sRecDelConfirm(null); showUndoToast(r.name + " deleted", { type: "recurring", exp: r }); }} style={{ background: "var(--danger)", border: "none", borderRadius: 6, padding: "3px 8px", fontSize: 10, color: "#fff", cursor: "pointer", fontFamily: "var(--font-h)", fontWeight: 600 }}>Yes</button>
                  </div>
                  : <button onClick={() => sRecDelConfirm(r.id)} style={{ background: "none", border: "none", color: "var(--muted)", cursor: "pointer", fontSize: 14, opacity: 0.5, flexShrink: 0 }}>✕</button>
                }
              </div>
            );
          })}
          {rec.length > 3 && <button onClick={() => { hapticSelection(); sRecAllOpen(o => !o); }} style={{ width: "100%", padding: "8px", border: "1px dashed var(--border)", borderRadius: 8, background: "none", color: "var(--muted)", fontFamily: "var(--font-h)", fontSize: 12, cursor: "pointer", marginTop: 2 }}>{recAllOpen ? "Show less ▲" : `Show all ${rec.length} ▼`}</button>}
        </div>
        {(() => { const list = mt === "expense" ? cats : isrc; const shown = manageXp ? list : list.slice(0, 2); return <div style={{ ...cc, padding: 20, marginBottom: 14 }}><div style={{ fontFamily: "var(--font-h)", fontSize: 12, color: "var(--muted)", marginBottom: 14, letterSpacing: "0.5px", fontWeight: 600 }}>Manage</div><div style={{ display: "flex", gap: 6, marginBottom: 16 }}>{["expense", "income", "recurring"].map(t => <button key={t} onClick={() => { sMt(t); sManageXp(false) }} style={{ flex: 1, padding: "9px", borderRadius: 10, fontSize: 11, fontFamily: "var(--font-h)", border: `1.5px solid ${mt === t ? (t === "expense" ? "var(--neg)" : t === "income" ? "var(--pos)" : "var(--acc2)") : "var(--border)"}`, background: mt === t ? (t === "expense" ? "var(--neg)" : t === "income" ? "var(--pos)" : "var(--acc2)") : "var(--card)", color: mt === t ? "#fff" : "var(--muted)", cursor: "pointer", fontWeight: 500 }}>{t === "expense" ? "Categories" : t === "income" ? "Income" : "Recurring"}</button>)}</div>{mt === "recurring" ? <>{(manageXp ? recCats : recCats.slice(0, 2)).map(c => <div key={c.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 12px", background: "var(--bg)", borderRadius: 10, marginBottom: 6, border: "1px solid var(--border)" }}><DI2 id={c.id} accent={c.neon || c.color} size={18} /><span style={{ flex: 1, fontSize: 13, color: "var(--text)", fontWeight: 500, fontFamily: "var(--font-h)" }}>{c.name}</span><span style={{ width: 14, height: 14, borderRadius: "50%", background: c.color, flexShrink: 0 }} /><button onClick={() => { if (RC.find(d => d.id === c.id)) return; sRecCats(p => p.filter(x => x.id !== c.id)); }} style={{ background: "none", border: "none", color: "var(--muted)", cursor: "pointer", fontSize: 14, padding: "2px 6px", opacity: RC.find(d => d.id === c.id) ? 0.15 : 0.5 }}>✕</button></div>)}{recCats.length > 2 && <button onClick={() => sManageXp(!manageXp)} style={{ width: "100%", padding: "8px", border: "1px dashed var(--border)", borderRadius: 8, background: "none", color: "var(--muted)", fontFamily: "var(--font-h)", fontSize: 12, cursor: "pointer", marginBottom: 6 }}>{manageXp ? `Show less ▲` : `Show all ${recCats.length} ▼`}</button>}<div style={{ borderTop: "1px solid var(--border)", marginTop: 14, paddingTop: 14 }}><label style={ls}>Add New</label><div style={{ display: "flex", gap: 6, marginBottom: 10 }}><input value={ne2} onChange={e => sNE2(e.target.value)} maxLength={2} style={{ ...is, width: 48, textAlign: "center", flexShrink: 0 }} /><input value={nn} onChange={e => sNN(e.target.value)} placeholder="Name…" style={is} /><input type="color" value={nc} onChange={e => sNC(e.target.value)} style={{ width: 42, height: 42, border: "none", cursor: "pointer", borderRadius: 8, flexShrink: 0 }} /></div><button onClick={() => { if (!nn.trim()) return; const id = nn.trim().toLowerCase().replace(/\s+/g, "_") + "_" + uid(); sRecCats(p => [...p, { id, name: nn.trim(), emoji: ne2, color: nc, neon: nc }]); sNN(""); sNE2("📁"); sNC("#E07A5F"); }} style={{ width: "100%", padding: "11px", border: "none", borderRadius: 10, background: "var(--acc2)", color: "#fff", fontFamily: "var(--font-h)", fontSize: 13, cursor: "pointer", fontWeight: 600 }}>+ Add Category</button></div></> : <>{shown.map(c => <div key={c.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 12px", background: "var(--bg)", borderRadius: 10, marginBottom: 6, border: "1px solid var(--border)" }}><DI2 id={c.id} accent={c.neon || c.color} size={18} />{editingCat?.id === c.id ? <input value={editingCat.name} onChange={e => sEditingCat(p => ({ ...p, name: e.target.value }))} onBlur={() => { if (editingCat.name.trim()) { if (mt === "expense") sCats(p => p.map(x => x.id === c.id ? { ...x, name: editingCat.name.trim() } : x)); else sIsrc(p => p.map(x => x.id === c.id ? { ...x, name: editingCat.name.trim() } : x)); } sEditingCat(null); }} onKeyDown={e => { if (e.key === "Enter") e.target.blur(); if (e.key === "Escape") sEditingCat(null); }} autoFocus style={{ flex: 1, padding: "4px 8px", borderRadius: 6, border: "1.5px solid var(--acc)", background: "var(--bg)", color: "var(--text)", fontSize: 13, fontFamily: "var(--font-h)", outline: "none" }} /> : <span onClick={() => sEditingCat({ id: c.id, name: c.name })} style={{ flex: 1, fontSize: 13, color: "var(--text)", fontWeight: 500, fontFamily: "var(--font-h)", cursor: "text" }}>{c.name}</span>}{(() => { const n = mt === "expense" ? ex.filter(e => e.categoryId === c.id).length : inc.filter(i => i.sourceId === c.id).length; return n > 0 ? <span style={{ fontSize: 9, color: "var(--muted)", fontFamily: "var(--font-h)", fontWeight: 600, flexShrink: 0 }}>{n} txn{n !== 1 ? "s" : ""}</span> : null; })()}<span style={{ width: 14, height: 14, borderRadius: "50%", background: c.color }} /><button aria-label={`Delete ${c.name}`} onClick={() => { const orphans = mt === "expense" ? ex.filter(e => e.categoryId === c.id).length : inc.filter(i => i.sourceId === c.id).length; /* One tap used to delete a category in use, with no undo: every transaction in it lost its name, colour and icon, and there is no way to recreate the same id. Deleting one that nothing uses stays one tap. */ if (orphans > 0 && !window.confirm(`Delete "${c.name}"? ${orphans === 1 ? "1 transaction will keep its amount" : `${orphans} transactions will keep their amounts`} but lose this ${mt === "expense" ? "category" : "source"}. This can't be undone.`)) return; if (mt === "expense") sCats(p => p.filter(x => x.id !== c.id)); else sIsrc(p => p.filter(x => x.id !== c.id)); if (orphans > 0) showT(`${c.name} deleted · ${orphans} transaction${orphans !== 1 ? "s" : ""} now uncategorised`, "info"); }} style={{ background: "none", border: "none", color: "var(--muted)", cursor: "pointer", fontSize: 14, padding: "2px 6px", opacity: 0.5 }}>✕</button></div>)}{list.length > 2 && <button onClick={() => sManageXp(!manageXp)} style={{ width: "100%", padding: "8px", border: "1px dashed var(--border)", borderRadius: 8, background: "none", color: "var(--muted)", fontFamily: "var(--font-h)", fontSize: 12, cursor: "pointer", marginBottom: 6 }}>{manageXp ? `Show less ▲` : `Show all ${list.length} ▼`}</button>}<div style={{ borderTop: "1px solid var(--border)", marginTop: 14, paddingTop: 14 }}><label style={ls}>Add New</label><div style={{ display: "flex", gap: 6, marginBottom: 10 }}><input value={ne2} onChange={e => sNE2(e.target.value)} maxLength={2} style={{ ...is, width: 48, textAlign: "center", flexShrink: 0 }} /><input value={nn} onChange={e => sNN(e.target.value)} placeholder="Name…" style={is} /><input type="color" value={nc} onChange={e => sNC(e.target.value)} style={{ width: 42, height: 42, border: "none", cursor: "pointer", borderRadius: 8, flexShrink: 0 }} /></div><button onClick={addCust} style={{ width: "100%", padding: "11px", border: "none", borderRadius: 10, background: "var(--acc)", color: "#fff", fontFamily: "var(--font-h)", fontSize: 13, cursor: "pointer", fontWeight: 600 }}>+ Add {mt === "expense" ? "Category" : "Source"}</button></div></>}</div> })()}
        <div style={{ ...cc, padding: "14px 20px", marginBottom: 14 }}><div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}><div style={{ minWidth: 0 }}><div style={{ fontFamily: "var(--font-h)", fontSize: 12, color: "var(--muted)", letterSpacing: "0.5px", fontWeight: 600 }}>Haptics</div><div style={{ fontSize: 11, color: "var(--muted)", marginTop: 3, fontFamily: "var(--font-b)", lineHeight: 1.4 }}>Vibration feedback on taps & actions{typeof navigator !== "undefined" && !navigator.vibrate ? " — not supported on this device" : ""}</div></div><button onClick={() => { const next = !haptics; setHapticsEnabled(next); sHaptics(next); if (next) hapticLight(); }} aria-pressed={haptics} aria-label="Toggle haptics" style={{ width: 46, height: 26, borderRadius: 13, border: "none", cursor: "pointer", background: haptics ? "var(--pos)" : "var(--border)", position: "relative", flexShrink: 0, transition: "background 0.2s" }}><span style={{ position: "absolute", top: 3, left: haptics ? 23 : 3, width: 20, height: 20, borderRadius: "50%", background: "#fff", transition: "left 0.2s", boxShadow: "0 1px 3px rgba(0,0,0,0.3)" }} /></button></div></div>
        <div style={{ ...cc, padding: 20, marginBottom: 14 }}><div style={{ fontFamily: "var(--font-h)", fontSize: 12, color: "var(--muted)", marginBottom: 14, letterSpacing: "0.5px", fontWeight: 600 }}>Export</div>
          {/* The CSV stays all-time — it is the "hand the whole thing to an AI"
              dump. A spreadsheet or a statement is almost always about ONE
              period, so those two get a period first. */}
          <div style={{ fontFamily: "var(--font-m)", fontSize: 9, letterSpacing: "0.16em", textTransform: "uppercase", color: "var(--muted)", marginBottom: 7 }}>Period</div>
          <div style={{ display: "flex", gap: 5, marginBottom: 12, flexWrap: "wrap" }}>{[["month", "This month"], ["last", "Last month"], ["year", "This year"], ["all", "All time"]].map(([k, lbl]) => { const on = expPeriodKind === k; return <button key={k} onClick={() => sExpPeriodKind(k)} style={{ flex: "1 1 auto", minWidth: 78, padding: "7px 8px", borderRadius: 9, fontSize: 11.5, fontFamily: "var(--font-h)", fontWeight: on ? 700 : 500, cursor: "pointer", border: `1.5px solid ${on ? "var(--acc)" : "var(--border)"}`, background: on ? tint("#7B8CDE", "1A") : "var(--card)", color: on ? "var(--acc)" : "var(--muted)" }}>{lbl}</button>; })}</div>
          <div style={{ display: "flex", gap: 8, marginBottom: 8 }}>
            <button onClick={() => expSheet(expPeriodKind)} style={{ flex: 1, padding: "13px 8px", border: "none", borderRadius: 10, background: "var(--pos)", color: "#fff", fontFamily: "var(--font-h)", fontSize: 13, cursor: "pointer", fontWeight: 700 }}>Spreadsheet</button>
            <button onClick={() => expStatement(expPeriodKind)} style={{ flex: 1, padding: "13px 8px", border: "none", borderRadius: 10, background: "var(--acc2)", color: "#fff", fontFamily: "var(--font-h)", fontSize: 13, cursor: "pointer", fontWeight: 700 }}>Statement / PDF</button>
          </div>
          <button onClick={expCSV} style={{ width: "100%", padding: "11px", border: "1.5px solid var(--border)", borderRadius: 10, background: "var(--card)", color: "var(--muted)", fontFamily: "var(--font-h)", fontSize: 13, cursor: "pointer", fontWeight: 600 }}>Plain CSV (all time)</button>
          <p style={{ fontSize: 11.5, color: "var(--muted)", marginTop: 10, lineHeight: 1.6 }}>Spreadsheet opens in Excel, Sheets or Numbers — one tab per kind, amounts as real numbers. Statement opens a printable page; use your browser&apos;s Save as PDF. CSV is the flat dump for ChatGPT or Claude.</p></div>
        <div style={{ ...cc, padding: 20, marginBottom: 14 }}><div style={{ fontFamily: "var(--font-h)", fontSize: 12, color: "var(--muted)", marginBottom: 14, letterSpacing: "0.5px", fontWeight: 600 }}>Backup & Restore</div><div style={{ display: "flex", gap: 8, marginBottom: 8 }}><button onClick={expBackup} style={{ flex: 1, padding: "13px", border: "none", borderRadius: 10, background: "var(--pos)", color: "#fff", fontFamily: "var(--font-h)", fontSize: 13, cursor: "pointer", fontWeight: 600 }}>Backup</button><label style={{ flex: 1, padding: "13px", border: "1.5px solid var(--acc)", borderRadius: 10, background: "#7B8CDE12", color: "var(--acc)", fontFamily: "var(--font-h)", fontSize: 13, cursor: "pointer", fontWeight: 600, textAlign: "center" }}>Restore<input type="file" accept=".json" onChange={e => { if (e.target.files[0]) impBackup(e.target.files[0]); e.target.value = "" }} style={{ display: "none" }} /></label></div><label style={{ display: "block", width: "100%", padding: "11px", border: "1.5px solid var(--gold)", borderRadius: 10, background: "#C9A96E12", color: "var(--gold)", fontFamily: "var(--font-h)", fontSize: 13, cursor: "pointer", fontWeight: 600, textAlign: "center", marginBottom: 8, boxSizing: "border-box" }}>Import Bank CSV<input type="file" accept=".csv" onChange={e => { if (e.target.files[0]) impCsv(e.target.files[0]); e.target.value = ""; }} style={{ display: "none" }} /></label><label style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 6, width: "100%", padding: "11px", border: "1.5px solid var(--acc2)", borderRadius: 10, background: ledgerLoading ? "var(--border)" : "#A78BFA12", color: "var(--acc2)", fontFamily: "var(--font-h)", fontSize: 13, cursor: ledgerLoading ? "default" : "pointer", fontWeight: 600, textAlign: "center", marginBottom: 8, boxSizing: "border-box", opacity: ledgerLoading ? 0.7 : 1 }}><Robot size={14} weight="fill" />{ledgerLoading ? "Reading photo…" : "Import from ledger photo (AI)"}<input type="file" accept="image/*" capture="environment" disabled={ledgerLoading} onChange={e => { if (e.target.files[0]) impLedger(e.target.files[0]); e.target.value = ""; }} style={{ display: "none" }} /></label>{ledgerPreview && <div style={{ background: "var(--bg)", borderRadius: 10, padding: "12px 14px", marginBottom: 8, border: "1px solid #A78BFA40" }}><div style={{ fontSize: 11, fontFamily: "var(--font-h)", fontWeight: 700, color: "var(--acc2)", marginBottom: 8 }}>LEDGER PREVIEW — {ledgerPreview.length} ENTRIES</div>{ledgerPreview.slice(0, 6).map((en, i) => <div key={i} style={{ fontSize: 11, color: "var(--ts)", marginBottom: 4, display: "flex", gap: 8, justifyContent: "space-between" }}><span style={{ color: en.type === "income" ? "var(--pos)" : "var(--neg)", fontWeight: 700, flexShrink: 0 }}>{en.type === "income" ? "+" : "−"}₹{en.amount}</span><span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{en.note || "—"}</span><span style={{ flexShrink: 0 }}>{en.date || "?"}</span></div>)}{ledgerPreview.length > 6 && <div style={{ fontSize: 10, color: "var(--muted)", marginTop: 4 }}>…and {ledgerPreview.length - 6} more</div>}<div style={{ fontSize: 10, color: "var(--muted)", marginTop: 6, marginBottom: 8 }}>Imported entries land in {cats[0]?.name || "the first category"} / {isrc[0]?.name || "the first source"}, {wallets.find(w => w.id === importWalletId)?.name || "Bank"} wallet. Recategorize after import.</div><div style={{ display: "flex", gap: 8 }}><button onClick={confirmLedgerImport} style={{ flex: 2, padding: "10px", border: "none", borderRadius: 8, background: "var(--acc2)", color: "#fff", fontFamily: "var(--font-h)", fontSize: 12, fontWeight: 700, cursor: "pointer" }}>Import {ledgerPreview.length} entries</button><button onClick={() => sLedgerPreview(null)} style={{ flex: 1, padding: "10px", border: "1.5px solid var(--border)", borderRadius: 8, background: "transparent", color: "var(--muted)", fontFamily: "var(--font-h)", fontSize: 12, cursor: "pointer" }}>Cancel</button></div></div>}{csvPreview && <div style={{ background: "var(--bg)", borderRadius: 10, padding: "12px 14px", marginBottom: 8, border: "1px solid #C9A96E40" }}><div style={{ fontSize: 11, fontFamily: "var(--font-h)", fontWeight: 700, color: "var(--gold)", marginBottom: 8 }}>PREVIEW — {csvPreview.length} ROWS</div>{csvPreview.slice(0, 4).map((r, i) => <div key={i} style={{ fontSize: 11, color: "var(--ts)", marginBottom: 4, display: "flex", gap: 8, justifyContent: "space-between", alignItems: "center" }}><span style={{ color: r.type === "income" ? "var(--pos)" : "var(--neg)", fontWeight: 700, flexShrink: 0 }}>{r.type === "income" ? "+" : "−"}₹{r.amount}</span><span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r.note || "—"}</span>{r.categoryId && <span style={{ fontSize: 9, color: "var(--pos)", fontFamily: "var(--font-h)", fontWeight: 700, flexShrink: 0, background: "#6BAA7518", padding: "1px 5px", borderRadius: 4 }}>{cats.find(c => c.id === r.categoryId)?.name}</span>}<span style={{ flexShrink: 0, color: "var(--muted)" }}>{r.date}</span></div>)}{csvPreview.length > 4 && <div style={{ fontSize: 10, color: "var(--muted)", marginTop: 4 }}>…and {csvPreview.length - 4} more</div>}<div style={{ fontSize: 10, color: "var(--muted)", marginTop: 6, marginBottom: 8 }}>Expenses → {cats[0]?.name || "Food"} category, {wallets.find(w => w.id === importWalletId)?.name || "Bank"} wallet. Income → {isrc[0]?.name || "Allowance"} source. Recategorize after import.</div><div style={{ display: "flex", gap: 8 }}><button onClick={confirmCsvImport} style={{ flex: 2, padding: "10px", border: "none", borderRadius: 8, background: "var(--pos)", color: "#fff", fontFamily: "var(--font-h)", fontSize: 12, fontWeight: 700, cursor: "pointer" }}>Import {csvPreview.length} transactions</button><button onClick={() => sCsvPreview(null)} style={{ flex: 1, padding: "10px", border: "1.5px solid var(--border)", borderRadius: 8, background: "transparent", color: "var(--muted)", fontFamily: "var(--font-h)", fontSize: 12, cursor: "pointer" }}>Cancel</button></div></div>}<p style={{ fontSize: 12, color: "var(--muted)", lineHeight: 1.6, fontStyle: "italic" }}>Backup saves all data as JSON. Restore replaces current data. Import CSV adds bank statement transactions.</p></div>
        <div style={{ ...cc, padding: 20, marginBottom: 14 }}>
          <div style={{ fontFamily: "var(--font-h)", fontSize: 12, color: "var(--muted)", marginBottom: 6, letterSpacing: "0.5px", fontWeight: 600 }}>RECONCILE BANK STATEMENT</div>
          <p style={{ fontSize: 12, color: "var(--muted)", fontFamily: "var(--font-b)", lineHeight: 1.5, marginBottom: 12 }}>Upload your bank statement — CSV or PDF (GPay/PhonePe/bank e-statement, read by AI). NOMAD compares it against everything logged (expenses, income, transfers, settlements) and shows only the entries you forgot to log — nothing imports without your tick.</p>
          <div style={{ display: "flex", gap: 8, marginBottom: recon ? 12 : 0 }}><select value={reconWalletId || ""} onChange={e => { sReconWallet(e.target.value); sRecon(null); }} style={{ flex: 1, padding: "11px 10px", borderRadius: 10, border: "1.5px solid var(--border)", background: "var(--bg)", color: "var(--text)", fontFamily: "var(--font-h)", fontSize: 13, fontWeight: 600 }}>{wallets.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select><label style={{ flex: 1.4, padding: "11px", border: "1.5px solid var(--acc)", borderRadius: 10, background: reconOcrBusy ? "var(--border)" : "#7B8CDE12", color: "var(--acc)", fontFamily: "var(--font-h)", fontSize: 13, cursor: reconOcrBusy ? "default" : "pointer", fontWeight: 600, textAlign: "center", boxSizing: "border-box", opacity: reconOcrBusy ? 0.7 : 1 }}>{reconOcrBusy ? "Reading statement…" : "Upload CSV / PDF / HTML"}<input type="file" accept=".csv,.pdf,.html,.htm,application/pdf,text/html" disabled={reconOcrBusy} onChange={e => { if (e.target.files[0]) impRecon(e.target.files[0]); e.target.value = ""; }} style={{ display: "none" }} /></label></div>
          {recon && <div style={{ background: "var(--bg)", borderRadius: 10, padding: "12px 14px", border: "1px solid #7B8CDE40" }}>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 8 }}><span style={{ fontSize: 10, fontFamily: "var(--font-h)", fontWeight: 700, color: "var(--pos)", background: "#6BAA7518", padding: "2px 7px", borderRadius: 5 }}>{recon.matchedCount} MATCHED</span><span style={{ fontSize: 10, fontFamily: "var(--font-h)", fontWeight: 700, color: "var(--neg)", background: "#E07A5F18", padding: "2px 7px", borderRadius: 5 }}>{recon.rows.length} MISSING</span>{recon.alreadyCount > 0 && <span style={{ fontSize: 10, fontFamily: "var(--font-h)", fontWeight: 700, color: "var(--muted)", background: "var(--border)", padding: "2px 7px", borderRadius: 5 }}>{recon.alreadyCount} PREVIOUSLY IMPORTED</span>}</div>
            {recon.closing && <div style={{ fontSize: 11, color: "var(--muted)", fontFamily: "var(--font-b)", marginBottom: 10 }}>Statement closing balance {fmt(recon.closing.balance)} on {recon.closing.date} · NOMAD {wallets.find(w => w.id === recon.walletId)?.name} on that day {fmt(recon.closing.date < localDateKey() ? balanceOnDate(recon.walletId, recon.closing.date) : (wBal[recon.walletId] || 0))}</div>}
            <div style={{ maxHeight: 320, overflowY: "auto", marginBottom: 10 }}>{recon.rows.map((r, i) => <div key={i} style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 0", borderBottom: i < recon.rows.length - 1 ? "1px solid var(--border)" : "none", opacity: r.selected ? 1 : 0.45 }}><input type="checkbox" checked={r.selected} onChange={e => patchReconRow(i, { selected: e.target.checked })} style={{ width: 16, height: 16, accentColor: "var(--acc)", flexShrink: 0, cursor: "pointer" }} /><div style={{ flex: 1, minWidth: 0 }}><div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}><span style={{ fontSize: 13, fontWeight: 700, fontFamily: "var(--font-h)", color: r.type === "income" ? "var(--pos)" : "var(--neg)", flexShrink: 0 }}>{r.type === "income" ? "+" : "−"}{fmt(r.amount)}</span>{r.ai && <span title={r.ai.reason} style={{ fontSize: 8.5, fontFamily: "var(--font-h)", fontWeight: 700, padding: "1px 5px", borderRadius: 3, color: r.ai.verdict === "matched" ? "var(--gold)" : r.ai.verdict === "missing" ? "var(--pos)" : "var(--muted)", background: (r.ai.verdict === "matched" ? "var(--gold)" : r.ai.verdict === "missing" ? "var(--pos)" : "#88888844") + "18" }}>{(r.ai.agreement ? `AI ${r.ai.agreement}` : "AI") + (r.ai.verdict === "matched" ? ": LIKELY LOGGED" : r.ai.verdict === "missing" ? ": CONFIRMED MISSING" : ": UNSURE")}</span>}</div><div title={r.note || ""} style={{ fontSize: 11, color: "var(--ts)", fontFamily: "var(--font-b)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", marginTop: 1 }}>{r.cleanNote || r.note || "—"}<span style={{ color: "var(--muted)" }}> · {r.date}</span></div></div>{r.type !== "income" && <select value={r.categoryId || ""} onChange={e => patchReconRow(i, { categoryId: e.target.value || null })} style={{ maxWidth: 92, padding: "5px 4px", borderRadius: 7, border: "1px solid var(--border)", background: "var(--card)", color: r.categoryId ? "var(--text)" : "var(--muted)", fontFamily: "var(--font-h)", fontSize: 10.5, flexShrink: 0 }}><option value="">{cats[0]?.name || "Category"}…</option>{cats.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select>}</div>)}</div>
            <div style={{ display: "flex", gap: 8, marginBottom: 8 }}><button onClick={reconAi} disabled={reconAiBusy} style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", gap: 5, padding: "10px", border: "1.5px solid var(--acc2)", borderRadius: 8, background: reconAiBusy ? "var(--border)" : "#A78BFA12", color: "var(--acc2)", fontFamily: "var(--font-h)", fontSize: 12, fontWeight: 700, cursor: reconAiBusy ? "default" : "pointer", opacity: reconAiBusy ? 0.7 : 1 }}><Robot size={13} weight="fill" />{reconAiBusy ? "Reviewing…" : "AI review"}</button><button onClick={() => sRecon(p => { if (!p) return p; const all = p.rows.some(x => !x.selected); return { ...p, rows: p.rows.map(x => ({ ...x, selected: all })) }; })} style={{ padding: "10px 12px", border: "1.5px solid var(--border)", borderRadius: 8, background: "transparent", color: "var(--muted)", fontFamily: "var(--font-h)", fontSize: 12, fontWeight: 600, cursor: "pointer" }}>Tick all/none</button></div>
            <div style={{ display: "flex", gap: 8 }}><button onClick={confirmRecon} style={{ flex: 2, padding: "11px", border: "none", borderRadius: 8, background: "var(--acc)", color: "#fff", fontFamily: "var(--font-h)", fontSize: 12.5, fontWeight: 700, cursor: "pointer" }}>Import {recon.rows.filter(x => x.selected).length} ticked</button><button onClick={() => sRecon(null)} style={{ flex: 1, padding: "11px", border: "1.5px solid var(--border)", borderRadius: 8, background: "transparent", color: "var(--muted)", fontFamily: "var(--font-h)", fontSize: 12, cursor: "pointer" }}>Cancel</button></div>
            <p style={{ fontSize: 10.5, color: "var(--muted)", fontFamily: "var(--font-b)", marginTop: 8, marginBottom: 0, lineHeight: 1.5 }}>AI review double-checks the missing list — every configured AI provider judges each row independently and the verdicts are majority-voted (the N/M tag = how many agreed). Likely fuzzy-matches get unticked, categories suggested. Notes are PII-redacted before leaving your device.</p>
          </div>}
        </div>
        <div style={{ ...cc, padding: "14px 20px", marginBottom: 14 }}><div onClick={() => sBackendOpen(v => !v)} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer" }}><div style={{ fontFamily: "var(--font-h)", fontSize: 12, color: "var(--muted)", letterSpacing: "0.5px", fontWeight: 600 }}>Backend</div><span style={{ fontSize: 11, color: "var(--muted)" }}>{backendOpen ? "▲" : "▼"}</span></div>{backendOpen && <div style={{ marginTop: 14 }}><div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 14 }}><div style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 12px", background: "var(--bg)", borderRadius: 10, border: "1px solid var(--border)" }}><div style={{ width: 8, height: 8, borderRadius: "50%", background: _creds.sbUrl ? "var(--pos)" : "var(--warn)", flexShrink: 0 }} /><div style={{ flex: 1, minWidth: 0 }}><div style={{ fontSize: 11, fontWeight: 700, fontFamily: "var(--font-h)", color: "var(--text)" }}>Supabase</div><div style={{ fontSize: 11, color: "var(--muted)", fontFamily: "var(--font-b)", marginTop: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{_creds.sbUrl ? _creds.sbUrl.replace("https://", "").replace(".supabase.co", "") + ".supabase.co" : "Not configured"}</div></div></div><div style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 12px", background: "var(--bg)", borderRadius: 10, border: "1px solid var(--border)" }}><div style={{ width: 8, height: 8, borderRadius: "50%", background: _creds.cloudName ? "var(--pos)" : "var(--warn)", flexShrink: 0 }} /><div style={{ flex: 1, minWidth: 0 }}><div style={{ fontSize: 11, fontWeight: 700, fontFamily: "var(--font-h)", color: "var(--text)" }}>Cloudinary</div><div style={{ fontSize: 11, color: "var(--muted)", fontFamily: "var(--font-b)", marginTop: 1 }}>{_creds.cloudName ? (_creds.apiKey ? _creds.cloudName + " (signed)" : _creds.cloudName + " (unsigned preset)") : "Not configured"}</div></div></div></div><div style={{ display: "flex", gap: 8, marginBottom: 8 }}><button onClick={() => { const data = JSON.stringify(_creds, null, 2); const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([data], { type: "application/json" })); a.download = "nomad_credentials.json"; a.click(); showT("Credentials exported", "success"); }} style={{ flex: 1, padding: "11px", border: "1.5px solid var(--pos)", borderRadius: 10, background: "#6BAA7512", color: "var(--pos)", fontFamily: "var(--font-h)", fontSize: 12, cursor: "pointer", fontWeight: 600 }}>Export</button><label style={{ flex: 1, padding: "11px", border: "1.5px solid var(--acc)", borderRadius: 10, background: "#7B8CDE12", color: "var(--acc)", fontFamily: "var(--font-h)", fontSize: 12, cursor: "pointer", fontWeight: 600, textAlign: "center" }}>Import<input type="file" accept=".json" style={{ display: "none" }} onChange={e => { const f = e.target.files[0]; if (!f) return; const r = new FileReader(); r.onerror = () => showT("Failed to read file", "error"); r.onload = ev => { try { const d = JSON.parse(ev.target.result); if (!d.sbUrl || !d.sbKey) { showT("Invalid credentials file", "error"); return; } localStorage.setItem("nomad-credentials", JSON.stringify(d)); showT("Credentials imported — reloading…", "success"); setTimeout(() => window.location.reload(), 1000); } catch { showT("Failed to read file", "error"); } }; r.readAsText(f); e.target.value = ""; }} /></label></div><button onClick={() => setShowSetup(true)} style={{ width: "100%", padding: "11px", border: "1.5px solid var(--border)", borderRadius: 10, background: "var(--card)", color: "var(--muted)", fontFamily: "var(--font-h)", fontSize: 12, cursor: "pointer", fontWeight: 600 }}>Edit Credentials</button></div>}</div>
        <div style={{ ...cc, padding: "14px 20px", marginBottom: 14 }}><div onClick={() => sNtfyOpen(v => !v)} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer" }}><div style={{ display: "flex", alignItems: "center", gap: 8 }}><div style={{ width: 8, height: 8, borderRadius: "50%", background: (pushState === "on" || isNtfyConfigured(ntfyCfg)) ? "var(--pos)" : "var(--warn)", flexShrink: 0 }} /><div style={{ fontFamily: "var(--font-h)", fontSize: 12, color: "var(--muted)", letterSpacing: "0.5px", fontWeight: 600 }}>Push Notifications</div></div><span style={{ fontSize: 11, color: "var(--muted)" }}>{ntfyOpen ? "▲" : "▼"}</span></div>{ntfyOpen && <div style={{ marginTop: 14 }}><div style={{ padding: "12px 14px", background: "var(--bg)", borderRadius: 12, border: "1px solid var(--border)", marginBottom: 16 }}><div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}><div style={{ width: 8, height: 8, borderRadius: "50%", background: pushState === "on" ? "var(--pos)" : pushState === "denied" ? "var(--danger)" : "var(--warn)", flexShrink: 0 }} /><div style={{ fontSize: 12, fontFamily: "var(--font-h)", fontWeight: 700, color: "var(--text)" }}>This device{pushState === "on" ? " — enabled ✓" : ""}</div></div><p style={{ fontSize: 11.5, color: "var(--muted)", lineHeight: 1.5, marginTop: 0, marginBottom: 10 }}>{pushState === "unsupported" ? "This browser can't receive push yet. On iPhone: Share → Add to Home Screen, open NOMAD from the new icon, then enable here (iOS 16.4+). Android Chrome works directly." : pushState === "denied" ? "Notifications are blocked for this site. Allow them in your browser's site settings, then reload this page." : pushState === "on" ? (SB_ENABLED ? "Real notifications in your phone's shade, like any other app. A daily bill digest arrives even when NOMAD is closed." : "Enabled for this device. Connect Supabase to also receive the daily digest when NOMAD is closed.") : "Real notifications in your phone's notification shade — like any other app, nothing to install. Tap enable and allow notifications."}</p>{pushState === "off" || pushState === "checking" ? <button disabled={pushBusy || pushState === "checking"} onClick={enableDevicePush} style={{ width: "100%", padding: "11px", border: "none", borderRadius: 10, background: pushBusy ? "var(--border)" : "var(--neg)", color: "#fff", fontFamily: "var(--font-h)", fontSize: 12.5, fontWeight: 700, cursor: pushBusy ? "default" : "pointer", opacity: pushBusy ? 0.7 : 1 }}>{pushBusy ? "Enabling…" : "Enable notifications on this device"}</button> : pushState === "on" ? <div style={{ display: "flex", gap: 8 }}><button disabled={pushBusy} onClick={testDevicePush} style={{ flex: 1.4, padding: "11px", border: "1.5px solid var(--acc)", borderRadius: 10, background: pushBusy ? "var(--border)" : "#7B8CDE12", color: "var(--acc)", fontFamily: "var(--font-h)", fontSize: 12, fontWeight: 700, cursor: pushBusy ? "default" : "pointer", opacity: pushBusy ? 0.7 : 1 }}>{pushBusy ? "Working…" : "Send test"}</button><button disabled={pushBusy} onClick={disableDevicePush} style={{ flex: 1, padding: "11px", border: "1.5px solid var(--border)", borderRadius: 10, background: "transparent", color: "var(--muted)", fontFamily: "var(--font-h)", fontSize: 12, fontWeight: 600, cursor: pushBusy ? "default" : "pointer" }}>Disable</button></div> : null}</div><div style={{ fontSize: 10.5, color: "var(--muted)", fontFamily: "var(--font-h)", fontWeight: 700, letterSpacing: "0.8px", marginBottom: 8 }}>NTFY (OPTIONAL — USES THE NTFY APP)</div><p style={{ fontSize: 11.5, color: "var(--muted)", lineHeight: 1.5, marginTop: 0, marginBottom: 12 }}>Alternative channel via the free <strong>ntfy</strong> app (ntfy.sh): subscribe to the topic below in ntfy, then Save. Topics are public — pick something long & unguessable.</p><label style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12, cursor: "pointer", fontSize: 13, fontFamily: "var(--font-h)", fontWeight: 600, color: "var(--text)" }}><input type="checkbox" checked={ntfyCfg.enabled} onChange={e => sNtfyCfg(c => ({ ...c, enabled: e.target.checked }))} style={{ width: 16, height: 16, accentColor: "var(--neg)", cursor: "pointer" }} />Enable ntfy push</label><div style={{ fontSize: 11, color: "var(--muted)", fontFamily: "var(--font-h)", fontWeight: 600, marginBottom: 4 }}>Server</div><input value={ntfyCfg.server} onChange={e => sNtfyCfg(c => ({ ...c, server: e.target.value }))} placeholder="https://ntfy.sh" style={{ width: "100%", boxSizing: "border-box", padding: "10px 11px", border: "1px solid var(--border)", borderRadius: 10, marginBottom: 10, fontSize: 13, background: "var(--card)", color: "var(--text)", fontFamily: "var(--font-b)" }} /><div style={{ fontSize: 11, color: "var(--muted)", fontFamily: "var(--font-h)", fontWeight: 600, marginBottom: 4 }}>Topic</div><input value={ntfyCfg.topic} onChange={e => sNtfyCfg(c => ({ ...c, topic: e.target.value }))} placeholder="nomad-a8f3k2q" style={{ width: "100%", boxSizing: "border-box", padding: "10px 11px", border: "1px solid var(--border)", borderRadius: 10, marginBottom: 12, fontSize: 13, background: "var(--card)", color: "var(--text)", fontFamily: "var(--font-b)" }} /><div style={{ display: "flex", gap: 8 }}><button onClick={saveNtfy} style={{ flex: 1, padding: "11px", border: "1.5px solid var(--pos)", borderRadius: 10, background: "#6BAA7512", color: "var(--pos)", fontFamily: "var(--font-h)", fontSize: 12, cursor: "pointer", fontWeight: 600 }}>Save</button><button disabled={ntfyTesting || !ntfyCfg.topic.trim()} onClick={async () => { const saved = saveNtfyConfig(ntfyCfg); sNtfyCfg(saved); sNtfyTesting(true); const r = await publishNtfy({ ...saved, enabled: true }, { title: "NOMAD test", message: "ntfy is connected — you'll get bill & IOU reminders here.", type: "success" }); sNtfyTesting(false); showT(r.ok ? "Test push sent — check your ntfy app" : ("Test failed" + (r.status ? " (HTTP " + r.status + ")" : r.error ? " — " + r.error : "")), r.ok ? "success" : "error"); }} style={{ flex: 1, padding: "11px", border: "1.5px solid var(--acc)", borderRadius: 10, background: ntfyTesting ? "var(--border)" : "#7B8CDE12", color: "var(--acc)", fontFamily: "var(--font-h)", fontSize: 12, cursor: (ntfyTesting || !ntfyCfg.topic.trim()) ? "not-allowed" : "pointer", fontWeight: 600, opacity: (ntfyTesting || !ntfyCfg.topic.trim()) ? 0.6 : 1 }}>{ntfyTesting ? "Sending…" : "Send test"}</button></div></div>}</div>
        <div style={{ ...cc, padding: "14px 20px", marginBottom: 14 }}><div style={{ fontFamily: "var(--font-h)", fontSize: 12, color: "var(--muted)", marginBottom: 12, letterSpacing: "0.5px", fontWeight: 600 }}>Sync Status</div><div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "10px 12px", background: "var(--bg)", borderRadius: 10, border: "1px solid var(--border)", marginBottom: 10 }}><div><div style={{ fontSize: 12, fontFamily: "var(--font-h)", fontWeight: 600, color: "var(--text)" }}>{online ? (pendingSync > 0 ? `${pendingSync} change${pendingSync === 1 ? "" : "s"} pending` : "All changes synced") : "Offline — changes will sync when online"}</div><div style={{ fontSize: 10, color: "var(--muted)", marginTop: 2, fontFamily: "var(--font-h)" }}>{online ? "Connected to Supabase" : "Working from local copy"}</div></div><div style={{ width: 8, height: 8, borderRadius: "50%", background: !online ? "var(--danger)" : pendingSync > 0 ? "var(--warn)" : "var(--pos)", flexShrink: 0 }} /></div><div style={{ display: "flex", gap: 6 }}><button disabled={!online || pendingSync === 0} onClick={() => { flushSyncQueue().then(r => { if (r.synced > 0) showT(`Synced ${r.synced} change${r.synced === 1 ? "" : "s"}`, "success"); else if (r.pending > 0) showT(`${r.pending} change${r.pending === 1 ? "" : "s"} still pending — server may be unreachable`, "info"); else showT("Nothing to sync", "info"); }).catch(() => showT("Sync failed", "error")); }} style={{ flex: 1, padding: "10px", border: "1.5px solid var(--border)", borderRadius: 10, background: "var(--card)", color: (!online || pendingSync === 0) ? "var(--muted)" : "var(--text)", fontFamily: "var(--font-h)", fontSize: 12, fontWeight: 600, cursor: (!online || pendingSync === 0) ? "not-allowed" : "pointer", opacity: (!online || pendingSync === 0) ? 0.5 : 1 }}>Push pending</button><button disabled={!online || !SB_ENABLED} onClick={() => { showT("Pulling latest from cloud…", "info"); load({ skipLocal: true }).then(ok => { showT(ok ? "Pulled latest from cloud ✓" : "Pull failed — check network or credentials", ok ? "success" : "error"); }).catch(() => showT("Pull failed", "error")); }} title={!SB_ENABLED ? "Add Supabase credentials first" : ""} style={{ flex: 1, padding: "10px", border: `1.5px solid ${(online && SB_ENABLED) ? "var(--acc)" : "var(--border)"}`, borderRadius: 10, background: (online && SB_ENABLED) ? "#7B8CDE12" : "var(--card)", color: (online && SB_ENABLED) ? "var(--acc)" : "var(--muted)", fontFamily: "var(--font-h)", fontSize: 12, fontWeight: 700, cursor: (online && SB_ENABLED) ? "pointer" : "not-allowed", opacity: (online && SB_ENABLED) ? 1 : 0.5 }}>Pull from cloud</button></div>{deadLetterCount > 0 && <div style={{ marginTop: 10, padding: "10px 12px", background: "#D4726A12", border: "1px solid #D4726A30", borderRadius: 10 }}><div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}><div style={{ fontSize: 12, fontFamily: "var(--font-h)", fontWeight: 600, color: "var(--danger)" }}>{deadLetterCount} failed change{deadLetterCount === 1 ? "" : "s"}</div><button onClick={() => { clearDeadLetter(); sDeadLetterCount(0); showT("Failed queue cleared", "info"); }} style={{ fontSize: 11, fontFamily: "var(--font-h)", fontWeight: 600, background: "none", border: "none", color: "var(--danger)", cursor: "pointer", padding: "2px 6px" }}>Dismiss</button></div><div style={{ fontSize: 10, color: "var(--muted)", marginTop: 3, fontFamily: "var(--font-b)" }}>These changes couldn't be saved after 3 retries. They've been discarded from the queue.</div></div>}</div>
        {(() => { const count = ex.filter(rowHasLocalReceipt).length + inc.filter(rowHasLocalReceipt).length; if (count === 0) return null; return <div style={{ ...cc, padding: "14px 20px", marginBottom: 14, borderLeft: "3px solid var(--warn)" }}><div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10 }}><div><div style={{ fontFamily: "var(--font-h)", fontSize: 13, color: "#c8820a", fontWeight: 700, letterSpacing: "0.5px" }}>Local Receipts</div><div style={{ fontSize: 11, color: "var(--muted)", marginTop: 2 }}>{count} receipt{count === 1 ? "" : "s"} saved on this device only</div></div><div style={{ fontSize: 11, color: "#c8820a", fontWeight: 700, fontFamily: "var(--font-h)", background: "#FBBF2415", borderRadius: 8, padding: "4px 10px" }}>{count}</div></div><p style={{ fontSize: 11, color: "var(--muted)", lineHeight: 1.5, marginBottom: 10 }}>These were attached while offline or when Cloudinary upload failed. They're stored as base64 in the database (large rows). Tap below to re-upload to Cloudinary.</p>{(() => { const rows = [...ex.filter(rowHasLocalReceipt).map(r => ({ ...r, _k: "E" })), ...inc.filter(rowHasLocalReceipt).map(r => ({ ...r, _k: "I" }))]; return <div style={{ display: "flex", flexDirection: "column", gap: 4, marginBottom: 10 }}>{rows.slice(0, 8).map(r => <div key={r._k + r.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, fontSize: 11, fontFamily: "var(--font-h)", color: "var(--text)", background: "var(--bg)", border: "1px solid var(--border)", borderRadius: 8, padding: "6px 9px" }}><span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}><span style={{ fontWeight: 700 }}>{fmt(r.amount)}</span>{r.note ? " · " + dispNote(r.note) : ""}</span><span style={{ flexShrink: 0, color: "var(--muted)", fontWeight: 600 }}>{r.date || ""}</span></div>)}{rows.length > 8 && <div style={{ fontSize: 10, color: "var(--muted)", textAlign: "center", fontFamily: "var(--font-b)" }}>…and {rows.length - 8} more</div>}</div>; })()}<button disabled={lrMigrating || !_creds.cloudName || !online} onClick={migrateLocalReceipts} style={{ width: "100%", padding: "10px", border: "1.5px solid #c8820a", borderRadius: 10, background: lrMigrating ? "var(--border)" : "#FBBF2412", color: "#c8820a", fontFamily: "var(--font-h)", fontSize: 12, fontWeight: 700, cursor: (lrMigrating || !_creds.cloudName || !online) ? "not-allowed" : "pointer", opacity: (lrMigrating || !_creds.cloudName || !online) ? 0.5 : 1 }}>{lrMigrating ? "Uploading…" : !_creds.cloudName ? "Add Cloudinary credentials first" : !online ? "Offline — connect to retry" : `Re-upload ${count} receipt${count === 1 ? "" : "s"} to Cloudinary`}</button><button disabled={lrMigrating} onClick={discardLocalReceipts} style={{ width: "100%", padding: "8px", marginTop: 8, border: "none", borderRadius: 8, background: "none", color: "var(--muted)", fontFamily: "var(--font-h)", fontSize: 11, fontWeight: 600, cursor: lrMigrating ? "not-allowed" : "pointer", textDecoration: "underline", opacity: lrMigrating ? 0.4 : 1 }}>Already in cloud? Discard local cop{count === 1 ? "y" : "ies"}</button></div>; })()}
        <div style={{ ...cc, padding: 20, marginBottom: 14 }}><div onClick={() => sRecDelOpen(o => !o)} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer", marginBottom: recDelOpen ? 12 : 0 }}><div style={{ fontFamily: "var(--font-h)", fontSize: 12, color: "var(--muted)", letterSpacing: "0.5px", fontWeight: 600 }}>Recently Deleted</div><span style={{ fontSize: 10, color: "var(--muted)", transition: "transform 0.2s", display: "inline-block", transform: recDelOpen ? "rotate(0deg)" : "rotate(-90deg)" }}>▾</span></div>{recDelOpen && (recDelItems === null ? <button onClick={loadRecentlyDeleted} disabled={recDelLoading} style={{ width: "100%", padding: "10px", border: "1.5px solid var(--border)", borderRadius: 10, background: "var(--card)", color: recDelLoading ? "var(--muted)" : "var(--text)", fontFamily: "var(--font-h)", fontSize: 12, fontWeight: 600, cursor: recDelLoading ? "not-allowed" : "pointer", opacity: recDelLoading ? 0.6 : 1 }}>{recDelLoading ? "Loading…" : "Load deleted items (last 30 days)"}</button> : recDelItems.length === 0 ? <div style={{ fontSize: 12, color: "var(--muted)", textAlign: "center", padding: "8px 0" }}>No items deleted in the last 30 days</div> : <><button onClick={() => { const cutoff = new Date(Date.now() - 30 * 864e5).toISOString(); if (!window.confirm("Permanently delete all items soft-deleted more than 30 days ago? This cannot be undone.")) return; ["expenses","incomes","transfers","recurring","events","splits"].forEach(t => sbDeleteWhere(t, "deleted_at=lt." + cutoff)); showT("Expired items (>30 days) purged from database", "success"); }} style={{ width: "100%", padding: "8px", border: "1.5px solid var(--danger)", borderRadius: 8, background: "#D4726A10", color: "var(--danger)", fontFamily: "var(--font-h)", fontSize: 11, fontWeight: 600, cursor: "pointer", marginBottom: 10, display: "flex", alignItems: "center", justifyContent: "center", gap: 4 }}><Trash size={12} />Purge expired (&gt;30 days old)</button>{recDelItems.map(item => <div key={item.id} style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 0", borderBottom: "1px solid var(--border)" }}><div style={{ flex: 1, minWidth: 0 }}><div style={{ fontSize: 12, fontFamily: "var(--font-h)", fontWeight: 600, color: "var(--text)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{item._tbl === "recurring" ? item.name : item._tbl === "splits" ? (item.name + " · " + fmt(item.amount) + (item.note ? " · " + item.note : "")) : (fmt(item.amount) + (item.note ? " · " + item.note : "") + " · " + (item.date || ""))}</div><div style={{ fontSize: 10, color: "var(--muted)", marginTop: 2 }}>{item._tbl} · deleted {new Date(item.deleted_at).toLocaleDateString()}</div></div><button onClick={() => restoreDeleted(item)} style={{ padding: "5px 10px", border: "1.5px solid var(--pos)", borderRadius: 7, background: "#6BAA7512", color: "var(--pos)", fontFamily: "var(--font-h)", fontSize: 11, fontWeight: 600, cursor: "pointer", flexShrink: 0 }}>Restore</button><button onClick={() => { sbDeleteWhere(item._tbl, "id=eq." + item.id); sRecDelItems(p => p.filter(i => i.id !== item.id)); showT("Permanently deleted", "success"); }} style={{ padding: "5px 8px", border: "1.5px solid var(--danger)", borderRadius: 7, background: "#D4726A10", color: "var(--danger)", fontFamily: "var(--font-h)", fontSize: 11, fontWeight: 600, cursor: "pointer", flexShrink: 0 }}>✕</button></div>)}</>)}</div>
        <div style={{ ...cc, padding: 20, marginBottom: 14 }}><div style={{ fontFamily: "var(--font-h)", fontSize: 12, color: "var(--muted)", marginBottom: 14, letterSpacing: "0.5px", fontWeight: 600 }}>Danger Zone</div>{!clr ? <button onClick={() => { sClr(true); sNukeTxt(""); }} style={{ width: "100%", padding: "13px", border: "1.5px solid var(--danger)", borderRadius: 10, background: "#D4726A12", color: "var(--danger)", fontFamily: "var(--font-h)", fontSize: 13, cursor: "pointer", fontWeight: 600 }}>Clear All Data</button> : <div><p style={{ fontSize: 13, color: "var(--danger)", marginBottom: 8, lineHeight: 1.5 }}>Delete everything permanently?</p>{getPendingSyncCount() > 0 && <p style={{ fontSize: 12, color: "var(--neg)", marginBottom: 8, lineHeight: 1.5, display: "flex", alignItems: "flex-start", gap: 4 }}><Warning size={14} weight="fill" style={{ flexShrink: 0, marginTop: 1 }} /><span>{getPendingSyncCount()} unsaved change{getPendingSyncCount() === 1 ? "" : "s"} pending sync — will be permanently lost.</span></p>}<button onClick={expBackup} style={{ width: "100%", padding: "9px", border: "1.5px solid var(--pos)", borderRadius: 8, background: "#6BAA7512", color: "var(--pos)", fontFamily: "var(--font-h)", fontSize: 12, cursor: "pointer", fontWeight: 600, marginBottom: 10 }}>↓ Download backup first</button><p style={{ fontSize: 11, color: "var(--muted)", marginBottom: 6 }}>Type <strong>DELETE</strong> to confirm:</p><input value={nukeTxt} onChange={e => sNukeTxt(e.target.value)} placeholder="DELETE" autoCapitalize="characters" style={{ width: "100%", padding: "9px 11px", border: "1px solid var(--danger)", borderRadius: 8, marginBottom: 10, fontSize: 13, fontFamily: "monospace", background: "var(--card)", color: "var(--text)" }} /><div style={{ display: "flex", gap: 8 }}><button onClick={() => { sClr(false); sNukeTxt(""); }} style={{ flex: 1, padding: "11px", border: "1.5px solid var(--border)", borderRadius: 10, background: "var(--card)", color: "var(--ts)", fontFamily: "var(--font-h)", fontSize: 13, cursor: "pointer" }}>Cancel</button><button disabled={nukeTxt !== "DELETE"} onClick={() => { if (nukeTxt !== "DELETE") return; sEx([]); sInc([]); sTr([]); sStl([]); sCats(DC); sIsrc(DI); sSp([]); sEvs([]); sRec([]); sWsb({}); sBudgets({}); sGoals([]); sClr(false); sNukeTxt(""); Object.keys(localStorage).filter(k => k.startsWith("nomad-") && k !== "nomad-credentials").forEach(k => localStorage.removeItem(k));["expenses", "incomes", "transfers", "settlements", "splits", "recurring", "events"].forEach(t => sbDeleteWhere(t, "id=neq.null")); sbDeleteWhere("wallet_balances", "wallet_id=neq.null"); showT(online ? "Data cleared" : "Clear queued for sync", "success") }} style={{ flex: 1, padding: "11px", border: "none", borderRadius: 10, background: nukeTxt === "DELETE" ? "var(--danger)" : "#D4726A66", color: "#fff", fontFamily: "var(--font-h)", fontSize: 13, cursor: nukeTxt === "DELETE" ? "pointer" : "not-allowed", fontWeight: 600 }}>Yes, Delete</button></div></div>}</div>
        <div style={{ textAlign: "center", padding: "24px 20px", color: "var(--muted)", fontSize: 12, lineHeight: 1.8, fontStyle: "italic" }}>NOMAD v10.5 — Track smart. Spend wise. 🦁</div></div>}

    </div>}

    {module === "finance" && (() => {
      // ——— Ask NOMAD (v2) ———
      // The model now receives the FULL redacted ledger (every expense/income
      // row with wallet + category names, capped at 500/200 newest), month and
      // all-time summaries, recurring bills with due dates and pending IOUs —
      // so filter questions ("over ₹500 from cash last month") are answerable.
      // UI: theme-var colors (dark-mode safe), real icons, coverage badge,
      // voice input, copy-on-answer.
      // Everything below is render-path work over the full ledger — bail
      // before any of it while the sheet is closed (the common case), or every
      // App re-render pays for redaction/sorts it immediately throws away.
      if (!chatOpen) return null;
      const today = localDateKey();
      const cm = today.slice(0, 7);
      const myEx = ex.filter(e => !isTrackedExp(e));
      const wNameOf = id => wallets.find(w => w.id === id)?.name || id || "?";
      const cNameOf = id => trendCatOf(id, cats).name;
      const sNameOf = id => isrc.find(s => s.id === id)?.name || id || "?";
      // Sort + cap BEFORE redacting: redactTransactions runs 8 regexes per
      // note, so it must only see the rows that actually get sent.
      const expRows = redactTransactions([...myEx].sort((a, b) => (b.date || "").localeCompare(a.date || "")).slice(0, 500)).map(e => ({ d: e.date, a: e.amount, c: cNameOf(e.categoryId), w: wNameOf(e.walletId), n: (e.note || "").slice(0, 48) }));
      const incRows = redactTransactions([...inc].sort((a, b) => (b.date || "").localeCompare(a.date || "")).slice(0, 200)).map(i => ({ d: i.date, a: i.amount, s: sNameOf(i.sourceId), w: wNameOf(i.walletId), n: (i.note || "").slice(0, 48) }));
      const monthExpense = roundMoney(myEx.filter(e => (e.date || "").startsWith(cm)).reduce((s, e) => s + e.amount, 0));
      const monthIncome = roundMoney(inc.filter(i => (i.date || "").startsWith(cm)).reduce((s, i) => s + i.amount, 0));
      const allTimeExpense = roundMoney(myEx.reduce((s, e) => s + e.amount, 0));
      const allTimeIncome = roundMoney(inc.reduce((s, i) => s + i.amount, 0));
      const catTotals = {};
      myEx.forEach(e => { catTotals[e.categoryId] = (catTotals[e.categoryId] || 0) + e.amount; });
      const topCats = Object.entries(catTotals).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([id, amt]) => ({ name: cNameOf(id), amount: amt, pct: allTimeExpense > 0 ? Math.round(amt / allTimeExpense * 100) : 0 }));
      const wBals = wallets.map(w => ({ name: w.name, balance: roundMoney(wBal[w.id] || 0) }));
      const activeRec = rec.filter(r => r.active !== false);
      // Bills only — a recurring salary handed to the chat as a "bill" was
      // described back as money you owe. Income is sent separately.
      const recurringBills = activeRec.filter(r => !isRecIncome(r)).slice(0, 20).map(r => ({ name: r.name || "bill", amount: r.amount, due: getRecurringDueDate(r, today), outstanding: isRecurringDueToday(r, today) }));
      const recurringIncome = activeRec.filter(isRecIncome).slice(0, 10).map(r => ({ name: r.name || "income", amount: r.amount, expected: getRecurringDueDate(r, today) }));
      const iou = { owedToMe: roundMoney(sp.filter(s => s.direction === "owed" && !s.settled).reduce((t, s) => t + s.amount, 0)), iOwe: roundMoney(sp.filter(s => s.direction === "owe" && !s.settled).reduce((t, s) => t + s.amount, 0)) };
      const totalTx = myEx.length + inc.length;
      // Single source for the coverage extremes — the header badge and the
      // coverage object sent to the model must describe the same range.
      // Derive the span from the WHOLE ledger, not from expRows — that list is
      // capped at 500 for the fallback prompt, so past 500 expenses the badge
      // used to claim a narrower history than the query engine actually reads.
      const allDates = myEx.map(e => e.date).filter(Boolean);
      const oldestD = allDates.length ? allDates.reduce((a, d) => (d < a ? d : a)) : null;
      const newestD = allDates.length ? allDates.reduce((a, d) => (d > a ? d : a)) : null;
      // The fallback path only ships the 500 newest rows, so its coverage block
      // must describe THAT window — telling the model it covers the full span
      // while withholding the older rows is how "I have no data for June" turns
      // into a confident wrong answer.
      const sentFrom = expRows[expRows.length - 1]?.d || null, sentTo = expRows[0]?.d || null;
      const monLbl = k => { if (!k) return "?"; const d = new Date(`${k}T12:00:00`); return `${d.toLocaleDateString("en-US", { month: "short" })} ’${String(d.getFullYear()).slice(2)}`; };
      const covLabel = totalTx === 0 ? "No data yet" : oldestD ? `${totalTx} txns · ${monLbl(oldestD)} – ${monLbl(newestD)}` : `${totalTx} txns`;
      // Every row, uncapped — the deterministic query runs over the WHOLE
      // ledger, not the 500 newest that fit in a prompt. This is the "full
      // control" half: filtering and totals happen here, on real data.
      const queryRows = buildQueryRows({
        expenses: myEx, incomes: inc,
        categoryName: id => cNameOf(id), walletName: id => wNameOf(id), sourceName: id => sNameOf(id),
      });
      // Ask the model for a QUERY SPEC, run it locally, and hand the computed
      // result back for phrasing. Any failure along the way (no AI, bad spec,
      // question isn't a lookup) falls through to the original row-dump path,
      // so the chat degrades instead of breaking.
      const resolveFacts = async (question) => {
        try {
          const r = await fetch("/api/ai-analyze", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              mode: "chat-query", question, today,
              categories: cats.map(c => ({ id: c.id, name: c.name })),
              wallets: wallets.map(w => ({ id: w.id, name: w.name })),
              sources: isrc.map(s => ({ id: s.id, name: s.name })),
            }),
          });
          if (!r.ok) return null;
          const spec = await r.json();
          // "Needs no lookup" is NOT the same as "the query path failed", and
          // collapsing them into one null is what sent the entire 500-row
          // ledger along with "Hello". That prompt is ~6k tokens, which is a
          // whole minute's allowance on a free provider tier — so a greeting
          // could exhaust every provider at once and come back "All AI
          // providers failed", on the one question that needed no data at all.
          if (spec?.needsData === false) return { skipRows: true };
          const clean = sanitizeQuerySpec(spec, {
            categories: cats.map(c => c.name), wallets: wallets.map(w => w.name), sources: isrc.map(s => s.name),
          });
          // A spec with no filter at all would "match" the entire ledger and
          // answer a question the user didn't ask — let the general path handle it.
          if (isEmptySpec(clean)) return null;
          const result = runQuery(queryRows, clean, today);
          // The query ran on the real local notes (it has to — that's what
          // makes the match exact); only what LEAVES the device is redacted,
          // same rule as the raw row dump.
          const safe = { ...result, rows: result.rows.map(row => ({ ...row, note: redact(row.note || "").slice(0, 64) })) };
          return {
            queryFacts: formatQueryFacts(safe),
            queryRestate: String(spec.restate || "").slice(0, 200),
          };
        } catch { return null; }
      };
      const sendChat = async (q) => {
        if (!q.trim() || chatLoading) return;
        sChatMsgs(p => [...p, { role: "user", content: q.trim() }]);
        sChatInput("");
        sChatLoading(true);
        try {
          sChatStage("reading your question…");
          const resolved = await resolveFacts(q.trim());
          const grounded = resolved?.queryFacts ? resolved : null;
          const skipRows = !!resolved?.skipRows;
          sChatStage(grounded ? `searching ${queryRows.length} transaction${queryRows.length === 1 ? "" : "s"}…` : skipRows ? "thinking…" : "crunching your numbers…");
          // Three payload sizes, smallest first. Grounded: the figures only —
          // chatQuery already ran over the FULL local ledger. No-lookup: the
          // summaries, so the model still knows whose finances it is talking
          // about without a single row. Otherwise: the row dump, which is the
          // fallback, not the default.
          const summaryCtx = { today, month: cm, monthIncome, monthExpense, allTimeIncome, allTimeExpense, topCategories: topCats, walletBalances: wBals, recurringBills, recurringIncome, recurringCount: activeRec.length, iou, streak: finStreak };
          const ctx = grounded
            ? { today, month: cm, monthIncome, monthExpense, walletBalances: wBals, ...grounded }
            : skipRows
              ? summaryCtx
              : { ...summaryCtx, expenses: expRows, incomes: incRows, coverage: { from: sentFrom, to: sentTo, total: myEx.length, sent: expRows.length } };
          const r = await fetch("/api/ai-chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question: q.trim(), context: ctx }) });
          const d = await apiJson(r);
          // `trimmed` means the full ledger was refused and the answer came
          // from the newest rows only — say so rather than letting a partial
          // answer pass as a complete one.
          const answer = r.ok && d.trimmed ? `${d.answer}\n\n_(Answered from your most recent transactions — the full ledger was too large for the AI provider just now.)_` : d.answer;
          sChatMsgs(p => [...p, { role: "assistant", content: r.ok ? answer : (d.error || "Something went wrong.") }]);
        } catch {
          sChatMsgs(p => [...p, { role: "assistant", content: "Network error — check your connection." }]);
        } finally { sChatLoading(false); sChatStage(""); }
      };
      const micSupported = typeof window !== "undefined" && (window.SpeechRecognition || window.webkitSpeechRecognition);
      const toggleMic = () => {
        if (chatMic) { try { chatRecRef.current?.stop(); } catch { /* already stopped */ } sChatMic(false); return; }
        const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
        if (!SR) return;
        try {
          const r = new SR();
          r.lang = "en-IN"; r.interimResults = false; r.maxAlternatives = 1; r.continuous = false;
          r.onresult = ev => { const t = ev.results?.[0]?.[0]?.transcript || ""; if (t) sChatInput(p => (p ? p + " " : "") + t); sChatMic(false); };
          r.onerror = () => sChatMic(false);
          r.onend = () => sChatMic(false);
          chatRecRef.current = r;
          r.start();
          sChatMic(true);
        } catch { sChatMic(false); }
      };
      const copyMsg = t => {
        if (!navigator.clipboard?.writeText) { showT("Clipboard unavailable in this browser", "error"); return; }
        navigator.clipboard.writeText(String(t || "")).then(() => showT("Copied to clipboard", "success")).catch(() => showT("Copy failed", "error"));
      };
      const QUICK_QS = [
        { q: "Everything over ₹500 last month", icon: Receipt, color: "#D4704A" },
        { q: "How much did I spend from cash this month?", icon: Wallet, color: "var(--pos)" },
        { q: "Compare this month vs last month", icon: ArrowsLeftRight, color: "var(--acc)" },
        { q: "Which bills are due soon?", icon: Timer, color: "#E0A44A" },
      ];
      const chatView = chatMsgs.length > 0 ? "chat" : "home";
      const iconBtn = (disabled) => ({ width: 40, height: 40, borderRadius: 12, border: "1.5px solid var(--border)", background: "var(--bg)", display: "flex", alignItems: "center", justifyContent: "center", cursor: disabled ? "not-allowed" : "pointer", flexShrink: 0, padding: 0, transition: "transform 0.12s ease" });
      return <>
        <style>{`
@keyframes chatBounce { 0%, 60%, 100% { transform: translateY(0); opacity: 0.35; } 30% { transform: translateY(-6px); opacity: 1; } }
@keyframes chatSlideUp { from { opacity: 0; transform: translateY(14px); } to { opacity: 1; transform: translateY(0); } }
@keyframes chatFadeIn { from { opacity: 0; } to { opacity: 1; } }
@keyframes chatExpand { from { opacity: 0; transform: scale(0.94) translateY(24px); transform-origin: bottom center; } to { opacity: 1; transform: scale(1) translateY(0); transform-origin: bottom center; } }
@keyframes chatMicPulse { 0%, 100% { box-shadow: 0 0 0 0 rgba(224,82,82,0.35); } 50% { box-shadow: 0 0 0 7px rgba(224,82,82,0); } }
@keyframes chatAurora { 0% { background-position: 0% 50%; } 50% { background-position: 100% 50%; } 100% { background-position: 0% 50%; } }
@keyframes chatGlow { 0%, 100% { box-shadow: 0 0 0 0 rgba(224,122,95,0.45); } 50% { box-shadow: 0 0 0 6px rgba(224,122,95,0); } }
@keyframes chatPop { from { opacity: 0; transform: scale(0.9) translateY(8px); } to { opacity: 1; transform: scale(1) translateY(0); } }
@keyframes chatLiveDot { 0%, 100% { opacity: 1; transform: scale(1); } 50% { opacity: 0.35; transform: scale(0.7); } }
@keyframes chatSweep { 0% { transform: translateX(-120%); } 100% { transform: translateX(220%); } }
.nmd-body .nmd-p { margin: 3px 0; }
.nmd-body .nmd-p:first-child { margin-top: 0; }
.nmd-body .nmd-h { font-weight: 800; margin: 9px 0 4px; color: var(--text); font-family: var(--font-h); font-size: 12px; letter-spacing: 0.3px; }
.nmd-body .nmd-sp { height: 5px; }
.nmd-body .nmd-li { display: flex; gap: 7px; margin: 4px 0; align-items: flex-start; }
.nmd-body .nmd-li .nmd-dot { color: #D4704A; font-weight: 800; line-height: 1.5; }
.nmd-body .nmd-txs { display: flex; flex-direction: column; margin: 9px 0; border-radius: 13px; overflow: hidden; border: 1px solid var(--border); box-shadow: 0 2px 10px rgba(0,0,0,0.05); }
.nmd-body .nmd-tx { display: flex; align-items: center; gap: 9px; padding: 9px 11px; background: var(--bg); }
.nmd-body .nmd-tx + .nmd-tx { border-top: 1px solid var(--border); }
.nmd-body .nmd-tx-d { font-size: 10.5px; color: var(--muted); min-width: 42px; font-family: var(--font-h); font-weight: 700; letter-spacing: 0.2px; }
.nmd-body .nmd-tx-n { flex: 1; min-width: 0; font-size: 12.5px; line-height: 1.35; color: var(--text); }
.nmd-body .nmd-tx-a { font-weight: 800; color: #D4704A; font-family: var(--font-h); white-space: nowrap; font-size: 13px; }
.nmd-body .nmd-tx-a.nmd-in { color: var(--pos); }
.nmd-body code { background: rgba(125,140,222,0.14); border-radius: 5px; padding: 1px 5px; font-size: 12px; font-family: ui-monospace, monospace; }
`}</style>
        {chatOpen && <div style={{ position: "fixed", inset: 0, background: "rgba(20,14,10,0.55)", backdropFilter: "blur(3px)", WebkitBackdropFilter: "blur(3px)", zIndex: 54, display: "flex", flexDirection: "column", justifyContent: "flex-end", animation: "chatFadeIn 0.2s ease" }} onClick={(e) => { if (e.target === e.currentTarget) sChatOpen(false); }}>
          <div style={{ background: "var(--bg)", borderRadius: "26px 26px 0 0", height: "86%", display: "flex", flexDirection: "column", overflow: "hidden", animation: "chatExpand 0.3s cubic-bezier(0.34,1.56,0.64,1) forwards", boxShadow: "0 -8px 40px rgba(0,0,0,0.28)" }}>
            {/* Aurora gradient header — the signature look of Ask NOMAD */}
            <div style={{ position: "relative", padding: "12px 16px 14px", background: "linear-gradient(120deg, var(--neg), #D4704A, #E0A44A, #D4704A)", backgroundSize: "300% 300%", animation: "chatAurora 9s ease infinite", overflow: "hidden" }}>
              <div style={{ position: "absolute", top: 0, left: 0, right: 0, height: "100%", background: "linear-gradient(100deg, transparent, rgba(255,255,255,0.22), transparent)", transform: "translateX(-120%)", animation: "chatSweep 5s ease-in-out 0.6s infinite", pointerEvents: "none" }} />
              <div style={{ width: 38, height: 4, borderRadius: 4, background: "rgba(255,255,255,0.55)", margin: "0 auto 12px" }} />
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, position: "relative" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 11, minWidth: 0 }}>
                  <div style={{ width: 42, height: 42, borderRadius: "50%", background: "rgba(255,255,255,0.92)", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0, animation: "chatGlow 2.6s ease infinite", boxShadow: "0 3px 10px rgba(0,0,0,0.14)" }}><Lion mood="happy" size={32} /></div>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 5 }}><span style={{ fontSize: 16.5, fontWeight: 800, color: "#fff", letterSpacing: 0.3, fontFamily: "var(--font-h)" }}>Ask NOMAD</span><Sparkle size={15} weight="fill" color="#FFF3D6" /></div>
                    <div style={{ display: "flex", alignItems: "center", gap: 5, marginTop: 1 }}><span style={{ width: 6, height: 6, borderRadius: "50%", background: "#BFF3C6", animation: "chatLiveDot 1.8s ease infinite", flexShrink: 0 }} /><span style={{ fontSize: 10.5, color: "rgba(255,255,255,0.9)", fontFamily: "var(--font-h)", fontWeight: 600, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{covLabel}</span></div>
                  </div>
                </div>
                <div style={{ display: "flex", gap: 7, alignItems: "center", flexShrink: 0 }}>
                  {chatMsgs.length > 0 && <button onClick={() => { sChatMsgs([]); sChatInput(""); }} style={{ fontSize: 12, color: "#fff", background: "rgba(255,255,255,0.18)", border: "none", cursor: "pointer", padding: "6px 11px", borderRadius: 10, fontFamily: "var(--font-h)", fontWeight: 700 }}>Clear</button>}
                  <button onClick={() => sChatOpen(false)} aria-label="Close" style={{ width: 30, height: 30, borderRadius: "50%", background: "rgba(255,255,255,0.2)", border: "none", cursor: "pointer", color: "#fff", display: "flex", alignItems: "center", justifyContent: "center", padding: 0 }}><IconX size={16} /></button>
                </div>
              </div>
            </div>
            <div ref={chatScrollRef} className="nmd-body" style={{ flex: 1, overflowY: "auto", padding: "18px 16px 10px", display: "flex", flexDirection: "column", scrollBehavior: "smooth" }}>
              {chatView === "home" ? <>
                <div style={{ display: "flex", gap: 10, marginBottom: 22, animation: "chatSlideUp 0.35s ease forwards" }}>
                  <div style={{ flexShrink: 0, marginTop: 2 }}><Lion mood="happy" size={28} /></div>
                  <div style={{ background: "var(--card)", borderRadius: "4px 18px 18px 18px", padding: "13px 15px", fontSize: 13.5, color: "var(--text)", lineHeight: 1.6, border: "1px solid var(--border)", maxWidth: "82%", fontFamily: "var(--font-b)", boxShadow: "0 2px 12px rgba(0,0,0,0.05)" }}>Hi! I know every transaction you've logged. Ask me to <strong>filter, total or compare</strong> them — by wallet, category, amount or date. 🦁</div>
                </div>
                <div style={{ fontSize: 10.5, letterSpacing: 1.8, color: "var(--muted)", marginBottom: 11, paddingLeft: 3, fontFamily: "var(--font-h)", fontWeight: 700 }}>TRY ASKING</div>
                {QUICK_QS.map((item, i) => { const Ic = item.icon; return <button key={item.q} onClick={() => sendChat(item.q)} style={{ display: "flex", alignItems: "center", gap: 12, background: "var(--card)", border: "1px solid var(--border)", borderRadius: 16, padding: "12px 13px", textAlign: "left", fontSize: 13.5, color: "var(--text)", cursor: "pointer", marginBottom: 9, fontFamily: "var(--font-b)", lineHeight: 1.35, animation: `chatPop 0.4s cubic-bezier(0.34,1.56,0.64,1) ${0.08 + i * 0.07}s both`, boxShadow: "0 1px 8px rgba(0,0,0,0.04)" }}><span style={{ width: 34, height: 34, borderRadius: 11, background: tint(item.color, "1c"), display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}><Ic size={18} weight="bold" color={item.color} /></span><span style={{ flex: 1, fontWeight: 600 }}>{item.q}</span><ArrowRight size={15} weight="bold" color="var(--muted)" style={{ flexShrink: 0, opacity: 0.5 }} /></button>; })}
                <div style={{ display: "flex", alignItems: "flex-start", gap: 10, marginTop: 12, padding: "13px 14px", background: "linear-gradient(135deg, rgba(123,140,222,0.09), rgba(224,122,95,0.07))", border: "1px dashed var(--border)", borderRadius: 16, animation: "chatPop 0.4s ease 0.4s both" }}><span style={{ width: 34, height: 34, borderRadius: 11, background: "#7B8CDE1c", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}><FilePdf size={18} weight="bold" color="var(--acc)" /></span><div style={{ fontSize: 12, color: "var(--muted)", lineHeight: 1.55, fontFamily: "var(--font-b)" }}><strong style={{ color: "var(--text)" }}>Attach a statement</strong> — tap the clip and drop a bank/UPI export (CSV, PDF or screenshot). I'll find the transactions you forgot to log.</div></div>
              </> : <>
                {chatMsgs.map((m, i) => <Fragment key={i}>
                  <div style={{ display: "flex", justifyContent: m.role === "user" ? "flex-end" : "flex-start", marginBottom: m.role === "assistant" ? 4 : 12, animation: "chatSlideUp 0.32s ease forwards", opacity: 0 }}>
                    {m.role === "assistant" && <div style={{ flexShrink: 0, marginRight: 8, marginTop: 2 }}><Lion mood="happy" size={28} /></div>}
                    {m.role === "user"
                      ? <div style={{ maxWidth: "78%", padding: "11px 14px", borderRadius: "18px 18px 5px 18px", background: "linear-gradient(135deg, var(--neg), #D4704A)", color: "#fff", fontSize: 13.5, lineHeight: 1.5, boxShadow: "0 3px 12px rgba(212,112,74,0.32)", fontFamily: "var(--font-b)", wordBreak: "break-word" }} dangerouslySetInnerHTML={{ __html: String(m.content || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;").replace(/\*\*(.*?)\*\*/g, "<strong>$1</strong>").replace(/\n/g, "<br>") }} />
                      : <div style={{ maxWidth: "82%", padding: "11px 14px", borderRadius: "5px 18px 18px 18px", background: "var(--card)", color: "var(--text)", border: "1px solid var(--border)", fontSize: 13.5, lineHeight: 1.55, fontFamily: "var(--font-b)", boxShadow: "0 2px 12px rgba(0,0,0,0.05)", wordBreak: "break-word" }} dangerouslySetInnerHTML={{ __html: renderChatHtml(m.content) }} />}
                  </div>
                  {m.role === "assistant" && <div style={{ display: "flex", justifyContent: "flex-start", margin: "0 0 12px 36px", gap: 4 }}><button onClick={() => copyMsg(m.content)} style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 10.5, color: "var(--muted)", background: "var(--card)", border: "1px solid var(--border)", cursor: "pointer", padding: "4px 9px", borderRadius: 8, fontFamily: "var(--font-h)", fontWeight: 600 }}><CopySimple size={12} />Copy</button></div>}
                  {m.action === "recon" && <div style={{ display: "flex", justifyContent: "flex-start", margin: "-4px 0 14px 36px" }}><button onClick={() => { sChatOpen(false); sTab("settings"); showT("Review & import is under RECONCILE BANK STATEMENT", "info"); }} style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "9px 15px", borderRadius: 12, border: "none", background: "linear-gradient(135deg, var(--acc), #6A7BD0)", color: "#fff", fontSize: 12.5, fontWeight: 700, cursor: "pointer", fontFamily: "var(--font-h)", boxShadow: "0 3px 12px rgba(123,140,222,0.35)" }}><Receipt size={15} weight="bold" />Review &amp; import<ArrowRight size={14} weight="bold" /></button></div>}
                </Fragment>)}
                {chatLoading && <div style={{ display: "flex", justifyContent: "flex-start", marginBottom: 12, animation: "chatSlideUp 0.3s ease forwards" }}><div style={{ flexShrink: 0, marginRight: 8, marginTop: 2 }}><Lion mood="happy" size={28} /></div><div style={{ display: "flex", alignItems: "center", gap: 9, background: "var(--card)", borderRadius: "5px 18px 18px 18px", padding: "11px 15px", border: "1px solid var(--border)", boxShadow: "0 2px 12px rgba(0,0,0,0.05)" }}><div style={{ display: "flex", gap: 5, alignItems: "center" }}>{[0, 1, 2].map(j => <div key={j} style={{ width: 7, height: 7, borderRadius: "50%", background: "#D4704A", animation: `chatBounce 1.2s ease-in-out ${j * 0.18}s infinite` }} />)}</div><span style={{ fontSize: 11.5, color: "var(--muted)", fontFamily: "var(--font-h)", fontWeight: 600 }}>{chatStage || "crunching your numbers…"}</span></div></div>}
              </>}
            </div>
            <div style={{ padding: "10px 12px calc(env(safe-area-inset-bottom, 0px) + 10px)", borderTop: "1px solid var(--border)", display: "flex", gap: 8, background: "var(--card)", alignItems: "center" }}>
              <label title="Attach a bank/UPI statement (CSV, PDF, HTML or screenshot)" style={{ ...iconBtn(chatLoading), opacity: chatLoading ? 0.5 : 1 }}>
                <Paperclip size={18} weight="bold" color="var(--muted)" />
                <input type="file" accept=".csv,.pdf,.html,.htm,application/pdf,text/html,image/*" disabled={chatLoading} onChange={e => { if (e.target.files[0]) handleChatFile(e.target.files[0]); e.target.value = ""; }} style={{ display: "none" }} />
              </label>
              <input value={chatInput} onChange={e => sChatInput(e.target.value)} onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendChat(chatInput); } }} placeholder={chatMic ? "Listening…" : "Ask about your finances…"} style={{ flex: 1, minWidth: 0, padding: "11px 14px", borderRadius: 22, border: `1.5px solid ${chatMic ? "#E05252" : "var(--border)"}`, background: "var(--bg)", color: "var(--text)", fontSize: 13.5, fontFamily: "var(--font-b)", outline: "none" }} />
              {micSupported && <button onClick={toggleMic} title={chatMic ? "Stop listening" : "Speak your question"} style={{ ...iconBtn(false), borderRadius: "50%", border: `1.5px solid ${chatMic ? "#E05252" : "var(--border)"}`, background: chatMic ? "rgba(224,82,82,0.12)" : "var(--bg)", animation: chatMic ? "chatMicPulse 1.4s ease infinite" : "none" }}><Microphone size={18} weight={chatMic ? "fill" : "regular"} color={chatMic ? "#E05252" : "var(--muted)"} /></button>}
              <button onClick={() => sendChat(chatInput)} disabled={chatLoading || !chatInput.trim()} aria-label="Send" style={{ width: 40, height: 40, borderRadius: "50%", border: "none", background: chatLoading || !chatInput.trim() ? "var(--border)" : "linear-gradient(135deg, var(--neg), #D4704A)", color: "#fff", cursor: chatLoading || !chatInput.trim() ? "not-allowed" : "pointer", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0, padding: 0, boxShadow: chatLoading || !chatInput.trim() ? "none" : "0 3px 12px rgba(212,112,74,0.4)", transition: "transform 0.12s ease" }}><PaperPlaneTilt size={17} weight="fill" /></button>
            </div>
          </div>
        </div>}
      </>;
    })()}
    {module === "finance" && dlBanner && deadLetterCount > 0 && <div style={{ position: "fixed", bottom: 84, left: 0, right: 0, maxWidth: 430, margin: "0 auto", background: "var(--danger)", color: "#fff", padding: "10px 14px", display: "flex", alignItems: "center", gap: 8, zIndex: 49, fontSize: 12, fontFamily: "var(--font-h)", fontWeight: 600, boxShadow: "0 -2px 10px rgba(212,114,106,0.4)" }}><span style={{ flex: 1 }}>⚠ {deadLetterCount} change{deadLetterCount === 1 ? "" : "s"} failed to sync</span><button onClick={() => { sTab("settings"); sDlBanner(false); }} style={{ background: "rgba(255,255,255,0.25)", border: "none", borderRadius: 8, color: "#fff", fontFamily: "var(--font-h)", fontSize: 11, fontWeight: 700, padding: "4px 10px", cursor: "pointer" }}>Fix ›</button><button onClick={() => sDlBanner(false)} style={{ background: "none", border: "none", color: "#fff", fontSize: 18, cursor: "pointer", padding: "0 2px", lineHeight: 1, opacity: 0.8 }}>✕</button></div>}
{module === "finance" && <div style={{ position: "fixed", bottom: 0, left: 0, right: 0, maxWidth: 430, margin: "0 auto", zIndex: 50 }}><div style={{ position: "relative", height: 76 }}><svg width="100%" height="76" viewBox="0 0 430 76" preserveAspectRatio="none" style={{ position: "absolute", inset: 0, display: "block", filter: "drop-shadow(0 -2px 12px rgba(0,0,0,0.07))" }}><path d="M0,18 L430,18 L430,76 L0,76 Z" fill="var(--nav-bg)" stroke="var(--border)" strokeWidth="1" /></svg><div style={{ position: "absolute", inset: "18px 0 0 0", display: "flex" }}>{[{ id: "dashboard", label: "Home" }, { id: "events", label: "Events" }, { id: "__fab", label: "" }, { id: "history", label: "History" }, { id: "settings", label: "Settings" }].map(n => n.id === "__fab" ? <div key="__fab" style={{ flex: 1 }} /> : <button key={n.id} onClick={() => { hapticSelection(); sTab(n.id); }} style={{ flex: 1, padding: "8px 0 0", border: "none", background: "none", display: "flex", flexDirection: "column", alignItems: "center", gap: 3, cursor: "pointer", opacity: tab === n.id ? 1 : 0.45 }}><div style={{ position: "relative", display: "flex", alignItems: "center", justifyContent: "center" }}>{tab === n.id && <span key={"rip" + n.id} style={{ position: "absolute", top: "50%", left: "50%", width: 30, height: 30, borderRadius: "50%", background: "var(--neg)", pointerEvents: "none", animation: "ripple 0.6s ease-out forwards" }} />}<NI type={n.id} active={tab === n.id} />{n.id === "settings" && deadLetterCount > 0 && <div style={{ position: "absolute", top: -2, right: -2, width: 8, height: 8, borderRadius: "50%", background: "var(--danger)", border: "2px solid var(--nav-bg)" }} />}{n.id === "dashboard" && notifUnread > 0 && tab !== "dashboard" && <div style={{ position: "absolute", top: -2, right: -2, width: 8, height: 8, borderRadius: "50%", background: "var(--neg)", border: "2px solid var(--nav-bg)" }} />}</div><span style={{ fontFamily: "var(--font-h)", fontSize: 9, color: tab === n.id ? "var(--neg)" : "var(--muted)", fontWeight: tab === n.id ? 600 : 400 }}>{n.label}</span></button>)}</div><button onClick={() => { hapticLight(); sTab("add"); }} aria-label="Add" style={{ position: "absolute", top: 16, left: "50%", width: 52, height: 52, borderRadius: "50%", border: "3px solid var(--nav-bg)", background: tab === "add" ? "#D4704A" : "var(--neg)", color: "#fff", cursor: "pointer", boxShadow: "0 6px 16px rgba(224,122,95,0.42), 0 2px 6px rgba(224,122,95,0.28)", display: "flex", alignItems: "center", justifyContent: "center", overflow: "hidden", transform: `translateX(-50%) scale(${tab === "add" ? 0.94 : 1})`, transition: "transform 0.18s cubic-bezier(0.34,1.56,0.64,1), background 0.18s ease" }}>{tab === "add" && <span key="fabrip" style={{ position: "absolute", top: "50%", left: "50%", width: 58, height: 58, borderRadius: "50%", background: "rgba(255,255,255,0.45)", pointerEvents: "none", animation: "navsplash 0.6s ease-out forwards" }} />}<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" style={{ position: "relative", zIndex: 1 }}><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></svg></button></div><div aria-hidden="true" style={{ height: "env(safe-area-inset-bottom, 0px)", background: "var(--nav-bg)" }} /></div>}

    {/* ——— Notification centre ———
        Holds only what still needs your attention (bills, IOUs, budget
        breaches, sync failures) — never "Expense added"-style confirmations,
        which stay pure toasts. Backed by localStorage (src/notifications.js),
        so it survives reloads and works offline / local-only. Opening it marks
        everything read; each row can be dismissed on its own. */}
    {notifOpen && <div onClick={e => { if (e.target === e.currentTarget) { sNotifOpen(false); sNotifs(markAllRead()); } }} style={{ position: "fixed", inset: 0, background: "rgba(44,40,32,0.45)", zIndex: 60, display: "flex", flexDirection: "column", justifyContent: "flex-end" }}>
      <div style={{ background: "var(--card)", borderRadius: "24px 24px 0 0", maxWidth: 430, width: "100%", margin: "0 auto", display: "flex", flexDirection: "column", maxHeight: "86%" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, padding: "20px 20px 12px", borderBottom: "1px solid var(--border)" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
            <Bell size={18} weight="fill" color="var(--neg)" />
            <span style={{ fontFamily: "var(--font-h)", fontSize: 14, fontWeight: 700, color: "var(--text)" }}>Notifications</span>
            {notifUnread > 0 && <span style={{ fontFamily: "var(--font-h)", fontSize: 10, fontWeight: 800, color: "#fff", background: "var(--danger)", borderRadius: 100, padding: "2px 7px" }}>{notifUnread} new</span>}
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
            {notifs.length > 0 && <button onClick={() => sNotifs(clearNotifications())} style={{ fontFamily: "var(--font-h)", fontSize: 11, fontWeight: 700, color: "var(--muted)", background: "var(--bg)", border: "1px solid var(--border)", borderRadius: 9, padding: "5px 10px", cursor: "pointer" }}>Clear all</button>}
            <button onClick={() => { sNotifOpen(false); sNotifs(markAllRead()); }} aria-label="Close" style={{ width: 28, height: 28, borderRadius: "50%", background: "var(--bg)", border: "none", cursor: "pointer", fontSize: 14, color: "var(--muted)" }}>✕</button>
          </div>
        </div>
        <div style={{ overflowY: "auto", padding: "10px 12px calc(16px + env(safe-area-inset-bottom))" }}>
          {notifs.length === 0 && <div style={{ textAlign: "center", padding: "44px 24px", color: "var(--muted)" }}>
            <BellSimple size={38} weight="light" color="var(--border)" />
            <div style={{ fontFamily: "var(--font-h)", fontSize: 13, fontWeight: 700, color: "var(--ts)", marginTop: 10 }}>Nothing needs you right now</div>
            <div style={{ fontSize: 11.5, lineHeight: 1.6, marginTop: 5 }}>Bills coming due, IOUs you still owe, budgets you&apos;ve blown through and sync failures land here.</div>
          </div>}
          {notifs.map(n => {
            const kind = NOTIFY_KINDS[n.kind] || NOTIFY_KINDS.info;
            const col = `var(--${kind.tone})`;
            const Icon = n.kind === "bill" ? CalendarCheck : n.kind === "iou" ? HandCoins : n.kind === "budget" ? Warning : n.kind === "sync" ? CloudWarning : n.kind === "goal" ? Target : n.kind === "streak" ? PawPrint : ChartLineUp;
            const target = n.meta?.go;
            return <div key={n.id} style={{ display: "flex", alignItems: "flex-start", gap: 11, padding: "12px 12px", marginBottom: 8, borderRadius: 14, background: n.read ? "var(--bg)" : "var(--card)", border: `1px solid ${n.read ? "var(--border)" : col}`, boxShadow: n.read ? "none" : "0 2px 10px rgba(0,0,0,0.05)" }}>
              <span style={{ width: 32, height: 32, flexShrink: 0, borderRadius: 10, display: "flex", alignItems: "center", justifyContent: "center", background: "var(--bg)", border: `1px solid ${tint(col, "40")}` }}><Icon size={17} weight="fill" color={col} /></span>
              <div onClick={target ? () => goNotif(n) : undefined} role={target ? "button" : undefined} tabIndex={target ? 0 : undefined} onKeyDown={target ? (e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); goNotif(n); } }) : undefined} style={{ flex: 1, minWidth: 0, cursor: target ? "pointer" : "default", textAlign: "left" }}>
                <div style={{ display: "flex", alignItems: "baseline", gap: 7, flexWrap: "wrap" }}>
                  <span style={{ fontFamily: "var(--font-h)", fontSize: 10, fontWeight: 800, letterSpacing: "0.5px", textTransform: "uppercase", color: col }}>{kind.label}</span>
                  <span style={{ fontSize: 10, color: "var(--muted)", fontFamily: "var(--font-h)" }}>{relTime(n.ts)}</span>
                </div>
                <div style={{ fontFamily: "var(--font-h)", fontSize: 12.5, fontWeight: 700, color: "var(--text)", marginTop: 3, lineHeight: 1.4, wordBreak: "break-word" }}>{n.title}</div>
                {n.body && <div style={{ fontSize: 11.5, color: "var(--muted)", lineHeight: 1.5, marginTop: 2, wordBreak: "break-word" }}>{n.body}</div>}
              </div>
              {target && <IconChevronRight size={15} style={{ flexShrink: 0, marginTop: 8, opacity: 0.35 }} />}
              <button onClick={() => sNotifs(dismissNotification(n.id))} aria-label="Dismiss" style={{ width: 24, height: 24, flexShrink: 0, borderRadius: "50%", border: "none", background: "transparent", color: "var(--muted)", fontSize: 13, cursor: "pointer", lineHeight: 1 }}>✕</button>
            </div>;
          })}
        </div>
      </div>
    </div>}

    {streakOpen && <StreakSheet info={streakInfo} onNoSpend={markNoSpendToday} onClose={() => sStreakOpen(false)} dm={dm} />}
    {wDelAsk && <ConfirmM title={`Remove ${wDelAsk.name}?`} body={WALLETS.some(d => d.id === wDelAsk.id) ? `${wDelAsk.name} is one of the built-in wallets. It has no transactions, so nothing changes in your history. You can add a wallet back any time from Settings.` : "It has no transactions, so nothing changes in your history."} confirmLabel="Remove" onConfirm={() => { const id = wDelAsk.id, name = wDelAsk.name; sWallets(p => p.filter(x => x.id !== id)); showT(`${name} removed`, "success"); }} onClose={() => sWDelAsk(null)} />}{delAsk && <ConfirmM title={delAsk.title} body={delAsk.body} confirmLabel="Delete" onConfirm={() => delItem(delAsk.id, delAsk.type)} onClose={() => sDelAsk(null)} />}{editTxTgt && <EditTxM item={editTxTgt.item} blockedReason={editTxTgt.blocked} categories={cats} incomeSources={isrc} wallets={wallets} onSave={editTx} onClose={() => sEditTxTgt(null)} />}
    {calW && <CalM wallet={calW} currentBal={wBal[calW.id] || 0} onSave={(v, note) => handleCal(calW.id, v, note)} onViewLedger={() => { const wv = calW; sCalW(null); sLedgerW(wv); }} onClose={() => sCalW(null)} />}{recountW && <RecountM wallet={recountW} currentBal={wBal[recountW.id] || 0} onClose={() => sRecountW(null)} />}{ledgerW && (() => { const wid = ledgerW.id; const touches = (it) => it.type === "expense" ? (it.walletId || "upi_lite") === wid : it.type === "income" ? (it.walletId || "bank") === wid : it.type === "transfer" ? (it.fromWallet === wid || it.toWallet === wid) : it.type === "settlement" ? it.walletId === wid : false; const all = [...ex.map(e => ({ ...e, type: "expense" })), ...inc.map(i => ({ ...i, type: "income" })), ...tr.map(t => ({ ...t, type: "transfer" })), ...stl.map(s => ({ ...s, type: "settlement" }))].filter(touches).sort(historySortCompare); const labelFor = (it) => it.type === "expense" ? (cats.find(c => c.id === it.categoryId)?.name || recCats.find(c => c.id === it.categoryId)?.name || "Expense") : it.type === "income" ? (isrc.find(s => s.id === it.sourceId)?.name || "Income") : it.type === "transfer" ? (it.fromWallet === wid ? `Transfer → ${wallets.find(x => x.id === it.toWallet)?.name || "?"}` : `Transfer ← ${wallets.find(x => x.id === it.fromWallet)?.name || "?"}`) : (it.splitName ? `Settle · ${it.splitName}` : "Settlement"); const lastV = walletVerify[wid]?.last; const rowVerified = (it) => { if (!lastV) return false; const precise = it.created_at || it.createdAt || it.updated_at; if (precise) return new Date(precise).getTime() <= lastV.ts; if (!it.date) return false; return it.date <= lastV.date; }; const wD = (it) => { if (it.type === "expense") return (it.walletId || "upi_lite") === wid ? -it.amount : 0; if (it.type === "income") return (it.walletId || "bank") === wid ? it.amount : 0; if (it.type === "transfer") return it.fromWallet === wid ? -it.amount : it.toWallet === wid ? it.amount : 0; if (it.type === "settlement") return it.walletId === wid ? (it.direction === "owed" ? it.amount : -it.amount) : 0; return 0; }; const _txTs = (it) => { const t = it.created_at || it.createdAt || it.updated_at; return t ? new Date(t).getTime() : new Date(it.date + "T23:59:59").getTime(); }; const _cals = (calLog || []).filter(c => c.wId === wid); const _chrono = [...all].sort((a, b) => { const dd = new Date(a.date) - new Date(b.date); if (dd !== 0) return dd; return new Date(a.created_at || a.createdAt || a.updated_at || 0) - new Date(b.created_at || b.createdAt || b.updated_at || 0); }); const _afterById = {}; let _prefix = 0; _chrono.forEach(it => { const _fg = _cals.filter(c => c.ts > _txTs(it)).reduce((s, c) => s + (c.gap || 0), 0); _prefix += wD(it); _afterById[it.id] = (wsb[wid] || 0) - _fg + _prefix; }); const rows = all.map(it => { const d = wD(it); return { id: it.id, label: labelFor(it), date: it.date, note: dispNote(it.note), delta: roundMoney(d), after: roundMoney(_afterById[it.id] ?? 0), verified: rowVerified(it) }; }); const lastVerifyLabel = lastV ? dl(lastV.date) : null; return <LedgerM wallet={ledgerW} rows={rows} curBal={roundMoney(wBal[wid] || 0)} lastVerifyLabel={lastVerifyLabel} onReconcile={() => { const wv = ledgerW; sLedgerW(null); sCalW(wv); }} onClose={() => sLedgerW(null)} />; })()}
    {recEditId && (() => {
      const r = rec.find(x => x.id === recEditId);
      if (!r) return null;
      return <RecEditPanel r={r} recCats={recCats} wallets={wallets} onSave={patch => { const updated = rec.map(x => x.id === r.id ? { ...x, ...patch } : x); sRec(updated); sbUpsert("recurring", [toSB(updated.find(x => x.id === r.id), COLS.recurring)], null, getVersion("recurring", r.id) ? { "If-Unmodified-Since": getVersion("recurring", r.id) } : {}); sRecEditId(null); showT((patch.name || r.name) + " updated", "success"); }} onClose={() => sRecEditId(null)} />;
    })()}

    {dbSetupModal && (
      <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.7)", zIndex: 400, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
        <div style={{ background: "var(--card)", borderRadius: 16, padding: 24, maxWidth: 380, width: "100%", boxShadow: "0 8px 32px rgba(0,0,0,0.3)" }}>
          <div style={{ marginBottom: 8 }}><Gear size={24} weight="fill" /></div>
          <div style={{ fontFamily: "var(--font-h)", fontSize: 15, fontWeight: 700, color: "var(--text)", marginBottom: 8 }}>One-time Database Setup</div>
          <div style={{ fontSize: 12, color: "var(--muted)", lineHeight: 1.7, marginBottom: 16 }}>
            The required tables don't exist in your Supabase yet. Provide your <strong style={{ color: "var(--text)" }}>Supabase personal access token</strong> to create them automatically.
            <br /><br />
            Get it at: <span style={{ color: "var(--gold)", fontFamily: "monospace", fontSize: 11 }}>supabase.com → Account → Access Tokens</span>
          </div>
          <label style={{ display: "block", fontSize: 11, fontWeight: 600, color: "var(--muted)", letterSpacing: "1px", marginBottom: 6, textTransform: "uppercase" }}>Personal Access Token</label>
          <input
            type="password"
            value={dbSetupToken}
            onChange={e => sDbSetupToken(e.target.value)}
            placeholder="sbp_..."
            style={{ width: "100%", padding: "11px 14px", borderRadius: 10, border: "1.5px solid var(--border)", background: "var(--bg)", color: "var(--text)", fontSize: 13, fontFamily: "var(--font-b)", outline: "none", boxSizing: "border-box", marginBottom: 16 }}
          />
          <div style={{ display: "flex", gap: 8 }}>
            <button onClick={() => { sDbSetupModal(false); sDbSetupToken(""); }} style={{ flex: 1, padding: "11px", border: "1.5px solid var(--border)", borderRadius: 10, background: "var(--card)", color: "var(--muted)", fontFamily: "var(--font-h)", fontSize: 13, cursor: "pointer", fontWeight: 600 }}>Cancel</button>
            <button onClick={runDbSetup} disabled={dbSetupRunning || !dbSetupToken.trim()} style={{ flex: 2, padding: "11px", border: "none", borderRadius: 10, background: dbSetupRunning ? "#C9A96E88" : "var(--gold)", color: "#1a1a1a", fontFamily: "var(--font-h)", fontSize: 13, fontWeight: 700, cursor: dbSetupRunning ? "not-allowed" : "pointer" }}>
              {dbSetupRunning ? "Setting up…" : "Create Tables & Save"}
            </button>
          </div>
        </div>
      </div>
    )}

    {/* Toasts anchor to the TOP, clear of the notch/status bar. The wrapper is
        pointerEvents:none (only the pills themselves are tappable) so a toast
        never blocks the form underneath it. */}
    {toasts.length > 0 && (
      <div style={{ position: "fixed", top: "calc(24px + env(safe-area-inset-top))", left: "50%", transform: "translateX(-50%)", zIndex: 300, display: "flex", flexDirection: "column", alignItems: "center", gap: 8, pointerEvents: "none", maxWidth: "min(440px, 92vw)", width: "auto" }}>
        {toasts.slice(-3).map(t => (
          <div key={t.id} onClick={() => dismissToast(t.id)} style={{ pointerEvents: "auto", cursor: "pointer", background: t.type === "error" ? "var(--danger)" : t.type === "success" ? "var(--pos)" : t.type === "warn" ? "var(--neg)" : "var(--acc)", color: "#fff", borderRadius: 18, padding: "10px 18px", fontFamily: "var(--font-h)", fontSize: 12, fontWeight: 600, boxShadow: "0 4px 16px rgba(0,0,0,0.15)", textAlign: "center", lineHeight: 1.4, wordBreak: "break-word", maxWidth: "min(440px, 92vw)", animation: "ti 0.25s ease-out", display: "flex", alignItems: "center", justifyContent: "center", gap: 8 }}>
            <span>{t.msg}</span>
            {t.count > 1 && <span style={{ background: "rgba(255,255,255,0.28)", borderRadius: 10, padding: "1px 7px", fontSize: 10, fontWeight: 700 }}>×{t.count}</span>}
            {t.undo && <button onClick={(e) => { e.stopPropagation(); undoDelete(t.id); }} style={{ background: "rgba(255,255,255,0.25)", color: "#fff", border: "none", borderRadius: 12, padding: "3px 10px", fontSize: 11, fontWeight: 700, cursor: "pointer", whiteSpace: "nowrap", flexShrink: 0 }}>UNDO</button>}
          </div>
        ))}
      </div>
    )}
  </div>
}
