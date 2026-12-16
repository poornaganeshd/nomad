// THE LOW-BALANCE GATE, shared by every wallet picker where money LEAVES a
// wallet: the Log screen, an IOU payment (Record / Paying X), a net settle,
// an event's Settle up, an event expense and its bill split, a transfer's
// "From", a due bill's "Paid from", and the History edit sheet.
//
// The decision itself is `walletShortfall` (financeUtils): the balance, and for
// UPI Lite what is left of its spend limits — the same two numbers every
// handler refuses on. This module is the rest of what the pickers have to
// agree on, so a wallet that is greyed out on one screen is greyed out, with
// the same words, on all of them:
//
//  - which wallet a sheet should START on (never a wallet that can't pay, as
//    long as one can),
//  - the short tag under a greyed tile's name and its tooltip,
//  - how much of UPI Lite's spend limits an entry being EDITED already uses,
//    so re-saving a row can never trip its own limit.
//
// Rules every picker follows (the same edge cases as the Log screen):
//  - no amount yet (empty, 0, not a number) greys nothing;
//  - money coming IN (a receive, an income, "they paid") is never gated;
//  - a write-off moves nothing, so it is never gated;
//  - a short wallet you already picked stays visible and selected, with an
//    alert that says why and the confirm button disabled — it never jumps to
//    another wallet behind your back once you have touched the picker.
//
// No side effects.

import { roundMoney } from "./financeUtils.js";

// The wallet a money-out sheet should start on: the one it would have picked
// anyway when that wallet can pay, otherwise the first that can, otherwise
// (nothing can pay) the preferred one so the alert can explain why.
export function pickCoveringWallet(preferId, wallets, shortOf) {
  const ids = (wallets || []).map((w) => w && w.id).filter((id) => id != null);
  if (!ids.length) return preferId ?? null;
  const can = (id) => !(typeof shortOf === "function" && shortOf(id));
  if (preferId != null && ids.includes(preferId) && can(preferId)) return preferId;
  const first = ids.find(can);
  if (first != null) return first;
  return ids.includes(preferId) ? preferId : ids[0];
}

// The few words under a greyed tile's name.
export function shortfallTag(sh, fmt) {
  if (!sh) return "";
  return sh.reason === "limit" ? "over limit" : `${fmt(sh.left)} left`;
}

// The tooltip on a greyed tile.
export function shortfallTitle(name, sh, fmt) {
  if (!sh) return undefined;
  return sh.reason === "limit" ? `${name} has ${fmt(sh.left)} left of its UPI Lite limit` : `${name} has ${fmt(sh.left)}`;
}

// How a greyed tile looks on top of its own style: dimmed, not pressable. A
// short wallet that is still SELECTED stays a little stronger so you can see
// which one the alert is about.
export function shortTileDim(sh, on) {
  return sh ? { opacity: on ? 0.75 : 0.42, cursor: "not-allowed" } : {};
}

// What an existing expense already counts against a wallet's UPI Lite spend
// limits on `date`: its whole amount on that day / in that month when it was
// paid from that wallet. Editing subtracts this before re-checking, the same
// way editTx does, so an unchanged row always passes its own check.
export function upiLiteOwnUse(row, walletId, date) {
  if (!row || row.walletId !== walletId) return { day: 0, month: 0 };
  if (row.type === "income" || row.type === "transfer" || row.type === "settlement") return { day: 0, month: 0 };
  const amt = roundMoney(Number(row.amount) || 0);
  const d = String(date || "");
  const rd = String(row.date || "");
  return { day: rd && rd === d ? amt : 0, month: rd && rd.slice(0, 7) === d.slice(0, 7) ? amt : 0 };
}
