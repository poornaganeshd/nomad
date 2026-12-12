import { test, expect } from "@playwright/test";
import { readBackup, funded, dismissBanner } from "./helpers.js";

// Split bill by category, and the receipt reader — both on the device, no AI.
//   Split bill  — one bill, an item per category; whatever the items don't
//                 cover saves as "Rest of the bill" in the form's category.
//                 All rows share one groupId (History shows one card).
//   Read receipt — a PDF / e-receipt's text is read on the phone and fills the
//                 amount, note, date and the items.

const SHOTS = "e2e-screens";
test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true });

// A one-page text PDF with one line of text per entry — enough for pdfjs.
function textPdf(lines) {
  const esc = (t) => t.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
  const stream = ["BT", "/F1 11 Tf", "14 TL", "40 800 Td", ...lines.map((l) => `(${esc(l)}) '`), "ET"].join("\n");
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>",
  ];
  let out = "%PDF-1.4\n";
  const offsets = [];
  objs.forEach((o, i) => { offsets.push(Buffer.byteLength(out)); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = Buffer.byteLength(out);
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

const isoDaysAgo = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return d; };
const pad = (n) => String(n).padStart(2, "0");

async function open(page) {
  await page.goto("/");
  await page.evaluate((s) => { localStorage.clear(); localStorage.setItem("nomad-v5", JSON.stringify(s)); }, { expenses: [], incomes: [], transfers: [], settlements: [], splits: [], events: [], recurring: [], ...funded(5000), _modified: Date.now() });
  await page.reload();
  await expect(page.getByRole("button", { name: "Add", exact: true })).toBeVisible({ timeout: 15000 });
  await dismissBanner(page);
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByLabel("Amount", { exact: true })).toBeVisible();
}

