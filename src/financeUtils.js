export const roundMoney = (value) => Math.round(Number(value || 0) * 100) / 100;

export const localDateKey = (d = new Date()) => {
  const dt = (d instanceof Date) ? d : new Date(d);
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const day = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

const isoDate = (date) => localDateKey(date);
const dateOnly = (value) => new Date(`${value}T00:00:00`);
const lastDayOfMonth = (year, monthIndex) => new Date(year, monthIndex + 1, 0).getDate();
const withClampedDay = (year, monthIndex, desiredDay) =>
  new Date(year, monthIndex, Math.min(Math.max(1, desiredDay || 1), lastDayOfMonth(year, monthIndex)));

export const fullMonthsBetween = (start, end) => {
  let months = (end.getFullYear() - start.getFullYear()) * 12 + (end.getMonth() - start.getMonth());
  const daysInEndMonth = new Date(end.getFullYear(), end.getMonth() + 1, 0).getDate();
  if (end.getDate() < Math.min(start.getDate(), daysInEndMonth)) months -= 1;
  return months;
};

export const fullYearsBetween = (start, end) => {
  let years = end.getFullYear() - start.getFullYear();
  if (end.getMonth() < start.getMonth() || (end.getMonth() === start.getMonth() && end.getDate() < start.getDate())) years -= 1;
  return years;
};

export const getRecurringAnchorDate = (record) =>
  record.lastPaidDate || record.lastSkippedDate || record.startDate;

export const getRecurringDueDate = (record, todayString) => {
  const today = dateOnly(todayString);
  let start = dateOnly(record.startDate);
  if (Number.isNaN(start.getTime())) {
    // null/invalid startDate — for monthly bills with dayOfMonth, compute directly
    if (record.frequency === 'monthly' && record.dayOfMonth) {
      const dom = Math.min(Number(record.dayOfMonth), lastDayOfMonth(today.getFullYear(), today.getMonth()));
      return isoDate(new Date(today.getFullYear(), today.getMonth(), dom));
    }
    return null;
  }
  if (start > today) return null;
  // Monthly and yearly answer the same question: the LATEST occurrence on or
  // before today, but never one before the bill's first occurrence (the first
  // scheduled day on or after startDate). Before the first one it is returned
  // as the upcoming date.
  //
  // This used to count whole months from the START date's day-of-month, which
  // is not the day the bill falls on. A bill started on the 20th and due on the
  // 25th rolled over on the 20th — so an unpaid 25 Aug cycle vanished from 20 to
  // 24 Sep, the bill read "not due" and its overdue counter reset. The month-end
  // clamp had the same hole from the other side: a bill due on the 31st jumped
  // to 31 Mar on 1 Mar, silently dropping an unpaid 28 Feb. And a yearly bill
  // whose renewal day falls earlier in the year than its start date (insurance
  // that renews in March, added in September) was reported OVERDUE on the day
  // it was created, for a March the bill did not exist in.
  if (record.frequency === 'monthly' || record.frequency === 'yearly') {
    const monthly = record.frequency === 'monthly';
    const at = monthly
      ? ((y, m) => withClampedDay(y, m, Number(record.dayOfMonth) || start.getDate()))
      : ((y) => withClampedDay(y, Math.max(0, (Number(record.yearMonth) || (start.getMonth() + 1)) - 1), Number(record.yearDay) || start.getDate()));
    let due = at(today.getFullYear(), today.getMonth());
    if (due > today) due = monthly ? at(today.getFullYear(), today.getMonth() - 1) : at(today.getFullYear() - 1);
    let first = at(start.getFullYear(), start.getMonth());
    if (first < start) first = monthly ? at(start.getFullYear(), start.getMonth() + 1) : at(start.getFullYear() + 1);
    return isoDate(due < first ? first : due);
  }
  if (record.frequency === 'custom') {
    const intervalDays = Number(record.intervalDays) || 0;
    if (intervalDays <= 0) return null;
    // First occurrence (never paid or skipped) IS the start date, so an
    // "every N days" bill is due on its start day and can be confirmed right
    // after it's added. Once paid/skipped, the next due anchors on that action
    // + interval.
    if (!record.lastPaidDate && !record.lastSkippedDate) return isoDate(start);
    const anchor = dateOnly(getRecurringAnchorDate(record));
    if (Number.isNaN(anchor.getTime())) return null;
    const due = new Date(anchor);
    due.setDate(due.getDate() + intervalDays);
    return isoDate(due);
  }
  return null;
};

// Has the cycle that fell due on `dueDate` been paid or skipped? A cycle is
// settled by an action taken ON or AFTER its due date.
//
// This used to compare only the calendar PERIOD (YYYY-MM for monthly, YYYY for
// yearly) of lastPaidDate against the due date's, which broke in both
// directions as soon as an overdue bill was paid after that period rolled
// over. Paying September's rent (due the 15th) on 2 Oct stamps lastPaidDate in
// OCTOBER, so the September cycle never matched its own period: the card kept
// claiming "Rent overdue" every day until the due date caught up, with the
// overdue counter still climbing — and each tap of Paid booked ANOTHER expense.
// The same mismatch then made October's cycle match the October stamp, so the
// bill the user had not paid yet was silently swallowed.
//
// Comparing the dates themselves fixes both: the late payment settles the cycle
// it was actually for, and leaves the next one untouched. Dates are YYYY-MM-DD,
// so lexical >= is chronological.
export const isRecurringCycleHandled = (record, dueDate) =>
  (!!record.lastPaidDate && record.lastPaidDate >= dueDate) ||
  (!!record.lastSkippedDate && record.lastSkippedDate >= dueDate);

export const isRecurringDueToday = (record, todayString) => {
  if (!record.active || record.startDate > todayString) return false;
  const dueDate = getRecurringDueDate(record, todayString);
  if (!dueDate || dueDate > todayString) return false;
  if (record.frequency === 'monthly' || record.frequency === 'yearly') return !isRecurringCycleHandled(record, dueDate);
  // custom: the first occurrence (no payment/skip yet) is due/awaiting action.
  if (!record.lastPaidDate && !record.lastSkippedDate) return true;
  return getRecurringAnchorDate(record) !== dueDate;
};

export const recurringDaysOverdue = (record, todayString) => {
  const dueDate = getRecurringDueDate(record, todayString);
  if (!dueDate || dueDate >= todayString) return 0;
  const due = new Date(dueDate + 'T12:00:00');
  const today = new Date(todayString + 'T12:00:00');
  return Math.floor((today - due) / 86400000);
};

export const distributeAmount = (amount, headCount) => {
  const cents = Math.round(Number(amount || 0) * 100);
  if (!headCount || cents <= 0) return Array.from({ length: Math.max(0, headCount) }, () => 0);
  const base = Math.floor(cents / headCount);
  let remainder = cents - (base * headCount);
  return Array.from({ length: headCount }, () => {
    const share = base + (remainder > 0 ? 1 : 0);
    remainder = Math.max(0, remainder - 1);
    return share / 100;
  });
};

// Per-person share totals for a SERIES of group expenses. Each expense is
// distributed independently with distributeAmount (the same way the split
// records are created when the expense is logged), then summed per person.
// This is NOT the same as distributeAmount(totalOfAllExpenses, headCount):
// the remainder paisa lands on a per-expense basis, so redistributing the
// grand total can disagree with the recorded splits by a paisa per expense —
// leaving members "owing ₹0.01" forever after fully settling. Any view that
// reconciles against split/settlement records must use this.
export const groupShareTotals = (amounts, headCount) => {
  const totals = Array.from({ length: Math.max(0, headCount || 0) }, () => 0);
  (amounts || []).forEach((amount) => {
    distributeAmount(amount, headCount).forEach((share, i) => {
      totals[i] = roundMoney(totals[i] + share);
    });
  });
  return totals;
};

// Per-person share map for a list of group expenses, honouring each expense's
// optional `splitWith` breakdown — a { name -> share } object ("You" for the
// logger, absent/0 = excluded from that expense). Expenses WITHOUT `splitWith`
// fall back to an equal split across `allParts`, identical to groupShareTotals,
// so legacy events reconcile unchanged. `allParts` is the canonical participant
// list INCLUDING "You" (index 0), and its order decides who absorbs the
// remainder paisa on equal splits — keep "You" first to match netSpent. Returns
// { name -> roundMoney total }.
export const expenseShareMap = (expenses, allParts) => {
  const parts = (allParts || []).filter(Boolean);
  const totals = Object.fromEntries(parts.map((p) => [p, 0]));
  (expenses || []).forEach((e) => {
    if (!e) return;
    const sw = e.splitWith;
    if (sw && typeof sw === "object") {
      parts.forEach((p) => {
        const v = Number(sw[p]);
        if (Number.isFinite(v) && v > 0) totals[p] = roundMoney(totals[p] + v);
      });
    } else {
      distributeAmount(e.amount, parts.length).forEach((share, i) => {
        const p = parts[i];
        if (p != null) totals[p] = roundMoney(totals[p] + share);
      });
    }
  });
  return totals;
};

// THE money formatter. Whole rupees render without decimals, anything with a
// fractional part renders with exactly two.
//
// `toLocaleString("en-IN")` with no options was showing whatever each number
// happened to have: ₹670.56 sat next to ₹572.2 in the same card, and a value
// carrying float noise rendered a THIRD of a paisa (₹1,234.567) or an amount
// nobody has (₹99.999). Pinning only maximumFractionDigits fixes the second
// problem and not the first — 572.2 still prints one decimal — so the minimum
// has to move with the value.
//
// The whole-number test uses a half-paisa tolerance, so distributeAmount
// residue (₹1,500.001) reads as ₹1,500 rather than ₹1,500.00.
//
// Sign handling is deliberately unchanged: callers pass Math.abs() and add
// their own +/− (IOUWallet's fmtSigned slices the currency symbol off the
// front, which only works while the symbol stays first).
export const formatMoney = (value, currency = "\u20B9") => {
  const v = Number(value) || 0;
  const whole = Math.abs(v - Math.round(v)) < 0.005;
  return currency + v.toLocaleString("en-IN", { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 });
};

// Short money for tight spaces (calendar cells, chart chips, axis labels), in
// the Indian scale: ₹950 · ₹1.5k · ₹25k · ₹1.2L · ₹12L · ₹1.5Cr.
//
// The calendar only knew "k", so a ₹1,23,456 day printed "₹123.5k" — seven
// characters in a cell with room for five, cut to "₹1…" — and the chart's
// copy rounded 99,999 up to "₹100.0k". Rounding is done BEFORE picking the
// unit so a value never spills into a four-digit "k"; a trailing ".0" is
// dropped ("₹2k", not "₹2.0k"). Negative values keep their sign in front.
export const compactMoney = (value, currency = "\u20B9") => {
  const v = Number(value) || 0;
  const sign = v < 0 ? "−" : "";
  const n = Math.abs(v);
  const one = (x) => { const r = Math.round(x * 10) / 10; return r >= 10 ? String(Math.round(x)) : String(r); };
  if (Math.round(n) < 1000) return `${sign}${currency}${Math.round(n)}`;
  if (Math.round(n / 100) / 10 < 100) return `${sign}${currency}${one(n / 1000)}k`;
  if (Math.round(n / 10000) / 10 < 100) return `${sign}${currency}${one(n / 100000)}L`;
  return `${sign}${currency}${one(n / 10000000)}Cr`;
};

// Stable, descending comparator for history rows.
// Order: date desc → creation timestamp desc → id desc.
//
// Bug-fix history: earlier impl compared `created_at` strings directly. Items
// missing `created_at` (locally-added before first Supabase sync) had value ""
// and any item WITH created_at sorted above them, regardless of actual age —
// so freshly-added expenses appeared at the bottom of today's entries. Now we
// derive a unified numeric timestamp from `created_at` / `createdAt` /
// `updated_at` / id base36 prefix in that priority, so all items have a
// comparable value.
//
// `updated_at` is deliberately last in the fallback chain — it shifts on every
// edit, but is still a better signal than nothing when older items lack the
// other fields. ID base36 prefix is the safest fallback (uid() encodes
// Date.now() into the id, so base36 prefix sorts in time order).
export const itemTimestamp = (it) => {
  if (it?.created_at) { const n = Date.parse(it.created_at); if (Number.isFinite(n)) return n; }
  if (it?.createdAt)  { const n = Date.parse(it.createdAt);  if (Number.isFinite(n)) return n; }
  const id = String(it?.id || "");
  // Only the base36 uid() fallback encodes Date.now() in its prefix; a
  // crypto.randomUUID() id contains dashes and its hex prefix can parse to a
  // spurious ~1e12 value that slips through the sanity window and mis-dates the
  // row. Skip dashed (UUID) ids — they fall through to updated_at / 0.
  const m = !id.includes("-") && id.match(/^([0-9a-z]{8,11})/i);
  if (m) {
    const n = parseInt(m[1], 36);
    // Sanity check: timestamp in ms must be after year 2001 (1e12) and before year 5000 (~1e14)
    if (Number.isFinite(n) && n > 1_000_000_000_000 && n < 100_000_000_000_000) return n;
  }
  if (it?.updated_at) { const n = Date.parse(it.updated_at); if (Number.isFinite(n)) return n; }
  return 0;
};

export const historySortCompare = (a, b) => {
  const dd = (b?.date || "").localeCompare(a?.date || "");
  if (dd !== 0) return dd;
  const tb = itemTimestamp(b);
  const ta = itemTimestamp(a);
  if (tb !== ta) return tb - ta;
  return String(b?.id || "").localeCompare(String(a?.id || ""));
};

// ---------------------------------------------------------------------------
// Shared decision helpers — the "single source of truth" wall.
//
// Each function below replaces logic that used to be inlined (and silently
// drifted) in more than one place in App.jsx. They are pure and unit-tested, so
// every call site stays in agreement and a regression shows up as a test
// failure rather than a user-visible bug. Don't re-inline these.
// ---------------------------------------------------------------------------

// RBI cap: a UPI Lite wallet may never hold more than ₹5000.
export const UPI_LITE_MAX_BALANCE = 5000;
// What UPI Lite may SPEND in a day. NPCI (UPI-OC-No-169-A, with the Dec 2024
// RBI enhancement) allows ₹10,000 of cumulative UPI Lite spend a day, topping
// the ₹5,000 wallet up as it goes. The app enforced ₹5,000 — the BALANCE cap —
// as the daily one, refusing real payments made after a top-up.
export const UPI_LITE_DAILY_SPEND = 10000;
// A monthly sanity ceiling kept from the original guard (no NPCI rule found);
// at the daily limit it only binds after ten full days of UPI Lite spending.
export const UPI_LITE_MONTHLY_SPEND = 100000;

// True when topping a UPI Lite wallet (current balance) up by `incoming` would
// breach the ₹5000 ceiling. Used by every path that can credit UPI Lite
// (calibration AND transfers — transfers used to skip the check entirely).
export const exceedsUpiLiteBalance = (currentBalance, incoming = 0) =>
  roundMoney((Number(currentBalance) || 0) + (Number(incoming) || 0)) > UPI_LITE_MAX_BALANCE;

// Default wallet for a settle / record-payment action. direction "owed" means
// YOU receive the money, and UPI Lite cannot receive — so it must never be the
// default for a receive. (The modal used to default to UPI Lite and the save
// then rejected it, so a no-tap confirm always errored.) `isUpiLiteFn` is the
// app's isUpiLite predicate, passed in to keep this module React/wallet-free.
export const defaultSettleWalletId = (direction, wallets, isUpiLiteFn) => {
  const list = wallets || [];
  const usable = direction === "owed" ? list.filter(w => !isUpiLiteFn(w)) : list;
  return (usable[0] || list[0])?.id;
};

// Which wallet an IMPORT books into by default (bank CSV, ledger photo, the
// statement reconcile). A statement is a bank's record, so "bank" when it
// exists — and never UPI Lite, which cannot receive money and caps spending at
// ₹5000 a day. The imports used to take wallets[0], which in the default seed
// order IS UPI Lite: every income row was refused, most expense rows hit the
// cap, and the preview underneath said "Bank wallet" the whole time.
export const defaultImportWalletId = (wallets, isUpiLiteFn) => {
  const list = (wallets || []).filter(Boolean);
  const canReceive = list.filter(w => !isUpiLiteFn(w));
  return (canReceive.find(w => w.id === "bank") || canReceive[0] || list[0])?.id || "bank";
};

// A settlement's contribution to the SPLIT ledger. `amount` is the cash that
// actually moved (wallet math must always use it in full); `excess` is the part
// paid over and above the IOU's remainder (an overpay — e.g. owed ₹11.66, friend
// sends ₹12). Every place that reconciles settlements against splits/shares
// (paid-so-far, remaining, group ledgers, spending stats) must use this net
// value or the extra paise leak in as phantom credit. The excess itself is
// surfaced only in the write-off ledger, as recovery.
export const settlementNetAmount = (s) =>
  roundMoney((Number(s?.amount) || 0) - (Number(s?.excess) || 0));

// The signed CASH a batch of settlement records moves in its wallet: money
// received ("owed") counts up, money handed over ("owe") counts down. It reads
// `amount` in full, not settlementNetAmount — an overpay genuinely leaves the
// wallet, so the wallet must see all of it.
export const settlementsCash = (recs) =>
  roundMoney((Array.isArray(recs) ? recs : []).reduce(
    (t, r) => t + (r?.direction === "owed" ? (Number(r?.amount) || 0) : -(Number(r?.amount) || 0)), 0));

// A net settle must move EXACTLY the cash its confirm button promised, and this
// is the check that proves it before anything is written.
//
// Why it exists: a net settle nets "you owe" against "owes you" and records one
// settlement per IOU, relying on the opposite-direction rows to cancel the
// gross. That only balances while the sheet and the handler are netting the
// SAME set of IOUs — and they each derive it independently. Whenever those sets
// drift (a sheet left open while the data moved, an event IOU inside the
// sheet's net but outside the handler's scope) the wallet quietly banks the
// difference: History reports the GROSS of every "owes you" IOU as money that
// reached the bank while only the net ever did, and the wallet then disagrees
// with the real account by exactly the cancelled side. Comparing the two to the
// paisa turns that silent drift into a refusal the user can act on.
// `expected` null/undefined means "no expectation supplied" → always passes.
export const cashMatchesExpectation = (expected, actual) =>
  expected == null ||
  Math.abs(roundMoney(Number(expected) || 0) - roundMoney(Number(actual) || 0)) <= 0.011;

// How much has been paid against each split id, net of overpay excess. The one
// answer to "how much of this IOU has landed", so every caller that needs a
// REMAINING balance starts from the same number.
export const settlementsBySplit = (settlements) => {
  const m = {};
  (settlements || []).forEach((x) => {
    if (!x || x.splitId == null) return;
    m[x.splitId] = roundMoney((m[x.splitId] || 0) + settlementNetAmount(x));
  });
  return m;
};

// The pending net across a set of IOU rows — "owes you" counts up, "you owe"
// counts down, each on its REMAINING balance, with settled / written-off /
// soft-deleted rows excluded.
//
// This is exactly what a net settle will move, which is why a settle sheet must
// quote THIS and not some other derivation of the same debt. The Events tab's
// "Settle up" row was priced from the greedy fair-share simplifier instead — a
// different (also valid) plan that can route a debt through a participant the
// IOU ledger has no row for — so the button promised one figure and the handler
// moved another, silently.
export const pendingIouNet = (splits, settlements) => {
  const paid = settlementsBySplit(settlements);
  return roundMoney((splits || []).reduce((t, s) => {
    if (!s || s.deleted_at || s.settled || s.skipped) return t;
    const rem = roundMoney((Number(s.amount) || 0) - (paid[s.id] || 0));
    if (!(rem > 0.005)) return t;
    return t + (s.direction === "owed" ? rem : -rem);
  }, 0));
};

// What ONE row does to each wallet, as { walletId: signedAmount }.
//
// This decision was written out three separate times — the `wBal` accumulator,
// the wallet ledger modal's `wD`, and the bank-reconcile `wDelta` — each with
// its own copy of the defaults ("expense with no wallet means upi_lite",
// "income means bank") and of the settlement sign rule. That is the drift this
// codebase keeps getting bitten by, and an edit screen has to agree with it
// exactly: it validates a change by removing the row's OLD effect and applying
// its NEW one, so if this disagrees with wBal by so much as a default, the
// check passes on a balance the app does not actually have.
//
// Settlements use the FULL amount, like wBal — an overpay really does leave the
// wallet; `excess` is a split-ledger concept, not a cash one.
export const walletDeltas = (item) => {
  if (!item) return {};
  const amt = Number(item.amount) || 0;
  if (item.type === "expense") return isOffWallet(item.walletId) ? {} : { [item.walletId || "upi_lite"]: -amt };
  if (item.type === "income") return { [item.walletId || "bank"]: amt };
  if (item.type === "transfer") {
    const out = {};
    if (item.fromWallet) out[item.fromWallet] = -amt;
    if (item.toWallet) out[item.toWallet] = roundMoney((out[item.toWallet] || 0) + amt);
    return out;
  }
  if (item.type === "settlement") return item.walletId ? { [item.walletId]: item.direction === "owed" ? amt : -amt } : {};
  return {};
};

// Balances after swapping `before` for `after` — the question an edit has to
// answer before it writes. Only the wallets either version touches appear.
export const projectedBalances = (balances, before, after) => {
  const out = {};
  const apply = (deltas, sign) => {
    Object.entries(deltas).forEach(([wid, d]) => {
      if (!(wid in out)) out[wid] = roundMoney(Number(balances?.[wid]) || 0);
      out[wid] = roundMoney(out[wid] + sign * d);
    });
  };
  apply(walletDeltas(before), -1);
  apply(walletDeltas(after), 1);
  return out;
};

// Loose cash you spent without tracking which wallet it came from (the Add
// form's "Untracked" switch). It is real spending — every spend total, budget
// and category share counts it — but it moves NO wallet balance, because you
// don't know which balance to move. Same mechanism as "__tracked__": a walletId
// no real wallet has, which every balance path skips because it only
// accumulates into wallets that exist.
export const UNTRACKED_WALLET = "__untracked__";
// Neither placeholder is a wallet: no balance, nothing to overdraw, and not
// evidence of which wallet you usually pay from.
export const isOffWallet = (wid) => wid === "__tracked__" || wid === UNTRACKED_WALLET;

// The first wallet an edit would push negative, or null when it is affordable.
// "__tracked__" is a placeholder for a group expense someone else paid — it is
// not a real wallet and has no balance to overdraw.
//
// A wallet that is ALREADY negative (an income deleted after the money was
// spent, say) is only refused when the edit makes it MORE negative. Checking
// the projected balance alone refused every edit to that wallet — fixing a
// typo in a note, even — since swapping a row for itself leaves the balance
// exactly where it was, below zero.
export const overdrawnBy = (balances, before, after, wallets = []) => {
  const projected = projectedBalances(balances, before, after);
  for (const [wid, bal] of Object.entries(projected)) {
    if (isOffWallet(wid)) continue;
    const now = roundMoney(Number(balances?.[wid]) || 0);
    if (bal < -0.005 && bal < now - 0.005) return { walletId: wid, shortBy: roundMoney(-bal), name: (wallets.find(w => w.id === wid) || {}).name || wid };
  }
  return null;
};

// Split an amount by WEIGHTS — percentages, share counts, anything relative.
//
// `distributeAmount` only answers "equal", which covers one of the ways people
// actually split a bill. Three flatmates where one has the big room, a dinner
// where two people shared a dish, a trip where someone came for half of it —
// all of those are weighted, and typing exact rupee amounts for them means
// doing the arithmetic yourself, which is the job the app is for.
//
// Largest-remainder (Hare quota), in PAISA, so the parts always sum to exactly
// the amount. Naive rounding of each weight independently leaves a few paisa
// unaccounted for, and in this app that residue is not cosmetic: it becomes an
// IOU nobody can ever settle, because the split records and the expense
// disagree by a paisa forever. The leftover paisa go to the largest remainders,
// ties broken by position, so the result is deterministic.
export const distributeByWeights = (amount, weights) => {
  const ws = (weights || []).map((w) => { const n = Number(w); return Number.isFinite(n) && n > 0 ? n : 0; });
  const total = ws.reduce((t, w) => t + w, 0);
  const cents = Math.round((Number(amount) || 0) * 100);
  if (!ws.length) return [];
  if (total <= 0 || cents <= 0) return ws.map(() => 0);
  const exact = ws.map((w) => (cents * w) / total);
  const floors = exact.map((v) => Math.floor(v));
  let left = cents - floors.reduce((t, v) => t + v, 0);
  const order = exact
    .map((v, i) => ({ i, rem: v - Math.floor(v) }))
    .sort((a, b) => (b.rem - a.rem) || (a.i - b.i));
  const out = floors.slice();
  for (let k = 0; k < order.length && left > 0; k++, left--) out[order[k].i] += 1;
  return out.map((c) => c / 100);
};

// The weight each head carries, for one of the split modes. "You" is always
// index 0 — the same convention expenseShareMap and netSpent use, and what
// decides who absorbs the remainder paisa on an equal split.
//
// In PERCENT mode your own share is whatever is left of 100, so the number you
// never have to type is your own; that also makes an over-100 entry impossible
// to submit rather than silently rescaling everyone.
export const splitWeights = (mode, { mine = 1, others = [] } = {}) => {
  const num = (v) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : 0; };
  const o = others.map(num);
  if (mode === "percent") {
    const used = o.reduce((t, v) => t + v, 0);
    return [Math.max(0, roundMoney(100 - used)), ...o];
  }
  if (mode === "shares") return [num(mine), ...o];
  return [1, ...o.map(() => 1)]; // equal
};

