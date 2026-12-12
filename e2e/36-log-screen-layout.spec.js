import { test, expect } from "@playwright/test";
import { funded, dismissBanner } from "./helpers.js";

// The Log screen at phone size (390 × 844, the config's viewport): the wallet
// tiles fit, the date is one control, Fixed cost is a switch row, and receipts
// can be attached with or without Cloudinary. Each test also saves a
// screenshot under e2e-screens/ (uploaded by CI) so the layout can be seen.

const SHOTS = "e2e-screens";
// The config's "Desktop Chrome" device overrides its 390 × 844 viewport, so set
// the phone size here: this spec is about what fits on a phone.
test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true });
const today = () => new Date().toISOString().slice(0, 10);
const known = [{ id: "sp-arun", name: "Arun", amount: 50, direction: "owed", settled: true, date: today(), createdAt: new Date().toISOString() }];
// 1×1 PNG, enough for a thumbnail.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

// Same as gotoLocal, but lets the web fonts load so the screenshot shows the
// real typefaces.
async function open(page, state = {}) {
  await page.goto("/");
  await page.evaluate((s) => { localStorage.clear(); localStorage.setItem("nomad-v5", JSON.stringify(s)); }, { expenses: [], incomes: [], transfers: [], settlements: [], splits: known, events: [], recurring: [], ...funded(5000), ...state, _modified: Date.now() });
  await page.reload();
  await expect(page.getByRole("button", { name: "Add", exact: true })).toBeVisible({ timeout: 15000 });
  await dismissBanner(page);
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByLabel("Amount", { exact: true })).toBeVisible();
}

test("the Log screen fits a phone: wallet tiles, one date control, save in reach", async ({ page }) => {
  await open(page);
  await page.getByLabel("Amount", { exact: true }).fill("240");
  await page.getByPlaceholder("Add a note…").fill("swiggy dinner");

  // Pay from: every tile, Untracked included, sits inside the screen.
  const tiles = page.getByRole("radiogroup", { name: "Pay from" }).locator("button");
  const n = await tiles.count();
  expect(n).toBeGreaterThanOrEqual(3);
  for (let i = 0; i < n; i++) {
    const b = await tiles.nth(i).boundingBox();
    expect(b.x).toBeGreaterThanOrEqual(0);
    expect(b.x + b.width).toBeLessThanOrEqual(390);
  }

  // Date: one control showing today's date, no Today / Yesterday buttons.
  await expect(page.getByRole("button", { name: "Yesterday", exact: true })).toHaveCount(0);
  await expect(page.getByLabel("Date", { exact: true })).toHaveValue(today());

  // Fixed cost is a switch row.
  const fixed = page.getByRole("button", { name: /^Fixed cost/ });
  await expect(fixed).toHaveAttribute("aria-pressed", "false");

  // The save button is on screen without scrolling.
  const save = await page.getByRole("button", { name: /^Add Expense/ }).boundingBox();
  expect(save.y + save.height).toBeLessThanOrEqual(844);

  await page.screenshot({ path: `${SHOTS}/log-expense.png` });

  await fixed.click();
  await expect(fixed).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: /^Untracked/ }).click();
  await expect(page.getByText("Counts as spending, but no wallet balance changes.")).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/log-expense-untracked.png` });
});

test("receipts attach without Cloudinary, from camera, photos or a file", async ({ page }) => {
  await open(page);
  await expect(page.getByLabel("Take a photo of the receipt")).toBeVisible();
  await expect(page.getByLabel("Attach a PDF or file")).toBeVisible();
  await page.getByLabel("Choose receipt photos").locator("input").setInputFiles([
    { name: "a.png", mimeType: "image/png", buffer: PNG },
    { name: "b.png", mimeType: "image/png", buffer: PNG },
  ]);
  await expect(page.getByRole("img", { name: "Receipt 2" })).toBeVisible();
  await expect(page.getByText("2 of 5 attached · saved on this device", { exact: false })).toBeVisible();
  await page.getByLabel("Amount", { exact: true }).fill("120");
  await page.getByPlaceholder("Add a note…").fill("chemist");
  // Scrolled to the end, the save button sits below the receipts, not over them.
  await page.mouse.wheel(0, 3000);
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${SHOTS}/log-receipts.png` });

  await page.getByRole("button", { name: "Remove receipt 1" }).click();
  await expect(page.getByRole("img", { name: "Receipt 2" })).toHaveCount(0);
  await expect(page.getByRole("img", { name: "Receipt 1" })).toBeVisible();
});

test("dark mode and the With sheet, for the record", async ({ page }) => {
  await open(page, { darkMode: true });
  await page.getByLabel("Amount", { exact: true }).fill("600");
  await page.getByPlaceholder("Add a note…").fill("movie tickets");
  await page.screenshot({ path: `${SHOTS}/log-expense-dark.png` });
  await page.getByRole("button", { name: /^With/ }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/log-with-sheet-dark.png` });
});
