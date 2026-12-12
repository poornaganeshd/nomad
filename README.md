# NOMAD

Personal finance tracker — expenses, income, transfers, recurring bills, and group splits — with an optional daily-routine sub-app. React 19 + Vite SPA, deployed on Vercel.

**Bring your own database (BYODB):** there is no central data store. Each user points the app at **their own Supabase project**; credentials live in the browser's localStorage. It's a single-user personal app, not multi-tenant.

## Features

- **Finance** — log expenses, income, transfers, and recurring bills; per-wallet running balances with drift detection & reconciliation; multi-currency input (stored in INR).
- **Budgets & savings goals** — per-category monthly limits with overspend warnings, and savings goals with target dates and per-month pace; both follow you across devices via `user_prefs`.
- **Events & splits** — group expenses with fair-share distribution (no ₹0.01 residue), two-way settle sync, and IOU wallet.
- **Routine** — self-contained daily food / skin / habit / sleep / mood / water sub-app.
- **Receipts** — Cloudinary upload or local data-URL fallback.
- **Email reports** — scheduled + on-demand, via nodemailer + Gmail.
- **Offline-first** — write-ahead queue replays on reconnect; cross-device live pull; PWA app-shell caching.

## Tech stack

- **Frontend:** React 19, Vite, Recharts, `@phosphor-icons/react` + `@tabler/icons-react`
- **Backend:** TypeScript Vercel serverless functions (`api/`)
- **Database:** Supabase (Postgres), user-hosted. RLS is disabled by design — the anon key is the per-user auth boundary.
- **Receipts:** Cloudinary · **Email:** nodemailer + Gmail

## Getting started

```bash
npm install
npm run dev            # Vite dev server (HMR) → localhost:5173
```

On first run the app starts in **local-only mode** (data in localStorage); add your Supabase URL + anon key in Setup to enable cloud sync. See `nomad_setup.sql` for the schema (idempotent — safe to re-run).

## Commands

```bash
npm run dev            # dev server (HMR)
npm run build          # production build → dist/
npm run lint           # ESLint (JS/JSX)
npm run typecheck      # tsc --noEmit on api/
npm test               # vitest run (unit)
npm run test:e2e       # Playwright (needs dev server)
```

## Deployment

Vercel: the frontend builds to `dist/`; the `api/` functions deploy as serverless routes. Configure the environment variables listed in `CLAUDE.md` (Supabase, Gmail, Web Push). A daily cron (`vercel.json`) drives scheduled email reports.
