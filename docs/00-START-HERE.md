# Forge — start here

Forge is a local learning app that takes one engineer from 1.5 years' experience to senior-level capability in about 12 months, by building one booking system ("Slot") and taking it to production standard across six projects.

This folder is the brief for the agents that build it. **M1 and M4 are built and accepted (project 1 complete); M2, M3 and M5 are not started. Read `06-build-status-and-handoff.md` for the current state before doing anything.**

## Read in this order

| Doc | Read it for |
|---|---|
| `01-research-findings.md` | Why: the evidence behind every choice, with sources and confidence labels |
| `02-curriculum.md` | What is learned: six projects, topics, gauntlets, timeline |
| `03-product-plan.md` | What Forge does: features, flow, build order, risks |
| `04-implementation-spec.md` | How to build it: stack, data model, runner, tutor, API, acceptance criteria |
| `05-content-authoring-guide.md` | How to write lessons, tests, cards and rubrics |
| `06-build-status-and-handoff.md` | What is built, how it was verified, machine state, gaps, next step |
| `07-language-tracks.md` | Java and Python tracks: what is shared, what is per track, plans for projects 2 and 4 |

App builders need 03 and 04. Content authors need 02 and 05, plus 04 section 7 and 8.2.

## Work packages

Start with M1. Do not start a later milestone until the earlier one's acceptance criteria (04, section 16) have been demonstrated.

| Package | Scope | Depends on |
|---|---|---|
| **A. Foundation** | Repo scaffold, shared schemas, database and migrations, settings, health, backups | — |
| **B. Content pipeline** | Content loader and validation, MDX compile, lesson reader, Mermaid, highlighting | A |
| **C. Runner and CLI** | `packages/runner`, `packages/testkit`, `packages/cli`, environment compose, result schema, log streaming | A |
| **D. Stage UI** | Stage map, stage page, run panel, results view | B, C |
| **E. Project 1 content, stages 1–4** | Lessons, briefs, tests, hints, cards, reference and broken solutions | C (testkit API), 05 |
| **F. Tutor** (M2) | Chat, tools, policy, caching, spend | A, B |
| **G. Notes and review** (M3) | Notes, cards, FSRS, home, time tracking, export | A, D |
| **H. Gauntlet** (M4) | Scenario engine, faults, invariants, report | C |
| **I. Project 1 content, remainder** | Stages 5–10, two gauntlet scenarios | E, H |
| **J. Senior artefacts** (M5) | Templates, design review, explain-back, mock interviewer, drills, progress | F, G |

A, then B and C in parallel, then D and E in parallel, completes M1.

## Rules for every agent

1. **The spec is the contract.** If something must change, record it in `docs/decisions.md` with the reason before changing it.
2. **Demonstrate, do not assert.** A package is done when its acceptance criteria have been run and the output is shown. Report what was verified and what was not.
3. **Never write into the learner's workspace** (`~/forge-workspace/`) except through `forge init` and artefact templates.
4. **Do not commit** unless the user asks.
5. **Load the `claude-api` skill before writing any Anthropic SDK code** (04, section 9).
6. **Content is held to the release gate** in 05. A stage whose reference solution has not passed 20 runs is not released.
7. **Keep it small.** Build what the current milestone needs. Later milestones are outlined so that nothing built now blocks them, not so that they are built now.

## Open decisions for the user

These have defaults in the docs and do not block M1.

| Decision | Default taken |
|---|---|
| Domain of the system being built | Slot: time-slotted experience booking |
| Language | **Decided 2026-11-25, extended 2026-12-09:** Java with Spring Boot **or Python with Django** for Slot (projects 1 and 2); TypeScript or Python for project 4; Go optional |
| Project order | AI agent project fourth, before AWS |
| Project 6 (data pipeline) | Optional |
| Tutor model | `claude-sonnet-5-5`; needs an Anthropic API key in `apps/server/.env` |
