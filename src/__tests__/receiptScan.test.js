import { describe, it, expect } from "vitest";
import { parseReceiptText, findReceiptDate, splitBillRows, itemsTotal } from "../receiptScan";

const RESTAURANT = `
SRI KRISHNA SWEETS & RESTAURANT
12, Anna Salai, Chennai 600002
GSTIN: 33AAACS1234F1Z5
TAX INVOICE
Bill No: 4521   Date: 08/12/2026  Time: 13:42
Item              Qty   Rate    Amount
1. Masala Dosa     2    60.00   120.00
2. Filter Coffee   2    25.00    50.00
3. Ghee Pongal     1    70.00    70.00
Sub Total                        240.00
CGST 2.5%                          6.00
SGST 2.5%                          6.00
Grand Total                      252.00
Paid by UPI                      252.00
Thank you, visit again
`;

const GROCERY = `
FRESHMART SUPERMARKET
Invoice 88812
12-Dec-2026
Toned Milk 1L x 2           ₹ 116.00
Bananas (1 kg)                  60
Surf Excel 1kg              ₹ 245.00
Colgate Toothpaste          ₹ 99.00
Total Items: 4
Discount                     -20.00
Net Payable                ₹ 500.00
Cash                         500.00
Change                         0.00
`;

describe("parseReceiptText", () => {
  it("reads merchant, date, total and the items of a restaurant bill", () => {
    const r = parseReceiptText(RESTAURANT, { today: "2026-12-12" });
    expect(r.merchant).toBe("SRI KRISHNA SWEETS & RESTAURANT");
    expect(r.date).toBe("2026-12-08");
    expect(r.total).toBe(252);
    expect(r.items).toEqual([
      { name: "Masala Dosa", amount: 120 },
      { name: "Filter Coffee", amount: 50 },
      { name: "Ghee Pongal", amount: 70 },
    ]);
  });

  it("prefers the most specific total, and leaves taxes and payment lines out of the items", () => {
    const r = parseReceiptText(GROCERY, { today: "2026-12-12" });
    expect(r.merchant).toBe("FRESHMART SUPERMARKET");
    expect(r.date).toBe("2026-12-12");
    expect(r.total).toBe(500);
    expect(r.items.map(i => i.name)).toEqual(["Toned Milk 1L", "Bananas (1 kg)", "Surf Excel 1kg", "Colgate Toothpaste"]);
    expect(r.items.map(i => i.amount)).toEqual([116, 60, 245, 99]);
  });

  it("never reads a phone number or PIN code as money", () => {
    const r = parseReceiptText("Cafe Blue\nPh 9876543210\nChennai 600041\nLatte 180.00\nCookie 60.00\nTotal 240.00");
    expect(r.total).toBe(240);
    expect(r.items).toHaveLength(2);
  });

  it("falls back to the largest amount when no row is labelled total", () => {
    const r = parseReceiptText("Kumar Stores\nRice 5kg 320.00\nDal 140.00\n460.00");
    expect(r.total).toBe(460);
  });

  it("gives no items for a single-line receipt, and nothing at all for empty text", () => {
    expect(parseReceiptText("Uber trip\nTotal ₹ 212.40").items).toEqual([]);
    expect(parseReceiptText("")).toEqual({ merchant: null, date: null, total: null, items: [] });
  });

  it("drops items that add up to far more than the bill (a misread column)", () => {
    const r = parseReceiptText("Shop\nWidget 900.00\nGadget 800.00\nTotal 100.00");
    expect(r.items).toEqual([]);
  });
});

describe("findReceiptDate", () => {
  it("reads DD/MM first, written months, and ISO dates", () => {
    expect(findReceiptDate("Date 03/04/2026")).toBe("2026-04-03");
    expect(findReceiptDate("Dec 5, 2026")).toBe("2026-12-05");
    expect(findReceiptDate("5th Dec 2026")).toBe("2026-12-05");
    expect(findReceiptDate("2026-11-30 18:02")).toBe("2026-11-30");
    expect(findReceiptDate("on 07.11.26")).toBe("2026-11-07");
  });
  it("skips a date after today", () => {
    expect(findReceiptDate("Valid till 31/12/2027\nDate 01/12/2026", "2026-12-12")).toBe("2026-12-01");
  });
});

describe("splitBillRows", () => {
  it("adds the rest of the bill so the rows sum to the total", () => {
    const r = splitBillRows({ items: [{ name: "Dosa", amount: "120", categoryId: "food" }, { name: "Coffee", amount: "50", categoryId: "coffee" }], total: 252, restCategoryId: "food" });
    expect(r.ok).toBe(true);
    expect(r.rows).toEqual([
      { name: "Dosa", amount: 120, categoryId: "food" },
      { name: "Coffee", amount: 50, categoryId: "coffee" },
      { name: "Rest of the bill", amount: 82, categoryId: "food", rest: true },
    ]);
  });

  it("refuses items that add up to more than the total", () => {
    const r = splitBillRows({ items: [{ name: "A", amount: 80 }, { name: "B", amount: 40 }], total: 100 });
    expect(r).toEqual({ ok: false, rows: [], over: 20 });
  });

  it("converts a foreign bill to rupees that add up exactly", () => {
    const r = splitBillRows({ items: [{ name: "A", amount: 1, categoryId: "x" }, { name: "B", amount: 1, categoryId: "y" }, { name: "C", amount: 1, categoryId: "z" }], total: 3, inrTotal: 100 });
    expect(r.ok).toBe(true);
    expect(r.rows.map(x => x.amount)).toEqual([33.34, 33.33, 33.33]);
    expect(r.rows.reduce((t, x) => t + x.amount, 0)).toBeCloseTo(100, 6);
  });

  it("ignores empty rows and needs a total", () => {
    expect(splitBillRows({ items: [{ name: "A", amount: "" }], total: 0 }).ok).toBe(false);
    const r = splitBillRows({ items: [{ name: "", amount: "" }, { name: "A", amount: "10", categoryId: "c" }], total: 10 });
    expect(r.rows).toEqual([{ name: "A", amount: 10, categoryId: "c" }]);
  });

  it("itemsTotal sums only real amounts", () => {
    expect(itemsTotal([{ amount: "10.5" }, { amount: "" }, { amount: "abc" }, { amount: 4 }])).toBe(14.5);
  });
});

describe("cleanOcrText", () => {
  it("drops a misread ₹ glued to an amount", async () => {
    const { cleanOcrText } = await import("../receiptScan");
    expect(cleanOcrText("Total %252.00\nTea X 40\nCoffee Z60")).toBe("Total 252.00\nTea 40\nCoffee 60");
  });
  it("leaves words and real digits alone", async () => {
    const { cleanOcrText } = await import("../receiptScan");
    expect(cleanOcrText("TAX 12.00\nBox 2\nFIX 3 pcs  45")).toBe("TAX 12.00\nBox 2\nFIX 3 pcs 45");
  });
});
