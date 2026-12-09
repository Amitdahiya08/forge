# 01 — Research findings

Researched 2026-11-25. This doc is the evidence base for the curriculum (`02-curriculum.md`) and the app (`03-product-plan.md`). Every design decision in the other docs should trace back to something here.

**Evidence labels**

- **[V]** read directly in the source during research.
- **[S]** from search summaries or secondary coverage; not checked against the primary source.
- **[A]** anecdote: anonymous interview reports (LeetCode, Glassdoor). Treat as indicative only.
- **[I]** our inference or judgement.

---

## 1. What separates an engineer from a senior engineer

The clearest public statement is Dropbox's career framework [V], which matches how most ladders describe the jump.

| Dimension | Engineer (IC2) | Senior-track (IC3) | Senior (IC4) |
|---|---|---|---|
| Problem | "solve defined problems" | "solve ambiguous, open-ended problems" | "autonomously deliver ongoing business impact across a team, product capability, or technical system" |
| Scope | Defined projects, with guidance | Owns and delivers projects for quarterly goals | Impact extends outside own team; drives cross-team work |
| Design | — | Designs components independently; APIs "not easily misused" | Designs the systems in their area |
| Planning | — | Defines and delivers well-scoped milestones | Technical roadmaps with cross-team dependencies |
| Operations | — | Responds to incidents with urgency, writes and updates playbooks, removes toil | Same, at system level |
| People | May mentor new hires | — | Actively levels up less experienced teammates |

Sources: https://dropbox.github.io/dbx-career-framework/ic3_software_engineer.html, https://dropbox.github.io/dbx-career-framework/ic4_software_engineer.html

Mapping [I]: Indian "SDE-2" is roughly IC3 / Google L4; "SSE / SDE-3" is roughly IC4 / L5.

**The five axes [I].** The difference is not knowing more tools. It is:

1. **Problem definition**: given → ambiguous → self-identified.
2. **Blast radius**: task → project → system.
3. **Independence**: needs guidance → drives alone → guides others.
4. **Production ownership**: writes code → owns it in production (SLOs, incidents, runbooks).
5. **Multiplying others**: reviews, docs, mentoring.

**Consequence for us.** Each project must produce senior-level artefacts, not only code: a design doc with trade-offs, a milestone plan, a runbook, and a postmortem. The app must treat these as first-class deliverables.

In system design interviews the same gap shows up as depth [V]: mid-level candidates need breadth; seniors must "go deep in around 2 places" with experience-based detail and proactively name the limits of their own design. https://www.hellointerview.com/blog/the-system-design-interview-what-is-expected-at-each-level

## 2. What interviews ask (2025–2026)

Company loops below are anecdotal [A] unless marked.

| Company | Reported loop |
|---|---|
| Uber SDE-2 (India) | DSA screen; machine coding / low-level design with concurrency expected (in-memory Kafka-style queue, meeting scheduler, parking lot); system design; hiring manager |
| Flipkart SDE-2 | Machine coding first (90–150 min); DSA; design (low-level leaning); hiring manager. "Heavily weighted towards LLD and machine coding" |
| Zeta SDE-2 | 1–2 DSA; low-level design (vending machine, locker); sometimes high-level design (rate limiter, service discovery); hiring manager |
| Blinkit / Zomato SDE-2 | Problem solving; low-level design (vehicle rental, movie booking); culture fit. Redis, Kafka and SQL asked directly |
| Visa SSE (India) | Online assessment; system design (rate limiter, distributed counter); language and concurrency depth; behavioural |
| Google L4 / L5 | 2 coding, 1 system design, 1 behavioural [V, third-party]. Sources disagree on whether L4 gets system design |

**AI in interviews**

- Meta replaced one onsite coding round with a 60-minute AI-enabled round on a multi-file codebase from October 2025; it scores problem solving, code quality, verification and communication [S].
- Google piloted an AI-assisted round and a separate code-comprehension round in 2026 for some US teams [S].
- No evidence found of AI rounds at Uber, Flipkart, Zomato, Zeta or Visa. This is absence of evidence only.

**Consequences for us [I]**

- Indian product companies weight **machine coding / low-level design** far more than US big tech. The app needs timed 90-minute drills that produce runnable, extensible, concurrent code.
- System design questions recur: rate limiter, booking with contention, payments with idempotency, notifications, job scheduler, feed, chat, URL shortener [V, Hello Interview and system-design-primer]. Our projects should be these problems, built for real.
- **DSA is still asked everywhere and this app does not teach it.** It needs separate, steady practice.

