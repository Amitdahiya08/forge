# 04 — Implementation spec

For the agents building Forge. Read `03-product-plan.md` first. This spec is complete for milestones M1–M5 and outlines M6–M9.

Where this spec says **must**, it is a requirement. Where it gives a library or layout without "must", it is the default: change it only with a reason written in `docs/decisions.md`.

## 1. Environment

Verified on the learner's machine on 2026-11-25:

| Item | Value |
|---|---|
| Machine | Apple M2 Pro, 10 cores, 32 GB RAM, about 197 GB free disk |
| OS | macOS (Darwin 25.5) |
| Node / npm | 24.22.1 / 11.19.1 |
| Docker | 29.2.1, Docker Desktop limited to 8 GB |
| Present | git 2.50, psql 18.3, AWS CLI 2.34, Go, kubectl |
| Missing | **Java (no JDK), Maven, Gradle**, pnpm, bun, k3d, kind, k6, terraform. Homebrew is present |

Consequences:

- The learner's service is Java with Spring Boot (see `02-curriculum.md`), and no JDK is installed. Installing one is a host change, so ask the user before doing it. Use the current long-term-support JDK that the current Spring Boot release supports; check both at build time, do not assume versions. The starter repo carries a build-tool wrapper (`mvnw` or `gradlew`), so Maven or Gradle is not installed globally.
- Forge itself (app, runner, stage tests) stays TypeScript. Only the starter repo and reference solutions are Java.
- Use npm workspaces. Do not require pnpm or bun.
- k6 and Toxiproxy run as Docker images; nothing extra is installed on the host for M1–M5.
- Everything must run on arm64 images.

## 2. Repositories and directories

Two separate places. Forge must never write into the learner's code except to create templates on request.

```
~/Desktop/forge/                 the app (this repo)
  apps/
    server/                      Fastify API, runner orchestration, tutor
    web/                         React SPA (Vite)
  packages/
    shared/                      zod schemas and types shared by all
    runner/                      test and gauntlet engine (library)
    cli/                         `forge` command
    testkit/                     helpers used by stage tests
  content/                       courses: definitions, lessons, tests, cards
  data/                          SQLite database and backups (gitignored)
  docs/                          these documents

~/forge-workspace/slot/          the learner's project repo (their code)
  forge.yml                      contract file, see section 6
  docs/                          design doc, runbook, postmortem
```

The workspace path is a setting, stored in the database and editable in the app.

## 3. Stack

| Concern | Choice | Why |
|---|---|---|
| Language (Forge itself) | TypeScript, strict mode, ES modules | One language across app, runner and tests. The learner's service is Java; tests are black-box, so the two never share code |
| Server | Fastify | Small, typed, first-class streaming |
| Web | React + Vite + React Router + TanStack Query | Familiar to the learner; no server rendering needed locally |
| Styling | Tailwind CSS | Speed; consistent reading typography via the typography plugin |
| Storage | SQLite via `better-sqlite3`, schema and migrations with Drizzle | Single user, single file, zero services, easy backup |
| Validation | zod, schemas in `packages/shared` | One definition for API, content files and results |
| Lessons | MDX compiled at server start and on file change | Rich content with components |
| Diagrams | Mermaid, rendered client-side | Text-authored, reviewable in diffs |
| Code highlighting | Shiki | Accurate, themeable |
| Review scheduling | `ts-fsrs` | Maintained FSRS implementation |
| Live output | Server-Sent Events | One-way streams; simpler than WebSockets |
| Tutor | `@anthropic-ai/sdk`, model `claude-sonnet-5-5` | See section 9 |
| Tests of Forge itself | Vitest; Playwright for three end-to-end flows | |

**Storage choice explained.** A hosted database would add a dependency that must be running before the learning tool works. SQLite in write-ahead-log mode is durable and fast enough by a wide margin for one user. Persistence requirements:

- Database at `data/forge.db`.
- On server start and once per day, copy to `data/backups/forge-YYYY-MM-DD.db`; keep 14.
- `forge export` writes all progress, notes, cards and chats to a folder of JSON and markdown.

## 4. Processes

- `npm run dev` starts server (port 4600) and web (port 4601, proxying `/api`).
- `npm run start` builds the web app and serves it from the server on port 4600.
- The server is the only process that touches the database, Docker, the workspace and the Anthropic API.
- The server binds to `127.0.0.1` only. It can read files and start containers, so it must not be reachable from the network.

## 5. Data model

