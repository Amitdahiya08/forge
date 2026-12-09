# 05 — Content authoring guide

For agents writing lessons, stage briefs, tests, hints, cards, gauntlets and rubrics. File layout and schemas are in `04-implementation-spec.md`, section 7. The curriculum and stage lists are in `02-curriculum.md`.

## Who the reader is

An engineer with 1.5 years of experience in React, Node/Express and Postgres. They have used most of these technologies at work without knowing why they behave as they do. They study in 60–90 minute sessions after a working day. They learn by building, and forget what they only read.

They build Slot in Java with Spring Boot, which they know well, and project 4 in TypeScript, which they use at work without being sure what idiomatic code looks like. Worked examples and reference solutions use the project's language. Where Spring hides the mechanism (for example `@Transactional` proxying, or the connection pool's defaults), the lesson must show what it does underneath, since that is what interviewers ask.

Write for that person: skip what a working engineer already knows (what an HTTP request is, what an index is for), and spend the words on why, on failure, and on trade-offs.

## What "senior depth" means here

A lesson reaches senior depth when the reader can afterwards:

1. Explain the mechanism, not only the name ("row lock held until commit", not "use transactions").
2. Say when it fails or costs too much, with a concrete scenario.
3. Compare it with at least one alternative and say when each wins.
4. Recognise it in telemetry or an incident.

If a lesson only defines a term and shows the happy path, it is not finished.

## Lessons

**Length:** 900–1,500 words; 10–15 minutes. One lesson, one idea. If it needs two diagrams of different things, it is two lessons.

**Sections, in this order, with these headings:**

1. **Why it matters** — a real failure this idea prevents, in three or four sentences. Use a published incident or engineering post where one exists, with the link.
2. **The idea** — the mechanism, built up from what the reader knows.
3. **Worked example** — concrete and runnable, on an example that is **not** the stage's task. For database topics, show real SQL and real output.
4. **How it fails in production** — two or three specific failure modes, each with the symptom you would see.
5. **What interviewers probe** — three or four follow-up questions a senior interviewer asks, without answers. These seed the explain-back step.
6. **Sources** — one to three primary sources (official docs, a paper, a first-party engineering post). No tutorials or aggregator blogs.

**Accuracy rules**

- Every factual claim about how a system behaves must be checkable against a cited primary source or demonstrated by the worked example. If you cannot verify it, leave it out.
- Run every command and query you show, against the versions in the course environment, and paste the real output.
- State versions where behaviour depends on them.
- Do not invent statistics, incidents, quotes or links. A lesson with one real source beats one with five plausible ones.

**Diagrams**

- Use Mermaid. Use a diagram when it shows something prose cannot: a sequence between actors, a state machine, a topology.
- Sequence diagrams for races and protocols; state diagrams for lifecycles; flowcharts for topology.
- At most 10 nodes. Label edges with what flows, not "calls".
- A race condition must be shown as two interleaved timelines, since that is the thing readers cannot see in code.

**Style**

- Plain, direct sentences. Define each term once, then keep using that word.
- Second person, present tense.
- No motivational filler, no "in today's fast-paced world", no summary that repeats the lesson.
- Code blocks state their language. Keep them under 30 lines.

## Stage briefs

A brief describes a problem and a contract. It is not a tutorial.

**Must contain**

- **Scenario**: one paragraph, as a product or on-call situation.
- **Contract**: exactly what the tests rely on — endpoints, status codes, headers, response fields, and any table and column names the tests read. Nothing the tests rely on may be missing from this list.
- **Not specified**: what the learner must decide (schema details beyond the contract, code structure, libraries).
- **Done when**: what the test checks, in words.
- **Think about**: two or three questions that point at the hard part without giving the answer.

**Must not contain** the implementation approach, the SQL, or the name of the technique when discovering it is the point. Stage 2 of project 1 is the model: the learner builds naive booking, and the test shows them overselling before the lesson on locking.

**Size:** a stage fits one 60–90 minute session for the target reader. If the reference solution for a stage changes more than about 150 lines, split the stage.

## Tests

Tests are the product's credibility. A wrong failure costs the learner an evening.

- **Black-box only.** HTTP, SQL against contract tables, Redis, Kafka. Never read or parse the learner's source.
- **Assert behaviour and invariants**, not implementation. "Exactly one booking exists" is right; "a `SELECT … FOR UPDATE` was issued" is wrong, because optimistic concurrency is also a valid solution.
- **Accept every correct design.** Before release, list at least two materially different correct approaches and confirm both pass.
- **Failure messages** state what was expected, what happened, and the exchange that showed it, in words the brief used. Never "assertion failed".
- **No sleeps for timing.** Use `eventually` with a timeout.
- **Concurrency tests** set `repeat` to at least 5 in `course.yml`.
- **Deterministic inputs** except where randomness is the point; log the seed.

**Release gate for every stage** (spec section 15):

1. Reference solution passes 20 consecutive runs.
2. Each broken variant in `reference/broken/` fails, with the intended message. Provide at least two broken variants per stage, each a mistake a real learner would make.
3. A second agent, given only the brief and not the reference solution, can state what must be built.

## Hints

Three levels per stage in `hints.yml`. These seed the tutor; it adapts them to the learner's code.

1. **Direction** — where to look. "What happens between your read of remaining seats and your write?"
2. **Approach** — the technique and why, no code.
3. **Near-pseudocode** — the steps in order, still not copy-pasteable.

## Review cards

Three to six per stage in `cards.yml`.

