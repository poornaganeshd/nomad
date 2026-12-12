import { test, expect } from "@playwright/test";
import { gotoLocal, readBackup, funded, dismissBanner, deleteFromHistory } from "./helpers.js";

// Tag a person on an expense and the IOU is created with it — no detour through
// IOU · Splits → New IOU. Three ways it can go, picked in the "With" sheet:
//   Split            — you paid, shared equally, they owe their part
//   I paid for them  — you paid or sent money, they owe all of it
//   They paid        — they paid for you, you owe them, nothing leaves a wallet

const today = () => new Date().toISOString().slice(0, 10);
const known = [{ id: "sp-arun", name: "Arun", amount: 50, direction: "owed", settled: true, date: today(), createdAt: new Date().toISOString() }];

async function logWith(page, { amount, note, mode, person }) {
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByLabel("Amount", { exact: true }).fill(amount);
  if (note) await page.getByPlaceholder("Add a note…").fill(note);
  await page.getByRole("button", { name: /^With/ }).click();
  const sheet = page.getByRole("dialog");
  await sheet.getByRole("radio", { name: mode }).click();
  const search = sheet.getByLabel("Search or add a friend", { exact: true });
  await search.fill(person);
  await search.press("Enter");
  await expect(sheet.getByRole("button", { name: `Remove ${person} from the split` })).toBeVisible();
  return sheet;
}

test("sending someone money: the expense and their IOU are saved together, linked", async ({ page }) => {
  await gotoLocal(page, { ...funded(1000) });
  const sheet = await logWith(page, { amount: "10", note: "sent to jayasoorya", mode: "I paid for them", person: "Jayasoorya" });
  await expect(sheet.getByText("Jayasoorya will owe you ₹10")).toBeVisible();
  await sheet.getByRole("button", { name: "Done", exact: true }).click();
  await expect(page.getByText("Lent to Jayasoorya")).toBeVisible();

  await page.getByRole("button", { name: /^Add Expense/ }).click();
  await expect(page.getByText("IOU added · Jayasoorya owes you ₹10")).toBeVisible();

  // The local backup is written on a short debounce.
  await expect.poll(async () => (await readBackup(page)).splits?.some((s) => s.name === "Jayasoorya")).toBe(true);
  const { expenses = [], splits = [] } = await readBackup(page);
  expect(expenses).toHaveLength(1);
  expect(expenses[0].amount).toBe(10);
  expect(expenses[0].groupId).toBe(expenses[0].id);
  const iou = splits.find((s) => s.name === "Jayasoorya");
  expect(iou).toMatchObject({ amount: 10, direction: "owed", groupId: expenses[0].id });

  // It shows up in the IOU wallet straight away.
  await page.getByRole("button", { name: "IOU · Splits", exact: true }).click();
  await expect(page.getByText("Jayasoorya").first()).toBeVisible();
});

test("they paid for you: an IOU you owe, and no expense or wallet change", async ({ page }) => {
  await gotoLocal(page, { ...funded(1000), splits: known });
  const sheet = await logWith(page, { amount: "200", note: "dinner", mode: "They paid", person: "Arun" });
  await expect(sheet.getByText("You'll owe Arun ₹200. Nothing leaves your wallets now.")).toBeVisible();
  await sheet.getByRole("button", { name: "Done", exact: true }).click();

  // Nothing is spent from a wallet, so the form says what it will save.
  await expect(page.getByText("Pay from")).toHaveCount(0);
  await page.getByRole("button", { name: /^Add IOU/ }).click();
  await expect(page.getByText("IOU added · you owe Arun ₹200")).toBeVisible();

  await expect.poll(async () => (await readBackup(page)).splits?.some((s) => s.name === "Arun" && !s.settled)).toBe(true);
  const { expenses = [], splits = [] } = await readBackup(page);
  expect(expenses).toHaveLength(0);
  const iou = splits.find((s) => s.name === "Arun" && !s.settled);
  expect(iou).toMatchObject({ amount: 200, direction: "owe" });
});

test("deleting the tagged expense takes its IOU with it", async ({ page }) => {
  await gotoLocal(page, { ...funded(1000) });
  const sheet = await logWith(page, { amount: "90", note: "movie", mode: "Split", person: "Zoya" });
  await sheet.getByRole("button", { name: "Done", exact: true }).click();
  await page.getByRole("button", { name: /^Add Expense/ }).click();
  await expect.poll(async () => (await readBackup(page)).splits?.filter((s) => s.name === "Zoya").length ?? 0).toBe(1);

  await dismissBanner(page);
  await page.getByRole("button", { name: "History" }).click();
  await deleteFromHistory(page, { first: true });
  await expect.poll(async () => (await readBackup(page)).splits?.filter((s) => s.name === "Zoya").length ?? 0).toBe(0);
  await expect.poll(async () => (await readBackup(page)).expenses?.length ?? 0).toBe(0);
});