// Is this split submittable, and if not, why? The message is the whole point —
// "Add up to 100%" tells you what to do; a greyed-out button does not.
export const splitIssue = (mode, { total = 0, mine = 1, others = [] } = {}) => {
  const num = (v) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : 0; };
  const o = others.map(num);
  const sum = o.reduce((t, v) => t + v, 0);
  if (!(total > 0)) return "Enter the bill total";
  if (!o.length) return "Add at least one person";
  if (mode === "percent") {
    if (sum <= 0) return "Enter each person's %";
    if (sum > 100.0001) return `That is ${roundMoney(sum)}% — over 100%`;
    return null;
  }
  if (mode === "shares") {
    if (sum + num(mine) <= 0) return "Give someone at least one share";
    return null;
  }
  return null;
};

// ── BUDGETS ─────────────────────────────────────────────────────────────────
// Budgets used to be one number per category, hard-wired to the calendar month.
// That covers one shape of budgeting and silently fails the others: a weekly
// grocery allowance, an annual insurance pot, and the single question most
// people actually ask — "what am I allowed to spend in total this month?" —
// were all unanswerable.
//
// The stored shape is UNCHANGED (`budgets` stays { categoryId: number }) so a
// device running an older build keeps reading it; everything new lives in a
// sibling `budgetCfg` in the same user_prefs blob, and an older client simply
// ignores a key it does not know.
export const BUDGET_PERIODS = ["weekly", "monthly", "yearly"];
export const DEFAULT_BUDGET_CFG = { period: "monthly", total: 0, rollover: false };

