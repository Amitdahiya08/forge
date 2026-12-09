# 03 — Product plan: Forge

Forge is a local, single-user web app in which the learner reads, builds, breaks and reviews the projects in `02-curriculum.md`. This doc says what it does and why. `04-implementation-spec.md` says how.

## What Forge is

- A **course reader**: lessons with diagrams, per stage.
- A **test runner**: checks the learner's real code, in their own repo and editor, against black-box tests.
- A **gauntlet**: runs load and injects failures against the learner's system and checks invariants.
- A **tutor**: a Claude Sonnet chat that knows the current lesson, stage and last test output.
- A **memory system**: the learner's notes plus spaced review cards.
- A **record**: progress, artefacts, mock interview scores, time spent.

## What Forge is not (version 1)

- Not an in-browser editor. The learner uses their own IDE and terminal, as at work.
- Not multi-user, not hosted, no accounts.
- Not a DSA trainer.
- Not a content generator at run time: lessons are authored and reviewed ahead of use, then versioned in the repo.

## Prior art and what we take from it

| Source | Mechanism | What Forge borrows |
|---|---|---|
| CodeCrafters | `course-definition.yml` with stage slugs; one black-box test function per stage in a separate tester; `codecrafters test` reruns earlier stages; prefixed logs | Stage slug as the key joining content, tests and progress; one test per stage; regression on earlier stages; a `run` contract; prefixed logs. Forge runs tests locally, not on a server |
| Exercism | Test runner writes `results.json` (`status`, `tests[]` with `name`, `status`, `message`, `output`) | The results schema |
| Killercoda / SadServers | Shell `verify` scripts; exit code decides; break-then-fix scenarios | Shell checks for infrastructure state (projects 3 and 5); broken-system drills |
| Gossip Glomers (Maelstrom) | Runs the learner's binary under a workload with injected faults and checks properties | Gauntlets check **invariants under faults**, not example outputs |
| MIT 6.5840 | Repeated runs to expose flaky concurrency bugs; failure timelines | Concurrency stages run N times; gauntlet reports include a timeline |
| boot.dev | HTTP checks against the learner's locally running server | Same approach for API stages |
| Execute Program / Math Academy | Reviews gate progress; worked example before each new idea; spaced, interleaved retrieval | Review cards scheduled by FSRS; worked example in each lesson; overdue reviews shown before new stages |

Known limit, stated by SadServers about its own checks: automated checks give false passes and false fails. Forge therefore lets the learner see exactly what a test did, and lets a stage be marked "disputed" with a note.

## The learner's flow

1. **Home** shows today's plan: reviews due, the current stage, hours this week against the target.
2. **Lesson**: the concept (10–15 minutes), a worked example, a diagram, "how this fails in production", and links to one or two primary sources.
3. **Stage brief**: what to build, the contract the tests will check, and what is deliberately unspecified.
4. **Build** in their own editor. Run `forge test` in a terminal or press Run in the app. Output streams live.
5. **Stuck?** Ask the tutor. Hints come in three levels and each use is recorded.
6. **Pass**: write a three-line note in their own words; answer one "explain it back" question; cards for this stage enter the review queue.
7. After the last stage: **gauntlet**, then **write-up** (design doc, runbook, postmortem), then **mock interview**.

## Features

### F1. Course reader
- Lessons are MDX files with Mermaid diagrams, code blocks with highlighting, callouts, and collapsible worked examples.
- Every lesson has the same sections: Why it matters · The idea · Worked example · How it fails in production · What interviewers probe · Sources.
- Reading position and completion are saved.
- Later: interactive widgets (for example an isolation-level simulator). Not in the first build.

### F2. Test runner
- Stages are tested black-box: the runner starts the learner's service through a declared `run` command and talks to it over HTTP, SQL, Redis or Kafka.
- Passing stage N re-runs stages 1…N−1 as regression.
- Concurrency stages run several times; one failure fails the stage.
- Results use one schema for every project; logs stream to the browser and the terminal.
- Dependencies (Postgres, Redis, later Kafka) are started by Forge in Docker, so the learner's first day needs no infrastructure knowledge.

### F3. Gauntlet
- Scenarios combine a load profile, a fault schedule and a set of invariants.
- Load: k6. Faults: Toxiproxy between the service and its dependencies (latency, cut connections), plus process and container kills.
- Invariants are SQL or API checks, for example "confirmed bookings never exceed capacity" and "every charge has exactly one booking".
- The report shows pass/fail per invariant, latency percentiles against the SLO, and a timeline of injected faults against error rate.
- Earlier projects' gauntlets stay runnable, so later changes can be shown not to have broken earlier guarantees.

