# Build status and handoff

Last updated 2026-12-09 (see "Update 2026-12-09" below; the rest of the file describes the 2026-11-26 state). Written for the next agent who builds Forge. It records what exists, how it was checked, what has not been checked, and what to do next. Read `00-START-HERE.md` first, then this file. Read `decisions.md` before changing anything. It records every place the build departs from the spec, D-001 to D-020.

## Update 2026-12-09

Added since 2026-11-26 (decisions D-021 to D-027):

| Change | State | Evidence |
|---|---|---|
| **Python + Django track** for project 1 (`starter/python-django/`, `reference/python-django/solution/`); the Java material moved to `starter/java-spring/` and `reference/java-spring/` | Done | Python reference 20/20 (mean 88.8 s per run); flash-sale 5/5 (errors 2.4–2.6%, p99 1.8–2.4 s); payment-chaos 5/5 (errors 3.0–3.3%, p99 230–290 ms). Java gate re-run after the move: see below |
| Python versions of the stack-specific lesson, brief, hint, card and explain-back content | Done for all 10 stages | `npm run content:check` clean; Django claims checked against the Django 6.1 docs |
| Recall notes for all 10 chapters; chapter progress meter; recall page | Done | 39 unit tests pass; checked in Chrome |
| Name and level on the welcome screen; greetings; beginner start guide and chapter primers | Done | Checked in Chrome (lesson, start page); the welcome screen itself was not clicked through |
| Interview emphasis (`<Interview>`) and sourced company signals on 4 lessons | Done | Sources in `content/interview-signals.yml` |
| Select text to ask ChatGPT or Claude | Done | Checked in Chrome; the `?q=` link formats are undocumented and may need Enter pressed |
| Catalogue: tracks per project; project 4 needs only project 1 | Done | `07-language-tracks.md` |
| README for people, AGENTS.md (and CLAUDE.md) for AI agents | Done | — |

Still not done: M2 (tutor), M3 (cards and review), M5; projects 2–6 have no content. Their language plans are in `07-language-tracks.md`.

## Where things stand

| Milestone / package | State | Evidence |
|---|---|---|
| **M1 Read and run** (A–E) | Done, accepted | All the M1 acceptance checks in `04` §16 were run and passed (see "Acceptance results") |
| **M4 Gauntlet** (H) + **I** (project 1 stages 5–10, both scenarios) | Done, accepted | Reference solution ×5 on each scenario; the invariant-breaking variants fail as required; the timeline shows fault bands |
| **M2 Tutor** (F) | **Not started** | — |
| **M3 Remember** (G): notes, cards, FSRS, home, time tracking, export | **Not started**. The tables were created early (D-012) and `cards.yml` exists for all 10 stages, but no scheduling, review UI or export exists yet | — |
| **M5 Senior artefacts** (J) | **Not started**. `explain-back.yml` exists per stage; `templates/` exists in the course | — |
| M6–M9 | Outline only in the spec | — |

M4 was built before M2 and M3 because the user asked to finish project 1. The build order in `00-START-HERE.md` is otherwise unchanged. **The suggested next step is M2 (tutor), then M3.** Load the `claude-api` skill before writing any Anthropic SDK code (rule 5).

Projects 2–6 appear on the home page as locked entries from `content/catalog.yml`, with an overview page for each (tech stack and skills, like a course listing). They have no content.

## Machine state (as left)

These facts are about the current machine. Check them again before relying on them.