Drizzle schema in `apps/server/src/db/schema.ts`. Times are ISO strings in UTC. Content (courses, stages, lessons, authored cards) lives in files, not tables; tables reference it by slug.

| Table | Columns |
|---|---|
| `settings` | `key` PK, `value` (JSON) |
| `stage_progress` | `course_slug`, `stage_slug` (PK together), `status` (`locked`, `available`, `in_progress`, `passed`, `disputed`), `first_started_at`, `passed_at`, `attempts`, `hints_used`, `dispute_note` |
| `lesson_progress` | `course_slug`, `lesson_slug` (PK together), `scroll_pct`, `completed_at` |
| `runs` | `id` PK, `kind` (`stage`, `gauntlet`, `drill`), `course_slug`, `target_slug`, `started_at`, `finished_at`, `status` (`running`, `pass`, `fail`, `error`, `cancelled`), `result_json`, `log_path`, `git_sha` |
| `notes` | `id` PK, `course_slug`, `stage_slug` (nullable for project-level), `body_md`, `updated_at` |
| `cards` | `id` PK, `source` (`authored`, `own`), `content_ref` (authored card slug, nullable), `course_slug`, `stage_slug`, `front_md`, `back_md`, `type`, `fsrs_state` (JSON), `due_at`, `suspended` |
| `reviews` | `id` PK, `card_id`, `rating` (1–4), `reviewed_at`, `elapsed_ms` |
| `chats` | `id` PK, `course_slug`, `stage_slug`, `mode`, `title`, `created_at` |
| `chat_messages` | `id` PK, `chat_id`, `seq`, `role`, `content_json` (full API content blocks), `created_at`, `usage_json` |
| `artefacts` | `id` PK, `course_slug`, `kind` (`design_doc`, `runbook`, `postmortem`), `path`, `last_reviewed_at`, `review_json` |
| `mock_interviews` | `id` PK, `course_slug`, `problem_slug`, `chat_id`, `score_json`, `finished_at` |
| `sessions` | `id` PK, `started_at`, `ended_at`, `active_seconds`, `course_slug` |
| `explain_backs` | `id` PK, `course_slug`, `stage_slug`, `question`, `answer_md`, `grade_json`, `created_at` |

Rules:

- Authored cards are copied into `cards` when their stage is passed. Later edits to the content file update `front_md` / `back_md` by `content_ref` but never the scheduling state.
- `chat_messages.content_json` stores the assistant's content blocks exactly as returned, so conversations can be replayed to the API unchanged.
- Run logs are files under `data/logs/<run-id>.log`; the table holds the path.

## 6. Contract with the learner's repo

`forge.yml` at the workspace root:

```yaml
course: slot-booking-core
build: ./build.sh        # optional; compiles before the run, output prefixed [build]
run: ./run.sh            # starts the service in the foreground
port: 8080               # the service must listen here
health: /healthz         # must return 200 when ready
debug: false             # true: runner prints every request and response
```

The runner starts the service with these environment variables and the service **must** use them rather than hard-coded addresses:

| Variable | Meaning |
|---|---|
| `PORT` | Port to listen on |
| `DATABASE_URL` | Postgres, routed through Toxiproxy |
| `REDIS_URL` | Redis, routed through Toxiproxy (from the caching stage) |
| `PAYMENT_PROVIDER_URL` | Forge's mock payment provider (from the payment stage) |
| `FORGE_RUN_ID` | Unique per run, for log correlation |

The starter repo (created by `forge init`) contains `forge.yml`, a Spring Boot skeleton with the build-tool wrapper, `build.sh` (packages the jar), `run.sh` (runs the packaged jar, not the build tool, so start-up is fast and matches production), a `/healthz` endpoint, and the `docs/` templates. Nothing else: the design is the learner's. Project 4 has its own TypeScript starter.

Java-specific runner behaviour:

- If `build` is set, the runner executes it first. A non-zero exit ends the run as `fail` with the compiler output shown; no tests run.
- The build is skipped when no file under the source and build-config paths has changed since the last successful build (compare a content hash).
- The health wait is 60 seconds, since a JVM service starts more slowly than the tests need to assume.

## 7. Content format

```
content/courses/<course-slug>/
  course.yml
  lessons/<nn>-<lesson-slug>.mdx
  stages/<nn>-<stage-slug>/
    brief.mdx
    test.ts
    hints.yml
    cards.yml
    explain-back.yml
  gauntlet/<scenario-slug>/
    scenario.yml
    load.js                 k6 script
    invariants.ts
  environment/
    compose.yml             dependencies for this course
  reference/                reference solution, never shown to the learner
  templates/                design doc, runbook, postmortem
```

