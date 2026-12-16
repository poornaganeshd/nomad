import { useState, useRef, useEffect, useMemo, useCallback, memo } from "react";
import { roundMoney, localDateKey, defaultSettleWalletId, settlementNetAmount, isSuspiciousExcess, settleWritesIncoming, eventExpenseKeyMap } from "./financeUtils";
import { parseAmount } from "./txParsers";
import { rankPeople, highlightParts, peopleFromSplits, sameName } from "./peopleSearch";
import { tint } from "./tint";
import { useLockBodyScroll } from "./scrollLock";
import { walletShortfall } from "./financeUtils";
import { pickCoveringWallet, shortfallTag, shortfallTitle, shortTileDim } from "./walletGate";
import WalletShortNote from "./WalletShortNote";
import { CaretLeft, CaretRight, CheckCircle, ArrowUp, ArrowDown, Plus, Trash, SkipForward, CurrencyInr, Wallet, X, ArrowCounterClockwise, PencilSimple } from "@phosphor-icons/react";

// ── 1:1 IOU "card wallet" — NEUMORPHIC / pastel re-skin ─────────────────────
// The dedicated IOU section. Shows ONE merged net per person (general 1:1 IOUs
// + their event-split shares), but event IOUs are never flattened into the
// personal list — the person view groups them by source and every settle
// routes to the matching App handler (onSettleNet / onSettleEventNet /
// onSettle). Owns ZERO data/settle logic; the Events tab reads the same splits
// state, so both stay in lock-step.
//
// Design language: soft neumorphism. Surfaces share the page background and gain
// depth from paired soft shadows (light highlight top-left + soft dark shadow
// bottom-right). Generous rounding, low contrast, pastel accents. Pressed /
// selected controls use an INSET shadow. Theme-aware via --neu-bg/-lt/-dk vars
// (set on the app root in App.jsx), with inline rgba fallbacks so it degrades.
//
// Interaction:
//  • Home = flat column of person cards (no swipe gestures — the old cascade's
//    stack/spread gesture could wedge the layout). Tap a card to open it.
//  • Quick-add = card MORPH. Tapping + on a card grows that card's rect into a
//    full-screen soft compose panel (shared-element); close shrinks it back.
//    +New IOU morphs from the button. Body scroll locks while it's open.

// pastel avatar / person-card fills. A fixed 8-swatch palette collided fast —
// hash % 8 gave two nearby people the same colour. Instead spin the hue by the
// golden angle (137.5°) per name: consecutive hashes land far apart on the wheel,
// so distinct names read as distinct pastels. Fixed low-sat / high-light keeps
// them soft; ink() still gets a real hex to pick its foreground from.
const hslToHex = (h, s, l) => { s /= 100; l /= 100; const k = n => (n + h / 30) % 12; const a = s * Math.min(l, 1 - l); const f = n => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1))); const to = n => Math.round(255 * f(n)).toString(16).padStart(2, "0"); return "#" + to(0) + to(8) + to(4); };
const avatarColor = name => { let h = 0; for (const c of String(name || "")) h = (h * 31 + c.charCodeAt(0)) & 0xffff; const hue = (h * 137.508) % 360; return hslToHex(hue, 46, 80); };
const initials = name => String(name || "").trim().split(/\s+/).slice(0, 2).map(w => w[0]?.toUpperCase() || "").join("") || "?";
const iouDateKey = it => it.date || (it.createdAt ? localDateKey(new Date(it.createdAt)) : (it.created_at ? localDateKey(new Date(it.created_at)) : ""));
const relDate = d => { if (!d) return ""; const t = /^\d{4}-\d{2}-\d{2}$/.test(d) ? new Date(d + "T12:00:00") : new Date(d); const diff = Math.round((Date.now() - t) / 864e5); if (Number.isNaN(diff)) return ""; if (diff <= 0) return "Today"; if (diff === 1) return "Yesterday"; if (diff < 7) return diff + "d ago"; return t.toLocaleDateString("en-IN", { day: "numeric", month: "short" }); };

// soft pastel semantics
const MINT = "#7FBE9E", CORAL = "#E89B8B", VIOLET = "#A9A7E0", AMBER = "#E2B978";

// neumorphic atoms (theme-aware vars + rgba fallback)
const SURF = "var(--neu-bg, var(--card))";
const NEU_RAISED = "6px 6px 14px var(--neu-dk,rgba(0,0,0,.16)), -6px -6px 14px var(--neu-lt,rgba(255,255,255,.7))";
const NEU_SM = "4px 4px 9px var(--neu-dk,rgba(0,0,0,.15)), -4px -4px 9px var(--neu-lt,rgba(255,255,255,.65))";
const NEU_INSET = "inset 4px 4px 9px var(--neu-dk,rgba(0,0,0,.18)), inset -4px -4px 9px var(--neu-lt,rgba(255,255,255,.6))";
const RAD = 20, RAD_SM = 14;
const EASE = "cubic-bezier(.2,.85,.25,1)";
// soft foreground for a flat pastel block (gentle dark on light, soft light on dark)
const lum = hex => { const s = String(hex ?? "").trim(); if (!/^#[0-9a-fA-F]{6}$/.test(s)) return 160; const n = parseInt(s.slice(1), 16); return 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255); };
const ink = hex => lum(hex) > 140 ? "#46435A" : "#EDEAF2";

// keyboard activation for clickable non-button elements (Enter / Space)
const kbd = fn => e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fn(); } };

// signed money label: +₹120 / −₹45 (uses the app's fmt, swaps its ₹ prefix)
const fmtSigned = (v, fmt) => (v > 0 ? "+" : "−") + fmt(Math.abs(v)).slice(1);

// vertical gap between the flat person cards
const GAP = 18;

// Person-card display data. Module-level and fully parameterised so the caller
// can memoize it — as a closure over component state it was rebuilt on every
// render and no amount of memo() on PersonCard could help.
const cardInfoOf = (name, personMap, catMap, fmt) => {
  const pm = personMap[name]; const n = pm.net; const up = n > 0.5, down = n < -0.5;
  const c1 = avatarColor(name);
  const open = pm.splits.filter(s => !s.settled && !s.skipped);
  const last = open.slice().sort((a, b) => iouDateKey(b).localeCompare(iouDateKey(a)))[0];
  // Subtitle prefers a source summary (general + N events) when the balance
  // spans more than one place, else falls back to the latest IOU's note/date.
  const evCount = new Set(open.filter(s => s.eventId).map(s => s.eventId)).size;
  const hasGen = open.some(s => !s.eventId);
  const srcSummary = evCount > 0 ? `${evCount} event${evCount > 1 ? "s" : ""}${hasGen ? " + general" : ""}` : "";
  const sub = open.length ? (srcSummary || (last ? `${last.note || (catMap.get(last.categoryId)?.name || "IOU")} · ${relDate(last.date || last.createdAt)}` : "")) : "All settled";
  return { n, up, down, c1, openCount: open.length, sub, dir: up ? "Owes you" : down ? "You owe" : "Settled", amt: Math.abs(n) < 0.5 ? "—" : fmt(Math.abs(n)) };
};

// Does this settle earn the confetti? A burst celebrates a debt CLEARED BY
// PAYMENT, and two things disqualify one:
//   • it left the IOU open — `closes: false`, set by whichever sheet ran the
//     numbers, since only that sheet knows the entered amount was a partial;
//   • part of the balance was WRITTEN OFF rather than paid — `forgiveRemainder`,
//     the same flag the handlers read to close the unpaid tail.
// The second is the fix for a settle that closed a person while celebrating
// money that never arrived. Its extreme is the full write-off (amount 0 +
// write-off ticked): nothing changes hands, the WHOLE balance lands in the
// write-off ledger — a loss, and the toast says so — and because that path
// isn't a "partial" (a zeroed amount fails NetSheet's `validEntered` check) it
// arrived here as `closes: true` and set off fireworks over giving up on ₹300.
const celebrates = opts => opts.closes !== false && !opts.forgiveRemainder;