// Budget period → the window vocabulary catWindow already speaks, so "this
// period" and "the period before it" are derived by ONE dated-window function
// rather than a second set of month-arithmetic that can drift from it.
const BUDGET_RANGE = { weekly: "week", monthly: "month", yearly: "year" };

export const normalizeBudgetCfg = (cfg) => {
  const c = (cfg && typeof cfg === "object") ? cfg : {};
  const total = Number(c.total);
  return {
    period: BUDGET_PERIODS.includes(c.period) ? c.period : DEFAULT_BUDGET_CFG.period,
    total: Number.isFinite(total) && total > 0 ? roundMoney(total) : 0,
    rollover: !!c.rollover,
  };
};

export const budgetPeriodLabel = (period) =>
  ({ weekly: "This week", monthly: "This month", yearly: "This year" }[period] || "This month");

/**
 * What has been spent per category inside `[fromKey, toKey)`.
 *
 * Settlements you PAID OUT are spending too — the money left a wallet and it
 * belongs to the split's category — which is why the original inline memo
 * counted them, and why this has to as well or a budget quietly under-reports
 * every group meal you settled.
 */
export const spendByCategory = (expenses, settlements, splits, fromKey, toKey) => {
  const out = {};
  const add = (cid, amt) => { if (!cid) return; out[cid] = roundMoney((out[cid] || 0) + amt); };
  const inWindow = (d) => typeof d === "string" && d >= fromKey && d < toKey;
  (expenses || []).forEach((e) => {
    if (!e || e.deleted_at || e.walletId === "__tracked__") return; // someone else paid
    if (inWindow(e.date)) add(e.categoryId, Number(e.amount) || 0);
  });
  const splitCat = new Map((splits || []).map((s) => [s.id, s.categoryId]));
  (settlements || []).forEach((s) => {
    if (!s || s.direction !== "owe" || !inWindow(s.date)) return;
    add(s.categoryId || splitCat.get(s.splitId), settlementNetAmount(s));
  });
  return out;
};