## 3. Which infrastructure topics matter, and how deep

No source ranks these; the tiering is our judgement [I], anchored on Hello Interview's key-technologies page [V] and usage data (Docker 71%, PostgreSQL 56%, top database; Kubernetes in production at 82% of container users) [V/S].

| Topic | Tier | Senior-level depth |
|---|---|---|
| Postgres | Core | Read `EXPLAIN`; composite and partial indexes; MVCC; isolation anomalies; locking; connection pooling; zero-downtime migrations |
| Replication / sharding | Core concept | Replica lag, read-your-writes, choosing a partition key. Rarely built by hand |
| Caching (Redis) | Core | Eviction, invalidation, write strategies, stampede and hot keys |
| Queues / Kafka | Core | Partition keys, consumer groups, ordering, retries, dead-letter queues, backpressure, idempotent consumers, outbox pattern |
| Resilience | Core | Idempotency keys, retries with backoff and jitter, timeouts, rate limiting, circuit breakers — implemented, not just named |
| API design | Core | Pagination, versioning, error contracts, idempotent writes, auth |
| Observability | Core | Metrics, structured logs, traces; define an SLO and alert on it; debug from telemetry; runbooks and postmortems |
| CI/CD | Core | Own a pipeline: tests, build, staged rollout, rollback, feature flags |
| Docker | Core | Lean images, layers, networking, resource limits |
| Kubernetes | Working knowledge | Deployments, services, probes, requests/limits, autoscaling, debugging rollouts. Cluster administration is optional |
| AWS | Working knowledge | IAM, VPC, compute, RDS, S3, SQS, load balancers |
| Security | Baseline | OWASP top 10, secrets, least privilege, token auth |
| Data pipelines | Role-dependent | Batch vs streaming, idempotent backfills, schema evolution |

## 4. How AI changed the job

- Typing code is no longer the bottleneck; engineers orchestrate agents, and focus moves from "how" to "what". The costs are more AI code to review and debugging AI-introduced bugs [V, Pragmatic Engineer 2026 survey, 900+ respondents]. https://newsletter.pragmaticengineer.com/p/the-impact-of-ai-on-software-engineers-2026
- 66% of developers name "almost right" AI answers as the top frustration [V, Stack Overflow 2025].
- AI amplifies existing team strengths and weaknesses; architecture and feedback loops decide the gain [S, DORA 2025].
- Measured productivity effect is modest and uncertain: METR's late-2025 data shows about an 18% speedup with a wide interval [V]. **No credible measured "10x" skill exists.**
- Skills that gained value [I]: specification, review and verification, debugging, system design, evals.

**The finding that most shapes this app.** In an Anthropic randomized trial, engineers learning a new library with AI scored about 50% versus 65% on a comprehension quiz, with no significant speed gain. Those who asked conceptual questions and requested explanations kept their learning; those who delegated did not [S]. https://www.anthropic.com/research/AI-assistance-coding-skills

Consequence: the in-app tutor must default to explaining and questioning, and must not write the learner's solution.

## 5. The AI engineer skill set

Demand [V/S]: in 1,000+ "AI Engineer" postings, RAG appears in 36%, agents in 14–71% depending on sample, evals in up to 61%; 96% of roles are production-focused.

| Skill | What to know and build | Source |
|---|---|---|
| Application architecture | Workflows (fixed code paths) vs agents (model directs itself); chaining, routing, parallelisation, orchestrator-workers, evaluator-optimizer. Start with direct API calls | [V] https://www.anthropic.com/engineering/building-effective-agents |
| Agent harness | Build the loop yourself; sandbox it; add complexity only when measured | [V] same |
| Tool design / MCP | Few high-impact tools, clear names, token-efficient results, actionable errors | [V] https://www.anthropic.com/engineering/writing-tools-for-agents |
| Context engineering | Smallest set of high-signal tokens; compaction, notes, sub-agents, just-in-time retrieval | [V] https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents |
| RAG | Chunking, hybrid retrieval, reranking; evaluate retrieval separately from generation | [I] |
| Evals | Manual error analysis on 20–50 traces first; binary pass/fail; one LLM judge per failure mode, validated against human labels | [V] https://hamel.dev/blog/posts/evals-faq/ |
| Cost and latency | Prompt caching (reads about 0.1x input price; prefix order matters), model choice, token budgets | [V] Anthropic docs |
| Observability | Trace every model and tool call with tokens, latency, cost | [I] |
| Guardrails | Layered defences, prompt-injection handling | [S] |
| Fine-tuning | Last resort after prompting and RAG | [S] |

