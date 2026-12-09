# 02 — Curriculum

The learner: 1.5 years' experience, React + Node/Express + Postgres/BigQuery, 8–10 hours a week alongside a full-time job. Target: senior-level capability in about 12 months. Evidence for every choice is in `01-research-findings.md`.

## Principles

1. **One system, taken to production.** Projects 1–5 all extend the same codebase. Nothing is thrown away, and setup cost is paid once.
2. **Few projects, many topics each.** Six projects cover about 60 topics. There is no topic-by-topic syllabus.
3. **Built, then broken.** Every project ends in a gauntlet: load, injected failures, and a drill. Passing the gauntlet is what "done" means.
4. **Senior artefacts, not only code.** Each project produces a design doc, a runbook and a postmortem.
5. **Use it three times.** Each core idea is met when building, again under failure in the gauntlet, and again in spaced recall and a mock interview.
6. **The tutor explains; the learner builds.** AI help that writes the solution removes the learning (see findings, section 4).

## The system: Slot

A booking platform for time-slotted experiences (tours, attractions): limited seats per slot, holds, payment, confirmation, notifications. It is the "booking with contention" and "payments with idempotency" interview problems, and it is close to the learner's day job, so what is learned transfers directly.

**Languages** (decided by the learner, 2026-11-25):

- **Java with Spring Boot** for Slot itself: projects 1, 2, 3 and 5, and all machine-coding drills. The learner already reads and writes it comfortably, so the hard concepts are not competing with the language. Java's explicit concurrency (threads, pools, locks) also teaches contention more directly than a single-threaded runtime, and it is a safe choice for machine-coding rounds.
- **TypeScript** for project 4, the AI agent. The learner writes TypeScript at work but is unsure what idiomatic code looks like, so in this project the tutor also reviews code for idiom, not only correctness.
- **Go** is not in the core plan. Writing project 2's worker in Go is an optional stretch.

All tests are black-box over the network, so the language affects only the starter repo and reference solutions.

## The loop inside every project

| Phase | What happens | Output |
|---|---|---|
| Brief | Read the scenario and requirements; write a short design doc before coding | Design doc v1 |
| Stages | 8–12 stages. Each: short lesson → build → automated tests | Passing stages |
| Gauntlet | Load test, fault injection, failure drill against stated SLOs | Gauntlet report |
| Write-up | Update design doc with what changed and why; runbook; postmortem of one drill | Three documents |
| Recall | Own short notes; review cards scheduled over following weeks | Notes, cards |
| Mock | System design interview on this problem with the tutor as interviewer | Scored transcript |

## Projects

### Project 1 — Booking core under contention (8 weeks)

Build the booking API so that it never oversells, never double-charges, and stays up under a spike.

- **Language:** Java + Spring Boot, or Python + Django (D-021). Project 2 follows the same track.

- **Topics (12):** schema design; indexes and `EXPLAIN`; transactions and isolation levels; row locks vs optimistic concurrency; reservation holds with expiry; idempotency keys; payment state machine; Redis caching and stampede protection; rate limiting; connection pooling; API design (pagination, errors, versioning); structured logging.
- **Stages:** data model and CRUD → naive booking (and watch it oversell) → fix with locking → holds with expiry → idempotent booking → payment state machine with a flaky mock provider → caching availability → rate limiter → pooling and timeouts → reconciliation job.
- **Gauntlet:** 10,000 users for 100 seats with zero oversell; process killed mid-payment with no lost or duplicate charge; client retry storm; database restart; p99 latency target.
- **Checklist items:** 2, 3, 8, 9, 13, 14, 26, 30, 33.
- **Interview problems covered:** ticket booking, flash sale, rate limiter, payment system.

### Project 2 — Event-driven pipeline (7 weeks)

Move confirmations, notifications and expiry off the request path, without losing or duplicating anything.

- **Topics (10):** Kafka partitions, keys and consumer groups; transactional outbox; at-least-once delivery with idempotent consumers; ordering; retries and dead-letter queues; sagas and compensation; backpressure and lag; schema evolution; scheduled jobs; splitting out a second service.
- **Stages:** outbox table and relay → first consumer → idempotent consumer → retry and dead-letter → notification service as a separate deployable → saga for booking–payment–confirm → delayed jobs for hold expiry → schema change without downtime.
- **Optional stretch:** write the notification service in Go.
- **Gauntlet:** consumer killed mid-batch with no loss and no duplicate effect; poison message; broker restart; lag alert fires; replay from an old offset is harmless.
- **Checklist items:** 3, 6, 30, 34.
- **Interview problems covered:** notification system, job scheduler, message queue internals.

### Project 3 — Ship it: containers, Kubernetes, CI/CD, observability (8 weeks)

Deploy projects 1 and 2 to a local Kubernetes cluster and operate them.

