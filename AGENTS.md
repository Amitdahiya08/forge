# AGENTS.md: onboarding for AI coding agents

Read this before changing anything in Forge. It is the short version. The design docs in `docs/` are the full contract.

## What this repository is

Forge is a local, single-user learning app (TypeScript, Node 24). A learner builds a booking service ("Slot") in their own workspace, in Java + Spring Boot or Python + Django. Forge starts Postgres, Redis and Toxiproxy in Docker, builds and starts the learner's service, and grades it with black-box stage tests and load-and-fault gauntlets. Lessons, recall notes, cards and hints are content files under `content/`.

## Read in this order

1. `docs/00-START-HERE.md`: map of the docs and the rules every agent follows.
2. `docs/06-build-status-and-handoff.md`: what is built, how it was verified, the known gaps.
3. `docs/decisions.md`: every departure from the spec (D-001 onwards). Read the whole file before changing behaviour.
4. `docs/07-language-tracks.md`: how tracks work, and what projects 2 and 4 need.
5. For content work: `docs/05-content-authoring-guide.md`. For app work: `docs/04-implementation-spec.md`.

## Commands

```sh
npm install
npm run dev              # API on 127.0.0.1:4600, app on 127.0.0.1:4601 (FORGE_PORT / FORGE_WEB_PORT to change)
npm run typecheck        # must be clean
npm test                 # vitest; must pass
npm run content:check    # validates every course exactly as the server does at start-up
npm run gate -- --track <java-spring|python-django> [--runs 20] [--gauntlets]   # release gate (needs Docker)
```

After any change, run `npm run typecheck && npm test && npm run content:check`. After changing a stage test, a reference solution or the runner, also run the release gate for **every** track.

## Rules

1. **Record departures first.** If behaviour must differ from `docs/04-implementation-spec.md`, add the next `D-0NN` entry to `docs/decisions.md` (what, why, what it affects) before you change it.
2. **Demonstrate, do not assert.** Report what you ran and its output, and say plainly what you did not verify.
3. **Never write into a learner's workspace** (default `~/forge-workspace/`) except through `forge init`. Never point the reference solution at the learner's workspace or `data/forge.db`. The gate uses `data/gate/<track>/`.
4. **Do not commit or push** unless the user asks.
5. **Stage tests are black-box and shared by every track.** They may use only HTTP, the contract tables in SQL, Redis, and the testkit's faults and payment provider. Never test a language-specific detail.
6. **Every track must pass the gate.** A stage or test change is done only when each track's reference passes it 20 times in a row, and each gauntlet 5 times.
7. **Stack-specific content goes in `<Java>` and `<Python>` blocks** (lessons, briefs), `tracks:` overrides (hints) or `track:` fields (cards, explain-back). Everything else stays shared.
8. **Keep interview emphasis rare.** At most one `<Interview>` block per lesson. Company names only through `content/interview-signals.yml`, each with a source URL and quote. Never add a company from memory.
9. **Load the `claude-api` skill (or read the current Anthropic SDK docs) before writing any model-calling code** (tutor, project 4).
10. **Keep the learner's data local.** No telemetry, and no external calls except the model API the learner configures and the learner-initiated "Ask ChatGPT/Claude" link (D-027). That link carries only the selected course text and page context, never the learner's name or code.

## Where things are

| Task | Start in |
|---|---|
| Add or change a stage | `content/courses/<course>/stages/NN-<slug>/` (brief.mdx, test.ts, hints.yml, cards.yml, explain-back.yml); list it in `course.yml` |
| Change a lesson, recall note or beginner primer | `content/courses/<course>/lessons/NN-<slug>.mdx`, `recall/<slug>.mdx`, `beginner/<slug>.mdx` (and `beginner/_start.mdx`, the project's start guide) |
| Add a language track | `course.yml` `tracks:`, `starter/<id>/`, `reference/<id>/solution/`; the runner picks it up from `forge.yml` `track:` |
| Runner (build, env vars, service process) | `packages/runner/src/` (`service-env.ts`, `build.ts`, `stage-run.ts`, `gauntlet-run.ts`) |
| Copy-to-your-AI build prompt for a stage | `apps/server/src/build-prompt.ts` (D-028); button in `apps/web/src/components/BuildWithAI.tsx` |
| API | `apps/server/src/app.ts`; progress in `progress.ts`; content loading in `content/loader.ts` |
| Schemas shared by everything | `packages/shared/src/` |
| UI | `apps/web/src/pages/`, `components/` (MDX components in `Mdx.tsx`; greeting and chapter meter in `learner.tsx`; select-to-explain button in `AskAI.tsx`, its prompt in `askPrompt.ts`) |
| Database change | edit `apps/server/src/db/schema.ts`, then `cd apps/server && npx drizzle-kit generate --name <name>`; migrations run at server start |

## Gotchas learned the hard way

- Mermaid: no `;` inside message text, or the MDX compiler rejects it.
- YAML frontmatter values containing a colon must be quoted.
- Tests that kill or restart the service must wait on a signal (such as `payment.requestCount()`), never a fixed sleep.
- Ports 54329/54330/63799/63800/58474/58480 are fixed (D-002, D-016). Only one run can happen at a time on a machine.
- After changing the Java reference, re-run `reference/java-spring/make-variants.py`, then the gate.