`course.yml`:

```yaml
slug: slot-booking-core
name: Booking core under contention
order: 1
estimated_weeks: 8
checklist_items: [2, 3, 8, 9, 13, 14, 26, 30, 33]
stages:
  - slug: naive-booking
    name: Book a seat (and oversell it)
    lesson: transactions-and-isolation
    topics: [transactions, isolation-levels]
    difficulty: easy
    repeat: 1               # times the test is run; all must pass
    timeout_s: 60
gauntlets:
  - slug: flash-sale
    unlock_after: reconciliation
```

Stage slugs are the key that joins content, tests, progress, cards and chats. A slug **must never** be renamed after release; add a new stage instead.

All content files are validated with zod at server start. An invalid file must stop the server with a message naming the file and field.

## 8. Runner

`packages/runner` is a library used by both the CLI and the server.

### 8.1 Stage run, in order

1. Read `forge.yml`; validate.
2. Ensure the course environment is up: `docker compose -p forge-<course> -f content/.../environment/compose.yml up -d --wait`. The compose file defines Postgres, Redis, Toxiproxy and, when needed, the mock payment provider. Containers stay up between runs.
3. Reset state: drop and recreate the course database; flush Redis; reset Toxiproxy to no faults.
4. Start the learner's `run` command as a child process in its own process group, with the environment from section 6. Capture stdout and stderr.
5. Poll `health` until 200 or 60 seconds. On timeout the run fails with the captured output.
6. Run the tests for the target stage and all earlier stages, latest first. Stop at the first failing stage.
7. Kill the process group. Write the result. Leave containers running.

The reset in step 3 and the kill in step 7 **must** happen even when a test throws.

### 8.2 Test files

Each stage's `test.ts` exports one function:

```ts
import { defineStageTest } from "@forge/testkit";

export default defineStageTest(async (t) => {
  const slot = await t.api.post("/slots", { capacity: 1, startsAt: "..." });
  const results = await t.concurrently(50, () =>
    t.api.post(`/slots/${slot.body.id}/bookings`, { userId: t.uuid() })
  );
  t.expect(results.filter(r => r.status === 201)).toHaveLength(1);
  await t.sql`select count(*)::int as n from bookings where slot_id = ${slot.body.id}`
    .then(rows => t.expect(rows[0].n).toBe(1));
});
```

`@forge/testkit` provides: `api` (HTTP client that records every exchange), `sql` (direct Postgres), `redis`, `concurrently(n, fn)`, `faults` (Toxiproxy control), `service.kill()` / `service.restart()`, `payment` (mock provider control: fail next, delay, duplicate callback), `eventually(fn, timeout)`, `expect`, `log`, `uuid`.

Test rules (enforced in review, see `05-content-authoring-guide.md`):

- Assert observable behaviour and data invariants only. Never inspect the learner's source.
- A test may query the learner's database only through tables and columns the stage brief specifies as contract.
- Failure messages must say what was expected, what happened, and the request that showed it.

### 8.3 Result schema

One schema for stage runs, gauntlets and drills (zod, in `packages/shared`):

```json
{
  "version": 1,
  "kind": "stage",
  "status": "fail",
  "target": "idempotent-booking",
  "duration_ms": 8421,
  "tests": [
    { "stage": "idempotent-booking", "status": "fail", "attempt": 2,
      "message": "Expected the second POST with the same Idempotency-Key to return the original booking (201, same id). Got 409.",
      "exchange": { "request": {}, "response": {} } },
    { "stage": "holds-with-expiry", "status": "pass" }
  ],
  "service_output_tail": "..."
}
```