- Each card tests one thing and can be answered in under 30 seconds.
- Prefer application over recall: "Two requests read `remaining = 1` under READ COMMITTED and both decrement. What is the result, and what are two ways to prevent it?" beats "Define READ COMMITTED."
- Types: `short`, `what_breaks`, `read_output` (an `EXPLAIN` plan, a log excerpt, a dashboard description), `spot_bug` (a snippet under 15 lines).
- The back gives the answer in two to four lines, then one line on why.
- No card whose answer is a list of more than three items.

## Explain-back questions

One or two per stage in `explain-back.yml`, each with a rubric of three to five points a good answer contains and one common misconception to check for. Draw them from the lesson's "What interviewers probe".

## Gauntlets

- State the SLO and each invariant in the scenario description, in plain words, before the learner runs it.
- Every invariant must correspond to a real business harm: oversold seats, double charge, lost booking, stuck hold.
- Every fault must be one that happens in production: a slow database, a dropped connection, a killed process, a duplicate webhook.
- Size load to the learner's machine (10 cores, Docker at 8 GB). The goal is to expose races and bottlenecks, not to post a large number.
- Provide broken reference variants that fail each invariant, as for stages.

## Artefact templates and rubrics

- **Design doc**: context and goals, non-goals, requirements with numbers, design, alternatives considered with reasons for rejection, failure modes, open questions.
- **Runbook**: one entry per alert — what it means, how to confirm, how to mitigate, how to fix, who is affected.
- **Postmortem**: summary, impact, timeline, root cause, what went well, what went badly, actions. Blameless.

Rubrics score each section 1–4 with a description of each score. The commonest weakness to check for: alternatives listed without a real reason for rejecting them.

## Tutor policy text

Write the policy as explanation, not commands: say who the learner is, what they are trying to become, and why handing over a solution defeats that. Describe the hint levels and each mode. Include the acceptance prompts from spec section 9.4 as tests, not as examples inside the prompt.

## Mock interview problems

Each has: the prompt as an interviewer would give it; clarifying answers to give if asked (scale, read/write ratio, consistency needs); two deep-dive areas to push on; what a mid-level answer and a senior answer look like, for scoring.

## Review checklist for a second agent

Before a stage is released, a reviewing agent that did not write it confirms:

- [ ] Lesson has all six sections and every source link resolves and supports the claim it is attached to.
- [ ] Commands and outputs in the lesson were re-run and match.
- [ ] Brief's contract lists everything the test touches.
- [ ] Brief does not give away the technique.
- [ ] Release gate (reference passes 20 times, broken variants fail correctly) has been run, with output attached.
- [ ] Two different correct designs pass.
- [ ] Cards test application, and each has one unambiguous answer.
- [ ] Stage fits one session.

Report what was checked and what was not. If the gate was not run, say so; do not mark the stage released.

## Language tracks, recall notes and interview emphasis (added 2026-12-09)

These follow D-021, D-024 and D-025.

### Writing for more than one track

- Keep everything about SQL, Postgres, Redis and HTTP shared. Mark only what is genuinely stack-specific.
- In lessons and briefs, wrap stack-specific passages in `<Java>` … `</Java>` and `<Python>` … `</Python>`. Put each tag on its own line, with a blank line before and after. Markdown, code blocks and `<Callout>` work inside. A reader sees only their own track's blocks.
- When one track gets a passage, give the other its counterpart, unless the point genuinely does not apply to it. Say so in the shared text if that is the case.
- `hints.yml`: the top-level `direction`, `approach` and `pseudocode` are the default. Add `tracks: { python-django: { approach: … } }` for any level that names a language or library.
- `cards.yml` and `explain-back.yml`: add `track: java-spring` or `track: python-django` to items that apply to one stack only. A learner sees the shared items plus their track's: keep that to 3–6 cards and 1–2 questions.
- Every Python claim needs the same evidence as a Java one: run it, or cite the Django, psycopg or gunicorn docs for the version in the starter.

### Recall notes

Every lesson has `recall/<lesson-slug>.mdx`, which the learner reads in two minutes, weeks later, and before interviews.

```text
---
gist: One sentence that captures the chapter.
---

## Remember
5–8 concrete bullets: rules, numbers, SQL, status codes.

## Interview focus
<Interview> 2–4 bullets: what to say out loud, the trade-off, the follow-up and its answer </Interview>

## Traps
3–5 mistakes that pass a quick test and fail in production.
```

Keep it under 350 words (the loader warns above 450). Every claim must come from the chapter's lesson, brief, hints or cards. Do not add links.

### Interview emphasis: keep it rare

- `<Interview>` blocks: at most one per lesson, plus the one in each recall note. If everything is highlighted, nothing is.
- "Asked at company X": only through `content/interview-signals.yml`, with a source URL and the exact quote that names the company. A lesson opts in with `interview_signal: <topic>` in its frontmatter. Use it on fewer than half the lessons in a project, and only where the lesson is the core of that interview question.

### Beginner files (D-026)

Lessons stay written for learners with some experience. Beginners get two kinds of extra file instead of longer lessons:

- `beginner/_start.mdx`: the project's start guide, under 600 words. Frontmatter `title` and `summary`. Sections: What you are building · How a chapter works · Your tools · When a test fails · When a word is new.
- `beginner/<lesson-slug>.mdx`: a primer per chapter, under 300 words, no frontmatter. Sections: Why this chapter · What you will build · Steps (4–7 numbered) · optionally Words you will meet (at most 5, one line each).

Orient the learner; do not define every word, because "Ask ChatGPT" covers that (D-027). Steps stay at the level of the stage's `direction` hint: no solving code, and never name the one idea the stage tests.