- **Topics (12):** Dockerfiles and image layers; Kubernetes deployments, services, config, secrets; probes; requests, limits and autoscaling; Helm; GitHub Actions pipeline; rolling and canary deploys with rollback; backward-compatible migrations; OpenTelemetry tracing; Prometheus metrics and Grafana dashboards; SLOs and burn-rate alerts; graceful shutdown.
- **Stages:** lean images → cluster up, services deployed → probes and graceful shutdown → metrics and dashboard → tracing across HTTP and Kafka → SLO and alerts → CI pipeline → canary and automatic rollback → autoscaling → migration during deploy.
- **Gauntlet:** pods killed under load with SLO held; injected network latency; bad release rolled back automatically; a game day where the fault is unknown and must be diagnosed from telemetry alone; postmortem.
- **Checklist items:** 1, 4, 5, 7, 10, 11, 15–23, 25, 34, 35.
- **Interview problems covered:** "how would you deploy and monitor this" follow-ups, which is where senior candidates are separated.

### Project 4 — AI operations agent (8 weeks)

Build a support and operations agent for Slot: it answers customer questions, takes actions through tools (look up, rebook, refund within policy), and helps on-call by searching the runbooks and postmortems written in earlier projects.

- **Language:** TypeScript or Python (D-021). Every stage ends with a tutor review of the code for idiom: types, error handling, async patterns, module structure.
- **Depends on:** project 1 only. The agent acts through Slot's API and searches project 1's runbooks and postmortems (plus project 2's if done). Project 3 can be skipped (D-025).
- **Topics (11):** model API and streaming; tool design; the agent loop built by hand; workflows vs agents; context engineering; retrieval (chunking, hybrid search, reranking); evals from error analysis; LLM judges validated against own labels; prompt caching and cost budgets; tracing for model calls; guardrails and prompt injection.
- **Stages:** single call with tools → agent loop → tools over the Slot API with permissions → retrieval over runbooks → trace everything → build an eval set from real failures → judge and CI eval gate → cost and latency budget → injection defences → human approval for risky actions.
- **Gauntlet:** eval suite must pass at a stated rate; adversarial prompt set; model provider outage and rate-limit drill; cost per resolved task under budget.
- **Interview and market value:** this is the AI engineer and forward-deployed skill set, built against a real system the learner understands.

### Project 5 — AWS with infrastructure as code (5 weeks)

Put Slot on real cloud infrastructure, from code, and tear it down again.

- **Topics (9):** VPC, subnets and security groups; IAM least privilege; managed Postgres with backups and point-in-time recovery; container hosting; load balancer and TLS; secrets manager; Terraform state and modules; cost budgets; disaster recovery.
- **Gauntlet:** destroy and recreate everything from code; restore the database to a point in time; simulate an availability-zone loss; produce a cost report.
- **Checklist items:** 7, 24, 25, 28, 29, 31, 32.
- **Cost:** real money, estimated tens of dollars if torn down after each session (our estimate; set a budget alarm in the first stage). There is no free local substitute: LocalStack's open-source edition was archived in March 2026 and now needs an account and token.

### Project 6 — Data pipeline (5 weeks, optional)

Stream booking changes to an analytics store. Optional because the learner already works with a warehouse daily.

- **Topics (7):** change data capture; stream vs batch; late data; idempotent loads; backfills; data quality checks; orchestration.
- **Gauntlet:** backfill a day without duplicates; survive an upstream schema change; meet a freshness target.

## Timeline

| Months | Project |
|---|---|
| 1–2 | 1 — Booking core |
| 3–4 | 2 — Event-driven pipeline |
| 5–6 | 3 — Ship it |
| 7–8 | 4 — AI operations agent |
| 9–10 | 5 — AWS |
| 11–12 | 6 — Data pipeline, or buffer and interview preparation |

41 weeks of planned work in 52. The slack is deliberate: comparable projects routinely overrun.

## Weekly rhythm (8–10 hours)

- **3 weekday sessions of 60–90 minutes:** one lesson and one stage each.
- **1 weekend session of 3–4 hours:** the longer stage, or the gauntlet.
- **10 minutes daily:** review cards.
- **Every second week:** one 90-minute machine-coding drill.

## Threads that run through all projects

- **Machine-coding drills.** In Java. Timed 90-minute low-level design problems (parking lot, in-memory queue, meeting scheduler, rate limiter, splitwise, elevator), tested for correctness, concurrency and one surprise extension. About 20 across the year.
- **Mock system design.** One per project on the project's own problem, plus four on problems not built (news feed, chat, URL shortener, web crawler) to practise transfer.
- **Review of AI-written code.** From project 2 onward, some stages hand the learner a plausible but flawed change and ask them to find the defects. This is the verification skill the job now demands.

## Deliberately left out

- **DSA.** Still asked in every loop, but well served elsewhere. Practise separately, 2–3 problems a week.
- Building databases, Raft or container runtimes from scratch. Valuable, but depth beyond what the senior bar requires; revisit after month 12.
- Frontend, mobile, machine-learning model training, cluster administration, service mesh.
- Fine-tuning models.

## How this maps to the senior bar

| Axis (findings, section 1) | Where it is practised |
|---|---|
| Problem definition | Briefs give a scenario and constraints, not a task list; design doc is written first |
| Blast radius | One system across five projects; later changes must not break earlier guarantees (earlier gauntlets re-run) |
| Independence | Hints are tiered and counted; the tutor does not give solutions |
| Production ownership | Gauntlets, SLOs, runbooks, postmortems, game day |
| Multiplying others | Code-review stages; written docs; explaining concepts back to the tutor |
