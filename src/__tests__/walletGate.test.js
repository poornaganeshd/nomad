import { describe, it, expect } from "vitest";
import { pickCoveringWallet, shortfallTag, shortfallTitle, shortTileDim, upiLiteOwnUse } from "../walletGate.js";
import { walletShortfall } from "../financeUtils.js";

const fmt = (n) => `₹${n}`;
const W = [{ id: "upi_lite" }, { id: "bank" }, { id: "cash" }];
// The screenshot's numbers: UPI Lite ₹0.06, Bank ₹4,753.98, Cash ₹1,181, paying ₹85.
const bal = { upi_lite: 0.06, bank: 4753.98, cash: 1181 };
const shortFor = (amount) => (id) => walletShortfall(amount, { balance: bal[id] });

describe("pickCoveringWallet", () => {
  it("never starts on a wallet that can't pay when another can", () => {
    expect(pickCoveringWallet("upi_lite", W, shortFor(85))).toBe("bank");
  });
  it("keeps the preferred wallet when it can pay", () => {
    expect(pickCoveringWallet("cash", W, shortFor(85))).toBe("cash");
  });
  it("falls back to the preferred one when nothing can pay, so the alert can explain", () => {
    expect(pickCoveringWallet("cash", W, shortFor(99999))).toBe("cash");
    expect(pickCoveringWallet("gone", W, shortFor(99999))).toBe("upi_lite");
  });
  it("with no amount gates nothing and keeps the preference", () => {
    expect(pickCoveringWallet("upi_lite", W, shortFor(0))).toBe("upi_lite");
  });
  it("handles an empty wallet list and a missing shortOf", () => {
    expect(pickCoveringWallet("bank", [], shortFor(85))).toBe("bank");
    expect(pickCoveringWallet("bank", W)).toBe("bank");
  });
});

describe("tile wording and look", () => {
  it("tags a short balance with what is left, and a limit as over limit", () => {
    expect(shortfallTag({ reason: "balance", left: 0.06 }, fmt)).toBe("₹0.06 left");
    expect(shortfallTag({ reason: "limit", left: 20 }, fmt)).toBe("over limit");
    expect(shortfallTag(null, fmt)).toBe("");
  });
  it("titles the tile with the wallet's name", () => {
    expect(shortfallTitle("UPI Lite", { reason: "balance", left: 0.06 }, fmt)).toBe("UPI Lite has ₹0.06");
    expect(shortfallTitle("UPI Lite", { reason: "limit", left: 20 }, fmt)).toMatch(/limit/);
    expect(shortfallTitle("UPI Lite", null, fmt)).toBeUndefined();
  });
  it("dims a short tile, less when it is the selected one", () => {
    expect(shortTileDim({ reason: "balance", left: 0 }, false)).toEqual({ opacity: 0.42, cursor: "not-allowed" });
    expect(shortTileDim({ reason: "balance", left: 0 }, true).opacity).toBe(0.75);
    expect(shortTileDim(null, true)).toEqual({});
  });
});

describe("upiLiteOwnUse", () => {
  const row = { type: "expense", walletId: "upi_lite", amount: 120, date: "2026-12-10" };
  it("counts the row's amount on its own day and month", () => {
    expect(upiLiteOwnUse(row, "upi_lite", "2026-12-10")).toEqual({ day: 120, month: 120 });
  });
  it("counts only the month when the edit moves the date within the month", () => {
    expect(upiLiteOwnUse(row, "upi_lite", "2026-12-14")).toEqual({ day: 0, month: 120 });
  });
  it("counts nothing for another wallet, another month, income, transfer or no row", () => {
    expect(upiLiteOwnUse(row, "bank", "2026-12-10")).toEqual({ day: 0, month: 0 });
    expect(upiLiteOwnUse(row, "upi_lite", "2026-11-10")).toEqual({ day: 0, month: 0 });
    expect(upiLiteOwnUse({ ...row, type: "income" }, "upi_lite", "2026-12-10")).toEqual({ day: 0, month: 0 });
    expect(upiLiteOwnUse({ ...row, type: "transfer" }, "upi_lite", "2026-12-10")).toEqual({ day: 0, month: 0 });
    expect(upiLiteOwnUse(null, "upi_lite", "2026-12-10")).toEqual({ day: 0, month: 0 });
  });
});