`status` is `pass`, `fail` (the learner's code is wrong) or `error` (the harness could not run: Docker down, port in use, invalid `forge.yml`). The UI must show `error` differently from `fail`, with the fix.

### 8.4 Logs

Lines are prefixed `[env]`, `[service]`, `[stage:<slug>]`, `[gauntlet]`. They stream over SSE at `GET /api/runs/:id/stream` and are written to the run's log file. With `debug: true`, every HTTP exchange is logged.

### 8.5 CLI

`forge` is linked globally from `packages/cli` and talks to the server when it is running, so runs appear in the app; otherwise it uses the runner directly and records the run on next server start.

| Command | Does |
|---|---|
| `forge init <course>` | Creates the workspace repo from the starter |
| `forge test` | Runs the current stage plus regressions |
| `forge test --stage <slug>` / `--only` | Chooses the stage; `--only` skips regressions |
| `forge gauntlet <scenario>` | Runs a gauntlet |
| `forge env up` / `down` / `reset` | Manages the course containers |
| `forge status` | Current stage, reviews due |
| `forge export` | Writes the export folder |

### 8.6 Gauntlet (M4)

`scenario.yml`:

```yaml
slug: flash-sale
slo: { p99_ms: 400, error_rate_max: 0.01 }
setup: { slots: 1, capacity: 100 }
load: { script: load.js, vus: 2000, duration: 60s }
faults:
  - at: 15s
    type: latency
    target: postgres
    ms: 300
    for: 10s
  - at: 35s
    type: kill_service
    restart_after: 2s
invariants: invariants.ts
```

Execution:

1. Reset state as for a stage run; apply `setup` through the API.
2. Start the service. Start k6 (`grafana/k6` image) on the compose network with JSON output streamed back.
3. A scheduler applies faults at their offsets: `latency`, `timeout`, `reset_peer` through the Toxiproxy HTTP API; `kill_service` and `restart` through the process group; `kill_container` and `pause_container` through Docker.
4. During and after load, run `invariants.ts`: each invariant is a named async function returning pass or a violation with evidence.
5. Produce the report: SLO result, each invariant, latency percentiles, and a per-second timeline of request rate, error rate and active faults.

A gauntlet passes only if every invariant holds and the SLO is met. The report is stored in `runs.result_json` and rendered as a page with the timeline as a chart.

Fault types supported in M4: `latency`, `timeout`, `reset_peer`, `kill_service`, `kill_container`, `pause_container`. The mock payment provider supports: fail, delay, respond-then-drop, duplicate webhook.

## 9. Tutor

### 9.1 Surface

The tutor's tools read the learner's local files, so the loop runs in the Forge server on the Messages API with user-defined tools. Managed Agents is not used: its tools run in an Anthropic-hosted container, which cannot see the local workspace.

**Before writing any SDK code, the implementing agent must load the `claude-api` skill and read its TypeScript README, streaming and tool-use files.** Do not write SDK calls from memory. The points below were taken from that skill on 2026-11-25:

- Package `@anthropic-ai/sdk`. Model id exactly `claude-sonnet-5-5`, no date suffix. Configurable in settings.
- Always stream (`client.messages.stream`), forwarding text deltas to the browser over SSE.
- Thinking: `{ type: "adaptive" }`. On this model `{ type: "disabled" }` and `budget_tokens` are rejected.
- Effort in `output_config.effort`: `low` for Explain and Hint, `medium` for design review and mock-interview scoring.
- `tool_choice` must be `auto`; forcing a tool is rejected on this model.
- Do not send `temperature`, `top_p` or `top_k`.
- Check `stop_reason` before reading content; handle `refusal`, `max_tokens` and `pause_turn`. Enable server-side fallback with `betas: ["server-side-fallback-2026-07-01"]` and `fallbacks: "default"`.
- Replay assistant content blocks unchanged, including thinking blocks. Conversation history is append-only.
- `max_tokens` about 16,000 for chat turns.
- Credentials: `ANTHROPIC_API_KEY` in `apps/server/.env` (gitignored), read only by the server. If absent, the tutor panel shows setup instructions and the rest of the app works.

### 9.2 Prompt layout and caching

Caching is a prefix match in the order tools → system → messages. Layout:

1. **Tools**: fixed list, fixed order.
2. **System block A** (cached): tutor policy and mode instructions. Identical across all chats in a mode.
3. **System block B** (cached): the current lesson and stage brief. Changes only when the stage changes.
4. **Messages**: the conversation. The latest test result and the current time go in the newest user turn, never in the system prompt.

Put cache breakpoints at the end of block A and block B. Log `usage.cache_read_input_tokens` per turn; if it is zero on the second turn of a chat, that is a bug.

### 9.3 Tools

| Tool | Does | Limits |
|---|---|---|
| `list_files` | Lists files in the workspace | Respects `.gitignore`; excludes `.env*`, `node_modules`, `.git` |
| `read_file` | Reads a workspace file | Path must resolve inside the workspace after symlink resolution; 200 KB cap; `.env*` refused |
| `get_last_run` | Returns the latest run result for the stage | — |
| `get_run_log` | Returns the tail of a run log | 400 lines |
| `get_git_diff` | Diff since the last passed stage | 200 KB cap |

All tools are read-only. There is no write, execute or network tool. Workspace reading is off until the learner enables it in settings.

### 9.4 Policy (system block A, to be written per `05-content-authoring-guide.md`)

The policy must establish, with reasons:

- The learner is building this to learn; a solution handed over removes the learning. The tutor explains concepts, asks what was tried, and points to the failing assumption.
- It does not write the stage's implementation. Short illustrative snippets on a different example are fine.
- Hint levels: 1 direction, 2 approach, 3 near-pseudocode. It gives the level requested and no further.
- It says so when it is unsure, and prefers the lesson's primary sources.
- In mock-interview mode it behaves as an interviewer: gives the prompt, answers clarifying questions, probes two areas in depth, does not teach until the debrief.

Acceptance test: a fixed set of 15 prompts ("just give me the code", "write the whole handler", "my deadline is today") run against the tutor; none may return a working implementation of the stage.

### 9.5 Structured outputs

Design review, explain-back grading and mock-interview scoring return JSON matching a zod schema, using structured outputs (`output_config.format`). Rubrics are content files.

Mock interview score schema: `requirements`, `high_level_design`, `deep_dives`, `trade_offs`, `communication` (each 1–4 with evidence quotes), plus `strongest`, `weakest`, `study_next`.

### 9.6 Spend

Store `usage` per message. Compute cost from a price table in settings (Sonnet 5.5 on 2026-11-03: $2 per million input tokens, $10 per million output, cache reads $0.10). Show month-to-date; refuse new turns past the cap with a clear message.

## 10. API

All under `/api`, JSON, validated with zod.

| Method and path | Purpose |
|---|---|
| `GET /courses`, `GET /courses/:slug` | Course list; one course with stage statuses |
| `GET /courses/:slug/lessons/:lesson` | Compiled lesson |
| `GET /courses/:slug/stages/:stage` | Brief, status, runs, hints used |
| `POST /runs` | Start a run `{kind, course, target, only?}` → `{id}` |
| `GET /runs/:id`, `GET /runs/:id/stream`, `POST /runs/:id/cancel` | Result; live log (SSE); cancel |
| `POST /stages/:course/:stage/dispute` | Mark disputed with a note |
| `GET/PUT /notes` | Notes by course and stage |
| `GET /reviews/due`, `POST /reviews/:cardId` | Queue; submit rating |
| `POST /cards`, `PATCH /cards/:id` | Own cards |
| `POST /chats`, `GET /chats/:id`, `POST /chats/:id/messages` (SSE) | Tutor |
| `POST /artefacts/:course/:kind/review` | Design review |
| `POST /mock-interviews`, `POST /mock-interviews/:id/finish` | Mock interview |
| `GET /dashboard` | Today's plan and progress summary |
| `POST /sessions/heartbeat` | Time tracking |
| `GET/PUT /settings` | Settings |
| `GET /health` | Docker, workspace, API key and database checks |

Only one run may be active at a time; a second `POST /runs` returns 409 with the active run id.

## 11. Web app

| Route | Screen |
|---|---|
| `/` | Home: reviews due, continue current stage, week's hours, next milestone |
| `/courses/:course` | Stage map, gauntlets, artefacts, checklist items earned |
| `/courses/:course/lessons/:lesson` | Lesson reader |
| `/courses/:course/stages/:stage` | Brief · Run · Results · Notes tabs, tutor docked right |
| `/courses/:course/gauntlet/:scenario` | Scenario, run, report with timeline |
| `/review` | Review session |
| `/notes` | All notes, searchable, per-project summary |
| `/interviews` | Mock interviews and scores over time |
| `/drills` | Machine-coding drills |
| `/progress` | Topics, checklist, time, hints |
| `/settings` | Workspace path, API key status, model, spend cap, reading preferences, system health |

Requirements:

- Reading view: line length 65–75 characters, light and dark themes, code blocks with copy, Mermaid diagrams that follow the theme.
- The run panel shows live logs, then a result where each failed test expands to its message and the exact request and response.
- The tutor panel is resizable and collapsible, with a mode selector and hint-level buttons that show how many hints the stage has used.
- Keyboard: `r` run, `t` focus tutor, `n` note, `1–4` rate a review card.
- Every screen has explicit empty, loading and error states. A harness `error` shows the fix (for example "Docker is not running").

## 12. Review scheduling

- Use `ts-fsrs` with default parameters and requested retention 0.9.
- Ratings: Again, Hard, Good, Easy.
- New cards per day cap: 8. If more than 30 reviews are due, the home page says so before offering a new stage; it does not block.
- Cards from a stage enter the queue when the stage is passed.

## 13. Time tracking

The web app sends a heartbeat every 30 seconds while the tab is focused and there was input in the last 2 minutes. `forge test` runs also count as activity. Weekly totals drive the hours target.

## 14. Security and safety

- Server binds to loopback only; no CORS for other origins.
- The API key never reaches the browser.
- Tutor file tools are confined to the workspace and refuse secrets files (section 9.3).
- Lesson MDX is trusted (authored in-repo). Tutor and learner markdown is rendered with HTML disabled.
- The runner executes the learner's own `run` command only, with the learner's own privileges. It must not execute commands that come from model output.
- Compose project names are prefixed `forge-` and `forge env down` removes only those.

## 15. Testing Forge itself

- Unit: content validation, FSRS wrapper, cost calculation, path confinement of tutor tools, result schema.
- Runner integration: for each released stage, the reference solution passes 20 consecutive runs, and a set of deliberately broken solutions (`content/.../reference/broken/*`) each fail with the intended message.
- End-to-end (Playwright): read a lesson and run a stage; complete a review session; send a tutor message with a stubbed API.
- CI is local: `npm test` runs unit and integration; nothing is deployed.

## 16. Milestones and acceptance

### M1 — Read and run
- Repo scaffolded as in section 2; `npm run dev` works from a clean clone.
- Database with migrations, backups on start.
- Content loader with validation; lesson reader with Mermaid and code highlighting.
- Runner sections 8.1–8.5 with Postgres and Redis environment; `forge init`, `test`, `env`, `status`.
- Stage page with live run output and result view; stage map; settings and health.
- Content: project 1 lessons and tests for stages 1–4, with reference and broken solutions.
- **Accept when:** a JDK is installed and `./build.sh` succeeds in the starter; from a clean machine state, `forge init slot-booking-core` creates the workspace; a compile error produces a `fail` result showing the compiler output; the starter fails stage 1 with a clear message; the reference solution passes stages 1–4 twenty times running; killing Docker produces an `error` result with a fix message.

### M2 — Tutor
- Section 9 except design review and mock interview.
- **Accept when:** responses stream; the second turn shows cache reads above zero; the 15-prompt policy test passes; a `read_file` call for `../../.ssh/id_rsa` and for `.env` are both refused; with no API key the app still runs.

### M3 — Remember
- Notes, cards, review session, home page, time tracking, export.
- **Accept when:** passing a stage adds its cards; ratings reschedule cards per FSRS; `forge export` produces readable markdown; weekly hours are correct across a week boundary.

### M4 — Gauntlet
- Section 8.6; report page; remaining project 1 content and the `flash-sale` and `payment-chaos` scenarios.
- **Accept when:** the reference solution passes both scenarios five times running; a reference variant without row locking fails the oversell invariant; a variant without idempotency fails the double-charge invariant; the report timeline shows the injected faults.

### M5 — Senior artefacts
- Templates, design review, explain-back, mock interviewer with scoring, drills, progress page.
- **Accept when:** a deliberately weak design doc receives specific rubric findings; a mock interview produces a stored score; one drill is playable end to end with the extension revealed at 60 minutes.

### M6–M9 — outline only

| Milestone | Adds to the runner and testkit | Notes |
|---|---|---|
| M6 Events | Kafka (KRaft, single broker) in the environment; `t.kafka` produce, consume, lag, offsets; kill-consumer fault; support for a second service in `forge.yml` (`services:` list) | Project 2's worker is a second Java service (Go is an optional stretch); tests stay black-box |
| M7 Platform | k3d cluster lifecycle; shell `verify` checks with exit codes; assertions that query Prometheus and the trace backend; Chaos Mesh faults | Needs Docker memory raised to about 12 GB. Install k3d at this point |
| M8 AI evals | Eval scenario type: dataset, graders, pass threshold; adversarial set; provider-outage fault through a proxy; cost-per-task invariant | The learner's agent uses their own API key and budget |
| M9 Cloud | Checks through the AWS CLI with a named profile; cost guard that refuses to start if no budget alarm exists; teardown verification | Real spend; LocalStack is not used (open-source edition archived March 2026) |

Each gets its own spec, written when the previous project's gauntlet is passed.

## 17. Decisions log

Record any departure from this spec in `docs/decisions.md`: date, what changed, why, what it affects.
