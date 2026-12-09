# Forge

Forge is a learning app that runs on your own machine. Over about a year you build one production-grade booking system, **Slot**, and Forge grades it the way production would: with concurrent load, a database that hangs, a payment provider that times out or calls back twice, and a process killed in the middle of a payment.

It is aimed at backend engineers with one to three years of experience who want to reach senior level. That means knowing why a design holds under contention and failure, being able to defend it in a design review or an interview, and having built it once yourself.

- **Build in Java + Spring Boot or Python + Django.** The lessons and tests are the same; code examples, hints and your starter repo follow your choice.
- **Chapters:** each one is a lesson (10–15 minutes), a stage (you build it, Forge's tests check it) and two minutes of **recall notes** for revision. A meter shows how far through each chapter you are.
- **Gauntlets:** load and injected failures against your whole service, with a report of what held and what broke.
- **Interview-aware:** the few things worth saying out loud in an interview are highlighted. On a handful of topics, a line notes which companies candidates report being asked about it, with the source.
- **Ask ChatGPT:** select any text in a lesson, brief or recall note and press **Ask ChatGPT** (or **Claude**) to open it in a new tab with a prompt asking for a short, simple explanation at your level and in your language. Nothing is sent until you click, and your name is never included.
- **Build with your AI, by hand:** each stage has a **Copy build prompt** button. Paste the prompt into ChatGPT or Claude and it becomes a tutor that already knows your project. It has the stage, everything you built before it and your setup, so you never have to explain them. It guides you step by step and reviews your code, while you type every line yourself.
- **Private:** no account and no sign-in. Everything stays on your machine. Forge asks for a first name once, only to greet you.

## The year

| # | Project | Weeks | Language | Status |
|---|---|---|---|---|
| 1 | Booking core under contention: locks, holds, idempotency, payments, caching, rate limits, pools, reconciliation | 8 | Java + Spring Boot or Python + Django | **Available**: 10 chapters, 2 gauntlets |
| 2 | Event-driven pipeline: Kafka, outbox, idempotent consumers, sagas | 7 | Same as project 1 | Planned |
| 3 | Ship it: containers, Kubernetes, CI/CD, observability | 8 | Your services plus YAML | Planned; **optional for project 4** |
| 4 | AI operations agent: tools, retrieval, evals, guardrails | 8 | TypeScript or Python | Planned; needs only project 1 |
| 5 | AWS with Terraform | 5 | HCL | Planned |
| 6 | Data pipeline | 5 | To be decided | Planned, optional |

## Requirements

| | Needed for |
|---|---|
| **Node.js 24** and npm 11 | Forge itself |
| **Docker Desktop**, running, with 8 GB of memory | Postgres, Redis, Toxiproxy and the k6 load generator, which Forge starts for you |
| **JDK 25** (`brew install openjdk@25`) | Java track only |
| **uv** (`brew install uv`, or `curl -LsSf https://astral.sh/uv/install.sh \| sh`) | Python track only. uv installs Python 3.13 and Django for you on the first build |
| git | Optional; Forge records the commit of each run |

Forge was developed and tested on macOS on Apple silicon. Linux should work, but it has not been tested. On Windows, use WSL2.

## Get started

```sh
git clone https://github.com/Amitdahiya08/forge.git
cd forge
npm install
npm run dev
```

Open **http://127.0.0.1:4601**. The first screen asks for your name (optional) and your language. Then:

1. **Create your workspace.** Go to Settings and press **Create workspace**, or run `npm run link-cli` once and then `forge init slot-booking-core`. This copies the starter for your language to `~/forge-workspace/slot`, which is your own repository: commit to it, push it, it's yours.
2. **Read chapter 1's lesson**, then open stage 1. The brief says exactly what your service must do.
3. **Write the code** in your editor and run the tests: press **Run** on the stage page, or run `forge test` in the workspace. The results show what failed and why.
4. When the stage passes, go through the chapter's **recall notes**, then move on.

`npm run start` builds the web app and serves everything from port 4600 instead of running the dev servers.

### Ports

Forge uses 4600 (API) and 4601 (app), plus fixed ports for the course environment: 54329/54330 (Postgres), 63799/63800 (Redis), 58474 (Toxiproxy) and 58480 (mock payment provider). Your service runs on the `port` in its `forge.yml` (8080). If 8080 is taken, choose another in **Settings → Service port**, or pass `forge test --port 8091` for one run. To run Forge itself on other ports: `FORGE_PORT=4700 FORGE_WEB_PORT=4701 npm run dev`.

## CLI

Run `npm run link-cli` once to put `forge` on your PATH.

| Command | Does |
|---|---|
| `forge init <course> [--track java-spring\|python-django] [--path dir]` | Create the workspace from the course starter |
| `forge test [--stage slug] [--only] [--port n] [--debug]` | Build, start your service with a fresh database, and run the stage plus every earlier stage |
| `forge env up \| down \| reset` | Manage the course containers |
| `forge gauntlet flash-sale` / `payment-chaos` | Run a gauntlet; the report appears in the app |
| `forge status` | Stage progress |

With the server running, CLI runs go through it and appear in the app. Without it, runs are saved and imported when the server next starts.

## Troubleshooting

| Symptom | Fix |
|---|---|
| "Docker is not running" | Start Docker Desktop and wait for "Engine running" |
| A port is in use | `lsof -nP -iTCP:<port> -sTCP:LISTEN` shows what holds it. For your service, pick another port in Settings |
| Java: "No JDK found" | `brew install openjdk@25`. Forge finds Homebrew's JDK by itself; your own shell needs `export JAVA_HOME=/opt/homebrew/opt/openjdk@25` |
| Python: "uv was not found" | Install uv (see Requirements) and restart `npm run dev` from a shell where `uv --version` works |
| The workspace check says the track does not match | You switched language in Settings. Point the workspace at a new empty folder and press Create workspace |
| Gauntlet SLOs fail on a slower machine | The timings were measured on an Apple silicon Mac with 8 GB for Docker. Close heavy apps, or give Docker more memory |

Settings → System health shows each check and how to fix it.

## Your data

Everything Forge stores is in `data/`, which git ignores: an SQLite database with your progress and settings, run logs, and daily backups (14 kept). Your code lives in your workspace, not here. To start over, stop Forge and delete `data/`.

## Working on Forge itself

```sh
npm run typecheck        # every package, the stage tests and the scripts
npm test                 # unit tests (vitest)
npm run content:check    # validate all course content, as the server does at start-up
npm run gate -- --track java-spring --runs 20      # release gate: the reference passes every stage 20 times in a row
npm run gate -- --track python-django --runs 20
npm run gate -- --track java-spring --skip-reference --skip-broken --skip-alternatives --gauntlets
```

The gate builds under `data/gate/<track>/` and uses port 8091 for the service under test.

| Path | What |
|---|---|
| `apps/server` | Fastify API, SQLite (Drizzle migrations in `apps/server/drizzle`), content loader, run orchestration |
| `apps/web` | React + Vite app |
| `packages/shared` | zod schemas: content, forge.yml, results, settings |
| `packages/runner` | Environment, build, service process, stage and gauntlet runs |
| `packages/testkit` | What stage tests use: api, sql, redis, faults, payment, concurrently, eventually |
| `packages/cli` | The `forge` command |
| `content/` | `catalog.yml`, `interview-signals.yml`, and `courses/<course>/` (course.yml, lessons, recall, stages, gauntlet, starter/&lt;track&gt;, reference/&lt;track&gt;) |
| `docs/` | Design docs and the decision log; start with `docs/00-START-HERE.md` |

Content is written to `docs/05-content-authoring-guide.md`. AI coding agents should read [`AGENTS.md`](AGENTS.md) first.

## License

MIT. See [LICENSE](LICENSE).
