# SelariKru

**A small AI software team in your browser.**

SelariKru v2 connects your own AI provider (Claude Code, then Codex CLI) in a later release; until then AI actions show "No AI provider connected".

You give the Project Manager your rough notes. The PM hands each task to a frontend or backend worker. A local runner on your computer builds and tests each change, and each verified change arrives as a draft pull request on GitHub.

- **Try it:** <https://selarikru.web.app>. This is a hosted demo on demo data, with no AI calls.
- **Run it yourself:** `npx github:0xhaz/SelariKru` (see [Getting started](#getting-started)).
- **Testing guide:** [TESTING.md](TESTING.md)
- **Licence:** [Apache-2.0](LICENSE)

---

## Why it exists

- **A person stays in charge.** Nothing is merged for you. You accept the plan, review each diff, and merge the draft PR yourself.

The audience is a solo developer or a small product team building a real web app, who wants AI help without giving up control of their data, their budget or their main branch.

---

## Architecture

```mermaid
flowchart LR
  subgraph Browser["Your browser"]
    UI["control-web<br/>React app: Office, PM panel,<br/>Boards, Action items"]
  end

  subgraph Firebase["Firebase"]
    AUTH["Firebase Authentication"]
  end

  UI -- "sign in" --> AUTH

  subgraph Machine["Your computer"]
    API["control-api<br/>owner and runner HTTP API"]
    PG[("PostgreSQL<br/>tasks, leases, outbox")]
    RUN["local-runner<br/>outbound only, no model"]
    SBX["Docker sandbox<br/>apply, build, test"]
    VER["verifier<br/>acceptance contract"]
    API <--> PG
    RUN -- "claim work" --> API
    RUN --> SBX --> VER
  end

  UI -- "snapshot, SSE, commands" --> API
  RUN -- "verified change" --> GH["GitHub<br/>draft pull request"]
```

**What runs where:**
- **Firebase** provides sign-in (Firebase Authentication, with the Auth Emulator for local runs) and Hosting for the hosted demo.
- **The control API** is a TypeScript HTTP server over PostgreSQL. PostgreSQL is the only source of truth for tasks, claims, leases and budgets. There's no in-memory scheduler.
- **The local runner** pairs with the API once, then only makes outbound connections. It runs the project's build and tests in a Docker sandbox and has the verifier check them. With `SELARIKRU_CODING_WORKERS=off` (the default) it runs no model, and tasks wait with "No AI provider connected"; with `claude_code` it runs Claude Code in the sandbox under your own sign-in. A verified change is pushed to a branch and opened as a draft PR. Nothing in the code can merge.
- **The hosted demo** at selarikru.web.app is the same web app built on demo data: a fixed, simulated project with no server and no sign-in.

---

## Features

- **The Office:** a pixel-art shophouse with a desk for each worker and a Project Manager who walks to the plan board and delivers each task.
- **Workers that propose diffs,** for you to review. A local runner builds and tests each one, and the verified change arrives as a draft PR.
- **Guided tour and accessibility:** a four-step tour of the hosted demo. The main views pass a WCAG 2.2 AA axe check, and reduced motion is respected.

**Benchmark (v1, before v2 removed the browser AI layer).** On one machine (Chrome 157 with Gemma 4 as Chrome's built-in model on device, and `gemini-3.5-flash-lite` in the cloud), 10 synthetic briefs were run 3 times on each route. 30 of 30 attempts passed on each route, with a median complete response of 4.4 s on device and 9.7 s in the cloud. This measures this setup only: it doesn't show that the device is faster in general, and answer quality wasn't scored. The redacted records are in [`apps/control-web/public/benchmark-results.json`](apps/control-web/public/benchmark-results.json).

---

## Getting started

### Hosted demo

Open <https://selarikru.web.app> in a desktop browser. You don't need an account. It runs on demo data and makes no AI calls. [TESTING.md](TESTING.md) has the details.

### Your own computer

You need Node 24, pnpm (`corepack enable`), git, Docker and the Firebase CLI. No Firebase project is needed: local runs sign in through the Firebase Auth Emulator. Then run one command:

```sh
npx github:0xhaz/SelariKru
```

This does four things:
1. It clones SelariKru into a `SelariKru` folder and runs `pnpm install`.
2. On the first run, it writes the two git-ignored env files. It offers to take a Firebase web config (the `firebaseConfig` object from the Firebase console), which is only needed to sign in against a real Firebase project: press Enter to skip.
3. It sets up a small local Feedback Board project for the team to build, with GitHub off.
4. It runs `pnpm start`, which pairs the local runner with the stack on first start and opens Chrome at <http://127.0.0.1:5173>.

Sign in with `owner@selarikru.invalid` and password `real-run-local-only-password`. Both exist only in the local Auth Emulator, so they're not secrets. Run the same command again to start SelariKru next time, and press Ctrl+C to stop it.

To do it by hand instead:

```sh
git clone https://github.com/0xhaz/SelariKru.git
cd SelariKru
pnpm install
cp .env.example .env                                            # then fill in the values it lists
cp apps/control-web/.env.example apps/control-web/.env.local    # optional: a Firebase web config
pnpm start --check                                              # lists anything still missing
pnpm start
```

`pnpm start` checks your machine, then starts PostgreSQL, the Auth Emulator, the control API, the web app and the local runner, and opens Chrome. The env files list the variable names only, and no keys are committed. [TESTING.md](TESTING.md) covers:
- pairing the runner;
- connecting a project to GitHub;
- running each part on its own;
- deploying the hosted demo.

### Tests

```sh
pnpm typecheck
pnpm db:up         # PostgreSQL in Docker, for the persistence and API tests
pnpm test
```

Browser tests (Playwright) are in `apps/control-web/tests/`.

---

## Repository layout

| Path | What it is |
|---|---|
| `apps/control-web` | The React web app: the Office, the PM panel, Boards, Settings and the hosted demo build |
| `apps/control-api` | The owner and runner HTTP API |
| `apps/local-runner` | The paired runner: runs builds and tests in a Docker sandbox |
| `packages/domain` | Schemas and the task state machine |
| `packages/policy` | Deterministic policy and data routing (pure functions) |
| `packages/persistence` | The PostgreSQL schema, migrations and outbox |
| `packages/protocol`, `packages/view-protocol` | API contracts and the UI's permission-filtered view model |
| `packages/data-source-live`, `packages/data-source-mock` | The live API client, and the demo data used by the hosted demo |
| `packages/integrations-github` | Branch push and draft PRs (it can't merge) |
| `packages/runtime-docker-local` | The Docker sandbox runtime and post-run diff checks |
| `services/workflow` | The database scheduler: claims, leases, fencing and budgets |
| `services/verifier` | The independent verifier for the example project's acceptance contract |
| `examples/feedback-board-starter` | A small Express and React app that SelariKru builds features into in the demo |
| `infra/` | The `npx` launcher (`npx.mjs`), `pnpm start` (`start.mjs`) and the dev stack scripts |
| `tools/benchmarks` | The benchmark harness |

`packages/harness-claude` is an optional adapter for running Claude Code as a coding worker. **It is off by default and isn't used in this submission:** with `SELARIKRU_CODING_WORKERS` unset, the runner registers no model worker, and ready tasks wait.

---

## Built during the submission period, and pre-existing work

The submission period began at **1:30 PM PT on 11 Nov 2026**. This repository started on 8 Nov 2026. This section describes v1, the submission; v2 has since removed its browser AI layer.

- **Before the period** (up to commit `336d976`, 11 Nov 2026 11:17 PT; 243 commits):
  - the domain model and route policy;
  - the control API, PostgreSQL schema, scheduler, local runner, verifier and GitHub draft-PR integration;
  - the first Firebase AI Logic adapter and its agents;
  - the Office UI;
  - AI checkpoints on the server.
- **During the period** (`336d976..HEAD`; 81 commits, about 42,000 lines added, excluding the lockfile):
  - **Offline and paused AI work:** checkpoints in the browser, resume after reconnecting, and recovery from network blips.
  - **The hosted demo:** a demo-data build, abuse protection for its cloud calls, a per-tab cloud call cap, a pre-deploy safety check, and a first-visit tour.
  - **Boards › AI calls**, and an honest state when the on-device model is unavailable.
  - **Plan brief:** device formatting (`pmBrief`), a cloud check grounded with Google Search (`pmVerify`), and restricted notes kept off the server.
  - **The Project Manager's errands:** a walking PM that delivers each task, and the new shophouse office floor.
  - **The benchmark:** Gemma 4 on device against Gemini in the cloud.
  - **`npx github:0xhaz/SelariKru` and `pnpm start`,** and the **Run locally** guide on the hosted demo.
  - An accessibility pass, and fixes from review.

**Third-party code:**
- Some files in `apps/control-web` (the pixel-office scene) are adapted from an MIT-licensed project. The licence, the list of adapted files and the attribution are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and [apps/control-web/THIRD_PARTY_NOTICES.md](apps/control-web/THIRD_PARTY_NOTICES.md). Each adapted file also carries a header saying so.
- The bundled fonts are under the SIL Open Font License.

**Tools used to build it:** SelariKru was written with the help of AI coding assistants (Claude Code). In v1, every AI call inside the app went through Firebase AI Logic; v2 removed that layer.

---

## Licence

[Apache License 2.0](LICENSE). Third-party notices are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