export default function IOUWallet({ splits = [], settlements = [], categories = [], wallets = [], events = [], expenses = [], fmt = n => "₹" + n, uid = () => Math.random().toString(36).slice(2), isUpiLite = () => false, walletRoom = null, SettleModal = null, onAdd = () => {}, onSettle = () => {}, onSettleNet = () => {}, onSettleEventNet = () => {}, onSkip = () => {}, onUnskip = () => {}, onDelete = () => {}, onEdit = () => true, onRenamePerson = () => {}, onError = () => {}, focusPerson = null, onFocusHandled = () => {} }) {
  const [view, sView] = useState("home");        // home | person
  const [cur, sCur] = useState(null);            // current person name
  const [settleTgt, sSettleTgt] = useState(null);// single split → SettleModal
  const [netSheet, sNetSheet] = useState(null);  // person name → whole-person net sheet
  const [delId, sDelId] = useState(null);
  const [editTgt, sEditTgt] = useState(null); // IOU being edited
  const [adding, sAdding] = useState(false);     // person-detail add toggle
  const [seg, sSeg] = useState("personal");      // person-detail pill: personal | events
  const [netBk, sNetBk] = useState(false);       // home Net tile → breakdown sheet
  const [morph, sMorph] = useState(null);        // { name, rect } → card-morph quick-add
  const [renName, sRenName] = useState(null);    // person-detail rename/merge draft (null = closed)
  const [burst, sBurst] = useState(0);           // confetti trigger (increments on a settle)
  // Stable identities — PersonCard is memo()'d, so a fresh arrow per render
  // would invalidate every card on every parent render and undo the memo.
  const openMorph = useCallback((name, rect) => sMorph({ name, rect }), []);
  // Stable so Confetti's effect (which lists it) can't be restarted by a plain
  // parent re-render — App re-renders this every 60s on the background pull.
  const endBurst = useCallback(() => sBurst(0), []);

  // ── derived: canonical people + nets (mirrors App.jsx Splits aggregation) ──
  // MERGED NET: event splits are folded in alongside personal IOUs so one
  // person's whole balance — general + every event they're in — lives in one
  // place. They are NEVER flattened together though: each split keeps its
  // eventId, the person-detail view groups them back by source ("General" +
  // one section per event), and settling routes to the matching handler
  // (onSettleNet vs onSettleEventNet) so event ledgers stay intact.
  // Derived wallet model, memoized on its only inputs — App re-renders every
  // 60s from the background pull (plus toasts etc.), and without useMemo this
  // re-walked every split/settlement row on each of those renders for nothing.
  const model = useMemo(() => {
    const evMap = new Map(events.map(e => [e.id, e]));
    // Event IOUs reach this wallet ONLY while their event is explicitly ACTIVE
    // (allowlist, not a completed-blocklist). This keeps out completed events
    // AND the two zombie shapes that used to leak in forever: splits whose
    // event was deleted (orphaned eventId), and events with a missing/legacy
    // status — both invisible in the Events tab (its lists match only
    // "active"/"completed" exactly), so the user had no way to clear them.
    // Every creation path sets status: "active", so healthy data always
    // qualifies; excluded IOUs still live inside their event in the Events tab
    // (payments there credit the wallet as always), and reopening an event
    // brings its pending IOUs back here automatically.
    const activeEv = new Set(events.filter(e => e.status === "active").map(e => e.id));
    const paidBy = {}; settlements.forEach(s => { if (s.splitId != null) paidBy[s.splitId] = (paidBy[s.splitId] || 0) + settlementNetAmount(s); });
    const rem = s => roundMoney(s.amount - (paidBy[s.id] || 0));
    const canon = {}; const dispOf = raw => { const k = String(raw || "").trim().toLowerCase(); if (!k) return ""; if (!canon[k]) canon[k] = String(raw).trim(); return canon[k]; };
    const personMap = {};
    splits.filter(s => !s.deleted_at && (!s.eventId || activeEv.has(s.eventId))).forEach(s => {
      const n = dispOf(s.name); if (!n) return;
      if (!personMap[n]) personMap[n] = { splits: [], net: 0, parts: {} };
      personMap[n].splits.push(s);
      if (s.settled || s.skipped) return;
      const signed = s.direction === "owed" ? rem(s) : -rem(s);
      personMap[n].net += signed;
      // Per-source parts feed the Net-breakdown sheet — accumulated in the SAME
      // pass as net, so the tile and the breakdown that explains it can't drift.
      const pk = s.eventId || "__g__";
      if (!personMap[n].parts[pk]) personMap[n].parts[pk] = { label: s.eventId ? (evMap.get(s.eventId)?.name || "Event") : "General", net: 0 };
      personMap[n].parts[pk].net += signed;
    });
    // The home view's roster + totals are folded into the SAME memo rather than
    // re-derived on every render. App re-renders on each 60s background pull and
    // on every toast, and each of those used to re-walk every person, re-sort the
    // active list, and rebuild each card's display data — which is the jank you
    // feel scrolling a wallet with a dozen people.
    const people = Object.keys(personMap);
    const resolved = n => personMap[n].splits.every(s => s.settled || s.skipped);
    const active = people.filter(n => !resolved(n)).sort((a, b) => Math.abs(personMap[b].net) - Math.abs(personMap[a].net));
    const settledPeople = people.filter(resolved);
    const owedTot = active.filter(n => personMap[n].net > 0.5).reduce((t, n) => t + personMap[n].net, 0);
    const oweTot = active.filter(n => personMap[n].net < -0.5).reduce((t, n) => t - personMap[n].net, 0);
    return { evMap, paidBy, personMap, people, active, settledPeople, owedTot, oweTot, net: roundMoney(owedTot - oweTot) };
  }, [splits, settlements, events]);
  const { paidBy, personMap, people, active, settledPeople, owedTot, oweTot, net } = model;
  const evName = id => model.evMap.get(id)?.name || "Event";
  const remOf = s => roundMoney(s.amount - (paidBy[s.id] || 0));
  const catMap = useMemo(() => new Map(categories.map(c => [c.id, c])), [categories]);
  // eventId → the group-expense keys of that event, built ONCE per expense
  // change. The person view re-renders on every 60s background pull and every
  // toast, and rescanning the whole expense list per group on each of those is
  // exactly the kind of work that turned into scroll jank here before.
  const evKeys = useMemo(() => eventExpenseKeyMap(expenses), [expenses]);
  // Name-suggestion pool for the New-IOU field: EVERY person you've had an IOU
  // with, most-recent-first. `people` above is only who the wallet currently
  // shows (general + active events), so someone whose IOUs all sat in a completed
  // event was unsuggestable — you'd retype the name and fork a duplicate person.
  const allPeople = useMemo(() => peopleFromSplits(splits), [splits]);

  // Person-card display data, memoized together with the roster so a parent
  // re-render (60s pull, any toast) doesn't rebuild every card object and force
  // every memoized PersonCard to re-render on identity alone.
  const cards = useMemo(() => model.active.map(name => ({ name, info: cardInfoOf(name, model.personMap, catMap, fmt) })), [model, catMap, fmt]);
  const openPerson = useCallback(name => { sCur(name); sView("person"); sAdding(false); sSeg(personMap[name]?.splits.some(s => !s.eventId) ? "personal" : "events"); sMorph(null); sRenName(null); }, [personMap]);
  const addFormProps = { categories, uid, onAdd, onError, onDone: () => sAdding(false) };

  // Deep-link from a notification ("You owe ₹117.5 — Rakesh" → this person).
  // `focusPerson` arrives lowercased from the reminder id, so resolve it
  // against the canonical display names. Cleared via onFocusHandled so a later
  // manual back-navigation isn't yanked to the same person again.
  useEffect(() => {
    if (!focusPerson) return;
    const target = Object.keys(personMap).find(n => n.toLowerCase() === String(focusPerson).toLowerCase());
    if (target) openPerson(target);
    onFocusHandled();
    // openPerson/personMap are recreated each render; keying on the request is
    // what makes this fire once per deep-link.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusPerson]);

  // Whole-person "settle everything": ONE atomic call into App's settleNet with
  // an explicit sources scope (general + the nettable events). The handler nets
  // every in-scope IOU in a single pass, validates funds/UPI-Lite against the
  // COMBINED net once, and each settlement record keeps its split's eventId, so
  // event ledgers still reconcile per source. (Looping the per-source handlers
  // here was a real overdraft bug: each loop iteration validated against the
  // same stale wBal snapshot, so two payouts could jointly overdraw a wallet.)
  const settleAllWith = (name, groups, wid, amt, opts) => onSettleNet(name, wid, amt, { general: groups.some(g => !g.eventId), eventIds: groups.filter(g => g.eventId).map(g => g.eventId) }, opts);

  // Settle modals shared by BOTH views (person detail + wallet home) — a single
  // definition so the net-settle routing can't drift between render sites.
  // Both sheets REFUSE TO CLOSE on a rejected settle (handler returned false):
  // the amount, date and wallet the user typed are the only way to act on the
  // error the handler just toasted ("not enough in Bank", "UPI Lite cannot
  // receive"), and closing threw them away.
  //
  // `opts.closes` is set by whichever sheet ran the numbers — it is the only
  // thing that knows whether this was a partial — so the confetti tracks "this
  // IOU is cleared", not merely "cash moved". A burst over "₹240 paid, ₹60 still
  // remaining" celebrated a debt that is still open. `celebrates` is the whole
  // rule and BOTH sheets go through it — see its comment for why a write-off is
  // closed but never celebrated.
  const sheets = <>
    {SettleModal && settleTgt && <SettleModal split={settleTgt} remaining={remOf(settleTgt)} wallets={wallets} walletRoom={walletRoom} onConfirm={(wid, amount, date, opts = {}) => { const r = onSettle(settleTgt.id, wid, amount, date, opts); if (r === false) return false; sSettleTgt(null); if (celebrates(opts)) sBurst(b => b + 1); return true; }} onClose={() => sSettleTgt(null)} />}
    {netSheet && <NetSheet desc={netSheet} wallets={wallets} fmt={fmt} isUpiLite={isUpiLite} walletRoom={walletRoom} onConfirm={(wid, amt, opts = {}) => { const r = netSheet.all ? settleAllWith(netSheet.name, netSheet.groups, wid, amt, opts) : netSheet.eventId ? onSettleEventNet(netSheet.eventId, netSheet.name, wid, amt, opts) : onSettleNet(netSheet.name, wid, amt, null, opts); if (r !== false && celebrates(opts)) sBurst(b => b + 1); return r; }} onClose={() => sNetSheet(null)} />}
    {editTgt && <EditIouSheet split={editTgt} paid={roundMoney((editTgt.amount || 0) - remOf(editTgt))} fromExpense={!!editTgt.groupId && expenses.some(e => !e.deleted_at && (e.id === editTgt.groupId || e.groupId === editTgt.groupId))} fmt={fmt} onSave={patch => onEdit(editTgt.id, patch)} onClose={() => sEditTgt(null)} />}
    {burst > 0 && <Confetti key={burst} onDone={endBurst} />}
  </>;

  // ── PERSON DETAIL ─────────────────────────────────────────────────────────
  if (view === "person" && cur && personMap[cur]) {
    const pm = personMap[cur]; const n = pm.net; const pos = n > 0.5; const ac = avatarColor(cur);
    const sortRows = arr => arr.slice().sort((a, b) => { const ra = (a.settled || a.skipped) ? 1 : 0, rb = (b.settled || b.skipped) ? 1 : 0; if (ra !== rb) return ra - rb; return iouDateKey(b).localeCompare(iouDateKey(a)); });
    // Group this person's IOUs by source: "General" (no eventId) + one section per
    // event. Each group carries its own pending net so it can be settled on its
    // own — general via onSettleNet, an event via onSettleEventNet — keeping the
    // Events tab and this wallet in lock-step (both read the same splits state).
    const groupMap = {}; pm.splits.forEach(s => { const key = s.eventId || "__general__"; if (!groupMap[key]) groupMap[key] = { key, eventId: s.eventId || null, label: s.eventId ? evName(s.eventId) : "General", splits: [], net: 0 }; groupMap[key].splits.push(s); if (!s.settled && !s.skipped) groupMap[key].net += s.direction === "owed" ? remOf(s) : -remOf(s); });
    // canNet decides whether a one-tap net "Settle up" is offered for the group.
    // General → always (onSettleNet). Event → only when every pending IOU is
    // expense-derived, because onSettleEventNet settles those alone; a
    // manual-only event IOU would make the net button a no-op, so we hide it
    // there and let each row settle via its own Record button instead.
    //
    // "Expense-derived" is eventExpenseKeyMap — the SAME rule the handler runs —
    // not the old `!!s.groupId`. That loose check passed any row carrying a
    // groupId, including bill-split IOUs whose groupId is a standalone uid the
    // handler's expense-id scope rejected, so the button offered a settle that
    // came back "No pending IOUs with X in this event".
    Object.values(groupMap).forEach(g => { if (!g.eventId) { g.canNet = true; return; } const keys = evKeys.get(g.eventId) || new Set(); const pend = g.splits.filter(s => !s.settled && !s.skipped); g.canNet = pend.length > 0 && pend.every(s => s.groupId != null && keys.has(s.groupId)); });
    const groupList = Object.values(groupMap).sort((a, b) => (a.eventId ? 1 : 0) - (b.eventId ? 1 : 0) || Math.abs(b.net) - Math.abs(a.net));
    // Whole-person settle: offered when 2+ groups still have pending IOUs.
    // Scope = EVERY pending group (manual event IOUs included — App's
    // settleNet handles them), so the button's amount is exactly the header
    // net: what actually changes hands to clear this person completely.
    const pendGroups = groupList.filter(g => g.splits.some(s => !s.settled && !s.skipped));
    // Does settling this scope in full write any INCOMING settlement? The net's
    // own sign isn't the answer — a net you pay can still contain "owes you"
    // legs that credit the wallet — and it's what decides whether the settle
    // sheet may offer UPI Lite (spend-only) at all.
    const hasIncomingIn = gs => gs.some(g => g.splits.some(s => !s.settled && !s.skipped && s.direction === "owed"));
    // Two-pill layout: "Personal" (general IOUs + add form) and "Events" (every
    // event group). Only one segment renders at a time, so a person with many
    // events no longer produces an endless scroll. When the person only has one
    // kind, the pills are hidden and that kind shows directly.
    const genGroup = groupMap.__general__ || null;
    const evGroups = groupList.filter(g => g.eventId);
    // Pills show whenever the person has ANY event IOUs — even with no personal
    // ones yet, the Personal pill must stay reachable (it holds the only "Add
    // IOU" entry point; an events-only person would otherwise have no way to
    // start a 1:1 IOU). openPerson picks the landing segment by data shape.
    const curSeg = evGroups.length ? seg : "personal";
    const evNetSum = roundMoney(evGroups.reduce((t, g) => t + g.net, 0));
    const segNetTxt = v => Math.abs(v) < 0.005 ? "" : ` ${fmtSigned(v, fmt)}`;
    // Rename person; if the new name matches ANOTHER existing person it becomes
    // a merge — every IOU moves under that person (dupes like "Jay akash" vs
    // "Jayakash" collapse into one row, zero data loss).
    const mergeTarget = renName ? people.find(p => p.toLowerCase() === renName.trim().toLowerCase() && p.toLowerCase() !== cur.toLowerCase()) : null;
    const saveRename = () => {
      const t = (renName || "").trim();
      if (!t || t === cur) { sRenName(null); return; }
      const target = people.find(p => p.toLowerCase() === t.toLowerCase() && p.toLowerCase() !== cur.toLowerCase());
      onRenamePerson(cur, target || t);
      sRenName(null);
      sCur(target || t);
    };
    const renderGroup = g => { const gpos = g.net > 0.5, gactive = Math.abs(g.net) > 0.5; const gcol = gpos ? MINT : CORAL; return <div key={g.key} style={{ marginBottom: 18 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, marginBottom: 10, paddingLeft: 2 }}>
        <div style={{ display: "inline-flex", alignItems: "center", gap: 8, minWidth: 0 }}>{g.eventId ? <span style={{ fontSize: 11, fontFamily: "var(--font-h)", fontWeight: 800, color: VIOLET, background: VIOLET + "22", padding: "4px 10px", borderRadius: 9, display: "inline-flex", alignItems: "center", gap: 5, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", maxWidth: 190 }}><span style={{ width: 6, height: 6, borderRadius: 6, background: VIOLET, flexShrink: 0 }} />{g.label}</span> : <span style={{ fontSize: 10.5, fontFamily: "var(--font-h)", fontWeight: 800, color: "var(--muted)", letterSpacing: ".7px", textTransform: "uppercase" }}>General</span>}<span style={{ fontSize: 11.5, fontWeight: 800, fontFamily: "var(--font-h)", color: gactive ? gcol : "var(--muted)", fontVariantNumeric: "tabular-nums" }}>{!gactive ? "settled" : fmtSigned(g.net, fmt)}</span></div>
        {gactive && g.canNet && <button onClick={() => sNetSheet({ name: cur, net: g.net, eventId: g.eventId, label: g.eventId ? g.label : null, hasIncoming: hasIncomingIn([g]) })} style={{ border: "none", borderRadius: 11, boxShadow: NEU_SM, padding: "6px 13px", cursor: "pointer", background: gcol, color: ink(gcol), fontFamily: "var(--font-h)", fontWeight: 800, fontSize: 11, display: "inline-flex", alignItems: "center", gap: 5, flexShrink: 0 }}><CheckCircle size={13} weight="fill" /> Settle up</button>}
      </div>
      {sortRows(g.splits).map(s => {
        const done = s.settled && !s.skipped, skip = s.skipped, owe = s.direction === "owe", col = owe ? CORAL : MINT;
        const rem = remOf(s), part = !done && !skip && rem < s.amount - 0.005;
        const c = catMap.get(s.categoryId);
        const rd = relDate(s.date || s.createdAt);
        return <div key={s.id} style={{ ...neuCard, marginBottom: 12, overflow: "hidden", opacity: done || skip ? 0.6 : 1 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 11, padding: "12px 14px" }}>
            <div style={{ width: 32, height: 32, borderRadius: 11, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0, fontSize: 14, background: SURF, boxShadow: NEU_INSET, color: col }}>{c?.emoji || (owe ? <ArrowDown size={15} weight="bold" color={CORAL} /> : <ArrowUp size={15} weight="bold" color={MINT} />)}</div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontFamily: "var(--font-h)", fontWeight: 700, fontSize: 13, color: "var(--text)", display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}><span title={s.note || ""} style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", minWidth: 0 }}>{s.note || c?.name || "IOU"}</span>{done && <span style={{ ...tagS(MINT), flexShrink: 0 }}>Settled</span>}{skip && <span style={{ ...tagS(AMBER), flexShrink: 0 }}>Skipped</span>}{!done && !skip && <span style={{ ...tagS(col), flexShrink: 0 }}>{owe ? "You owe" : "Owes you"}</span>}</div>
              <div style={{ fontSize: 10.5, color: "var(--muted)", marginTop: 3, fontWeight: 600 }}>{c?.name || "IOU"}{rd ? ` · ${rd}` : ""}{part ? ` · ${fmt(rem)} left` : ""}</div>
            </div>
            <div style={{ textAlign: "right", flexShrink: 0 }}><div style={{ fontFamily: "var(--font-h)", fontWeight: 800, fontSize: 16, color: done || skip ? "var(--muted)" : col, fontVariantNumeric: "tabular-nums" }}>{fmt(s.amount)}</div>{part && <div style={{ fontSize: 9.5, color: "var(--muted)", fontWeight: 600, marginTop: 1 }}>paid {fmt(roundMoney(s.amount - rem))}</div>}</div>
          </div>
          {delId === s.id && <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "10px 14px", background: CORAL + "1f" }}><span style={{ flex: 1, fontSize: 11.5, fontFamily: "var(--font-h)", color: CORAL, fontWeight: 700 }}>Delete permanently?</span><button onClick={() => sDelId(null)} style={miniS("var(--muted)")}>Cancel</button><button onClick={() => { onDelete(s.id); sDelId(null); }} style={{ ...miniS(ink(CORAL)), background: CORAL }}>Delete</button></div>}
          {!done && !skip && delId !== s.id && <div style={{ display: "flex", borderTop: "1px solid var(--border)" }}>
            <button onClick={() => sSettleTgt(s)} style={actS(MINT, 2)}><CurrencyInr size={14} weight="bold" /> Record</button>
            <div style={{ width: 1, background: "var(--border)" }} />
            <button onClick={() => onSkip(s.id)} style={actS(AMBER, 1)}><SkipForward size={14} weight="bold" /> Skip</button>
            <div style={{ width: 1, background: "var(--border)" }} />
            <button onClick={() => sEditTgt(s)} aria-label="Edit IOU" title="Edit" style={{ ...actS(VIOLET, 0), flex: "0 0 46px" }}><PencilSimple size={15} weight="bold" /></button>
            <div style={{ width: 1, background: "var(--border)" }} />
            <button onClick={() => sDelId(s.id)} aria-label="Delete IOU" style={{ ...actS(CORAL, 0), flex: "0 0 46px" }}><Trash size={15} weight="bold" /></button>
          </div>}
          {skip && delId !== s.id && <div style={{ display: "flex", borderTop: "1px solid var(--border)" }}>
            <button onClick={() => onUnskip(s.id)} style={actS(MINT, 1)}><ArrowCounterClockwise size={14} weight="bold" /> Restore</button>
            <div style={{ width: 1, background: "var(--border)" }} />
            <button onClick={() => sDelId(s.id)} style={{ ...actS(CORAL, 0), flex: "0 0 46px" }}><Trash size={15} weight="bold" /></button>
          </div>}
        </div>;
      })}
    </div>; };
    // The view divs are children of ONE fragment whose SECOND child is always
    // `sheets` — see the note above the return of the home view.
    return <><div>
      <div onClick={() => { sView("home"); sCur(null); }} role="button" tabIndex={0} onKeyDown={kbd(() => { sView("home"); sCur(null); })} aria-label="Back to wallet" style={{ display: "inline-flex", alignItems: "center", gap: 5, color: "var(--muted)", fontSize: 12.5, fontWeight: 700, fontFamily: "var(--font-h)", cursor: "pointer", padding: "7px 12px", marginBottom: 8, borderRadius: 12, background: SURF, boxShadow: NEU_SM }}><CaretLeft size={14} weight="bold" /> Wallet</div>
      <div style={{ display: "flex", alignItems: "center", gap: 13, marginBottom: 16 }}>
        <div style={{ width: 50, height: 50, borderRadius: 16, background: ac, color: ink(ac), display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0, fontFamily: "var(--font-h)", fontWeight: 800, fontSize: 17, boxShadow: NEU_SM }}>{initials(cur)}</div>
        <div style={{ minWidth: 0, flex: 1 }}>{renName === null ? <div style={{ fontFamily: "var(--font-h)", fontWeight: 800, fontSize: 19, color: "var(--text)", display: "flex", alignItems: "center", gap: 7, minWidth: 0 }}><span style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{cur}</span><button onClick={() => sRenName(cur)} aria-label={`Rename or merge ${cur}`} title="Rename / merge" style={{ border: "none", background: "none", color: "var(--muted)", cursor: "pointer", padding: 3, display: "inline-flex", flexShrink: 0 }}><PencilSimple size={15} /></button></div> : <div><div style={{ display: "flex", alignItems: "center", gap: 7 }}><input value={renName} onChange={e => sRenName(e.target.value)} onKeyDown={e => { if (e.key === "Enter") saveRename(); if (e.key === "Escape") sRenName(null); }} autoFocus aria-label="New name" style={{ ...inpN, marginBottom: 0, padding: "8px 11px", fontSize: 14, fontWeight: 700, flex: 1, minWidth: 0 }} /><button onClick={saveRename} aria-label="Save name" style={{ width: 34, height: 34, border: "none", borderRadius: 11, boxShadow: NEU_SM, background: MINT, color: ink(MINT), display: "inline-flex", alignItems: "center", justifyContent: "center", cursor: "pointer", flexShrink: 0 }}><CheckCircle size={16} weight="bold" /></button><button onClick={() => sRenName(null)} aria-label="Cancel rename" style={{ width: 34, height: 34, border: "none", borderRadius: 11, boxShadow: NEU_SM, background: SURF, color: "var(--ts)", display: "inline-flex", alignItems: "center", justifyContent: "center", cursor: "pointer", flexShrink: 0 }}><X size={15} weight="bold" /></button></div>{mergeTarget && <div style={{ fontSize: 10.5, color: AMBER, fontFamily: "var(--font-h)", fontWeight: 700, marginTop: 5 }}>Merges into “{mergeTarget}” — all IOUs combine under one person.</div>}</div>}<div style={{ fontSize: 12.5, fontWeight: 700, marginTop: 2, color: Math.abs(n) < 0.5 ? "var(--muted)" : pos ? MINT : CORAL }}>{Math.abs(n) < 0.5 ? <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}><CheckCircle size={13} weight="fill" /> All settled up</span> : pos ? `Owes you ${fmt(n)}` : `You owe ${fmt(-n)}`}</div></div>
      </div>
      {/* Also shown for a SINGLE group that cannot net on its own: an event whose
          pending IOUs include a manually-added one has no per-group "Settle up"
          (settleEventNet handles expense-derived IOUs only), and gating this on
          "2+ groups" then left that person with no net settle anywhere — every
          IOU had to be closed by hand. App's settleNet scopes events by
          MEMBERSHIP, so it settles manual event IOUs just fine. */}
      {(pendGroups.length > 1 || (pendGroups.length === 1 && !pendGroups[0].canNet)) && <button onClick={() => sNetSheet({ name: cur, net: n, all: true, groups: pendGroups.map(g => ({ eventId: g.eventId, net: g.net })), count: pendGroups.length, hasIncoming: hasIncomingIn(pendGroups) })} style={{ width: "100%", border: "none", borderRadius: RAD_SM, padding: "11px 14px", marginBottom: 14, cursor: "pointer", background: pos ? MINT : CORAL, color: ink(pos ? MINT : CORAL), fontFamily: "var(--font-h)", fontWeight: 800, fontSize: 13, display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 6, boxShadow: NEU_SM }}><CheckCircle size={15} weight="fill" /> Settle everything {fmt(Math.abs(n))}</button>}
      {evGroups.length > 0 && <div style={{ display: "flex", gap: 9, marginBottom: 14 }}>
        {[["personal", "Personal", genGroup?.net || 0], ["events", `Events · ${evGroups.length}`, evNetSum]].map(([id, lbl, v]) => { const on = curSeg === id; return <button key={id} onClick={() => sSeg(id)} aria-pressed={on} style={{ flex: 1, padding: "10px 8px", borderRadius: RAD_SM, border: "none", cursor: "pointer", fontFamily: "var(--font-h)", fontWeight: 800, fontSize: 12, boxShadow: on ? NEU_INSET : NEU_SM, background: on ? (id === "events" ? VIOLET + "2e" : MINT + "2e") : SURF, color: on ? "var(--text)" : "var(--muted)", display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 6, transition: "box-shadow .15s, background .15s" }}>{lbl}<span style={{ fontSize: 10.5, fontWeight: 800, fontVariantNumeric: "tabular-nums", color: Math.abs(v) < 0.005 ? "var(--muted)" : v > 0 ? MINT : CORAL }}>{segNetTxt(v)}</span></button>; })}
      </div>}
      {curSeg === "personal" && genGroup && renderGroup(genGroup)}
      {curSeg === "personal" && !genGroup && <div style={{ ...neuCard, textAlign: "center", padding: "22px 16px", color: "var(--muted)", fontSize: 12, fontWeight: 600, marginBottom: 14 }}>No personal IOUs with {cur} yet.</div>}
      {curSeg === "events" && evGroups.map(renderGroup)}
      <div style={{ display: curSeg === "personal" ? undefined : "none" }}>{!adding ? <button onClick={() => sAdding(true)} style={{ width: "100%", border: "none", borderRadius: RAD_SM, padding: 13, background: SURF, boxShadow: NEU_SM, color: "var(--ts)", fontFamily: "var(--font-h)", fontWeight: 700, fontSize: 12.5, cursor: "pointer", marginTop: 8, display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 6 }}><Plus size={15} weight="bold" /> Add IOU with {cur}</button> : <AddForm fixedName={cur} {...addFormProps} />}</div>
    </div>{sheets}</>;
  }

  // ── HOME (neumorphic card wallet) ─────────────────────────────────────────
  const near0 = Math.abs(net) < 0.5;
  // Net-tile breakdown rows: straight projection of the memoized model's
  // per-person parts (no second accumulation — see the model comment). Only
  // shaped while the sheet is open.
  const bkRows = !netBk ? [] : people.map(name => ({ name, net: roundMoney(personMap[name].net), parts: Object.values(personMap[name].parts).map(p => ({ ...p, net: roundMoney(p.net) })).filter(p => Math.abs(p.net) > 0.005) })).filter(r => Math.abs(r.net) > 0.005).sort((a, b) => Math.abs(b.net) - Math.abs(a.net));

  // `sheets` is rendered OUTSIDE the view div, as the second child of the same
  // fragment in both branches — the one thing in this component that must keep
  // its identity across a home ⇄ person navigation. Inside the view divs it sat
  // at child index 8 in the person tree and index 5 in the home tree, and React
  // reconciles children by POSITION: every switch unmounted and remounted
  // Confetti, whose effect then appended 18 fresh particles and restarted its
  // 1400ms timer. Clearing the trigger (endBurst) stopped a dangling burst from
  // replaying after it finished, but a burst still IN FLIGHT replayed on the
  // screen you navigated to, and kept replaying for as long as you kept tapping.
  // A stable slot fixes that at the cause: the element is created once per
  // render and lands at the same index whichever view is on screen, so React
  // updates it in place. (morph/netBk stay inside the home div — they are
  // home-only, and all four overlays carry distinct z-indexes, so moving
  // `sheets` past them in DOM order changes no stacking.)
  return <><div>
    <div style={{ display: "flex", alignItems: "stretch", gap: 12, marginBottom: 16, flexWrap: "wrap" }}>
      <div onClick={() => sNetBk(true)} role="button" tabIndex={0} onKeyDown={kbd(() => sNetBk(true))} aria-label="Show net breakdown" style={{ ...neuCard, padding: "9px 15px", display: "inline-flex", flexDirection: "column", justifyContent: "center", cursor: "pointer" }}><span style={{ fontSize: 9, color: "var(--muted)", fontWeight: 700, letterSpacing: ".8px", textTransform: "uppercase" }}>Net · tap</span><b style={{ fontFamily: "var(--font-h)", fontWeight: 800, fontSize: 20, letterSpacing: "-.6px", fontVariantNumeric: "tabular-nums", color: near0 ? "var(--muted)" : net >= 0 ? MINT : CORAL }}>{near0 ? "₹0" : (net >= 0 ? "+" : "−") + fmt(Math.abs(net)).slice(1)}</b></div>
      <div style={{ ...neuCard, padding: "9px 15px", display: "flex", alignItems: "center", gap: 14, fontSize: 12, fontWeight: 700, fontFamily: "var(--font-h)", fontVariantNumeric: "tabular-nums" }}><span style={{ color: MINT, display: "inline-flex", alignItems: "center", gap: 3 }}><ArrowUp size={14} weight="bold" /> {fmt(owedTot)}</span><span style={{ color: CORAL, display: "inline-flex", alignItems: "center", gap: 3 }}><ArrowDown size={14} weight="bold" /> {fmt(oweTot)}</span></div>
    </div>
    <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 16 }}>
      <button onClick={e => openMorph("__new__", e.currentTarget.getBoundingClientRect())} style={{ border: "none", borderRadius: RAD_SM, boxShadow: NEU_SM, padding: "10px 16px", cursor: "pointer", color: ink(CORAL), background: CORAL, fontFamily: "var(--font-h)", fontWeight: 800, fontSize: 12.5, display: "inline-flex", alignItems: "center", gap: 6 }}><Plus size={16} weight="bold" /> New IOU</button>
    </div>

    {active.length === 0 && people.length === 0 && <div style={{ ...neuCard, textAlign: "center", padding: "42px 18px", color: "var(--muted)" }}><div style={{ marginBottom: 12, display: "flex", justifyContent: "center" }}><div style={{ width: 58, height: 58, borderRadius: 18, background: SURF, boxShadow: NEU_INSET, display: "flex", alignItems: "center", justifyContent: "center" }}><Wallet size={28} color="var(--ts)" weight="duotone" /></div></div><div style={{ fontFamily: "var(--font-h)", color: "var(--text)", fontSize: 15, fontWeight: 800, marginBottom: 5 }}>No IOUs yet</div><div style={{ fontSize: 12.5, fontWeight: 500 }}>Tap “New IOU” to add your first.</div></div>}

    {active.length > 0 && <div style={{ display: "flex", flexDirection: "column", gap: GAP }}>
      {cards.map(({ name, info }) => <PersonCard key={name} name={name} info={info} showAdd onOpen={openPerson} onQuickAdd={openMorph} />)}
    </div>}

    {settledPeople.length > 0 && <section aria-label="Settled up" style={{ marginTop: 18, textAlign: "left" }}><div style={{ fontSize: 11.5, color: "var(--muted)", fontFamily: "var(--font-h)", fontWeight: 700 }}><CheckCircle size={12} weight="fill" style={{ verticalAlign: "-2px", marginRight: 4 }} />Settled up ({settledPeople.length})</div><div style={{ marginTop: 10, display: "flex", flexDirection: "column", gap: 9 }}>{settledPeople.map(name => <div key={name} onClick={() => openPerson(name)} role="button" tabIndex={0} onKeyDown={kbd(() => openPerson(name))} aria-label={`Open ${name}, settled`} style={{ display: "flex", alignItems: "center", gap: 11, padding: "11px 14px", ...neuCard, opacity: 0.72, cursor: "pointer" }}><div style={{ width: 32, height: 32, borderRadius: 11, background: avatarColor(name), color: ink(avatarColor(name)), display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0, fontFamily: "var(--font-h)", fontWeight: 800, fontSize: 12, boxShadow: NEU_SM }}>{initials(name)}</div><span style={{ flex: 1, fontFamily: "var(--font-h)", fontSize: 13, fontWeight: 700, color: "var(--ts)" }}>{name}</span><span style={{ fontSize: 11, color: MINT, fontFamily: "var(--font-h)", fontWeight: 700, display: "inline-flex", alignItems: "center", gap: 3 }}><CheckCircle size={12} weight="fill" /> settled</span><button onClick={e => { e.stopPropagation(); openMorph(name, e.currentTarget.getBoundingClientRect()); }} aria-label={`New IOU with ${name}`} title="New IOU" style={{ width: 30, height: 30, border: "none", borderRadius: 10, boxShadow: NEU_SM, background: SURF, color: "var(--ts)", display: "inline-flex", alignItems: "center", justifyContent: "center", cursor: "pointer", flexShrink: 0 }}><Plus size={14} weight="bold" /></button></div>)}</div></section>}

    {morph && <MorphCompose rect={morph.rect} name={morph.name} categories={categories} uid={uid} onAdd={onAdd} onError={onError} suggestions={allPeople} onClose={() => sMorph(null)} />}
    {netBk && <NetBreakdown rows={bkRows} net={net} owedTot={owedTot} oweTot={oweTot} fmt={fmt} onOpenPerson={name => { sNetBk(false); openPerson(name); }} onClose={() => sNetBk(false)} />}
  </div>{sheets}</>;
}