test("split one bill across categories: an expense per item plus the rest, linked as one bill", async ({ page }) => {
  await open(page);
  await page.getByLabel("Amount", { exact: true }).fill("500");
  await page.getByPlaceholder("Add a note…").fill("dmart");

  await page.getByRole("button", { name: /^Split bill/ }).click();
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByText("Split bill by category")).toBeVisible();
  await sheet.getByLabel("Item 1 name", { exact: true }).fill("vegetables");
  await sheet.getByLabel("Item 1 amount", { exact: true }).fill("200");
  await sheet.getByLabel("Item 2 name", { exact: true }).fill("shampoo");
  await sheet.getByLabel("Item 2 amount", { exact: true }).fill("150");
  // Item 2's category, picked by hand.
  await sheet.getByRole("button", { name: /^Item 2 category/ }).click();
  await sheet.getByRole("button", { name: "Personal Care", exact: true }).click();
  await expect(sheet.getByText(/The other ₹150 .* saves as/)).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/log-split-bill.png` });
  await sheet.getByRole("button", { name: "Done", exact: true }).click();

  await expect(page.getByText("2 items · 2 categories")).toBeVisible();
  await page.getByRole("button", { name: /^Add Expense/ }).click();
  await expect(page.getByText(/Bill saved as 3 items/)).toBeVisible();

  await expect.poll(async () => (await readBackup(page)).expenses?.length || 0).toBe(3);
  const { expenses } = await readBackup(page);
  const byNote = Object.fromEntries(expenses.map((e) => [e.note, e]));
  expect(byNote["dmart · vegetables"].amount).toBe(200);
  expect(byNote["dmart · shampoo"]).toMatchObject({ amount: 150, categoryId: "personal" });
  expect(byNote["dmart · Rest of the bill"].amount).toBe(150);
  expect(new Set(expenses.map((e) => e.groupId)).size).toBe(1);
  expect(expenses[0].groupId).toBeTruthy();
});

test("items that add up to more than the bill are refused, and nothing is saved", async ({ page }) => {
  await open(page);
  await page.getByLabel("Amount", { exact: true }).fill("100");
  await page.getByRole("button", { name: /^Split bill/ }).click();
  const sheet = page.getByRole("dialog");
  await sheet.getByLabel("Item 1 name", { exact: true }).fill("a");
  await sheet.getByLabel("Item 1 amount", { exact: true }).fill("80");
  await sheet.getByLabel("Item 2 name", { exact: true }).fill("b");
  await sheet.getByLabel("Item 2 amount", { exact: true }).fill("40");
  await expect(sheet.getByText("The items come to ₹20 more than the bill.", { exact: false })).toBeVisible();
  await sheet.getByRole("button", { name: "Done", exact: true }).click();
  await page.getByRole("button", { name: /^Add Expense/ }).click();
  await expect(page.getByText("The items add up to ₹20 more than the amount", { exact: false })).toBeVisible();
  const { expenses = [] } = await readBackup(page);
  expect(expenses).toHaveLength(0);
});

test("Read receipt fills the amount, note, date and items from a PDF, on the device", async ({ page }) => {
  await open(page);
  const d = isoDaysAgo(2);
  const pdf = textPdf([
    "SRI KRISHNA RESTAURANT",
    "Anna Salai Chennai",
    `Bill No 4521 Date ${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`,
    "Masala Dosa      2   60.00   120.00",
    "Filter Coffee    2   25.00    50.00",
    "Ghee Pongal      1   70.00    70.00",
    "Sub Total                    240.00",
    "CGST 2.5%                      6.00",
    "SGST 2.5%                      6.00",
    "Grand Total                  252.00",
  ]);
  await page.getByLabel("Attach a PDF or file").locator("input").setInputFiles([{ name: "bill.pdf", mimeType: "application/pdf", buffer: pdf }]);
  await page.getByRole("button", { name: "Read receipt", exact: true }).click();

  const sheet = page.getByRole("dialog");
  await expect(sheet.getByText("Split bill by category")).toBeVisible({ timeout: 15000 });
  await expect(sheet.getByLabel("Item 1 name", { exact: true })).toHaveValue("Masala Dosa");
  await expect(sheet.getByLabel("Item 3 amount", { exact: true })).toHaveValue("70");
  await page.screenshot({ path: `${SHOTS}/log-receipt-read.png` });
  await sheet.getByRole("button", { name: "Done", exact: true }).click();

  await expect(page.getByLabel("Amount", { exact: true })).toHaveValue("252");
  await expect(page.getByPlaceholder("Add a note…")).toHaveValue("SRI KRISHNA RESTAURANT");
  await expect(page.getByLabel("Date", { exact: true })).toHaveValue(d.toLocaleDateString("en-CA"));
  await expect(page.getByText("3 items ·", { exact: false })).toBeVisible();
});

// A receipt PHOTO, drawn on a canvas in the page: dark text on white, slightly
// off-white paper, at roughly phone-photo size. Read by tesseract on the
// device; the worker, core and language data come from the app's own /ocr/.
async function receiptPhoto(page, lines) {
  const b64 = await page.evaluate((ls) => {
    const c = document.createElement("canvas");
    c.width = 900; c.height = 140 + ls.length * 58;
    const g = c.getContext("2d");
    g.fillStyle = "#f7f5f0"; g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = "#1b1b1b"; g.font = "34px 'Courier New', monospace"; g.textBaseline = "top";
    ls.forEach((l, i) => g.fillText(l, 50, 70 + i * 58));
    return c.toDataURL("image/png").split(",")[1];
  }, lines);
  return Buffer.from(b64, "base64");
}

test("Read receipt reads a PHOTO on the device and fills the amount and items", async ({ page }) => {
  test.setTimeout(120000);
  await open(page);
  const ocrHosts = new Set();
  page.on("request", (r) => { if (/ocr|tesseract|traineddata/.test(r.url())) ocrHosts.add(new URL(r.url()).host); });
  const png = await receiptPhoto(page, [
    "ANAND BAKERY",
    "Bread        1    45.00",
    "Butter       1    60.00",
    "Eggs         1    84.00",
    "TOTAL            189.00",
  ]);
  await page.getByLabel("Choose receipt photos").locator("input").setInputFiles([{ name: "receipt.png", mimeType: "image/png", buffer: png }]);
  await page.getByRole("button", { name: "Read receipt", exact: true }).click();
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByText("Split bill by category")).toBeVisible({ timeout: 90000 });
  await expect(sheet.getByLabel("Item 3 amount", { exact: true })).toHaveValue("84");
  await page.screenshot({ path: `${SHOTS}/log-receipt-photo.png` });
  await sheet.getByRole("button", { name: "Done", exact: true }).click();
  await expect(page.getByLabel("Amount", { exact: true })).toHaveValue("189");
  // Everything the reader needed came from this app, not a CDN.
  expect([...ocrHosts].every((h) => h === new URL(page.url()).host)).toBe(true);
});

test("a photo with no readable text says so and changes nothing", async ({ page }) => {
  test.setTimeout(120000);
  await open(page);
  const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
  await page.getByLabel("Choose receipt photos").locator("input").setInputFiles([{ name: "r.png", mimeType: "image/png", buffer: PNG }]);
  await page.getByRole("button", { name: "Read receipt", exact: true }).click();
  await expect(page.getByText("Couldn't read any text in that photo", { exact: false })).toBeVisible({ timeout: 90000 });
  await expect(page.getByLabel("Amount", { exact: true })).toHaveValue("");
});