## 6. Forward Deployed Engineer

- An engineer embedded with customers who builds production software in the customer's environment; originated at Palantir [S].
- Postings up more than 1,000% January–August 2026 versus 2025, from a tiny base; median advertised pay above $188,000 versus about $145,000 for software engineers (US) [V, Fortune citing Lightcast].
- Skills: APIs, data pipelines, cloud, getting AI into production, plus scoping, communication and business judgement [V].
- Our view [I]: the title is partly hype; the skills — scoping an ambiguous problem and shipping it end to end — are the same five axes as section 1 plus the AI skills in section 5. No separate track is needed.

## 7. What "production-ready" means

Synthesised [I] from Google SRE's launch checklist [V], Mercari's production readiness checklist [V], Gruntwork [V], and the 12-factor app. This is the definition of done for every project.

**Reliability**
1. SLOs defined, with an error budget
2. Timeouts on every outbound call
3. Retries with backoff and jitter, on idempotent operations only
4. Graceful shutdown; zero-downtime deploys
5. Liveness and readiness probes
6. Graceful degradation when a dependency dies
7. No single point of failure
8. Rate limiting and load shedding

**Scalability**
9. Load-tested to a stated target, bottleneck identified
10. Autoscaling with resource requests and limits
11. Stateless processes
12. Capacity plan for 10x
13. Connection pooling; tested caching strategy

**Observability**
14. Structured logs to stdout, no sensitive data
15. Request/error/duration dashboards
16. Distributed tracing
17. Alerts tied to SLOs
18. Error tracking

**Deploy and rollback**
19. Automated build, test, deploy
20. Gradual rollout with automated rollback
21. Pinned image tags
22. Backward-compatible schema migrations
23. Config in environment

**Security**
24. Secrets in a manager
25. Least-privilege access; non-root containers
26. Authentication, authorisation, input validation, TLS
27. Dependency and image scanning

**Data**
28. Automated backups with a tested restore
29. Replication with a failover drill
30. Idempotent writes and consumers

**Cost**
31. Budget alarm; cost per request known
32. Right-sizing; teardown scripts

**Docs**
33. Design doc with trade-offs
34. Runbook per alert
35. Postmortem per drill

Mercari's own review averages about 35 days [S], so the checklist is **tiered**: each project applies only the items its stage of the system can meaningfully satisfy.

## 8. How people actually finish plans like this

- The one comparable verified case: an Uber-clone side project took about 7 months of evenings and weekends, with infrastructure taking large, invisible time [V]. https://blog.pragmaticengineer.com/an-educational-side-project/
- Side projects lack natural scale, so load and failure must be manufactured [S, Marc Brooker]. This is why every project has a gauntlet.
- Self-paced courses complete at about 5–10%; one programming course retained 45% on a fixed schedule versus 13% self-paced [S].
- Estimate [I]: 6–10 weeks per project at 8–10 hours a week.

Consequences: fixed weekly cadence, one codebase reused across projects, a written definition of done, and automated feedback instead of self-assessment.

## 9. Must-read engineering posts (used as lesson sources)

- Stripe, idempotency keys: https://stripe.com/blog/idempotency
- Brandur, idempotency keys in Postgres: https://brandur.org/idempotency-keys
- Airbnb, avoiding double payments: https://medium.com/airbnb-engineering/avoiding-double-payments-in-a-distributed-payments-system-2981f6b070bb
- Uber, exactly-once ad event processing: https://www.uber.com/blog/real-time-exactly-once-ad-event-processing/
- Discord, storing trillions of messages: https://discord.com/blog/how-discord-stores-trillions-of-messages
- Figma, scaling Postgres: https://www.figma.com/blog/how-figmas-databases-team-lived-to-tell-the-scale/
- Shopify, BFCM readiness and game days: https://shopify.engineering/bfcm-readiness-2025
- Google SRE launch checklist: https://sre.google/sre-book/launch-checklist/
- Mercari production readiness checklist: https://github.com/mercari/production-readiness-checklist
- Hamel Husain, evals: https://hamel.dev/blog/posts/evals/

## 10. Gaps in this research

- Official engineering posts from Zomato, Blinkit, Swiggy and Flipkart were not located; check their blogs directly when authoring lessons.
- Indian company interview loops rest on anonymous reports.
- No rigorous data on how senior engineers split their learning time.
- Platform-internals research (how CodeCrafters and similar sites test work) is recorded in `03-product-plan.md`, section "Prior art".
