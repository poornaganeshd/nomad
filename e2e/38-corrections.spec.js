import { test, expect } from "@playwright/test";
import { gotoLocal, readBackup, makeExpense, dismissBanner, funded } from "./helpers.js";

// Corrections round: archiving a wallet keeps its history, a wallet that can't
// cover the amount is greyed out on the Log screen, and phone push is gone.

const payFrom = (page) => page.getByRole("radiogroup", { name: "Pay from" }).locator("button");

async function openWallets(page) {
  await dismissBanner(page);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByText("Wallets", { exact: true }).click();
}

test("archiving an empty wallet hides it from Log and keeps its history; Restore brings it back", async ({ page }) => {
  await gotoLocal(page, {
    walletStartBal: { bank: 10000, cash: 100, upi_lite: 0 },
    expenses: [makeExpense({ walletId: "cash", amount: 100, balBefore: 100, note: "chai" })],
  });
  await page.getByRole("button", { name: "Add", exact: true }).click();
  const before = await payFrom(page).count();

  await openWallets(page);
  await page.getByRole("button", { name: "Archive Cash", exact: true }).click();
  await expect(page.getByText("Cash archived. Its history stays.")).toBeVisible();
  const row = page.getByTestId("archived-wallet");
  await expect(row).toContainText("Cash");
  await expect(row).toContainText("1 transaction");
  await expect.poll(async () => page.evaluate(() => JSON.parse(localStorage.getItem("nomad-wallets-v1")).find((w) => w.id === "cash")?.archived)).toBe(true);

  // Gone from the Pay from tiles, but the expense is still there.
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(payFrom(page)).toHaveCount(before - 1);
  expect((await readBackup(page)).expenses.some((e) => e.walletId === "cash" && e.note === "chai")).toBe(true);

  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(page.getByText("Dark Mode", { exact: true })).toBeVisible();
  // The Wallets manager remembers it was open; open it again only if it isn't.
  if (!(await page.getByTestId("archived-wallet").count())) await page.getByText("Wallets", { exact: true }).click();
  await page.getByRole("button", { name: "Restore Cash", exact: true }).click();
  await expect(page.getByText("Cash is back in use")).toBeVisible();
  await expect(page.getByTestId("archived-wallet")).toHaveCount(0);
});

test("a wallet with money in it can't be archived until it's emptied", async ({ page }) => {
  // One logged expense, so the empty-state card (with its own Settings button) is gone.
  await gotoLocal(page, { walletStartBal: { bank: 500, cash: 0, upi_lite: 0 }, expenses: [makeExpense({ amount: 100, balBefore: 500 })] });
  await openWallets(page);
  await page.getByRole("button", { name: "Archive Bank", exact: true }).click();
  await expect(page.getByText(/Move the .* in Bank to another wallet first/)).toBeVisible();
  await expect(page.getByTestId("archived-wallet")).toHaveCount(0);
});

test("a wallet that can't cover the amount is greyed out and Save waits", async ({ page }) => {
  await gotoLocal(page, { walletStartBal: { bank: 300, cash: 0, upi_lite: 0 } });
  await page.getByRole("button", { name: "Add", exact: true }).click();
  const amount = page.locator("input[placeholder='0']").first();
  const save = page.getByRole("button", { name: /^Add Expense/ });

  await amount.fill("500");
  await expect(page.getByTestId("wallet-short")).toContainText("No wallet covers this amount");
  await expect(save).toBeDisabled();

  // Lower the amount and pick the wallet that has it.
  await amount.fill("200");
  await payFrom(page).filter({ hasText: "Bank" }).click();
  await expect(page.getByTestId("wallet-short")).toHaveCount(0);
  await expect(save).toBeEnabled();
  await save.click();
  await expect.poll(async () => (await readBackup(page)).expenses?.length ?? 0).toBe(1);
  expect((await readBackup(page)).expenses[0]).toMatchObject({ amount: 200, walletId: "bank" });
});

test("Settings has no phone push card; alerts stay in the app", async ({ page }) => {
  await gotoLocal(page, { ...funded(), expenses: [makeExpense()] });
  await dismissBanner(page);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(page.getByText("Dark Mode", { exact: true })).toBeVisible();
  await expect(page.getByText("Push Notifications")).toHaveCount(0);
});