- **JDK:** `openjdk@25` from Homebrew at `/opt/homebrew/opt/openjdk@25`. The user approved installing it. Spring Boot 4.2.0 (D-001).
- **Docker Desktop:** limited to 8 GB. The compose project is `forge-slot-booking-core` (postgres:18-alpine, redis:8-alpine, toxiproxy 2.12.0). Gauntlets also pull `grafana/k6:1.4.2`.
- **Fixed host ports** (D-002): Postgres 54329 (direct) and 54330 (through Toxiproxy); Redis 63799 and 63800; Toxiproxy API 58474; mock payment provider 58480, which runs inside the Forge process (D-016).
- **Forge dev server** last ran as `FORGE_PORT=4700 FORGE_WEB_PORT=4701 npm run dev`, with the app at http://127.0.0.1:4701. The defaults are 4600 and 4601. The CLI finds the server through `data/server.json`.
- **Port 8080 belongs to another app of the user's.** Do not stop it. The learner's **service port is 8081**, set in Settings (`settings.service_port`, D-013). The release gate uses 8091.
- **Learner workspace:** `~/forge-workspace/slot`, created by `forge init`. It holds the learner's own work, which has only passed stage 1 so far. **Never write there** except through `forge init`.
- **Learner database:** `data/forge.db`. The reference-solution runs were removed from it, so it holds only the learner's runs. Do not run the reference against the learner's workspace or database. Use `npm run gate`, which builds under `data/gate/`.
- **Git:** the folder is not a git repository and nothing has been committed. Do not commit unless the user asks.
- **Stray file:** `a.out` at the repo root holds one line of shell error output from an earlier `psql` command. It is safe to delete, but ask the user first.

## Architecture in one page

```
apps/server      Fastify on 127.0.0.1, SQLite (better-sqlite3 + Drizzle), content loader + MDX compile, RunManager, SSE log stream
apps/web         React 19, Vite 8, React Router 7, TanStack Query, Tailwind 4; pages: Home, Project, CourseMap, Lesson, Stage, Gauntlet, Settings
packages/shared  zod schemas: forge.yml, course/catalog/scenario content, RunResult + GauntletReport, settings, API bodies
packages/runner  env (compose up/reset), build (skipped by content hash), service process group, stage-run, gauntlet-run, payment-provider
packages/testkit what tests import: api, sql, redis, faults (Toxiproxy incl. hang), dbStatements, payment control, concurrently, eventually, defineInvariants
packages/cli     `forge` init | test | env | status | gauntlet; talks to the server, or runs directly and leaves runs in data/pending-runs/
content/         catalog.yml; courses/slot-booking-core/{course.yml, environment, lessons, stages, gauntlet, starter, reference, templates}
scripts/         release-gate.ts, content-check.ts, lesson-check.ts
```

Key flows:

- **Stage run:** the runner resets the database and Redis, starts the mock provider, builds the service (skipped if the hash is unchanged), starts it with `PORT`, the JDBC and Redis variables and `PAYMENT_PROVIDER_URL`, then waits up to 60 s for `/healthz`. It then runs the chosen stage and every earlier stage, each `repeat` times, writes a RunResult and kills the whole process group.
- **Gauntlet run:** a stage-style startup, then k6 in Docker (reaching the service through `host.docker.internal`). Faults follow the scenario's schedule: Toxiproxy toxics, service kills, docker kill or pause, and random payment faults. After the load it waits for webhooks, calls `POST /admin/reconcile`, then checks the invariants. The report has SLO tiles, a per-second timeline with fault bands, invariant results and a per-endpoint table.
- **Progress:** only graded runs (pass or fail) count as attempts. Harness errors do not count (D-015).

## Project 1 content (`content/courses/slot-booking-core`)

| # | Stage | Lesson | Repeat |
|---|---|---|---|
| 1 | slots-crud | schema and constraints | — |
| 2 | naive-booking | transactions and isolation | — |
| 3 | no-oversell | row locks vs optimistic | 5 |
| 4 | holds-with-expiry | reservation holds (`HOLD_TTL_SECONDS=2` via `service_env`) | 5 |
| 5 | idempotent-booking | idempotency keys | 5 |
| 6 | payment-state-machine | payment state machines | 3 |
| 7 | cached-availability | caching and stampedes (statement count through pg_stat_statements, D-017) | 3 |
| 8 | hold-rate-limit | rate limiting | 3 |
| 9 | pool-and-timeouts | pools and timeouts (Toxiproxy hang; runs once, D-019) | 1 |
| 10 | reconciliation | reconciliation jobs (service killed mid-payment) | 2 |

Each stage has `brief.mdx`, `test.ts`, `hints.yml`, `cards.yml` (5 cards) and `explain-back.yml` (2 questions). Shared helpers are in `stages/_shared/slot-api.ts`. Each stage has 2 or 3 broken variants.