/**
 * Every budget line for the CURRENT period, plus the overall cap when one is set.
 *
 * Rollover carries what you did NOT spend last period into this one, capped at
 * one period's worth. The cap is the point: without it a category you ignored
 * for eight months hands you an allowance eight times its size, which is not a
 * budget any more. It looks back exactly ONE period, so the number stays
 * explainable ("₹400 unspent last month") and needs no stored state — it is
 * re-derived from the ledger every time, and so can never go stale.
 *
 * Returns { lines, total } where `total` is null when no overall cap is set.
 */
export const computeBudgets = ({ budgets = {}, cfg, expenses = [], settlements = [], splits = [], categories = [], today = localDateKey() } = {}) => {
  const c = normalizeBudgetCfg(cfg);
  const rangeKey = BUDGET_RANGE[c.period];
  const now = new Date(`${today}T12:00:00`);
  const cur = catWindow(rangeKey, 0, now);
  const prev = catWindow(rangeKey, 1, now);
  const key = (d) => localDateKey(d);
  const curSpend = spendByCategory(expenses, settlements, splits, key(cur.start), key(cur.end));
  const prevSpend = c.rollover ? spendByCategory(expenses, settlements, splits, key(prev.start), key(prev.end)) : {};

  const lines = Object.entries(budgets)
    .filter(([, lim]) => Number(lim) > 0)
    .map(([cid, rawLim]) => {
      const base = roundMoney(Number(rawLim));
      // Unspent last period, never more than one period's budget.
      const carry = c.rollover ? Math.min(base, Math.max(0, roundMoney(base - (prevSpend[cid] || 0)))) : 0;
      const lim = roundMoney(base + carry);
      const spent = roundMoney(curSpend[cid] || 0);
      const cat = (categories || []).find((x) => x && x.id === cid) || { id: cid, name: cid, color: "#8A8A9A", neon: "#A0A0B0" };
      return { cid, cat, base, carry, lim, spent, pct: lim > 0 ? Math.min(100, Math.round((spent / lim) * 100)) : 0, over: spent >= lim };
    })
    .sort((a, b) => b.pct - a.pct);

  let total = null;
  if (c.total > 0) {
    // The overall cap counts ALL spending in the window, not just the part that
    // happens to sit under a per-category budget — otherwise "I'm allowed
    // ₹30,000 this month" answers a different question than it appears to.
    const spent = roundMoney(Object.values(curSpend).reduce((t, v) => t + v, 0));
    const prevTotal = c.rollover ? roundMoney(Object.values(prevSpend).reduce((t, v) => t + v, 0)) : 0;
    const carry = c.rollover ? Math.min(c.total, Math.max(0, roundMoney(c.total - prevTotal))) : 0;
    const lim = roundMoney(c.total + carry);
    total = { base: c.total, carry, lim, spent, pct: lim > 0 ? Math.min(100, Math.round((spent / lim) * 100)) : 0, over: spent >= lim, left: roundMoney(lim - spent) };
  }
  return { lines, total, period: c.period, rollover: c.rollover, from: key(cur.start), to: key(cur.end) };
};

