import { test, expect } from "@playwright/test";
import { gotoLocal, readBackup } from "./helpers.js";

// Loose cash you spent without tracking which wallet it came from. It is real
// spending, so it is saved and counted, but it moves no wallet balance, so an
// empty wallet can't refuse it.
test("an Untracked expense saves with no wallet and touches no balance", async ({ page }) => {
  await gotoLocal(page); // every wallet at zero
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.locator("input[placeholder='0']").first().fill("250");

  const toggle = page.getByRole("button", { name: /^Untracked/ });
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  // The wallet picker gives way to a line saying no balance will move.
  await expect(page.getByText("Counts as spending, but no wallet balance changes.")).toBeVisible();

  await page.getByRole("button", { name: "Add Expense" }).click();
  await expect.poll(async () => (await readBackup(page)).expenses?.length ?? 0).toBe(1);
  const [e] = (await readBackup(page)).expenses;
  expect(e.walletId).toBe("__untracked__");
  expect(e.amount).toBe(250);
  expect(e.balBefore).toBeUndefined();
  // The switch resets after a save, like Fixed cost.
  await expect(page.getByRole("button", { name: /^Untracked/ })).toHaveAttribute("aria-pressed", "false");

  await page.getByRole("button", { name: "History" }).click();
  await expect(page.getByText("UNTRACKED", { exact: true })).toBeVisible();
});
