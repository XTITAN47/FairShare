# FairShare

**Split shared expenses with friends, flatmates and trips, and settle up over UPI with as few payments as possible.**

FairShare runs in the browser, installs as a PWA on Android and desktop, and ships as a native Windows app. It is a TypeScript monorepo: a NestJS + PostgreSQL API, a React 19 client, and a shared package that holds the validation schemas and ledger maths both sides use.

**Live:** [fair-share2.vercel.app](https://fair-share2.vercel.app)

![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?logo=typescript&logoColor=white)
![NestJS](https://img.shields.io/badge/NestJS-12-E0234E?logo=nestjs&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-Prisma_7-4169E1?logo=postgresql&logoColor=white)
![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)
![Tauri](https://img.shields.io/badge/Windows-Tauri_2-FFC131?logo=tauri&logoColor=black)
![Node](https://img.shields.io/badge/Node-24-339933?logo=node.js&logoColor=white)

---

## Contents

- [Features](#features)
- [How it works](#how-it-works)
- [Engineering highlights](#engineering-highlights)
- [Tech stack](#tech-stack)
- [Repository layout](#repository-layout)
- [Getting started](#getting-started)
- [Contributing](#contributing)
- [Deployment](#deployment)
- [Roadmap](#roadmap)

---

## Features

### Accounts and security
- Three ways to sign in: **email + password**, **Google**, or **phone number with an SMS code**.
- Email verification, password reset by email, change or set a password from any sign-in method.
- One session per device: see where you're signed in, sign out one device or all of them.
- Short-lived access tokens with rotating refresh tokens; a replayed (stolen) refresh token revokes that device.

### Groups and people
- Groups with **owner / admin / member** roles, ownership transfer, archive, and a per-group currency.
- Invite by **shareable link**, by **email** or by **phone**, including people who haven't signed up yet. They see the invite when they register.
- **Placeholder members** ("Mom, no app yet") who can be part of expenses today and claim their spot and history when they join.
- Leaving or removing a member is only allowed when their net balance is zero, so nobody walks away from a debt.

### Expenses
- **One or several payers** per expense.
- Split **equally**, **by exact amounts**, **by percentage** or **by shares**, accurate to the paisa, with a live "left to assign" hint.
- Categories, dates, notes, and comments on each expense.
- Search, category filter and infinite scroll, grouped by month.
- **Edit conflicts are detected**: if someone else changed the expense first, you're told instead of overwriting them.
- **Undo delete**: deleted expenses can be restored.

### Balances and settling up
- Balances per group and across all groups ("you owe / you are owed") on the home screen.
- **Simplify debts** toggle per group: the whole group settles in at most *n − 1* payments, or see the raw who-owes-whom per pair.
- **Settle up with one tap over UPI**: opens GPay, PhonePe or Paytm with the amount and payee filled in. Cash, bank transfer and other methods are supported too.
- Payments are confirmed by the person who was paid, so balances only move when both sides agree.

### Group chat
- A chat panel in every group, with unread counts.
- **Attach an expense to a message** so the conversation sits next to the bill; tapping it opens the expense in place.

### Insights
- **Who owes whom**: an interactive debt graph (hover or tap for details, drag people around), simplified or pairwise.
- **Where the money goes**: spending by category.
- **Who spends on what**: per-person breakdown by category.
- **Spending by month**: trends over time.

### Everywhere you are
- **Live updates** across devices: a new expense, payment or chat message shows up for everyone in the group without refreshing.
- In-app notifications and an activity feed for every group.
- **Works offline**: the app opens from cache, stays browsable, and expenses added offline are queued and sent when the connection returns.
- **Light and dark mode** that follows the system or your choice.
- One responsive layout: bottom tabs on phones, sidebar on tablets and desktops, safe-area aware for notches.
- **Installable PWA** on Android and desktop, plus a **~10 MB native Windows installer** with `fairshare://` invite links.

---

## How it works

```mermaid
flowchart LR
    subgraph Clients
        W[Web / PWA<br/>React 19]
        D[Windows app<br/>Tauri 2 shell]
    end

    subgraph API["API (NestJS)"]
        R[REST /api/v1]
        S[Socket.io gateway]
        L[Ledger + settlement<br/>@fairshare/shared]
    end

    DB[(PostgreSQL<br/>Prisma)]
    EXT[Google · SMS · Email]

    W -- HTTPS + httpOnly cookie --> R
    D -- HTTPS + OS credential store --> R
    W <-. live events .-> S
    D <-. live events .-> S
    R --> L
    R --> DB
    R --> EXT
    R -- after each write --> S
```

1. A client calls the REST API. Every request body is validated with the same **Zod schemas** the client used to build the form (`packages/shared`).
2. Writes run in a Postgres transaction. Money is stored as **integer paise**; balances come from a ledger of expense payers, expense shares and confirmed payments.
3. After a successful write the server emits an event to the group's socket room. Clients never emit; they only listen and **invalidate the affected queries**, so screens refresh only what changed.

---

## Engineering highlights

The parts most worth a closer look:

| Area | What's done and why |
|---|---|
| **Exact money** | All amounts are integers in minor units. Splits use the **largest-remainder method**, so ₹100 split three ways is 33.34 + 33.33 + 33.33 and always adds back to the total. See [`money.ts`](packages/shared/src/money.ts). |
| **Debt simplification** | Net balances, then greedy matching of the largest creditor with the largest debtor: at most *n − 1* transfers, each moving exactly the net amount. A pairwise mode keeps debts between the original people. See [`settlement.ts`](packages/shared/src/settlement.ts). |
| **Ledger, not flags** | A repayment is its own `Payment` row (`PENDING` → `CONFIRMED` / `REJECTED` / `CANCELLED`); expenses are never mutated to mark them "settled". Ledger rows point at group members, not users, so placeholders and former members keep their history. |
| **Auth** | 15-minute JWT access token kept in memory; 30-day opaque refresh token, **rotated on every use** with compare-and-swap. Reusing an old token revokes the device. Browsers hold it in an `httpOnly` cookie scoped to the auth routes; the Windows app keeps it in **Windows Credential Manager**. Passwords use **argon2id**; login is constant-time for unknown emails. |
| **Abuse protection** | Rate limits per IP on every route and tighter ones on sign-in; SMS codes are HMAC-stored with resend cooldown, hourly cap and attempt limits. Google sign-in guards against pre-account-takeover. Non-members get **404, not 403**, so group ids can't be probed. |
| **Concurrency** | Expenses carry a `version`; a stale edit gets `409 STALE_VERSION` instead of silently overwriting. Payment confirm/reject/cancel are race-safe. |
| **Request efficiency** | The home screen is **one request** (`GET /me/summary`); balances are a handful of `groupBy` queries, not per-expense loops. No polling anywhere. Cursor pagination, indexes on hot lookups, gzip over 1 kB. |
| **Client performance** | TanStack Query cache with deduplication and optimistic updates, persisted for offline use. Routes past the first screen are lazy-loaded and vendor code is split into long-lived chunks. |
| **Offline** | Workbox service worker precaches the app shell only (API data never sits in the SW cache). New expenses go into a persisted mutation queue and sync on reconnect. Signing out wipes the cache. |
| **Operations** | Env config validated at start-up (the API refuses weak secrets or dev providers in production), structured pino logs with secrets redacted, optional Sentry, readiness and liveness health checks, graceful shutdown, minimum-app-version and feature flags served at `GET /config`. |
| **Testing** | API tests run the whole flow, sockets included, against an **in-process Postgres (PGlite)**, so there's nothing to install. Ledger maths has randomized tests (balances always sum to zero). A k6 script load-tests the real user path. |

---

## Tech stack

| Layer | Technology |
|---|---|
| API | NestJS 12, TypeScript, Prisma 7, PostgreSQL, Socket.io, Zod, argon2, pino, helmet |
| Web / PWA | React 19, Vite 8, Tailwind CSS 4, TanStack Query, React Router 7, Radix UI, vite-plugin-pwa (Workbox) |
| Windows | Tauri 2 (WebView2), Rust `keyring` for secure token storage |
| Shared | Zod schemas, money helpers, settlement algorithms, UPI deep links |
| Integrations | Google Identity, MSG91 / Twilio (SMS), Resend (email), Sentry |
| Quality | Vitest, Supertest, Testing Library, PGlite, ESLint, k6, GitHub Actions |
| Hosting | API on Render (Docker), web on Vercel, Postgres on Neon |

---

## Repository layout

```
.
├── apps/
│   ├── api/            NestJS API
│   │   ├── prisma/     schema.prisma and migrations
│   │   ├── src/        auth, users, groups, expenses, payments, balances,
│   │   │               chat, notifications, activity, realtime, health
│   │   └── test/       API tests (run against PGlite)
│   ├── web/            React web app and PWA
│   │   └── src/        pages, features, components/ui, lib (api, auth, queries, offline, live)
│   └── desktop/        Windows app: Tauri 2 shell around apps/web
├── packages/
│   └── shared/         Zod schemas, money, settlement and UPI helpers used by API and web
├── load/               k6 load test
├── docs/OPERATIONS.md  Deploying, monitoring, backups, incidents
└── docker-compose.yml  Postgres + API for a production-like local stack
```

---

## Getting started

### Prerequisites

- **Node.js 24** and npm
- That's it for development. The API can run on an embedded Postgres, so no database install is needed.
- Optional: Docker (for a real Postgres), Rust + Visual Studio C++ build tools (for the Windows app).

### Run it locally

```bash
git clone https://github.com/XTITAN47/FairShare2.git
cd FairShare2
npm install
npm run build -w @fairshare/shared

cp apps/api/.env.example apps/api/.env
# In apps/api/.env set DATABASE_URL=pglite:./.data/dev to use the embedded Postgres

npm run dev
```

- API: http://localhost:4000/api/v1 (health check at `/api/v1/health`)
- Web: http://localhost:5174

In development, SMS codes and emails (verification, password reset) are printed to the API console instead of being sent, so every sign-in method works without any third-party keys. Set `GOOGLE_CLIENT_IDS` in `apps/api/.env` and `VITE_GOOGLE_CLIENT_ID` in `apps/web/.env` to enable the Google button.

### With a real Postgres

```bash
docker compose up --build        # Postgres + migrations + API on :4000
npm run dev -w @fairshare/web    # web app on :5174
```

### Windows app

```bash
npm run dev -w @fairshare/desktop                                          # native window over the dev server
VITE_API_URL=https://your-api.example.com/api/v1 npm run build -w @fairshare/desktop   # NSIS + MSI installers
```

More in [apps/desktop/README.md](apps/desktop/README.md).

### Useful scripts

Run from the repo root; each one runs in every workspace.

| Command | What it does |
|---|---|
| `npm run dev` | API and web together, with hot reload |
| `npm test` | All tests (API, web, shared) |
| `npm run lint` | ESLint everywhere |
| `npm run typecheck` | TypeScript, no emit |
| `npm run build` | Production builds |
| `npm run db:migrate:dev -w @fairshare/api` | Create and apply a new migration after editing `schema.prisma` |
| `npm run db:migrate -w @fairshare/api` | Apply pending migrations (deploy) |

---

## Contributing

Contributions are welcome: bug fixes, features from the [roadmap](#roadmap), tests, docs.

### Workflow

1. **Open an issue first** for anything bigger than a small fix, so we can agree on the approach.
2. Fork the repo and create a branch from `main` (`fix/settle-rounding`, `feature/csv-export`).
3. Make your change, with tests.
4. Before pushing, make sure all of these pass locally (CI runs the same):
   ```bash
   npm run typecheck && npm run lint && npm test && npm run build -w @fairshare/web
   ```
5. Open a pull request against `main` describing **what** changed, **why**, and **how you tested it**. Add screenshots for UI changes, in both light and dark mode and at phone width.

### Conventions

- **Money is always an integer in paise.** Never add or multiply rupee floats. Convert at the edges with `toMinor` / `toMajor`, and split with `splitByWeights` / `splitEqually` from `@fairshare/shared`.
- **Validation lives in `packages/shared`.** A new or changed request body gets a Zod schema there, used by both the API (`ZodPipe`) and the web form. Rebuild it with `npm run build -w @fairshare/shared` after changes.
- **Database changes go through Prisma migrations.** Edit `apps/api/prisma/schema.prisma`, run `npm run db:migrate:dev -w @fairshare/api -- --name short_description`, and commit the generated migration. Migrations must be **backwards compatible** with the previous release (add columns as nullable or with a default; tighten later) so the API can roll back without a schema rollback.
- **Realtime events are server-emitted only**, after a successful write. Clients listen and invalidate queries; they never emit.
- **Authorization:** every route is behind the access guard by default; mark public routes with `@Public()`. Return 404 to non-members, not 403.
- **Errors** use the shared shape `{ code, message }`.
- **UI** uses the semantic colour tokens in `apps/web/src/index.css` (never raw colours) so light and dark mode both work, and must stay usable at phone width.
- **Commits:** short imperative titles ("Add CSV export to groups"), one logical change per commit.

### Where to start

| You want to… | Look at |
|---|---|
| Add an API endpoint | a module in `apps/api/src/<area>/` (controller + service), register it in `features.module.ts` |
| Change split or settlement maths | `packages/shared/src/money.ts`, `settlement.ts`, and their tests in `packages/shared/test/` |
| Add a screen | `apps/web/src/pages/`, route in `apps/web/src/router.tsx`, data hooks in `apps/web/src/lib/queries.ts` |
| Add a live update | emit from the service via `realtime.gateway.ts`, handle it in `apps/web/src/lib/live.ts` |
| Write an API test | `apps/api/test/`, using the helpers in `test/helpers/` |

---

## Deployment

| Piece | Where | Notes |
|---|---|---|
| API | Render, from `apps/api/Dockerfile` | Stateless; runs as a non-root user with a built-in health check |
| Database | Neon Postgres | `npx prisma migrate deploy` before a release that adds migrations |
| Web | Vercel ([`apps/web/vercel.json`](apps/web/vercel.json)) | Proxies `/api/v1` to the API so the sign-in cookie is first-party |
| Windows | GitHub Actions ([`windows.yml`](.github/workflows/windows.yml)) | Builds NSIS + MSI installers on `v*` tags and attaches them to the release |

Every API setting is an environment variable, listed with comments in [`apps/api/.env.example`](apps/api/.env.example). Configuration, monitoring, backups and incident playbooks are in [docs/OPERATIONS.md](docs/OPERATIONS.md).

---

## Roadmap

**Next up**
- Receipt photos on expenses (signed uploads to object storage)
- CSV / PDF export of a group
- Invite QR code and WhatsApp share
- Web push notifications for the PWA
- Email magic link as another passwordless option
- Redis adapter for Socket.io and shared rate limits, for running more than one API instance

**Later**
- Itemised bill splitting, with tax and tip shared pro rata
- Recurring expenses, reminders and nudges to settle, edit history on expenses
- Multi-currency with an exchange-rate snapshot per expense; 1:1 balances with friends outside groups
- Receipt OCR to pre-fill an expense, and category suggestions
- Budgets and insights: monthly trends, category caps, year in review
- UPI payment confirmation via PSP webhooks, trip mode with a shared wallet
- Hindi and other Indian languages
- Microsoft Store listing and a native Android app

---

## License

MIT
