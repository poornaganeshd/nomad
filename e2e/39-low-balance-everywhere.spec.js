import { test, expect } from "@playwright/test";
import { gotoLocal, readBackup } from "./helpers.js";

// The low-balance gate on the Log screen now holds everywhere money leaves a
// wallet. This pins the screen it was reported on: paying an IOU ("Paying
// Arun", ₹85) used to offer UPI Lite holding ₹0.06 and even start on it.

const today = () => new Date().toISOString().slice(0, 10);
const arun = (amount = 85) => ({ id: "e2e-arun", name: "Arun", amount, direction: "owe", settled: false, note: "Paid for you", date: today() });
const BAL = { upi_lite: 0.06, bank: 4753.98, cash: 1181 };

async function openRecord(page) {
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByRole("button", { name: "IOU · Splits", exact: true }).click();
  await page.getByRole("button", { name: /Open Arun/ }).first().click();
  await page.getByRole("button", { name: "Record", exact: true }).click();
  await expect(page.getByText("Paying Arun")).toBeVisible();
}

test("paying an IOU greys out a wallet that can't cover it and starts on one that can", async ({ page }) => {
  await gotoLocal(page, { splits: [arun()], walletStartBal: BAL });
  await openRecord(page);

  const lite = page.getByRole("button", { name: /UPI Lite/ });
  await expect(lite).toBeDisabled();
  await expect(lite).toContainText("left");
  await expect(lite).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByRole("button", { name: "Bank", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("wallet-short")).toHaveCount(0);

  await page.getByRole("button", { name: /^Paid/ }).click();
  await expect.poll(async () => (await readBackup(page)).settlements?.length ?? 0).toBe(1);
  expect((await readBackup(page)).settlements[0].walletId).toBe("bank");
});

test("when no wallet covers an IOU payment, the sheet says so and Paid waits", async ({ page }) => {
  await gotoLocal(page, { splits: [arun(9000)], walletStartBal: BAL });
  await openRecord(page);

  await expect(page.getByTestId("wallet-short")).toContainText("No wallet covers this amount");
  const paid = page.getByRole("button", { name: /^Paid/ });
  await expect(paid).toBeDisabled();

  // Paying part of it from a wallet that has it clears the gate.
  await page.locator('input[type="number"]').last().fill("1000");
  await page.getByRole("button", { name: "Bank", exact: true }).click();
  await expect(page.getByTestId("wallet-short")).toHaveCount(0);
  await expect(paid).toBeEnabled();
});