### F4. Tutor (Claude Sonnet)
- Docked chat panel, streamed responses, markdown and code rendering, history saved per stage.
- It is given the current lesson, the stage brief, and the latest test output. With the learner's permission it can read files in the workspace (read-only).
- **It does not write the learner's solution.** Default behaviour: ask what they have tried, explain the concept, point to the failing assumption. This follows the finding that delegation removes the learning.
- Modes:
  - **Explain** (default)
  - **Hint**: three levels — direction, approach, near-pseudocode. Each use is logged against the stage.
  - **Explain-back**: asks the learner to explain a concept and grades the answer against a rubric.
  - **Design review**: critiques a design doc, runbook or postmortem against a rubric.
  - **Mock interviewer**: runs a 45-minute system design interview and scores it.
- Monthly spend is shown, with a configurable cap.

### F5. Notes and review
- One short note per stage in the learner's own words, plus a per-project summary page assembled from them.
- Review cards: authored cards per stage, plus the learner's own. Scheduling by FSRS. Target about 10 minutes a day.
- Card types: short answer, "what breaks if…", read this `EXPLAIN` output, spot the bug.
- Notes and cards export to markdown.

### F6. Artefacts
- Design doc, runbook and postmortem are markdown files in the learner's repo, created from templates.
- Forge renders them, tracks which exist, and the tutor reviews them against the rubric.
- A project is complete only when all three have been reviewed.

### F7. Drills
- Timed 90-minute machine-coding problems with hidden tests and one extension revealed at 60 minutes.
- Scored on tests passed, plus a tutor review of structure and extensibility.

### F8. Progress
- Per-project stage map; topic coverage; the 35-item production checklist with the items earned so far.
- Weekly hours against the 8–10 hour target, and a streak based on weeks that met it (weeks, not days — it is a part-time plan).
- Hints used and attempts per stage, so weak areas are visible.

## Build order

Built only as far as the next project needs. Each milestone ends with the learner able to do something new.

| Milestone | Delivers | Needed by |
|---|---|---|
| **M1 — Read and run** | App shell, storage, content loader, lesson reader, runner with Postgres/Redis, `forge` CLI, progress. Project 1 lessons and tests for stages 1–4 | Day 1 |
| **M2 — Tutor** | Chat panel with Explain and Hint modes, workspace reading, spend tracking | Week 1 |
| **M3 — Remember** | Notes, cards, FSRS scheduling, home page | Week 2 |
| **M4 — Gauntlet** | k6, Toxiproxy, kills, invariants, report. Rest of project 1 content | Week 6 |
| **M5 — Senior artefacts** | Templates, design review, explain-back, mock interviewer, drills | Week 8 |
| **M6 — Events** | Kafka environment and test helpers; project 2 content | Month 3 |
| **M7 — Platform** | Local Kubernetes (k3d), shell checks, telemetry assertions; project 3 content | Month 5 |
| **M8 — AI evals** | Eval harness and trace viewer support; project 4 content | Month 7 |
| **M9 — Cloud** | AWS checks, cost guard; project 5 content | Month 9 |

M1–M5 are specified in full in `04-implementation-spec.md`. M6–M9 are outlined there and get their own spec when reached.

## Success measures

- The learner completes project 1 including its gauntlet within 10 weeks.
- At least 80% of weeks meet the hours target.
- Mock interview scores rise from project to project.
- A stage's test run after a code change, including the Java build and service start, takes under 45 seconds on the learner's machine (our target, to be measured in M1).

## Risks

| Risk | Response |
|---|---|
| Building the app displaces learning | M1 is deliberately small; the learner starts project 1 as soon as M1 is done, while later milestones are built by agents |
| Lesson content is wrong or shallow | Every lesson cites primary sources, is reviewed by a second agent against the authoring guide, and the learner can flag a lesson |
| Tests are flaky or too strict | Tests assert behaviour and invariants, never implementation; each test is run against a reference solution 20 times before release |
| Tutor gives away answers | Policy in the system prompt, tested with a fixed set of "just give me the code" prompts |
| The plan is abandoned | Fixed weekly rhythm, visible weekly target, small stages that fit a 60–90 minute session |
| Docker memory | Docker Desktop is set to 8 GB; enough through project 2. Project 3 needs about 12 GB |