The gauntlets are in `gauntlet/{flash-sale,payment-chaos}`, each with `scenario.yml`, `load.js` and `invariants.ts`. The shared invariants are in `gauntlet/_shared/slot-invariants.ts`: no-oversell, charged-at-most-once (refunded duplicates still count), every-charge-has-one-booking and no-stuck-payments. The SLO error budget is 8%, and the p99 targets are 2.5 s for flash-sale and 3 s for payment-chaos.

The reference material is in `reference/`:

- `solution/` is an overlay on the starter. The release gate builds starter plus overlay.
- `broken/` holds 26 variants generated by `make-variants.py` (D-020). Re-run that script after any change to the reference.
- `alternatives/` holds one alternative design (SERIALIZABLE with retry).
- `gauntlet-gate.yml` lists the variants that must break each invariant.

## Acceptance results (last run 2026-11-25 to 26)

| Check | Result |
|---|---|
| M1: JDK installed, `./build.sh` succeeds in the starter | Pass |
| M1: `forge init slot-booking-core` from a clean state | Pass |
| M1: a compile error gives `fail` with the compiler output | Pass |
| M1: the starter fails stage 1 with a clear message | Pass |
| M1: Docker killed gives `error` with a fix message | Pass. Docker Desktop was quit and restarted, with the user's permission |
| Reference, stages 1–10 | **20/20 in a row**, about 73 s per run |
| Broken variants | **26/26** fail at their intended stage with the intended message |
| Alternative design | Passes all 10 stages |
| Reference ×5 on flash-sale | 5/5: errors 3.7–4.0%, p99 0.9–1.3 s |
| Reference ×5 on payment-chaos | 5/5: errors 4.7–5.1%, p99 about 260 ms |
| Variant without row locks | Fails no-oversell: 102 bookings for 100 seats |
| Variant without provider idempotency | Fails charged-at-most-once: 22 payments charged twice |
| `npm run typecheck`, `npm test` (23 tests), `npm run content:check` | Clean |
| Gauntlet report in the browser (Chrome DevTools MCP) | Checked: tooltip, fault bands, table view |

## Not verified, or known gaps

- **No second-agent content review** has been done against `05-content-authoring-guide.md` for any lesson. Lessons 5–10 were written by subagents that ran every query or program they quote. Those figures were spot-checked against the raw output, but no full review has been done.
- **Lesson 5** links two Spring pages inline on top of its three listed sources. **Lesson 9** names the HikariCP property keys, which may give away part of stage 9. Trimming either is a matter of judgement.
- No real-world incidents are cited in "Why it matters", because none could be verified. Plain scenarios are used instead.
- **No Playwright or other end-to-end UI tests exist.** The UI was checked by hand in Chrome through the DevTools MCP.
- `npm run dev` "from a clean clone" was not tested in a fresh directory, because the folder is not a git repository.
- Gauntlet timings depend on the machine. The SLO margins have been measured only on this Mac with 8 GB for Docker.

## Rules learned in this build (keep them)

- Mermaid: no `;` inside message text. The MDX compiler rejects it, and the client parses each diagram before rendering it.
- YAML frontmatter values that contain a colon must be quoted. The loader reports these with the file name instead of crashing.
- Stage tests that kill or restart the service must wait on `payment.requestCount()` or a similar signal, not a fixed sleep.
- The reference maps `TransactionException` to 503, because a hung database otherwise surfaces as a 500.
- The k6 load scripts back off for 1 s after a failure. Without that, connection-refused loops during a 3 s restart inflate the error rate.
- When changing the reference solution, re-run `make-variants.py`, then `npm run gate -- --runs 20`, then the gauntlet gate.

## Before you start the next milestone

1. Check that Docker is running (`docker info`) and that `java -version` reports 25.
2. Run `npm run typecheck && npm test && npm run content:check`.
3. Read the milestone's section in `04-implementation-spec.md` (M2 is §9; M3 is in §16 and the notes and cards sections) and its acceptance line in §16.
4. Before departing from the spec, write the change and the reason in `decisions.md` (the next entry is D-021).
5. When the milestone is done, update this file: the status table, the acceptance results and the gaps.
