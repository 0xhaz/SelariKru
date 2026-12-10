# Testing SelariKru

SelariKru plans and runs AI coding work. A local runner builds and verifies changes. SelariKru v2 connects your own AI provider (Claude Code, then Codex CLI) in a later release; until then AI actions show "No AI provider connected".

There are two ways to try it. The hosted demo needs only a browser. The local stack needs Node, pnpm, Docker and the Firebase CLI.

## 1. The hosted demo

The hosted demo is the app on **demo data**. It shows a fixed, simulated project, and every screen carries a **Demo data** label. Nothing in it counts as evidence. It has no server of its own: no control API and no sign-in.

Some things to know before you start:

- **Start the tour** (top bar) is a four-step walk: the team in the office, the plan task by task, what waits on you, and the evidence before a merge. The tour is offered once on your first visit.
- The hosted demo makes no AI calls: every AI action shows "No AI provider connected".

## 2. The full local stack

You need Node 24, pnpm 9, Docker and the Firebase CLI (it runs the Auth Emulator). Copy `.env.example` to `.env` (repository root); it lists the variable **names** only. Fill in your own values, and never commit them. `apps/control-web/.env.local` (from `apps/control-web/.env.example`) is optional: it is only for signing in against a real Firebase project.

**From any terminal:** `npx github:0xhaz/SelariKru`. It clones the repository into `./SelariKru`, installs it, and on the first run offers to take a Firebase web config (Firebase console › Project settings › Your apps). It is only needed to sign in against a real Firebase project, so press Enter to skip: local runs use the Auth Emulator. It writes the two env files and sets up a local Feedback Board project (a git repository under `.local/starter/`, with GitHub off). Then it runs `pnpm start`. Sign in with `owner@selarikru.invalid` / `real-run-local-only-password` (Auth Emulator only). Run it again from the same folder to start next time.

**One command, in a checkout.** After `pnpm install`, `pnpm start` checks your machine, then starts everything: Postgres, the Auth Emulator, the control API, the web app and the local runner. Then it opens Chrome at http://127.0.0.1:5173. On the first start with `SELARIKRU_SOURCE_REPO` set, it pairs the local runner with the stack by itself (loopback only, using the seeded emulator owner). `pnpm start --check` runs only the checks, and lists anything to fix. Ctrl+C stops everything. The optional settings are at the end of `.env.example`.

```sh
git clone https://github.com/0xhaz/SelariKru.git
cd SelariKru
pnpm install
pnpm start
```

To start the parts one at a time instead:

```sh
pnpm install

# Demo data in the browser (no server, no Firebase):
pnpm --filter @selarikru/control-web dev
# then open http://127.0.0.1:5173/?demo

# The local stack: Postgres, migrations, the Firebase Auth Emulator and the control API.
pnpm db:up
pnpm dev:demo      # stack + a seeded demo account, project and run + the web app
pnpm dev:real      # stack + a real run against a local checkout (see .env.example)
```

Local runs need no Firebase project: sign-in uses the Firebase Auth Emulator with the offline project ID `demo-selarikru` (set `FIREBASE_PROJECT_ID` to change it). The `VITE_FIREBASE_*` values in `apps/control-web/.env.local` are only needed to sign in against a real Firebase project.

To build and preview the hosted demo locally (it needs no Firebase config), run:

```sh
pnpm --filter @selarikru/control-web build:hosted
pnpm --filter @selarikru/control-web exec vite preview --outDir dist-hosted
```

The real build (`build`) still fails if any `VITE_FIREBASE_*` variable is missing; the hosted demo needs none.

### Deploying the hosted demo

The hosted demo is a static site on **Firebase Hosting** (the free Spark plan is enough). It has no server, no database and no sign-in, so it needs no other Firebase setup. Run:

```sh
pnpm check:hosted                 # builds dist-hosted and runs the pre-deploy check
firebase deploy --only hosting    # runs the same build and check first; a failed check uploads nothing
```

The pre-deploy check ([tools/deploy/check-hosted.mjs](tools/deploy/check-hosted.mjs)) fails if the build has:

- a test page, or source maps;
- no CSP;
- an internal file reference or local path;
- a token or private key;
- a Firebase web API key (the hosted demo uses none).

It never prints a key.

### Automated tests

```sh
pnpm typecheck
pnpm --filter @selarikru/control-web exec vitest run
pnpm --filter @selarikru/control-web exec playwright test   # starts its own dev server on port 5174 (set PW_PORT to change it)
```

No test needs a key: the build tests use placeholder values.