// Restore "was this field auto-picked?" from a saved Add-form draft.
//
// The Add form only replaces a value it chose itself; the moment YOU pick
// something, that field is yours and no later suggestion touches it. The flag
// that says which is which has to survive the session draft, because AddPage is
// conditionally rendered — leaving the Add tab and coming back is a remount.
//
// It used to be inferred from "does the draft have a value?", which is always
// yes: the draft effect writes on every render, so a category lands in
// sessionStorage the instant the tab first paints, untouched. Autocategorize
// was therefore live exactly once per session — on the first visit — and dead
// afterwards, with no signal to the user that anything had changed.
//
// `flag` is the persisted auto value (null = the user owns the field);
// `undefined` means a draft written before the flag existed, which falls back
// to the old conservative reading.
export const draftAutoPick = (flag, draftValue, fallback) =>
  (flag !== undefined ? flag : (draftValue ? null : fallback));

// Window bounds for a range viewed `offset` periods back (0 = the live one).
// The end is clamped to tomorrow, which is what makes offset 0 month-TO-DATE
// while every past window is the full period.
export const catWindow = (range, offset, today) => {
  const y = today.getFullYear(), m = today.getMonth(), d = today.getDate();
  const tomorrow = new Date(y, m, d + 1);
  let start, end, prevStart;
  if (range === "week") { const ws = new Date(y, m, d - today.getDay() - 7 * offset); start = ws; end = new Date(ws.getFullYear(), ws.getMonth(), ws.getDate() + 7); prevStart = new Date(ws.getFullYear(), ws.getMonth(), ws.getDate() - 7); }
  else if (range === "month") { start = new Date(y, m - offset, 1); end = new Date(y, m - offset + 1, 1); prevStart = new Date(y, m - offset - 1, 1); }
  else if (range === "3m") { start = new Date(y, m - 2 - 3 * offset, 1); end = new Date(y, m + 1 - 3 * offset, 1); prevStart = new Date(y, m - 5 - 3 * offset, 1); }
  else { start = new Date(y - offset, 0, 1); end = new Date(y - offset + 1, 0, 1); prevStart = new Date(y - offset - 1, 0, 1); }
  if (end > tomorrow) end = tomorrow;
  return { start, end, prevStart, prevEnd: start };
};

const CAT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// What window am I looking at? Named, not "3 back" — a stepper whose label is a
// relative count makes you do the arithmetic the app already did.
export const catWindowLabel = (range, offset, win, today) => {
  if (offset === 0) return { week: "This week", month: "This month", "3m": "Last 3 months", year: "This year" }[range];
  const s = win.start, e = new Date(win.end.getFullYear(), win.end.getMonth(), win.end.getDate() - 1);
  const yr = n => (n === today.getFullYear() ? "" : ` ${n}`);
  if (range === "week") return offset === 1 ? "Last week" : `Week of ${s.getDate()} ${CAT_MONTHS[s.getMonth()]}${yr(s.getFullYear())}`;
  if (range === "month") return `${CAT_MONTHS[s.getMonth()]} ${s.getFullYear()}`;
  if (range === "3m") return `${CAT_MONTHS[s.getMonth()]}–${CAT_MONTHS[e.getMonth()]} ${e.getFullYear()}`;
  return String(s.getFullYear());
};

// The window a period is COMPARED against: the period before it, cut to the
// same point when the viewed period is still running.
//
// catWindow's own prevStart/prevEnd is the WHOLE previous period, so "this
// month" (month-to-date) was measured against all of last month. On the 5th
// that is five days of spending against thirty-one, and every category read as
// a 70–90% drop that was nothing but the calendar — a "-73% MoM" on Food meant
// "it is early in the month", not "you ate out less". Like-for-like is the only
// comparison that means anything mid-period: 1–15 Sep against 1–15 Aug.
//
// The cut is CALENDAR-shifted (same day-of-month one period back), not "same
// number of days", so the last day of September compares a whole September
// with a whole August rather than dropping 31 Aug. A day that doesn't exist in
// the shorter month (30 Mar → 30 Feb) clamps to the whole of that month.
// A past (complete) period cuts at its own start, i.e. the full previous one.
export const catCompareWindow = (range, offset, today) => {
  const win = catWindow(range, offset, today);
  const e = win.end;
  const back = { month: 1, "3m": 3, year: 12 }[range];
  let cut = range === "week"
    ? new Date(e.getFullYear(), e.getMonth(), e.getDate() - 7)
    : new Date(e.getFullYear(), e.getMonth() - (back || 12), e.getDate());
  if (cut > win.start) cut = win.start;
  return { ...win, prevEnd: cut, partial: cut < win.start };
};

// How the comparison window reads next to a figure. Month windows are NAMED
// ("vs 1–15 Aug", "vs Aug") because that is the stepper this is paired with;
// the rest stay short enough for the donut centre.
export const catCompareLabel = (range, offset, cmp) => {
  if (range === "month") {
    const mon = CAT_MONTHS[cmp.prevStart.getMonth()];
    if (!cmp.partial) return `vs ${mon}`;
    const last = new Date(cmp.prevEnd.getFullYear(), cmp.prevEnd.getMonth(), cmp.prevEnd.getDate() - 1).getDate();
    return last === 1 ? `vs 1 ${mon}` : `vs 1–${last} ${mon}`;
  }
  if (range === "year") return `vs ${cmp.prevStart.getFullYear()}${cmp.partial ? " to date" : ""}`;
  return offset === 0
    ? { week: "vs last week", "3m": "vs prior 3 mo" }[range]
    : { week: "vs prev week", "3m": "vs prior 3 mo" }[range];
};

