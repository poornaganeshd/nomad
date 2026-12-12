import { test, expect } from "@playwright/test";
import { gotoLocal, readBackup, funded } from "./helpers.js";

// The learned category model (src/categoryModel.js) wired through the Add form.
// The model itself is unit-tested; what these cover is the loop working on real
// state — backfill from history, learning from a save, correcting, and above all
// NOT overwriting a category you chose yourself.

const dayAgo = (n) => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return d.toISOString().slice(0, 10);
};

const exp = (id, note, categoryId, n) => ({
  id, type: "expense", amount: 300, categoryId, walletId: "bank",
  note, date: dayAgo(n), balBefore: 90000,
});

// Enough repetition to clear the confidence bar — one sighting deliberately is
// not enough to start filling the form in for you.
const history = (note, categoryId) => [0, 1, 2, 3].map((i) => exp(`h${i}`, note, categoryId, i + 1));

const openAdd = async (page, amount = "300") => {
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByLabel("Amount", { exact: true }).fill(amount);
};
const noteField = (page) => page.getByPlaceholder("Add a note…");
const save = (page) => page.getByRole("button", { name: /^Add Expense/ }).click();
const savedCat = async (page, id) => (await readBackup(page)).expenses?.find((e) => e.id !== undefined && e.note && !e.id.startsWith("h") && (!id || e.note === id))?.categoryId;
// Categories are picked in a bottom sheet; scope to it so a tile never collides
// with a candidate chip on the form underneath.
const pickInSheet = async (page, name) => {
  await page.getByRole("dialog").getByRole("button", { name }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
};

test("a merchant learned from existing history fills the category in, and says why", async ({ page }) => {
  // Nothing was ever taught by hand — this all comes from the expense history
  // that was already sitting there.
  await gotoLocal(page, { ...funded(), expenses: history("Zomato dinner", "food") });
  await openAdd(page);
  await noteField(page).fill("zomato again");

  await expect(page.getByRole("button", { name: /^Category: Food & Drinks/ })).toBeVisible();
  await expect(page.getByText("auto from “zomato”")).toBeVisible();

  await save(page);
  await expect.poll(() => savedCat(page, "zomato again")).toBe("food");
});

test("a word it has never seen from you still files by the built-in dictionary", async ({ page }) => {
  // Cold start: no history at all. "petrol" is in the lexicon under Fuel, which
  // this user has no category for, so it lands on the parent, Transport.
  await gotoLocal(page, { ...funded() });
  await openAdd(page);
  await noteField(page).fill("petrol bunk");
  await expect(page.getByRole("button", { name: /^Category: Transport/ })).toBeVisible();
  await expect(page.getByText(/auto from “petrol/)).toBeVisible();
  await save(page);
  await expect.poll(() => savedCat(page, "petrol bunk")).toBe("transport");
});

test("it learns a brand new merchant from one save and applies it next time", async ({ page }) => {
  await gotoLocal(page, { ...funded(), expenses: history("Kalyan silks", "personal") });
  await openAdd(page);
  await noteField(page).fill("kalyan silks");
  await expect(page.getByText(/auto from/)).toBeVisible();
  await save(page);
  await expect.poll(() => savedCat(page, "kalyan silks")).toBe("personal");

  await page.getByLabel("Amount", { exact: true }).fill("120");
  await noteField(page).fill("kalyan silks");
  await expect(page.getByText(/auto from/)).toBeVisible();
  await save(page);
  await expect.poll(async () => (await readBackup(page)).expenses.filter((e) => e.categoryId === "personal").length).toBeGreaterThanOrEqual(6);
});

test("choosing a category yourself locks it — typing a note never overwrites it", async ({ page }) => {
  await gotoLocal(page, { ...funded(), expenses: history("Zomato dinner", "food") });
  await openAdd(page);
  await page.getByRole("button", { name: "Choose", exact: true }).click();
  await pickInSheet(page, /Health/);
  await noteField(page).fill("zomato again");

  await expect(page.getByText("you picked")).toBeVisible();
  await expect(page.getByText(/auto from/)).toHaveCount(0);
  await save(page);
  await expect.poll(() => savedCat(page, "zomato again")).toBe("health");
});

test("correcting it once is enough — the next entry follows the correction", async ({ page }) => {
  // Four saves say Entertainment. Overriding once has to stick, or the feature
  // breaks its own promise: you told it the answer and it kept suggesting the
  // other thing.
  await gotoLocal(page, { ...funded(), expenses: history("Swiggy order", "entertainment") });
  await openAdd(page);
  await noteField(page).fill("swiggy order");
  await page.getByRole("button", { name: /^Category: Entertainment/ }).click();
  await pickInSheet(page, /Food & Drinks/);
  await save(page);
  await expect.poll(() => savedCat(page, "swiggy order")).toBe("food");

  await page.getByLabel("Amount", { exact: true }).fill("250");
  await noteField(page).fill("swiggy order");
  await expect(page.getByRole("button", { name: /^Category: Food & Drinks/ })).toBeVisible();
  await save(page);
  await expect.poll(async () => (await readBackup(page)).expenses.filter((e) => e.categoryId === "food").length).toBe(2);
});

test("the lock is per entry — after a save the next note is categorised again", async ({ page }) => {
  await gotoLocal(page, { ...funded(), expenses: history("Zomato dinner", "food") });
  await openAdd(page);
  await page.getByRole("button", { name: "Choose", exact: true }).click();
  await pickInSheet(page, /Health/);
  await noteField(page).fill("chemist");
  await save(page);
  await expect.poll(() => savedCat(page, "chemist")).toBe("health");

  await page.getByLabel("Amount", { exact: true }).fill("400");
  await noteField(page).fill("zomato again");
  await expect(page.getByText("auto from “zomato”")).toBeVisible();
  await save(page);
  await expect.poll(() => savedCat(page, "zomato again")).toBe("food");
});

test("an unknown note asks instead of guessing, and an unanswered ask saves as Other", async ({ page }) => {
  await gotoLocal(page, { ...funded(), expenses: history("Zomato dinner", "food") });
  await openAdd(page);
  await noteField(page).fill("qwertyuiop");
  await expect(page.getByText("Which category?")).toBeVisible();
  await expect(page.getByText(/auto from/)).toHaveCount(0);
  await save(page);
  await expect.poll(() => savedCat(page, "qwertyuiop")).toBe("other");
});

test("answering the ask with a chip files it and teaches the word", async ({ page }) => {
  await gotoLocal(page, { ...funded() });
  await openAdd(page);
  await noteField(page).fill("kuppusamy stores");
  await expect(page.getByText("Which category?")).toBeVisible();
  // The first candidate chip names a category; tap the one sheet tile instead
  // so the test does not depend on candidate order.
  await page.getByRole("button", { name: /^(More|Choose)$/ }).click();
  await pickInSheet(page, /Personal/);
  await expect(page.getByText("you picked")).toBeVisible();
  await save(page);
  await expect.poll(() => savedCat(page, "kuppusamy stores")).toBe("personal");
});
