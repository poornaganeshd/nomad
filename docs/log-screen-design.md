# Log screen: design rules, category system, tag-a-person

This is the spec for **Add → Log** (`AddPage` in `src/App.jsx`) and for the
note-based categorizer behind it (`src/autoCategory.js` on top of
`src/categoryModel.js`). Change the code and this file together.

## 1. Goals

1. Logging an expense is **amount → note → save**. Everything else has a sane
   default and stays out of the way.
2. The whole form fits on one phone screen (390 × 844) with the keyboard down,
   and the save button is always reachable without scrolling.
3. The category comes from the note. You only pick one when the app can't tell,
   or when you disagree.
4. Paying for someone, splitting with them, or being paid for is part of the
   same entry, not a trip to another tab.

## 2. Proven patterns it follows

| Pattern | Source | Where |
|---|---|---|
| Inset grouped list: label left, value right, hairline separators | [Apple HIG, Lists and tables](https://developer.apple.com/design/human-interface-guidelines/lists-and-tables), iOS Settings | Date · With · Fixed cost rows |
| Compact date picker: one button showing the value in the accent colour, a calendar on tap | [Apple HIG, Pickers](https://developer.apple.com/design/human-interface-guidelines/pickers) ("Use a compact date picker when space is constrained") | Date row: `Sat, 12 Dec`, today by default |
| Single choice between a few options side by side, one always selected | [Material 3 segmented button](https://developer.android.com/develop/ui/compose/components/segmented-button) (2–5 options; chips beyond that) | Pay from tiles (wrap past 4), Split / I paid for them / They paid |
| Switch for an on/off property of the item | Apple HIG "Toggles", iOS Settings rows | Fixed cost |
| Attachment cell: label + count, add sources, thumbnails with remove | [SAP Fiori attachment form cell](https://experience.sap.com/fiori-design-android/?p=1304), iOS Mail | Receipt row |
| Bottom sheet for a secondary choice, grabber + title + Done, dismiss on backdrop or Esc | Apple HIG "Sheets", Material 3 "Bottom sheets" | Category sheet, With sheet |
| Assist chips for the likely answers | Material 3 "Chips" | Category candidates when it asks |
| Primary action pinned to the bottom, carrying the amount | Apple Pay / Google Pay confirm buttons | `Add Expense · ₹300` |
| Smart defaults, then progressive disclosure | Nielsen Norman "Progressive disclosure" | wallet from history, date = today, With = just you |
| One field does search-or-create | iOS Contacts / Messages "To:" field | friend picker |

Why the choices sit where they do:

- **Untracked is a Pay from tile**, not a separate switch. It answers the same
  question ("paid from where?") and excludes the wallets, so it belongs in the
  same single-choice group, dashed so it reads as "not a wallet". The History
  edit sheet already offered it this way.
- **Fixed cost is a switch row**, because it is a property of the expense (it
  files under Fixed), not a way of paying.
- **Receipts are always available.** Without Cloudinary a compressed copy is
  kept on the device (`receiptUpload` local mode). Camera, Photos and File are
  visible buttons, not a menu hidden behind one button.

Visual rules: same palette and fonts as the rest of NOMAD (`--font-h`, `--font-b`,
`--font-m`, expense `#E07A5F`, income `#6BAA75`, split `var(--acc)`); every tint
goes through `withAlpha` / `tint` (CSS-var safe). Touch targets ≥ 32 px tall,
row height 52 px. No scale or bounce on press anywhere in the app: feedback is a
colour/opacity change only (the global `button:active { transform: scale(.96) }`
and the per-surface copies were removed).

## 3. Wireframe

```
┌──────────────────────────────────────────┐
│  [ Expense | Income | Transfer ]         │  segmented
├──────────────────────────────────────────┤
│  EXPENSE                       [ ₹ INR ▾]│
│  ₹ 300                              🎤   │  amount, 42px mono
│  ───────────────────────────────────────  │
│  ✎  Swiggy dinner                    ✕   │  note: the next field after amount
│  [⚡ Food & Drinks ▾]  auto from "swiggy" │  category, derived from the note
├──────────────────────────────────────────┤
│  PAY FROM                                │  card of tiles
│  [UPI Lite] [ Bank ] [ Cash ] [Untracked]│  icon over name, one row
├──────────────────────────────────────────┤
│  Date                     [📅 Sat, 12 Dec]│  grouped rows card
│  ───────────────────────────────────────  │
│  With                       👥 Just you ›│
│  ───────────────────────────────────────  │
│  Split bill            🧾 By category ›│  items per category (sheet)
│  ───────────────────────────────────────  │
│  Fixed cost                        (  o) │  switch
│  Rent, bills, recharge                   │
├──────────────────────────────────────────┤
│  Receipt       [Camera] [Photos] [File]  │  attachment row
│  [img ✕] [img ✕]                         │  thumbnails once added
│  2 of 5 attached       [Read receipt]    │  reads a PDF / e-receipt
│                                          │
│  ┌────────────────────────────────────┐  │
│  │        Add Expense · ₹300          │  │  pinned
│  └────────────────────────────────────┘  │
└──────────────────────────────────────────┘
```

Category sheet: a 3-column grid of your categories, "Pick it from my note
instead" at the top while one is locked, and "Add a category" chips for kinds
of spending you have no category for yet.

With sheet:

```
  Who's this with?                    
  [ Split | I paid for them | They paid ]
  You paid. Shared equally, they owe their part.
  (You · ₹100) (Arun ✕) (Rakesh ✕)
  [ Search or add a friend…           ]
  Arun  Ayyapan  Dharun  …  Show all 14
  ₹300 ÷ 3 (you + 2) → each ₹100 · 2 IOUs on save
  [                 Done                ]
```

## 4. The category system

### 4.1 Taxonomy

17 kinds of spending (`TAXONOMY`), each with a parent so a kind you have no
category for falls back to the closest one you do:

food → groceries, coffee · transport → fuel, travel · rent → home, finance ·
entertainment → subscriptions · personal → shopping · health → fitness ·
education · gifts.

`resolveKind(kind, categories)` maps a kind onto YOUR categories: by id, then by
name or synonym ("Petrol" matches fuel, "Groceries" matches groceries), then up
the parent chain. Categories you renamed or added keep working.

### 4.2 Lexicon

About 820 lowercase phrases (`LEXICON`), with Indian merchants and words people
actually type: swiggy, zomato, biryani, kirana, d-mart, petrol bunk, rapido,
irctc, jio recharge, chemist, apollo, cult fit, udemy, temple, moi … Multi-word
phrases win over single words ("uber eats" is food, "uber" is transport). A
small edit-distance match catches one-letter typos on longer words.

### 4.3 Decision order (`decideCategory`)

1. **Your rule** (Settings → auto rules): always wins.
2. **What you taught it** (`categoryModel`): when it is confident (≥ 0.55).
3. **The lexicon**: when the note's words all point at one category.
   If you have filed these words under something else before, even without
   enough evidence to be sure, it **asks** instead of overruling you.
4. Otherwise it **asks**, offering up to three likely categories.

Returns `status` `auto` | `ask` | `empty`, the category, and `why` (the word
that decided it, shown as `auto from "swiggy"`).

### 4.4 States on the form

| State | When | Shows | Saves as |
|---|---|---|---|
| empty | no note yet | "The category is picked from your note." + Choose | Other |
| auto | sure | ⚡ pill + `auto from "word"` | that category |
| ask | a note, not sure | "Which category?" + candidate chips + More | Other if unanswered |
| locked | you picked one | pill + "you picked" | your pick, never overwritten by typing |

* "Ask" waits until the note has 3+ characters, so it doesn't flicker while you
  type the first letters.
* **Locked is per entry.** Typing never changes a locked category. After a
  save the next entry starts in auto again. "Pick it from my note instead"
  unlocks.
* **Unanswered means Other, and Other teaches nothing.** `UNLABELED_CATEGORY_IDS`
  keeps "other" out of the model, so skipping the question can't teach the app
  that a merchant is "Other".

### 4.5 Learning (`resolveSave` → `addE`)

* auto pick saved as-is: a normal example.
* you picked a different category than the auto pick: a **correction**
  (`wrongCategoryId`), which halves the wrong weight and makes yours dominant,
  so the next entry follows you.
* you picked while it was asking: a normal example; next time it knows.
* nobody picked: saved as Other, learns nothing.

Every expense path (form, events, bill split, CSV import, bill paid) goes
through `addE`, so all of them teach the model.

### 4.6 Edge cases covered

* Mixed note ("dinner and petrol"): two categories match, so it asks with both.
* Indic script: the tokenizer keeps combining marks (`\p{M}`).
* A category you deleted: decisions only return categories that exist.
* Voice entry: a spoken category locks, like a tap.
* Income: no auto-categorizing; the source picker opens the same sheet.
* Restored draft: the lock and the overridden auto pick are saved with the
  draft, so leaving the tab mid-entry doesn't lose them.

## 5. Tag a person (the With row)

| Mode | Money | Saves |
|---|---|---|
| Split | you paid | the expense (your full payment) + one IOU per friend for their equal share, direction "owed" |
| I paid for them | you paid / sent | the expense + IOUs for the full amount, split among the people tagged, direction "owed" |
| They paid | they paid for you | **no expense, no wallet change**: one IOU you owe, direction "owe"; the button reads `Add IOU` |

* The expense and its IOUs share a `groupId` (the expense's own id), so they
  show together in the IOU wallet, and **deleting the expense deletes its IOUs
  and their settlements**, with Undo restoring all of it.
* While IOUs are tied to it, an expense's **amount is locked** in History's edit
  sheet (note, date, category, wallet still edit); `editTx` refuses an amount
  change too. Change it by deleting and logging again.
* The picker is one search-or-create field over everyone you've had an IOU
  with, ranked by `rankPeople`; Enter takes the top prefix hit, else creates the
  name; a create chip needs 2+ characters and sits last.
* Toast: `IOU added · Jayasoorya owes you ₹10`, `IOU added · you owe Arun ₹200`,
  or `2 IOUs created · ₹200 to collect`.

## 6. Tests

* `src/__tests__/autoCategory.test.js`: taxonomy, lexicon, decision order,
  ask vs auto, resolveSave, Other teaches nothing.
* e2e `21-learned-categories.spec.js`: auto from history, cold-start lexicon,
  lock, correction, ask → Other.
* e2e `17-people-search.spec.js`: the friend picker in the With sheet.
* e2e `35-tag-a-person.spec.js`: lent, they paid, delete cascade.

## Split bill by category, and the receipt reader

Both came back after the AI removal, rebuilt to run entirely on the phone.

**Split bill** (the row between With and Fixed cost, expense only, hidden for
"They paid") opens a sheet of items: a name, an amount and a category per item.
An item's category comes from its name through `decideCategory` (shown with a
lightning mark), or is picked by hand. Whatever the items don't cover (tax,
delivery, anything not listed) saves as one "Rest of the bill" row in the form's
own category, so the rows always add up to the amount. Items that add up to more
than the amount are refused, at the sheet and again at save. Saving writes one
expense per row, sharing one `groupId`, so History shows them as one "Split
purchase" card and deleting it takes them all; the receipt goes on the first row.
People tagged in With get their IOUs against the same `groupId`. The arithmetic
is `splitBillRows` in `src/receiptScan.js` (largest-remainder in paisa, FX
converted to INR before splitting).

**Read receipt** (under the receipt thumbnails) reads the attached receipts on
the phone and fills the amount (the grand total, else the largest amount), the
note (the merchant) when empty, the date (never a future one), and the items,
which open in the Split bill sheet to be checked. A PDF or e-receipt is read
from its text with pdfjs. A photo is read by tesseract.js (WebAssembly OCR) in
a worker; its worker, core and English data are served from the app's own
`/ocr/` path (`ocrAssets` in `vite.config.js` copies them out of
node_modules), loaded only on the first photo read, and the language data is
cached in IndexedDB after that. Nothing is sent anywhere. The button shows
`Reading… N%` while it works. The English model has no ₹ glyph: `cleanOcrText`
strips the usual look-alikes glued to an amount, but a ₹ read as "2" can't be
told from a digit, which is why the form says to check before saving. The CSP
carries `'wasm-unsafe-eval'` in `script-src` for this and nothing else.

Guarded by `src/__tests__/receiptScan.test.js` and
`e2e/37-split-bill-and-receipt-reader.spec.js` (which also saves
`log-split-bill.png`, `log-receipt-read.png` and `log-receipt-photo.png` to
`e2e-screens/`), plus `src/__tests__/receiptOcr.test.js`.