// Change between two spend totals, shaped for a badge.
//
// A percentage off a tiny base is arithmetic, not information: ₹1 last month
// and ₹485 this month is "+48422%", a number nobody can read at a glance and
// that dwarfs every meaningful change on the same list. Past 10× it becomes a
// multiple ("485×"). Nothing last time is NEW rather than an infinite rise, and
// an unchanged total is FLAT — neither good news nor bad, so it must not be
// coloured as a saving.
export const spendChange = (cur, prev) => {
  const c = roundMoney(Number(cur) || 0), p = roundMoney(Number(prev) || 0);
  if (p <= 0) return c > 0 ? { kind: "new", text: "NEW" } : null;
  const pct = Math.round(((c - p) / p) * 100);
  if (pct >= 1000) { const times = Math.round(c / p); return { kind: "up", pct, text: `${times.toLocaleString("en-IN")}×` }; }
  if (pct === 0) return { kind: "flat", pct, text: "0%" };
  return { kind: pct > 0 ? "up" : "down", pct, text: `${pct > 0 ? "+" : "−"}${Math.abs(pct)}%` };
};

/**
 * Spend per category for one catWindow period, with its like-for-like
 * comparison (catCompareWindow). The single derivation behind both the
 * Category Share donut and the Spending by Category list, so the two cards can
 * never quote a different change for the same category in the same period.
 *
 * `expenses` is expense-shaped (settlements you paid out already mapped in by
 * the caller). A missing categoryId files under "uncat" rather than a key
 * called "undefined". Categories whose total rounds to zero are dropped — a
 * fully-excess settlement is a ₹0 row that says nothing.
 *
 * Returns { rows, total, prevTotal, count, change, cmp } with rows sorted by
 * total (desc), each { cid, total, count, items, fixed, prevTotal, change }.
 * `fixed` is true when every non-settlement row passes `isFixed` — a category
 * made only of IOU settlements has no fixed/flexible nature of its own.
 */
export const categorySpend = (expenses, range, offset, today, { isFixed } = {}) => {
  const cmp = catCompareWindow(range, offset, today);
  const k = (d) => localDateKey(d);
  const curFrom = k(cmp.start), curTo = k(cmp.end), prevFrom = k(cmp.prevStart), prevTo = k(cmp.prevEnd);
  const cur = new Map();
  const prev = {};
  let prevTotal = 0;
  (expenses || []).forEach((e) => {
    if (!e || typeof e.date !== "string" || !e.date) return;
    const d = e.date.slice(0, 10);
    const cid = e.categoryId || "uncat";
    const amt = Number(e.amount) || 0;
    if (d >= curFrom && d < curTo) {
      let b = cur.get(cid);
      if (!b) { b = { cid, total: 0, items: [] }; cur.set(cid, b); }
      b.total = roundMoney(b.total + amt);
      b.items.push(e);
    } else if (d >= prevFrom && d < prevTo) {
      prev[cid] = roundMoney((prev[cid] || 0) + amt);
      prevTotal = roundMoney(prevTotal + amt);
    }
  });
  const rows = [...cur.values()]
    .filter((b) => Math.abs(b.total) >= 0.005)
    .map((b) => {
      const real = b.items.filter((e) => !e.__settlement);
      const p = prev[b.cid] || 0;
      return {
        cid: b.cid,
        total: b.total,
        count: b.items.length,
        items: [...b.items].sort((a, c) => String(c.date).localeCompare(String(a.date))),
        fixed: typeof isFixed === "function" && real.length > 0 && real.every(isFixed),
        prevTotal: p,
        change: spendChange(b.total, p),
      };
    })
    .sort((a, b) => b.total - a.total || String(a.cid).localeCompare(String(b.cid)));
  const total = roundMoney(rows.reduce((s, r) => s + r.total, 0));
  const count = rows.reduce((s, r) => s + r.count, 0);
  return { rows, total, prevTotal, count, change: spendChange(total, prevTotal), cmp };
};

// Which expense keys count as "this event's group expenses"?
//
// An expense-derived IOU is linked to its expense by `groupId`, but the three
// creation paths spell that link two different ways: the event Add-expense form
// sets `groupId` to the EXPENSE'S OWN id, while the Bill-split sheet mints a
// fresh `uid()` and stamps it on both the expense and its IOUs. Scoping on
// expense ids alone therefore threw every bill-split IOU out of the event
// ledger — the wallet still offered "Settle up" (it only checked that a groupId
// existed) and `settleEventNet` then answered "No pending IOUs with X in this
// event" on a row that was plainly sitting right above the button.
//
// So the scope is BOTH keys of every live expense in the event. Every consumer
// — the BALANCES card, the settle sheets, the wallet's canNet gate and the
// handler itself — must derive its IOU set from this one function, or the
// button and the handler start disagreeing again.
export const eventExpenseKeyMap = (expenses) => {
  const m = new Map();
  (expenses || []).forEach((e) => {
    if (!e || e.deleted_at || e.eventId == null) return;
    let keys = m.get(e.eventId);
    if (!keys) { keys = new Set(); m.set(e.eventId, keys); }
    if (e.id != null) keys.add(e.id);
    if (e.groupId != null) keys.add(e.groupId);
  });
  return m;
};

// One event's keys. Same rule as the map — callers that need every event at
// once (the IOU wallet re-renders on every background pull) memoize the map
// instead, but neither may keep its own copy of the rule.
export const eventExpenseKeys = (expenses, eventId) => eventExpenseKeyMap(expenses).get(eventId) || new Set();

// The expense-derived IOUs of one event — optionally narrowed to one person.
// Manually-added event IOUs (no groupId, or a groupId no live expense claims)
// are deliberately excluded: they have their own per-row Settle button, and
// settleEventNet does not touch them.
export const eventExpenseIous = (splits, keys, eventId, name = null) => {
  const nameLc = name == null ? null : String(name).toLowerCase();
  return (splits || []).filter((s) =>
    s && !s.deleted_at && s.eventId === eventId && s.groupId != null && keys.has(s.groupId) &&
    (nameLc === null || String(s.name || "").toLowerCase() === nameLc));
};

// Debts a group expense creates between two OTHER participants — the ones NOMAD
// does not record. It tracks IOUs only between You and each participant
// (`makeExpIOUs`: when someone else pays, only YOUR share becomes a debt to
// them), so when A pays for B, "B owes A" is real but has no IOU row and no way
// to settle in the app.
//
// Returned as { debtor: { creditor: amount } }. The event BALANCES card states
// these out loud instead of folding them into a headline number that nothing on
// screen can act on: a person's tracked IOU net PLUS their untracked edges is
// exactly their fair share, so the row still reconciles.
export const untrackedGroupDebts = (expenses, allParts) => {
  const parts = (allParts || []).filter(Boolean);
  const out = {};
  (expenses || []).forEach((e) => {
    if (!e) return;
    const raw = e.paidBy;
    const payer = !raw || raw === "me"
      ? "You"
      : (parts.find((p) => p.toLowerCase() === String(raw).toLowerCase()) || "You");
    // You paid → every other share is a tracked "owes you". Nothing hidden.
    if (payer === "You") return;
    const sw = e.splitWith && typeof e.splitWith === "object" ? e.splitWith : null;
    // Mirrors expenseShareMap's equal-split fallback exactly (same order, same
    // residue distribution) so the two can never disagree by a paisa.
    const equal = sw ? null : distributeAmount(e.amount, parts.length);
    parts.forEach((q, i) => {
      if (q === "You" || q === payer) return;
      const share = sw ? Number(sw[q]) : equal[i];
      if (!Number.isFinite(share) || share <= 0.005) return;
      if (!out[q]) out[q] = {};
      out[q][payer] = roundMoney((out[q][payer] || 0) + share);
    });
  });
  return out;
};

