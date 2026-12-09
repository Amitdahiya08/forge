# 07: Language tracks (Java + Spring Boot, Python + Django)

Written 2026-12-09. This doc covers what had to change so that a learner can build Slot in Python + Django as well as Java + Spring Boot, what is still to do for projects 2 and 4, and how project 4 was made independent of project 3. The decisions behind it are D-021 to D-025 in `decisions.md`.

## The short version

Forge grades the learner's service from outside, with HTTP requests, SQL queries against Postgres, Redis reads and injected faults. **Most of the platform does not care what language the service is written in.** The language-specific parts are:

1. the starter repository the learner begins from,
2. the reference solution that proves each stage can be passed,
3. how the runner builds and starts the service, and which toolchain the health check looks for,
4. a minority of the teaching content (code snippets, framework pitfalls, library settings).

## What is language-neutral already (no change needed)

| Part | Why it is neutral |
|---|---|
| Stage tests (`stages/*/test.ts`) and `packages/testkit` | Black-box: HTTP, SQL against the contract tables, Redis, Toxiproxy faults, the mock payment provider |
| Gauntlets (`gauntlet/*`): k6 load, faults, invariants | Same: they talk to the service over HTTP and read Postgres |
| Runner orchestration: environment, reset, process group, health wait, result schema | Runs whatever `forge.yml` names in `build` and `run` |
| The concepts in lessons: SQL, isolation, locks, idempotency, state machines, caching, rate limiting, reconciliation | These are about Postgres, Redis and HTTP, not the language |
| Recall notes, cards, explain-back questions (mostly) | Same |

## Project 1: what was rewritten or added

| Area | Change | Files |
|---|---|---|
| Course definition | `tracks:` list (id, name, language, toolchain); the first is the default | `content/courses/slot-booking-core/course.yml`, `packages/shared/src/content.ts` |
| Starters | Java starter moved to `starter/java-spring/`; new `starter/python-django/` (Django, psycopg 3, gunicorn, uv) | `content/courses/slot-booking-core/starter/*` |
| Reference material | Java moved to `reference/java-spring/` (solution, broken variants, alternatives, `make-variants.py`, gauntlet gate); new `reference/python-django/solution/` | `content/courses/slot-booking-core/reference/*` |
| `forge.yml` | Optional `track:` (which track this workspace is) and `build_inputs:` (what triggers a rebuild; `["."]` for Python) | `packages/shared/src/forge-yml.ts` |
| Runner | One environment builder for every track: `DATABASE_URL`, the JDBC form, and libpq's `PG*` variables; `JAVA_HOME` only for Java; `PYTHONUNBUFFERED` for Python. Rebuild hashing skips `.venv`, `__pycache__`, `docs` and similar, and notices a deleted virtualenv | `packages/runner/src/service-env.ts`, `build.ts`, `python.ts` |
| Init | `forge init <course> --track <id>` and `POST /api/init {track}` copy `starter/<track>/` | `packages/runner/src/init.ts`, `packages/cli/src/main.ts`, `apps/server/src/app.ts` |
| Health check | "toolchain" check: JDK for Java, `uv` for Python; warns when the workspace's track differs from the chosen one | `apps/server/src/health.ts` |
| Settings and UI | `track` setting, chosen on the welcome screen or in Settings | `packages/shared/src/settings.ts`, `apps/web/src/components/Welcome.tsx`, `pages/Settings.tsx` |
| Release gate | `npm run gate -- --track python-django` | `scripts/release-gate.ts` |
| Lessons and briefs | Stack-specific passages wrapped in `<Java>` and `<Python>` blocks; the reader sees only their track's | `lessons/*.mdx`, `stages/*/brief.mdx`, `apps/web/src/components/Mdx.tsx` |
| Hints | Optional `tracks: { python-django: {...} }` overrides per hint level | `stages/*/hints.yml` |
| Cards and explain-back | Optional `track:` per card or question; Python counterparts for Java-only ones | `stages/*/cards.yml`, `stages/*/explain-back.yml` |

The hardest stage to port was stage 9 (pools and timeouts): JDBC has a socket read timeout, but libpq (which psycopg uses) has none on macOS. How the Django reference meets the "503 within 3 seconds when the database hangs" contract is recorded in D-023.

Not done for Python, deliberately: broken variants and alternative designs. They exist to prove that the **tests** catch mistakes, and the tests are shared by both tracks, so the Java variants already prove it (D-022).

## Project 2 (event-driven pipeline): what each track will need

Project 2 has no content in any language yet, so nothing has to be rewritten. It has to be **written for both tracks from the start**. Per track:

| Need | Java + Spring Boot | Python + Django |
|---|---|---|
| Kafka producer and consumer | Spring for Apache Kafka, or the plain Kafka client | `confluent-kafka` (librdkafka) |
| Outbox relay (polls the outbox table, publishes, marks sent) | `@Scheduled` or a dedicated thread | A management command run as its own process, or a thread started from `AppConfig.ready()` |
| Idempotent consumer | Unique key on processed message id, inside the same transaction as the effect | Same, with `transaction.atomic()` and `IntegrityError` |
| Second deployable (notification service) | A second Spring Boot app | A second small Django (or plain Python) service |
| Delayed jobs for hold expiry | Scheduled executor or a delay topic | Same idea; Celery is not needed and would hide the lesson |

What stays shared: the Kafka broker in the course environment (KRaft, one broker), the testkit additions (read a topic, produce a poison message, read consumer-group lag), every stage test, the gauntlet (consumer killed mid-batch, broker restart, replay) and the concepts in every lesson.

To build project 2, follow the project 1 pattern: `course.yml` with both tracks, `starter/<track>/` and `reference/<track>/solution/` for each, and pass the release gate once per track.

## Project 4 (AI operations agent): TypeScript or Python, and no dependency on project 3

**Language.** The agent is a separate program from Slot. It calls Slot's HTTP API through tools, so its language is independent of the learner's project 1 track: a Python agent can drive a Java Slot. The project offers TypeScript or Python. Both have official Anthropic SDKs with streaming and tool use. Grading should stay black-box: run the agent through a small CLI or HTTP contract (question in, answer and tool calls out) against the eval set, so the graders do not care about the language either.

**Independence from project 3.** Nothing in project 4's stages needs Kubernetes, Helm, CI or the observability stack:

| Project 4 needs | Comes from |
|---|---|
| Slot's API to act on (look up, rebook, refund) | Project 1 |
| Runbooks and postmortems to search | Project 1's deliverables (plus project 2's if done) |
| Traces of model and tool calls | Built inside project 4 itself (stage 5) |
| A provider-outage drill | A proxy in front of the model API, built for project 4 |

So the catalogue now lists project 4 as requiring only project 1 (`requires: [1]`), and its prerequisites say projects 2 and 3 are optional. If a learner did project 3, an optional extension can add a tool that queries their Prometheus. It should not be a stage.

**Knock-on effect to watch.** Project 5 (AWS) runs containers. A learner who skips project 3 will need a minimal Dockerfile there, so project 5's first stage should include one rather than assume it.