// ── card-morph quick-add (module-level; grows from a rect to full-screen) ──
// Open is slower than close on purpose: the grow sells the shared-element link,
// but a 380ms shrink on the way out just reads as the app being slow to respond
// to a tap. Both durations live here because close() must keep its unmount
// timeout in step with the CSS — a drifted timeout is how you get a card that
// pops out of existence mid-flight.
const MORPH_IN = 300, MORPH_OUT = 200;
function MorphCompose({ rect, name, categories = [], uid, onAdd, onError = () => {}, suggestions = [], onClose }) {
  const [open, sOpen] = useState(false);
  // Read once, in an initializer, so the render stays pure.
  const [still] = useState(() => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true);
  useLockBodyScroll();
  useEffect(() => { const id = requestAnimationFrame(() => sOpen(true)); return () => cancelAnimationFrame(id); }, []);
  const dur = still ? 0 : open ? MORPH_IN : MORPH_OUT;
  const close = () => { sOpen(false); setTimeout(onClose, still ? 0 : MORPH_OUT); };
  const vw = typeof window !== "undefined" ? window.innerWidth : 400, vh = typeof window !== "undefined" ? window.innerHeight : 800;
  const M = 12;
  const isNew = name === "__new__";
  // centered, content-sized card (not full-screen) — free-name needs the extra name field
  const W = Math.min(vw - 2 * M, 440);
  // The free-name variant is taller: it carries the name field AND the
  // suggestion chips, and "Add IOU" has to stay reachable without scrolling the
  // card's inner pane. Still clamped to the viewport, so short phones just scroll.
  const H = Math.min(vh - 2 * M, isNew ? 516 : 414);
  const pos = { top: Math.max(M, (vh - H) / 2), left: (vw - W) / 2, width: W, height: H };
  const r = rect || { top: pos.top + 40, left: pos.left + W * 0.2, width: W * 0.6, height: 120 };
  // GPU-only morph: the card sits at its FINAL rect and animates `transform`
  // from the source button's rect. Animating top/left/width/height re-layouts
  // every frame under the heavy neumorphic shadows and visibly lags on phones.
  const closedT = still ? "none" : `translate(${r.left - pos.left}px, ${r.top - pos.top}px) scale(${r.width / W}, ${r.height / H})`;
  const accent = name === "__new__" ? CORAL : avatarColor(name);
  const at = ink(accent);
  return <div style={{ position: "fixed", inset: 0, zIndex: 260, pointerEvents: open ? "auto" : "none" }}>
    <div onClick={close} style={{ position: "absolute", inset: 0, background: "rgba(20,18,30,.45)", opacity: open ? 1 : 0, transition: `opacity ${dur}ms` }} />
    {/* The card FADES as well as scales. Without the opacity leg, closing left a
        fully-opaque blank panel shrunk onto the "New IOU" button for the whole
        animation — a pale empty plate sitting exactly where the button should be,
        which is what the button looked like it had turned into. The big double
        NEU_RAISED shadow is also dropped the instant we start closing: scaling it
        non-uniformly smears the soft edges and is the most expensive part of the
        frame. */}
    <div style={{ position: "fixed", ...pos, background: SURF, borderRadius: RAD, boxShadow: open ? NEU_RAISED : "none", overflow: "hidden", transform: open ? "translate(0px, 0px) scale(1, 1)" : closedT, opacity: open ? 1 : 0, transformOrigin: "top left", transition: `transform ${dur}ms ${EASE}, opacity ${dur}ms ease`, willChange: "transform, opacity" }}>
      <div style={{ background: accent, color: at, padding: "16px 18px", display: "flex", alignItems: "center", justifyContent: "space-between", opacity: open ? 1 : 0, transition: `opacity ${Math.round(dur * 0.6)}ms`, transitionDelay: open ? `${Math.round(dur * 0.25)}ms` : "0s" }}>
        <div style={{ minWidth: 0 }}><div style={{ fontSize: 10, fontWeight: 700, textTransform: "uppercase", letterSpacing: ".8px", opacity: .8 }}>New IOU</div><div style={{ fontFamily: "var(--font-h)", fontWeight: 800, fontSize: 23, letterSpacing: "-.3px", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{name === "__new__" ? "Someone new" : name}</div></div>
        <button onClick={close} aria-label="Close" style={{ width: 38, height: 38, border: "none", borderRadius: 13, background: "rgba(255,255,255,.35)", color: at, display: "inline-flex", alignItems: "center", justifyContent: "center", cursor: "pointer", flexShrink: 0 }}><X size={20} weight="bold" /></button>
      </div>
      <div style={{ opacity: open ? 1 : 0, transition: `opacity ${Math.round(dur * 0.7)}ms`, transitionDelay: open ? `${Math.round(dur * 0.4)}ms` : "0s", height: "calc(100% - 72px)", overflowY: "auto", padding: 18, boxSizing: "border-box" }}>
        <AddForm fixedName={name === "__new__" ? undefined : name} categories={categories} uid={uid} onAdd={s => { onAdd(s); close(); }} onError={onError} onDone={() => {}} suggestions={suggestions} bare big />
      </div>
    </div>
  </div>;
}

// ── add-IOU form (module-level so it never remounts on a parent render) ──
function AddForm({ fixedName, categories = [], uid, onAdd, onError = () => {}, onDone = () => {}, suggestions = [], bare = false, big = false }) {
  const [dir, sDir] = useState("owed");
  const [nm, sNm] = useState("");
  const [amt, sAmt] = useState("");
  const [note, sNote] = useState("");
  const [catId, sCatId] = useState(categories[0]?.id || "");
  const [date, sDate] = useState(localDateKey());
  const name = fixedName || nm.trim();
  const submit = () => {
    const a = parseAmount(amt);
    if (!name) { onError("Enter a name"); return; }
    if (!Number.isFinite(a) || a <= 0) { onError("Enter a valid amount"); return; }
    onAdd({ id: uid(), name, amount: a, direction: dir, settled: false, note: note.trim() || undefined, categoryId: catId || undefined, date: date || localDateKey() });
    sNm(""); sAmt(""); sNote(""); sDate(localDateKey());
    if (!fixedName) onDone();
  };
  const accent = dir === "owe" ? CORAL : MINT;
  return <div style={bare ? { padding: 0 } : { ...neuCard, padding: 15, marginTop: 12 }}>
    <div style={{ display: "flex", gap: 9, marginBottom: 13 }}>
      {[["owe", ArrowDown, "I owe them"], ["owed", ArrowUp, "They owe me"]].map(([d, Ico, lbl]) => { const ac = d === "owe" ? CORAL : MINT; const on = dir === d; return <button key={d} onClick={() => sDir(d)} style={{ flex: 1, padding: big ? 13 : 11, borderRadius: RAD_SM, fontSize: 12, fontFamily: "var(--font-h)", fontWeight: 700, cursor: "pointer", border: "none", boxShadow: on ? NEU_INSET : NEU_SM, background: on ? ac + "30" : SURF, color: on ? (d === "owe" ? CORAL : MINT) : "var(--muted)", display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 6, transition: "box-shadow .15s, background .15s" }}><Ico size={15} weight="bold" /> {lbl}</button>; })}
    </div>
    {!fixedName && <input value={nm} onChange={e => sNm(e.target.value)} placeholder="Friend's name" style={{ ...inpN, ...(big ? { fontSize: 16 } : {}) }} />}
    {/* Ranked typeahead over everyone you've had an IOU with. Was an unranked
        `includes()` inside an overflow-x strip: typing "a" left "Arun" wherever
        the load order happened to put it, and only the first ~3 chips were ever
        on screen with no hint the rest existed. Now it WRAPS (nothing hidden),
        prefix hits come first, and the matched run is highlighted so it's obvious
        why a name is being offered. */}
    {!fixedName && (() => {
      const q = nm.trim();
      const matches = rankPeople(q, suggestions, { limit: 0 });
      // EVERY person is offered, most recent first, the moment the form opens:
      // capping it at 4 left everyone else behind "keep typing" (or behind the
      // wallet's Settled up list), so you had to remember a name to reuse it.
      // The chip block scrolls inside itself so a long roster can't push the
      // amount field and Add button below the morph card's fold.
      const shown = matches;
      if (!suggestions.length) return null;
      return <div style={{ marginBottom: 11 }}>
        {shown.length > 0 && <div data-testid="iou-people" style={{ display: "flex", flexWrap: "wrap", gap: 7, maxHeight: 132, overflowY: "auto", padding: 4, margin: -4 }}>{shown.map(({ name: p }) => { const [pre, mid, post] = highlightParts(p, q); const on = sameName(p, q); const pc = avatarColor(p); return <button key={p} onClick={() => sNm(p)} aria-label={`Use ${p}`} style={{ border: "none", borderRadius: 11, boxShadow: on ? NEU_INSET : NEU_SM, background: SURF, color: on ? "var(--text)" : "var(--ts)", fontFamily: "var(--font-h)", fontWeight: 700, fontSize: 11.5, padding: "7px 12px", cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 6, maxWidth: "100%", minWidth: 0, transition: "box-shadow .15s" }}><span style={{ width: 16, height: 16, borderRadius: 6, background: pc, color: ink(pc), display: "inline-flex", alignItems: "center", justifyContent: "center", fontSize: 8.5, fontWeight: 800, flexShrink: 0 }}>{initials(p)}</span><span style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", minWidth: 0 }}>{pre}<b style={{ color: accent, fontWeight: 800 }}>{mid}</b>{post}</span></button>; })}</div>}
        {!!q && matches.length === 0 && <div style={{ fontSize: 10.5, color: "var(--muted)", fontWeight: 600 }}>No one matches — “{q.slice(0, 24)}” will be added as someone new.</div>}
      </div>;
    })()}
    {categories.length > 0 && <div style={{ display: "flex", gap: 8, overflowX: "auto", scrollbarWidth: "none", marginBottom: 11, paddingBottom: 4, paddingTop: 2 }}>{categories.map(c => { const on = catId === c.id; return <button key={c.id} onClick={() => sCatId(c.id)} style={{ flexShrink: 0, padding: "8px 12px", borderRadius: 12, fontSize: 11.5, fontFamily: "var(--font-h)", fontWeight: on ? 700 : 600, cursor: "pointer", whiteSpace: "nowrap", border: "none", boxShadow: on ? NEU_INSET : NEU_SM, background: on ? tint(c.color, "33") : SURF, color: on ? "var(--text)" : "var(--muted)", display: "inline-flex", alignItems: "center", gap: 6, transition: "box-shadow .15s, background .15s" }}><span style={{ width: 9, height: 9, borderRadius: 9, background: c.color, flexShrink: 0 }} />{c.emoji ? c.emoji + " " : ""}{c.name}</button>; })}</div>}
    <div style={{ display: "flex", gap: 9, marginBottom: 11 }}>
      <input type="number" inputMode="decimal" value={amt} onChange={e => sAmt(e.target.value)} placeholder="₹ amount" style={{ ...inpN, marginBottom: 0, flex: 1, fontFamily: "var(--font-h)", fontWeight: 800, fontSize: big ? 24 : 18 }} />
      <input type="date" value={date} max={localDateKey()} onChange={e => sDate(e.target.value)} style={{ ...inpN, marginBottom: 0, flex: "0 0 132px", colorScheme: "light dark" }} />
    </div>
    <input value={note} onChange={e => sNote(e.target.value)} placeholder="Note (optional)" style={inpN} />
    <button onClick={submit} style={{ width: "100%", padding: big ? 15 : 13, border: "none", borderRadius: RAD_SM, boxShadow: NEU_SM, cursor: "pointer", color: ink(accent), background: accent, fontFamily: "var(--font-h)", fontWeight: 800, fontSize: big ? 15 : 13.5 }}>Add IOU</button>
  </div>;
}

// ── person card (module-level; pastel neumorphic block; fills its absolute wrapper) ──
// memo()'d: the wallet home renders one per person and App re-renders it on every
// 60s background pull and every toast. `info` comes from a useMemo and the two
// callbacks from useCallback, so this only re-renders when the person's data
// actually moves. Both callbacks take `name` rather than closing over it, which
// is what keeps those parent callbacks stable.
const PersonCard = memo(function PersonCard({ name, info, onOpen, showAdd = false, onQuickAdd = () => {} }) {
  const d = info;
  const ref = useRef(null);
  const txt = ink(d.c1);
  const sub = "rgba(50,48,72,.62)";
  const glass = "rgba(255,255,255,.42)";
  const open = () => onOpen(name);
  const quick = e => { e.stopPropagation(); onQuickAdd(name, ref.current ? ref.current.getBoundingClientRect() : null); };
  return <div ref={ref} onClick={open} role="button" tabIndex={0} onKeyDown={kbd(open)} aria-label={`Open ${name}, ${d.dir.toLowerCase()} ${d.amt}`} style={{ position: "relative", minHeight: 104, boxSizing: "border-box", cursor: "pointer", padding: "14px 16px", display: "flex", flexDirection: "column", justifyContent: "space-between", background: d.c1, borderRadius: RAD, color: txt, overflow: "hidden", boxShadow: NEU_RAISED }}>
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 11, minWidth: 0 }}>
        <span style={{ width: 34, height: 24, borderRadius: 7, background: glass, flexShrink: 0, boxShadow: "inset 1px 1px 2px rgba(255,255,255,.6), inset -1px -1px 2px rgba(0,0,0,.08)" }} />
        <div style={{ minWidth: 0 }}><div style={{ fontFamily: "var(--font-h)", fontWeight: 800, fontSize: 16, letterSpacing: "-.2px", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", color: txt }}>{name}</div><div style={{ fontSize: 10.5, color: sub, fontWeight: 600, marginTop: 1, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", maxWidth: 180 }}>{d.sub || "No open IOUs"}</div></div>
      </div>
      <span style={{ fontFamily: "var(--font-h)", fontWeight: 700, fontSize: 9.5, padding: "4px 9px", borderRadius: 10, background: glass, color: txt, whiteSpace: "nowrap", flexShrink: 0, textTransform: "uppercase", letterSpacing: ".3px" }}>{d.dir}</span>
    </div>
    <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between" }}>
      <div><div style={{ fontSize: 9, color: sub, fontWeight: 700, textTransform: "uppercase", letterSpacing: ".7px", marginBottom: 1 }}>balance{d.openCount > 1 ? ` · ${d.openCount} IOUs` : ""}</div><div style={{ fontFamily: "var(--font-h)", fontWeight: 800, fontSize: 26, color: txt, fontVariantNumeric: "tabular-nums", letterSpacing: "-.8px" }}>{d.amt}</div></div>
      {showAdd ? <button onClick={quick} aria-label={`Add IOU with ${name}`} style={{ width: 36, height: 36, border: "none", borderRadius: 12, background: glass, color: txt, display: "inline-flex", alignItems: "center", justifyContent: "center", cursor: "pointer", flexShrink: 0, boxShadow: "2px 2px 5px rgba(0,0,0,.12), -2px -2px 5px rgba(255,255,255,.45)" }}><Plus size={18} weight="bold" /></button> : <CaretRight size={20} color={txt} weight="bold" />}
    </div>
  </div>;
});

// Net-tile breakdown sheet: every person contributing to the wallet net, with
// their per-source parts (General / each event). Tapping a row jumps into that
// person. Read-only — it exists so a puzzling net (e.g. "−3.5?!") explains
// itself without archaeology. People at or under the ±₹0.50 display threshold
// are listed but flagged as not counted in the tile.
function NetBreakdown({ rows = [], net = 0, owedTot = 0, oweTot = 0, fmt, onOpenPerson = () => {}, onClose }) {
  useLockBodyScroll();
  return <div onClick={onClose} style={{ position: "fixed", inset: 0, background: "rgba(20,18,30,.5)", zIndex: 200, display: "flex", alignItems: "flex-end", justifyContent: "center" }}>
    <div onClick={e => e.stopPropagation()} style={{ background: SURF, borderRadius: "24px 24px 0 0", width: "100%", maxWidth: 430, maxHeight: "78vh", boxShadow: NEU_RAISED, overflow: "hidden", display: "flex", flexDirection: "column" }}>
      <div style={{ padding: "16px 20px 12px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
        <div><div style={{ fontFamily: "var(--font-h)", fontWeight: 800, fontSize: 16, color: "var(--text)" }}>Net breakdown</div><div style={{ fontSize: 11, color: "var(--muted)", fontWeight: 600, marginTop: 2, fontVariantNumeric: "tabular-nums" }}><span style={{ color: MINT }}>↑ {fmt(owedTot)}</span> owed to you − <span style={{ color: CORAL }}>↓ {fmt(oweTot)}</span> you owe</div></div>
        <b style={{ fontFamily: "var(--font-h)", fontWeight: 800, fontSize: 22, fontVariantNumeric: "tabular-nums", color: Math.abs(net) < 0.005 ? "var(--muted)" : net >= 0 ? MINT : CORAL, flexShrink: 0 }}>{Math.abs(net) < 0.005 ? "₹0" : fmtSigned(net, fmt)}</b>
      </div>
      <div style={{ overflowY: "auto", padding: "2px 14px 8px" }}>
        {rows.length === 0 && <div style={{ textAlign: "center", color: "var(--muted)", fontSize: 12, fontWeight: 600, padding: "22px 0" }}>Nothing pending — the net is ₹0.</div>}
        {rows.map(r => { const rpos = r.net > 0; const counted = Math.abs(r.net) > 0.5; const ac = avatarColor(r.name); return <div key={r.name} onClick={() => onOpenPerson(r.name)} role="button" tabIndex={0} onKeyDown={kbd(() => onOpenPerson(r.name))} aria-label={`Open ${r.name}`} style={{ display: "flex", alignItems: "center", gap: 11, padding: "11px 10px", borderRadius: RAD_SM, cursor: "pointer", marginBottom: 4 }}>
          <div style={{ width: 34, height: 34, borderRadius: 12, background: ac, color: ink(ac), display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0, fontFamily: "var(--font-h)", fontWeight: 800, fontSize: 12, boxShadow: NEU_SM }}>{initials(r.name)}</div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontFamily: "var(--font-h)", fontWeight: 700, fontSize: 13, color: "var(--text)", display: "flex", alignItems: "center", gap: 6 }}>{r.name}{!counted && <span style={tagS(AMBER)}>≤ ₹0.50 · not counted</span>}</div>
            <div style={{ fontSize: 10.5, color: "var(--muted)", fontWeight: 600, marginTop: 2, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{r.parts.map(p => `${p.label} ${fmtSigned(p.net, fmt)}`).join(" · ")}</div>
          </div>
          <b style={{ fontFamily: "var(--font-h)", fontWeight: 800, fontSize: 15, fontVariantNumeric: "tabular-nums", color: rpos ? MINT : CORAL, flexShrink: 0 }}>{fmtSigned(r.net, fmt)}</b>
        </div>; })}
      </div>
      <div style={{ padding: "10px 20px 18px" }}>
        <button onClick={onClose} style={{ width: "100%", padding: 13, border: "none", borderRadius: 14, background: SURF, boxShadow: NEU_SM, color: "var(--muted)", fontFamily: "var(--font-h)", fontSize: 13, fontWeight: 700, cursor: "pointer" }}>Close</button>
      </div>
    </div>
  </div>;
}

// Whole-person net settle sheet (neumorphic) → routes to App's settleNet, which
// nets owe/owed and validates wallet funds against the net only. Empty amount =
// settle the full net; a smaller amount = partial (settleNet handles the math).
function NetSheet({ desc, wallets, fmt, isUpiLite, walletRoom = null, onConfirm, onClose }) {
  useLockBodyScroll();
  const name = desc?.name; const n = roundMoney(desc?.net || 0); const absNet = Math.abs(n); const pos = n > 0.5;
  const [wid, sWid] = useState(defaultSettleWalletId(pos ? "owed" : "owe", wallets, isUpiLite));
  const [amt, sAmt] = useState(String(absNet));
  const [armed, sArmed] = useState(false);
  // "Write off the rest": a partial net settle used to strand the unpaid tail —
  // paying ₹240 of ₹300 left ₹60 pending with no way to close it except
  // skipping each leftover IOU one by one. Ticking this settles what moved and
  // writes the remainder into the write-off ledger (reversible per IOU).
  const [forgive, sForgive] = useState(false);
  const entered = parseAmount(amt); const validEntered = Number.isFinite(entered) && entered > 0;
  const partial = validEntered && roundMoney(entered) < absNet - 0.005;
  // AMOUNT ZERO = write the whole thing off. Zero is not the same as an empty
  // field (which still means "settle the full net"), and it used to be treated
  // as one: typing 0 recorded the entire net as if it had been paid. It is also
  // the only way to close a person who is never going to pay — before this the
  // write-off toggle needed a payment above zero to appear at all, so writing
  // off ₹300 meant either paying a token paisa or skipping each IOU by hand.
  const zeroed = Number.isFinite(entered) && roundMoney(entered) === 0;
  const writeOffAll = zeroed && forgive;
  // Overpay (entered > net) is honoured for general/whole-person settles: the
  // wallet takes the real cash and the surplus offsets the write-off ledger.
  // Event-scoped settles stay capped at the net — their amount must line up
  // with the group ledger's grpSettled reconciliation.
  const overAllowed = !desc?.eventId;
  const over = validEntered && overAllowed && roundMoney(entered) > absNet + 0.005;
  const extra = over ? roundMoney(entered - absNet) : 0;
  const bigOver = isSuspiciousExcess(extra, absNet);
  // UPI Lite is spend-only, so it may only be offered when this settle writes no
  // incoming record. Same helper the handlers use to decide whether to ACCEPT it
  // — the sheet used to ask only "is the net incoming?", listed UPI Lite for
  // every mixed net you pay, and the handler then refused it every time.
  const blockUpiLite = !zeroed && settleWritesIncoming({ net: n, hasOwedItems: desc?.hasIncoming, partial });
  const opts = blockUpiLite ? wallets.filter(w => !isUpiLite(w)) : wallets;
  // Derived, not synced: the option list narrows as the amount is typed, and a
  // wallet that just left the list must not stay silently selected underneath.
  const [touched, sTouched] = useState(false);
  // LOW BALANCE (walletGate.js): when you are the one paying, a wallet that
  // can't cover what the button will move is greyed out, the sheet starts on
  // one that can, and Pay stays disabled while a short wallet is selected.
  // Collecting and writing off move nothing out of a wallet, so neither is gated.
  const outAmt = n < -0.005 && !zeroed && walletRoom ? roundMoney(partial || over ? roundMoney(entered) : absNet) : 0;
  const shortOf = id => outAmt > 0 ? walletShortfall(outAmt, walletRoom(id)) : null;
  const listed = opts.some(w => w.id === wid) ? wid : (opts[0]?.id ?? wid);
  const effWid = touched ? listed : pickCoveringWallet(listed, opts, shortOf);
  const selShort = shortOf(effWid);
  // The exact figure printed on the confirm button — and, signed by the net's
  // direction, the cash the handler is then held to. The sheet and the handler
  // derive the IOU set independently; passing this across is what lets the
  // handler refuse instead of silently moving a different amount.
  const confirmAmt = zeroed ? 0 : roundMoney(partial || over ? roundMoney(entered) : absNet);
  const accent = pos ? MINT : CORAL;
  return <div onClick={onClose} style={{ position: "fixed", inset: 0, background: "rgba(20,18,30,.5)", zIndex: 200, display: "flex", alignItems: "flex-end", justifyContent: "center" }}>
    <div onClick={e => e.stopPropagation()} style={{ background: SURF, borderRadius: "24px 24px 0 0", width: "100%", maxWidth: 430, boxShadow: NEU_RAISED, overflow: "hidden" }}>
      <div style={{ background: accent, color: ink(accent), padding: "16px 20px" }}>
        <div style={{ fontFamily: "var(--font-h)", fontWeight: 800, fontSize: 17 }}>Settle with {name}</div>
        <div style={{ fontSize: 11.5, fontWeight: 600, opacity: .82, marginTop: 2 }}>{desc?.all ? `Everything across ${desc.count} sources — settled per source, event ledgers stay intact.` : desc?.label ? `Event · ${desc.label} — nets this event's IOUs.` : "Nets every general IOU — owe and owed cancel."}</div>
      </div>
      <div style={{ padding: 20 }}>
        <div style={{ textAlign: "center", marginBottom: 16 }}><div style={{ fontSize: 10.5, color: "var(--muted)", fontWeight: 700 }}>{pos ? `Collect from ${name}` : `Pay ${name}`}</div><div style={{ fontFamily: "var(--font-h)", fontWeight: 800, fontSize: 36, letterSpacing: "-1.2px", color: accent, margin: "4px 0", fontVariantNumeric: "tabular-nums" }}>{fmt(absNet)}</div></div>
        <div style={{ fontSize: 10, fontFamily: "var(--font-h)", color: "var(--muted)", fontWeight: 700, letterSpacing: ".5px", marginBottom: 7, textTransform: "uppercase" }}>Amount{partial ? " (partial)" : over ? " (includes extra)" : ""}</div>
        <input type="number" inputMode="decimal" value={amt} onChange={e => { sAmt(e.target.value); sArmed(false); }} style={{ ...inpN, fontFamily: "var(--font-h)", fontWeight: 800, fontSize: 18 }} />
        {over && <div style={{ fontSize: 10.5, fontFamily: "var(--font-h)", fontWeight: 700, color: AMBER, margin: "-6px 0 10px" }}>{fmt(extra)} over the {fmt(absNet)} net — extra goes to the wallet and offsets write-offs</div>}
        {(partial || zeroed) && <button onClick={() => sForgive(f => !f)} aria-pressed={forgive} style={{ width: "100%", display: "flex", alignItems: "center", gap: 10, textAlign: "left", border: "none", borderRadius: 14, padding: "11px 13px", margin: "-4px 0 14px", cursor: "pointer", background: SURF, boxShadow: forgive ? NEU_INSET : NEU_SM, transition: "box-shadow .15s" }}>
          <span style={{ width: 20, height: 20, borderRadius: 7, flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", background: forgive ? AMBER : "transparent", boxShadow: forgive ? "none" : NEU_INSET }}>{forgive && <CheckCircle size={14} weight="fill" color={ink(AMBER)} />}</span>
          <span style={{ minWidth: 0 }}>
            <span style={{ display: "block", fontFamily: "var(--font-h)", fontWeight: 800, fontSize: 12, color: "var(--text)" }}>{zeroed ? `Write off the whole ${fmt(absNet)}` : `Write off the remaining ${fmt(roundMoney(absNet - roundMoney(entered)))}`}</span>
            <span style={{ display: "block", fontSize: 10.5, fontWeight: 600, color: "var(--muted)", marginTop: 1 }}>{zeroed ? `Nothing changes hands — clears ${name} and logs all of it as a write-off` : `Full and final — clears ${name} and logs the rest as a write-off`}</span>
          </span>
        </button>}
        {!zeroed && <div style={{ fontSize: 10, fontFamily: "var(--font-h)", color: "var(--muted)", fontWeight: 700, letterSpacing: ".5px", marginBottom: 8, textTransform: "uppercase" }}>{pos ? "Receive into" : "Pay from"}</div>}
        {/* No wallet to pick when nothing moves — showing one invited the reading
            that a write-off debits an account. It does not: write-offs are
            non-cash and never touch a balance. */}
        <div style={{ display: zeroed ? "none" : "flex", gap: 9, marginBottom: 18 }}>{opts.map(w => { const on = effWid === w.id; const sh = shortOf(w.id); return <button key={w.id} role="radio" aria-checked={on} disabled={!!sh && !on} aria-disabled={!!sh} title={shortfallTitle(w.name, sh, fmt)} onClick={() => { if (sh) return; sTouched(true); sWid(w.id); }} style={{ flex: 1, padding: "11px 5px", borderRadius: 14, display: "flex", flexDirection: "column", alignItems: "center", gap: 5, cursor: "pointer", border: "none", boxShadow: on ? NEU_INSET : NEU_SM, background: on ? tint(sh ? "var(--danger)" : w.color, "30") : SURF, transition: "box-shadow .15s, background .15s", ...shortTileDim(sh, on) }}><span style={{ width: 14, height: 14, borderRadius: 5, background: w.color }} /><span style={{ fontSize: 9.5, fontFamily: "var(--font-h)", fontWeight: 700, color: sh ? "var(--danger)" : on ? "var(--text)" : "var(--muted)" }}>{w.name}</span>{sh && <span style={{ fontSize: 8.5, fontFamily: "var(--font-h)", fontWeight: 700, color: "var(--danger)", fontVariantNumeric: "tabular-nums" }}>{shortfallTag(sh, fmt)}</span>}</button>; })}</div>
        {!zeroed && <WalletShortNote name={opts.find(w => w.id === effWid)?.name} short={selShort} none={!!selShort && opts.every(w => shortOf(w.id))} noneHint="No wallet covers this amount, so pay part of it now or move money into a wallet first." fmt={fmt} style={{ marginTop: -10, marginBottom: 16 }} />}
        <div style={{ display: "flex", gap: 11 }}>
          <button onClick={onClose} style={{ flex: 1, padding: 13, border: "none", borderRadius: 14, background: SURF, boxShadow: NEU_SM, color: "var(--muted)", fontFamily: "var(--font-h)", fontSize: 13, fontWeight: 700, cursor: "pointer" }}>Cancel</button>
          {/* A zeroed amount is inert until the write-off is explicitly ticked —
              a tap that wipes a debt must never be one keystroke away. */}
          <button disabled={(zeroed && !forgive) || !!selShort} onClick={ev => { if (ev.currentTarget.disabled || selShort) return; if (bigOver && !armed) { sArmed(true); return; } ev.currentTarget.disabled = true; const ok = onConfirm(effWid, writeOffAll ? "0" : (partial || over ? amt : ""), { forgiveRemainder: (partial || zeroed) && forgive, closes: !partial || forgive, expectCash: n < 0 ? -confirmAmt : confirmAmt }); if (ok !== false) onClose(); else { sArmed(false); ev.currentTarget.disabled = false; } }} style={{ flex: 2, padding: 13, border: "none", borderRadius: 14, boxShadow: NEU_SM, background: zeroed && !forgive ? SURF : bigOver && armed ? AMBER : writeOffAll ? AMBER : accent, color: zeroed && !forgive ? "var(--muted)" : ink(bigOver && armed || writeOffAll ? AMBER : accent), fontFamily: "var(--font-h)", fontSize: 13, fontWeight: 800, cursor: (zeroed && !forgive) || selShort ? "not-allowed" : "pointer", opacity: selShort ? 0.45 : 1 }}>{zeroed && !forgive ? "Enter an amount, or tick write-off" : writeOffAll ? `Write off ${fmt(absNet)} & close` : bigOver && armed ? `Tap again — ${fmt(extra)} extra is intentional` : `${pos ? "Collect" : "Pay"} ${fmt(confirmAmt)}${partial && forgive ? " & close" : " & settle"}`}</button>
        </div>
      </div>
    </div>
  </div>;
}

// Edit a logged IOU: amount, what it was for, its date, and which way it
// goes. An IOU that a shared expense created keeps its amount and direction
// (those come from the expense; change them by editing the expense in
// Events), and the amount can never drop below what has already been paid.
function EditIouSheet({ split: s, paid = 0, fromExpense = false, fmt, onSave, onClose }) {
  useLockBodyScroll();
  const [amt, sAmt] = useState(String(s.amount ?? ""));
  const [note, sNote] = useState(s.note || "");
  const [date, sDate] = useState(s.date || (s.createdAt ? String(s.createdAt).slice(0, 10) : localDateKey()));
  const [dir, sDir] = useState(s.direction === "owed" ? "owed" : "owe");
  const n = parseAmount(amt);
  const lockDir = fromExpense || paid > 0.005;
  const issue = fromExpense ? "" : !(n > 0) ? "Enter an amount above zero" : n < paid - 0.005 ? `${fmt(paid)} is already paid — the amount can't go below that` : "";
  const accent = dir === "owe" ? CORAL : MINT;
  const lab = { fontSize: 10, fontFamily: "var(--font-h)", color: "var(--muted)", fontWeight: 700, letterSpacing: ".5px", marginBottom: 7, textTransform: "uppercase" };
  const save = () => { if (issue) return; const patch = { note: note.trim(), date }; if (!fromExpense) patch.amount = roundMoney(n); if (!lockDir) patch.direction = dir; if (onSave(patch) !== false) onClose(); };
  return <div onClick={onClose} style={{ position: "fixed", inset: 0, background: "rgba(20,18,30,.5)", zIndex: 200, display: "flex", alignItems: "flex-end", justifyContent: "center" }}>
    <div role="dialog" aria-label="Edit IOU" onClick={e => e.stopPropagation()} style={{ background: SURF, borderRadius: "24px 24px 0 0", width: "100%", maxWidth: 430, boxShadow: NEU_RAISED, overflow: "hidden", textAlign: "left" }}>
      <div style={{ background: accent, color: ink(accent), padding: "16px 20px" }}>
        <div style={{ fontFamily: "var(--font-h)", fontWeight: 800, fontSize: 17 }}>Edit IOU · {s.name}</div>
        <div style={{ fontSize: 11.5, fontWeight: 600, opacity: .82, marginTop: 2 }}>{fromExpense ? "From a shared expense — edit that expense in Events to change the amount." : paid > 0.005 ? `${fmt(paid)} already paid on this one.` : "Fix the amount, the note, the date or the direction."}</div>
      </div>
      <div style={{ padding: 20 }}>
        <div style={lab}>Amount</div>
        <input type="number" inputMode="decimal" aria-label="IOU amount" value={amt} disabled={fromExpense} onChange={e => sAmt(e.target.value)} style={{ ...inpN, fontFamily: "var(--font-h)", fontWeight: 800, fontSize: 18, opacity: fromExpense ? 0.6 : 1 }} />
        {issue && <div style={{ fontSize: 10.5, fontFamily: "var(--font-h)", fontWeight: 700, color: CORAL, margin: "-6px 0 10px" }}>{issue}</div>}
        <div style={lab}>Direction</div>
        <div style={{ display: "flex", gap: 9, marginBottom: 14 }}>{[["owe", `You owe ${s.name}`, CORAL], ["owed", `${s.name} owes you`, MINT]].map(([d, l, c]) => { const on = dir === d; return <button key={d} disabled={lockDir && !on} onClick={() => !lockDir && sDir(d)} aria-pressed={on} style={{ flex: 1, padding: "11px 6px", borderRadius: 14, border: "none", boxShadow: on ? NEU_INSET : NEU_SM, background: on ? tint(c, "30") : SURF, color: on ? "var(--text)" : "var(--muted)", fontFamily: "var(--font-h)", fontSize: 11.5, fontWeight: 700, cursor: lockDir ? "default" : "pointer", opacity: lockDir && !on ? 0.4 : 1 }}>{l}</button>; })}</div>
        <div style={lab}>Note</div>
        <input value={note} aria-label="IOU note" onChange={e => sNote(e.target.value.slice(0, 500))} placeholder="What it was for" style={inpN} />
        <div style={lab}>Date</div>
        <input type="date" aria-label="IOU date" value={date} max={localDateKey()} onChange={e => sDate(e.target.value)} style={inpN} />
        <div style={{ display: "flex", gap: 11, marginTop: 4 }}>
          <button onClick={onClose} style={{ flex: 1, padding: 13, border: "none", borderRadius: 14, background: SURF, boxShadow: NEU_SM, color: "var(--muted)", fontFamily: "var(--font-h)", fontSize: 13, fontWeight: 700, cursor: "pointer" }}>Cancel</button>
          <button disabled={!!issue} onClick={save} style={{ flex: 2, padding: 13, border: "none", borderRadius: 14, boxShadow: NEU_SM, background: issue ? SURF : accent, color: issue ? "var(--muted)" : ink(accent), fontFamily: "var(--font-h)", fontSize: 13, fontWeight: 800, cursor: issue ? "not-allowed" : "pointer" }}>Save changes</button>
        </div>
      </div>
    </div>
  </div>;
}

// Lightweight settle celebration — particles animated via the Web Animations
// API (no CSS keyframes / deps). Re-mounted via a changing `key` so each settle
// replays it. pointer-events:none + aria-hidden = invisible to clicks and
// screen readers.
//
// IT MUST CLEAR ITS OWN TRIGGER (`onDone` → sBurst(0)), and that is not tidiness:
// the trigger used to stay set for the rest of the session, and `sheets` sits at
// a DIFFERENT child index in the home tree than in the person tree, so React
// unmounted and remounted this component on every navigation between them. One
// settle meant a confetti burst on every subsequent back-tap and every person
// you opened — fireworks with no event behind them. The dangling mount also left
// a fixed full-screen overlay and 18 `will-change` spans (each its own compositor
// layer) live in the DOM forever.
//
// The longest particle runs 900+500ms; the timer covers the slowest one so the
// unmount can never cut an animation short.
const CONFETTI_MS = 1400;
const NOOP = () => {};
// `onDone` must be STABLE (a useCallback at the call site) — it is in the effect's
// deps, so a fresh arrow per render would restart the burst on every parent
// re-render, and this parent re-renders every 60s from the background pull.
function Confetti({ onDone = NOOP }) {
  const ref = useRef(null);
  useEffect(() => {
    const root = ref.current;
    // Reduced motion (and any browser without WAAPI): clear the trigger at once
    // rather than leaving a burst permanently "in flight" and unclearable.
    const still = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
    if (!root || still || typeof root.animate !== "function") { const t = setTimeout(onDone, 0); return () => clearTimeout(t); }
    const colors = [CORAL, MINT, VIOLET, AMBER, "#ffffff"];
    const parts = [];
    for (let i = 0; i < 18; i++) {
      const sp = document.createElement("span");
      const sz = 6 + Math.random() * 6;
      sp.style.cssText = `position:absolute;top:42%;left:50%;width:${sz}px;height:${sz * 1.4}px;background:${colors[i % colors.length]};border-radius:2px;will-change:transform,opacity`;
      root.appendChild(sp);
      const ang = Math.random() * Math.PI * 2, dist = 70 + Math.random() * 150;
      const dx = Math.cos(ang) * dist, dy = Math.sin(ang) * dist - 40;
      sp.animate([{ transform: "translate(-50%,-50%) rotate(0deg)", opacity: 1 }, { transform: `translate(${dx}px,${dy}px) rotate(${Math.random() * 720 - 360}deg)`, opacity: 0 }], { duration: 900 + Math.random() * 500, easing: "cubic-bezier(.2,.6,.3,1)", fill: "forwards" });
      parts.push(sp);
    }
    const t = setTimeout(onDone, CONFETTI_MS);
    return () => { clearTimeout(t); parts.forEach(p => p.remove()); };
  }, [onDone]);
  // data-nm-confetti is the only handle on this element — it is aria-hidden and
  // has no text, so e2e (19-iou-settle-feedback) has nothing else to assert the
  // "does not replay on navigation" regression against.
  return <div ref={ref} data-nm-confetti="1" aria-hidden="true" style={{ position: "fixed", inset: 0, pointerEvents: "none", zIndex: 300, overflow: "hidden" }} />;
}

// shared neumorphic inline style atoms
const neuCard = { background: SURF, border: "none", borderRadius: RAD, boxShadow: NEU_RAISED };
const inpN = { background: SURF, border: "none", borderRadius: RAD_SM, boxShadow: NEU_INSET, padding: "12px 14px", color: "var(--text)", fontSize: 14, fontFamily: "var(--font-b)", outline: "none", width: "100%", boxSizing: "border-box", marginBottom: 10 };
const tagS = c => ({ fontSize: 9, fontFamily: "var(--font-h)", fontWeight: 700, padding: "2px 7px", borderRadius: 7, background: c + "26", color: c });
const actS = (c, flex) => ({ flex: flex || 1, border: 0, background: "transparent", padding: "11px 4px", cursor: "pointer", fontFamily: "var(--font-h)", fontWeight: 700, fontSize: 11.5, color: c, display: "flex", alignItems: "center", justifyContent: "center", gap: 4 });
const miniS = c => ({ padding: "6px 12px", border: "none", borderRadius: 9, background: SURF, boxShadow: NEU_SM, color: c, fontFamily: "var(--font-h)", fontSize: 10.5, fontWeight: 700, cursor: "pointer" });