// Will this settle write any INCOMING settlement record? UPI Lite is spend-only,
// so the answer decides both which wallets a settle sheet may OFFER and which a
// settle handler will ACCEPT.
//
// The net's own sign is NOT the rule. A FULL net settle records one settlement
// per IOU and leans on the opposite-direction rows to cancel, so a net you PAY
// can still carry "owes you" legs that credit the wallet — one such leg is
// enough to disqualify UPI Lite. A PARTIAL pay-down writes records for the
// paying direction alone, so there only the net's direction matters.
//
// Single source because the sheet and the handler derive this independently:
// while the sheet asked only "is the net incoming?", it listed UPI Lite for
// every mixed net you pay, and the handler then refused it every time — a
// dead end with no way out from inside the sheet.
export const settleWritesIncoming = ({ net = 0, hasOwedItems = false, partial = false } = {}) =>
  roundMoney(Number(net) || 0) > 0.005 || (!partial && !!hasOwedItems);

// Fat-finger guard for overpaid settles. A small tip-sized surplus (₹12 against
// ₹11.66) sails through; a surplus that's large in absolute terms (> ₹50) or
// relative to the amount due (> 20%) is more likely a typo (120 for 12), so the
// settle button demands a second, explicit tap before moving real money.
// Single source for every settle surface (per-IOU modal, net-settle sheet).
export const isSuspiciousExcess = (excess, due) => {
  const e = Number(excess) || 0;
  const d = Number(due) || 0;
  if (e <= 0.005) return false;
  return e > 50 || (d > 0 && e > roundMoney(d * 0.2));
};

// Resolve a recurring bill's category to a display object. Recurring bills use
// the recurring category lists (built-in defaults + the user's custom ones), NOT
// the expense categories — looking them up against expense categories showed a
// raw id like "ott"/"other_rec". Pass the lists in priority order. Single source
// of truth for every place that renders a recurring category.
// A recurring row is a BILL unless it says otherwise. Rows written before
// recurring income existed carry no `type` at all, so "missing" has to mean
// expense everywhere — never default it at the write site, or old rows and new
// rows disagree about what they are.
export const recKind = (r) => ((r && r.type) === "income" ? "income" : "expense");
export const isRecIncome = (r) => recKind(r) === "income";

export const resolveRecCategory = (categoryId, lists = [], categoryName) => {
  for (const list of lists) {
    const hit = (list || []).find(c => c && c.id === categoryId);
    if (hit) return hit;
  }
  return { id: categoryId, name: categoryName || categoryId, color: "#8A8A9A", neon: "#A0A0B0" };
};

// Smart Add-form defaults: the category/wallet you most plausibly log next,
// from recency-weighted frequency over the last 120 days with a same-weekday
// boost (expenses only store a day-precision `date`, so time-of-day is not
// available). Candidates are restricted to ids in validCategoryIds /
// validWalletIds when provided, so a deleted category can never be suggested.
// Returns { categoryId, walletId } with nulls when there's no usable history.
export const suggestAddDefaults = (expenses, { now = new Date(), validCategoryIds, validWalletIds } = {}) => {
  const nowNoon = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12);
  const todayDow = nowNoon.getDay();
  const catScore = {}, walScore = {};
  for (const e of expenses || []) {
    if (!e || e.deleted_at || !e.date) continue;
    const [y, m, d] = String(e.date).split("-").map(Number);
    if (!y || !m || !d) continue;
    const when = new Date(y, m - 1, d, 12);
    const age = Math.round((nowNoon - when) / 86400000);
    if (age < 0 || age > 120) continue;
    const w = Math.pow(0.97, age) * (when.getDay() === todayDow ? 1.25 : 1);
    if (e.categoryId && (!validCategoryIds || validCategoryIds.has(e.categoryId))) catScore[e.categoryId] = (catScore[e.categoryId] || 0) + w;
    if (e.walletId && (!validWalletIds || validWalletIds.has(e.walletId))) walScore[e.walletId] = (walScore[e.walletId] || 0) + w;
  }
  const top = scores => { let best = null, bestW = 0; for (const [id, sc] of Object.entries(scores)) if (sc > bestW) { best = id; bestW = sc; } return best; };
  return { categoryId: top(catScore), walletId: top(walScore) };
};

// Savings-goal progress: the single source for every place that renders a goal
// (dashboard card + settings editor). A goal is { target, saved, targetDate? }
// with amounts in INR; contributions are manual markers and never move wallet
// balances. Pace (monthsLeft/perMonth) only exists for a dated, unfinished,
// non-overdue goal; months are counted calendar-month to calendar-month with a
// floor of 1 so "due this month" still yields a finite per-month figure.
export const goalProgress = (goal, todayKey = localDateKey()) => {
  const target = roundMoney(Math.max(0, Number(goal?.target) || 0));
  const saved = roundMoney(Math.max(0, Number(goal?.saved) || 0));
  const remaining = roundMoney(Math.max(0, target - saved));
  const done = target > 0 && saved >= target;
  const pct = target > 0 ? (done ? 100 : Math.min(99, Math.floor((saved / target) * 100))) : 0;
  const targetDate = (typeof goal?.targetDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(goal.targetDate)) ? goal.targetDate : null;
  let monthsLeft = null, perMonth = null, overdue = false;
  if (targetDate && !done) {
    overdue = targetDate < todayKey;
    if (!overdue) {
      const [ty, tm] = targetDate.split("-").map(Number);
      const [cy, cm] = todayKey.split("-").map(Number);
      monthsLeft = Math.max(1, (ty - cy) * 12 + (tm - cm));
      perMonth = roundMoney(remaining / monthsLeft);
    }
  }
  return { target, saved, remaining, pct, done, monthsLeft, perMonth, overdue, targetDate };
};

// ── Terrain hero math (dashboard) ────────────────────────────────────────────
// monotonePathD: SVG cubic path through `pts` using monotone cubic interpolation
// (Fritsch–Carlson). This replaced a Catmull-Rom spline, and the difference is
// the whole reason the hero used to look "sharp": Catmull-Rom takes the tangent
// at each point from its NEIGHBOURS ((next − prev)/6), which at a one-day spike
// is non-zero and asymmetric — so every reversal drew a hard corner, and the
// curve overshot past the data on top of it. Monotone forces the tangent to ZERO
// wherever the slope changes sign, so a peak lands as a rounded crest and a dip
// as a rounded basin, and it provably never overshoots the input values.
//
// Pure geometry, no smoothing: every point is still hit exactly, so the trail
// keeps telling the truth about the balance. Only the curve BETWEEN points
// changes.
export const monotonePathD = (pts) => {
  const p = (Array.isArray(pts) ? pts : []).filter(
    (q) => q && Number.isFinite(q.x) && Number.isFinite(q.y)
  );
  const n = p.length;
  if (!n) return "";
  const at = (i) => `${p[i].x.toFixed(1)},${p[i].y.toFixed(1)}`;
  if (n === 1) return `M${at(0)}`;
  if (n === 2) return `M${at(0)} L${at(1)}`;

  // Secant slopes between consecutive points.
  const h = [], m = [];
  for (let i = 0; i < n - 1; i += 1) {
    h[i] = p[i + 1].x - p[i].x;
    m[i] = h[i] === 0 ? 0 : (p[i + 1].y - p[i].y) / h[i];
  }
  // Tangents: zero at every local extremum, weighted harmonic mean elsewhere
  // (the harmonic mean is what keeps the segment monotone, so no overshoot).
  const t = new Array(n);
  t[0] = m[0];
  t[n - 1] = m[n - 2];
  for (let i = 1; i < n - 1; i += 1) {
    if (m[i - 1] * m[i] <= 0) { t[i] = 0; continue; }
    const w1 = 2 * h[i] + h[i - 1], w2 = h[i] + 2 * h[i - 1];
    t[i] = (w1 + w2) / (w1 / m[i - 1] + w2 / m[i]);
  }

  let d = `M${at(0)}`;
  for (let i = 0; i < n - 1; i += 1) {
    const k = h[i] / 3;
    d += ` C${(p[i].x + k).toFixed(1)},${(p[i].y + t[i] * k).toFixed(1)}`
      + ` ${(p[i + 1].x - k).toFixed(1)},${(p[i + 1].y - t[i + 1] * k).toFixed(1)}`
      + ` ${at(i + 1)}`;
  }
  return d;
};

// smoothSeries: light shape-preserving easing for the hero ridgeline. Each pass
// is a [1,2,1]/4 kernel over the interior — a point moves a quarter of the way
// toward each neighbour — with the ENDPOINTS PINNED, so the trail still begins
// exactly at the 30-day-ago balance and ends exactly at today's. Two passes
// leave a lone one-day spike at ~37% of its raw height and spread it over five
// days, while a multi-day trend is essentially untouched.
//
// Why smooth at all: the hero is a decorative contour ridgeline with no y-axis,
// no gridlines and no tooltips — nothing is read off it except the SHAPE. Drawn
// raw, a ledger with a few big spend days becomes flat shelves joined by
// near-vertical cliffs, which is what "sharp, no smoothness" meant. Every figure
// the card actually STATES (today's balance, the 30-day delta, In/Out/Kept, the
// burn rate) is computed from the raw values and never from this.
export const smoothSeries = (values, passes = 1) => {
  let v = (Array.isArray(values) ? values : []).map((x) => {
    const num = Number(x);
    return Number.isFinite(num) ? num : 0;
  });
  for (let p = 0; p < Math.max(0, passes); p += 1) {
    if (v.length < 3) break;
    const out = v.slice();
    for (let i = 1; i < v.length - 1; i += 1) out[i] = (v[i - 1] + 2 * v[i] + v[i + 1]) / 4;
    v = out;
  }
  return v;
};

// balanceTrail: end-of-day TOTAL balance for the last `days` days, ending at
// `currentBalance` today. Walks BACKWARD from today subtracting each day's net
// so the series always reconciles exactly with the live balance. `events` are
// signed deltas to the total ({date: 'YYYY-MM-DD', amount}) — the caller builds
// them mirroring the wBal accumulation rules (unknown-wallet rows excluded,
// transfers between two known wallets cancel out). Events before the window
// need no handling (they're already inside the oldest balance); future-dated
// events are ignored (their day is never visited).
export const balanceTrail = (currentBalance, events, { days = 30, todayKey = localDateKey() } = {}) => {
  const net = {};
  for (const e of events || []) {
    if (!e || !e.date) continue;
    const key = String(e.date).slice(0, 10);
    net[key] = roundMoney((net[key] || 0) + (Number(e.amount) || 0));
  }
  const [y, m, d] = String(todayKey).split("-").map(Number);
  const out = [];
  let bal = roundMoney(Number(currentBalance) || 0);
  for (let i = 0; i <= days; i++) {
    const key = localDateKey(new Date(y, m - 1, d - i, 12));
    out.unshift({ date: key, bal });
    bal = roundMoney(bal - (net[key] || 0));
  }
  return out;
};

// runwayInfo: "days of ground ahead" from the current burn rate. `spendEvents`
// are positive outflows ({date, amount}); rate = mean over the last `win` days
// (today inclusive), usual = mean over the `baseline` days before that window.
// daysLeft/daysAtUsual floor to whole days; null means "no burn measured".
export const runwayInfo = (balance, spendEvents, { todayKey = localDateKey(), win = 7, baseline = 21 } = {}) => {
  const bal = Math.max(0, Number(balance) || 0);
  const [y, m, d] = String(todayKey).split("-").map(Number);
  const keyAt = (off) => localDateKey(new Date(y, m - 1, d + off, 12));
  const winStart = keyAt(-(win - 1));
  const baseStart = keyAt(-(win - 1) - baseline);
  let winSum = 0, baseSum = 0;
  for (const e of spendEvents || []) {
    if (!e || !e.date) continue;
    const a = Number(e.amount) || 0;
    if (a <= 0) continue;
    const key = String(e.date).slice(0, 10);
    if (key > todayKey) continue;
    if (key >= winStart) winSum += a;
    else if (key >= baseStart) baseSum += a;
  }
  const rate = roundMoney(winSum / win);
  const usual = roundMoney(baseSum / baseline);
  const daysLeft = rate > 0 ? Math.floor(bal / rate) : null;
  const daysAtUsual = usual > 0 ? Math.floor(bal / usual) : null;
  const dryBy = daysLeft !== null ? keyAt(daysLeft) : null;
  return { rate, usual, daysLeft, daysAtUsual, dryBy };
};

// The IOUs a group expense creates, as plain {name, amount, direction} rows.
// When YOU paid, every other included person owes you their share; when
// someone else paid, only YOUR share is recorded, as a debt to the payer
// (makeExpIOUs in App.jsx writes exactly this list).
export const expenseIouPlan = (splitWith, payer) => {
  if (!splitWith || typeof splitWith !== "object") return [];
  if (payer === "You") {
    return Object.entries(splitWith)
      .filter(([person, share]) => person !== "You" && Number(share) > 0)
      .map(([name, share]) => ({ name, amount: roundMoney(Number(share)), direction: "owed" }));
  }
  const mine = Number(splitWith.You) || 0;
  return mine > 0 && payer ? [{ name: payer, amount: roundMoney(mine), direction: "owe" }] : [];
};

// True when the live IOUs of an expense already say exactly what `plan` would
// write — same people, same amounts, same directions. Editing an event expense
// used to delete and re-create its IOUs on EVERY save, so fixing a typo in the
// note wiped the repayments recorded against them: the cash vanished from the
// wallet and the debt came back as unpaid.
export const sameIouPlan = (liveSplits, plan) => {
  const key = (r) => `${String(r.name || "").trim().toLowerCase()}|${r.direction}|${roundMoney(Number(r.amount) || 0).toFixed(2)}`;
  const a = (liveSplits || []).filter((s) => s && !s.deleted_at).map(key).sort();
  const b = (plan || []).map(key).sort();
  return a.length === b.length && a.every((k, i) => k === b[i]);
};

// Can this wallet pay `amount`? The Add form greys out a wallet that can't,
// using the same two numbers addE refuses on, so a wallet you can tap is a
// wallet the save will accept: its balance (as of the expense's date when the
// entry is backdated) and, for UPI Lite, what is left of its daily and monthly
// spend limits (`limitLeft`; null for any other wallet). Returns null when it
// can pay, or { reason: "balance" | "limit", left } when it can't. No amount
// yet (empty, 0, not a number) means nothing is greyed out.
export function walletShortfall(amount, { balance = 0, limitLeft = null } = {}) {
  const need = roundMoney(Number(amount) || 0);
  if (!(need > 0)) return null;
  const bal = roundMoney(Number(balance) || 0);
  if (bal < need) return { reason: "balance", left: bal };
  if (limitLeft != null && roundMoney(limitLeft) < need) return { reason: "limit", left: Math.max(0, roundMoney(limitLeft)) };
  return null;
}
