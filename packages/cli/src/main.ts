import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import Database from "better-sqlite3";
import { envDown, envReset, envUp, initWorkspace, InitError, loadCourseDefinition, RunFailure, runStage } from "@forge/runner";
import type { RunResult } from "@forge/shared";
import { printResult, colour } from "./print.ts";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const dataDir = process.env.FORGE_DATA_DIR ?? path.join(repoRoot, "data");
const contentRoot = path.join(repoRoot, "content");
/** FORGE_SERVER, else the URL the running server recorded in data/server.json, else the default port. */
function serverUrl(): string {
  if (process.env.FORGE_SERVER) return process.env.FORGE_SERVER;
  try {
    const info = JSON.parse(readFileSync(path.join(dataDir, "server.json"), "utf8")) as { url?: string };
    if (info.url) return info.url;
  } catch {
    /* server not started, or an older server */
  }
  return "http://127.0.0.1:4600";
}
const SERVER = serverUrl();

const USAGE = `forge — local test runner for the Forge course

Usage:
  forge init <course> [--track <id>] [--path <dir>]
                                            create the workspace from the course starter
                                            (tracks: java-spring, python-django; default: your Settings choice)
  forge test [--stage <slug>] [--only]      run the current stage (or --stage) plus earlier stages
             [--port <port>] [--workspace <dir>] [--debug]
                                            --port overrides the service port (default: Settings, then forge.yml)
  forge env up|down|reset                   manage the course containers (Postgres, Redis, Toxiproxy)
  forge status                              current stage and progress
  forge gauntlet <scenario> [--port <port>] run a load-and-failure gauntlet (flash-sale, payment-chaos)
  forge export                              (arrives in M3)
`;

// ---- settings and progress, read-only, for when the server is not running ----

interface LocalState {
  workspace: string;
  course: string;
  statuses: Record<string, string>;
  servicePort: number | null;
}

function readLocalState(): LocalState {
  const state: LocalState = { workspace: path.join(os.homedir(), "forge-workspace", "slot"), course: "slot-booking-core", statuses: {}, servicePort: null };
  const dbFile = path.join(dataDir, "forge.db");
  if (!existsSync(dbFile)) return state;
  // Read-only: the server remains the only writer (see docs/decisions.md D-006).
  const db = new Database(dbFile, { readonly: true, fileMustExist: true });
  try {
    for (const row of db.prepare("select key, value from settings").all() as { key: string; value: string }[]) {
      const v = JSON.parse(row.value);
      if (row.key === "workspace_path") state.workspace = v;
      if (row.key === "current_course") state.course = v;
      if (row.key === "service_port") state.servicePort = typeof v === "number" ? v : null;
    }
    for (const row of db.prepare("select stage_slug, status from stage_progress where course_slug = ?").all(state.course) as {
      stage_slug: string;
      status: string;
    }[]) {
      state.statuses[row.stage_slug] = row.status;
    }
  } catch {
    /* tables not migrated yet */
  } finally {
    db.close();
  }
  return state;
}

function currentStageLocal(state: LocalState): string {
  const def = loadCourseDefinition(contentRoot, state.course);
  const slugs = def.course.stages.map((s) => s.slug);
  return slugs.find((s) => !["passed", "disputed"].includes(state.statuses[s] ?? "")) ?? slugs[slugs.length - 1]!;
}

function expandHome(p: string) {
  return p.startsWith("~/") ? path.join(os.homedir(), p.slice(2)) : p;
}

async function serverUp(): Promise<boolean> {
  try {
    const res = await fetch(`${SERVER}/api/runs/active`, { signal: AbortSignal.timeout(800) });
    return res.ok;
  } catch {
    return false;
  }
}

async function api<T>(method: string, p: string, body?: unknown): Promise<{ status: number; body: T }> {
  const res = await fetch(SERVER + p, {
    method,
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: (await res.json()) as T };
}

function printLine(line: string) {
  const m = /^\[(env|build|service|stage:[^\]]+|gauntlet)\]/.exec(line);
  if (!m) return console.log(line);
  const tag = m[1]!;
  const c = tag === "env" ? colour.cyan : tag === "build" ? colour.yellow : tag === "service" ? colour.dim : colour.magenta;
  const rest = line.slice(m[0].length);
  const highlighted = /FAILED|ERROR/.test(rest) ? colour.red(rest) : / passed/.test(rest) ? colour.green(rest) : rest;
  console.log(c(m[0]) + highlighted);
}

function exitCodeFor(status: string) {
  return status === "pass" ? 0 : status === "fail" ? 1 : 2;
}

// ---- commands ----

async function cmdTest(argv: string[]) {
  const { values } = parseArgs({
    args: argv,
    options: {
      stage: { type: "string" },
      only: { type: "boolean" },
      workspace: { type: "string" },
      debug: { type: "boolean" },
      port: { type: "string" },
    },
  });
  const local = readLocalState();
  const portFlag = values.port !== undefined ? Number(values.port) : undefined;
  if (portFlag !== undefined && (!Number.isInteger(portFlag) || portFlag < 1024 || portFlag > 65535)) {
    console.error(colour.red("forge: --port must be a whole number from 1024 to 65535"));
    process.exit(2);
  }
  const workspace = path.resolve(
    expandHome(values.workspace ?? (existsSync(path.join(process.cwd(), "forge.yml")) ? process.cwd() : local.workspace)),
  );

  if (await serverUp()) {
    const start = await api<{ id?: string; target?: string; error?: string; active_run_id?: string }>("POST", "/api/runs", {
      kind: "stage",
      course: local.course,
      target: values.stage,
      only: values.only,
      port: portFlag,
      workspace,
    });
    if (start.status !== 201 || !start.body.id) {
      console.error(colour.red(`forge: ${start.body.error ?? `server returned ${start.status}`}`));
      if (start.body.active_run_id) console.error(`  active run: ${start.body.active_run_id} (see the Forge app, or wait for it to finish)`);
      process.exit(2);
    }
    console.log(colour.dim(`(running through the Forge server; this run also appears in the app)`));
    const result = await streamRun(start.body.id);
    printResult(result);
    process.exit(exitCodeFor(result?.status ?? "error"));
  }

  // Direct mode: no server. Record the run for the server to import later.
  const target = values.stage ?? currentStageLocal(local);
  const id = `r${Date.now().toString(36)}${Math.random().toString(16).slice(2, 8)}`;
  const logsDir = path.join(dataDir, "logs");
  mkdirSync(logsDir, { recursive: true });
  const logPath = path.join(logsDir, `${id}.log`);
  writeFileSync(logPath, "");
  const startedAt = new Date().toISOString();
  const abort = new AbortController();
  process.on("SIGINT", () => {
    console.log(colour.yellow("\ncancelling… (stopping your service)"));
    abort.abort();
  });
  const log = (line: string) => {
    appendFileSync(logPath, line + "\n");
    printLine(line);
  };
  log(`[env] run ${id}: stage ${target}${values.only ? " (only)" : " plus earlier stages"} in ${workspace} (server not running; direct mode)`);
  const { result, gitSha } = await runStage({
    contentRoot,
    stateDir: path.join(dataDir, "runner-state"),
    workspace,
    course: local.course,
    target,
    only: values.only,
    port: portFlag ?? local.servicePort ?? undefined,
    runId: id,
    log,
    signal: abort.signal,
    debug: values.debug,
  });
  const pending = path.join(dataDir, "pending-runs");
  mkdirSync(pending, { recursive: true });
  writeFileSync(
    path.join(pending, `${id}.json`),
    JSON.stringify(
      { id, course: local.course, target, only: !!values.only, started_at: startedAt, finished_at: new Date().toISOString(), log_path: logPath, git_sha: gitSha, result },
      null,
      2,
    ),
  );
  printResult(result);
  process.exit(exitCodeFor(result.status));
}

async function cmdGauntlet(argv: string[]) {
  const { values, positionals } = parseArgs({ args: argv, options: { workspace: { type: "string" }, port: { type: "string" } }, allowPositionals: true });
  const scenario = positionals[0];
  if (!scenario) {
    console.error("usage: forge gauntlet <scenario> [--port <port>] [--workspace <dir>]");
    process.exit(2);
  }
  const local = readLocalState();
  const workspace = path.resolve(expandHome(values.workspace ?? (existsSync(path.join(process.cwd(), "forge.yml")) ? process.cwd() : local.workspace)));
  const port = values.port ? Number(values.port) : undefined;
  if (await serverUp()) {
    const start = await api<{ id?: string; error?: string; active_run_id?: string }>("POST", "/api/runs", { kind: "gauntlet", course: local.course, target: scenario, workspace, port });
    if (start.status !== 201 || !start.body.id) {
      console.error(colour.red(`forge: ${start.body.error ?? `server returned ${start.status}`}`));
      process.exit(2);
    }
    console.log(colour.dim("(running through the Forge server; the report appears in the app)"));
    const result = await streamRun(start.body.id);
    printResult(result);
    process.exit(exitCodeFor(result?.status ?? "error"));
  }
  const { runGauntlet } = await import("@forge/runner");
  const id = `r${Date.now().toString(36)}${Math.random().toString(16).slice(2, 8)}`;
  const logsDir = path.join(dataDir, "logs");
  mkdirSync(logsDir, { recursive: true });
  const logPath = path.join(logsDir, `${id}.log`);
  writeFileSync(logPath, "");
  const startedAt = new Date().toISOString();
  const abort = new AbortController();
  process.on("SIGINT", () => abort.abort());
  const log = (line: string) => {
    appendFileSync(logPath, line + "\n");
    printLine(line);
  };
  const { result, gitSha } = await runGauntlet({
    contentRoot, stateDir: path.join(dataDir, "runner-state"), workspace, course: local.course, scenario, runId: id, log, signal: abort.signal,
    port: port ?? local.servicePort ?? undefined,
  });
  const pending = path.join(dataDir, "pending-runs");
  mkdirSync(pending, { recursive: true });
  writeFileSync(path.join(pending, `${id}.json`), JSON.stringify({ id, kind: "gauntlet", course: local.course, target: scenario, only: false, started_at: startedAt, finished_at: new Date().toISOString(), log_path: logPath, git_sha: gitSha, result }, null, 2));
  printResult(result);
  process.exit(exitCodeFor(result.status));
}

async function streamRun(id: string): Promise<RunResult | null> {
  const res = await fetch(`${SERVER}/api/runs/${id}/stream`);
  if (!res.body) return null;
  const decoder = new TextDecoder();
  let buf = "";
  let result: RunResult | null = null;
  const onInt = () => {
    console.log(colour.yellow("\ncancelling… (stopping your service)"));
    void fetch(`${SERVER}/api/runs/${id}/cancel`, { method: "POST" });
  };
  process.on("SIGINT", onInt);
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    buf += decoder.decode(chunk, { stream: true });
    let idx;
    while ((idx = buf.indexOf("\n\n")) >= 0) {
      const frame = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      const event = /^event: (.+)$/m.exec(frame)?.[1];
      const data = /^data: (.+)$/m.exec(frame)?.[1];
      if (!event || !data) continue;
      const parsed = JSON.parse(data);
      if (event === "log") printLine(parsed.line);
      if (event === "end") result = parsed.result;
    }
  }
  process.off("SIGINT", onInt);
  return result;
}

async function cmdInit(argv: string[]) {
  const { values, positionals } = parseArgs({ args: argv, options: { path: { type: "string" }, track: { type: "string" } }, allowPositionals: true });
  const course = positionals[0];
  if (!course) {
    console.error("usage: forge init <course> [--track java-spring|python-django] [--path <dir>]");
    process.exit(2);
  }
  const local = readLocalState();
  const dest = path.resolve(expandHome(values.path ?? local.workspace));
  let track: string | undefined;
  if (await serverUp()) {
    const r = await api<{ ok?: boolean; error?: string; lines?: string[]; path?: string; track?: string }>("POST", "/api/init", {
      course,
      path: values.path ? dest : undefined,
      track: values.track,
    });
    if (!r.body.ok) {
      console.error(colour.red(`forge init: ${r.body.error}`));
      process.exit(1);
    }
    r.body.lines?.forEach((l) => console.log(l));
    track = r.body.track;
  } else {
    try {
      track = (await initWorkspace(contentRoot, course, dest, (l) => console.log(l), values.track)).track;
    } catch (e) {
      if (e instanceof InitError) {
        console.error(colour.red(`forge init: ${e.message}`));
        process.exit(1);
      }
      throw e;
    }
    if (values.path) console.log(colour.yellow(`Note: start the Forge app and set the workspace path to ${dest} in Settings.`));
  }
  const buildNote = track === "python-django" ? "# needs uv; installs Python 3.13 and Django" : "# needs JDK 25 (JAVA_HOME)";
  console.log(`\nNext:\n  cd ${dest}\n  ./build.sh        ${buildNote}\n  forge test`);
}

async function cmdEnv(argv: string[]) {
  const action = argv[0];
  if (!action || !["up", "down", "reset"].includes(action)) {
    console.error("usage: forge env up|down|reset");
    process.exit(2);
  }
  const local = readLocalState();
  if (await serverUp()) {
    const r = await api<{ ok?: boolean; error?: string; fix?: string; lines?: string[] }>("POST", `/api/env/${action}`, { course: local.course });
    r.body.lines?.forEach(printLine);
    if (!r.body.ok) {
      console.error(colour.red(`forge env ${action}: ${r.body.error}`));
      if (r.body.fix) console.error(`fix: ${r.body.fix}`);
      process.exit(2);
    }
  } else {
    try {
      if (action === "up") await envUp(contentRoot, local.course, printLine);
      if (action === "down") await envDown(contentRoot, local.course, printLine);
      if (action === "reset") {
        await envUp(contentRoot, local.course, printLine);
        await envReset(printLine);
      }
    } catch (e) {
      if (e instanceof RunFailure) {
        console.error(colour.red(`forge env ${action}: ${e.message}`));
        console.error(`fix: ${e.fix}`);
        process.exit(2);
      }
      throw e;
    }
  }
  console.log(colour.green(`env ${action}: done`));
}

async function cmdStatus() {
  const local = readLocalState();
  let statuses: { slug: string; status: string; attempts: number }[];
  let current: string;
  if (await serverUp()) {
    const r = await api<{ current_stage: string; stages: { slug: string; status: string; attempts: number }[] }>("GET", `/api/status/${local.course}`);
    statuses = r.body.stages;
    current = r.body.current_stage;
  } else {
    const def = loadCourseDefinition(contentRoot, local.course);
    current = currentStageLocal(local);
    statuses = def.course.stages.map((s) => ({ slug: s.slug, status: local.statuses[s.slug] ?? "—", attempts: 0 }));
    console.log(colour.dim("(server not running: showing progress recorded so far; runs made since are imported on next start)"));
  }
  const def = loadCourseDefinition(contentRoot, local.course);
  console.log(`${colour.bold(def.course.name)}  (${local.course})\nworkspace: ${local.workspace}\n`);
  def.course.stages.forEach((s, i) => {
    const st = statuses.find((x) => x.slug === s.slug)?.status ?? "locked";
    const mark = st === "passed" ? colour.green("✓") : st === "disputed" ? colour.yellow("!") : s.slug === current ? colour.cyan("→") : " ";
    console.log(` ${mark} ${String(i + 1).padStart(2)}. ${s.name.padEnd(42)} ${colour.dim(s.slug)}  ${st}`);
  });
  console.log(`\ncurrent stage: ${current}\nreviews due: (review cards arrive in M3)`);
}

const [cmd, ...rest] = process.argv.slice(2);
switch (cmd) {
  case "test":
    await cmdTest(rest);
    break;
  case "init":
    await cmdInit(rest);
    break;
  case "env":
    await cmdEnv(rest);
    break;
  case "status":
    await cmdStatus();
    break;
  case "gauntlet":
    await cmdGauntlet(rest);
    break;
  case "export":
    console.log("Export arrives in milestone M3 (with notes and review cards).");
    process.exit(2);
    break;
  default:
    console.log(USAGE);
    process.exit(cmd && cmd !== "help" && cmd !== "--help" ? 2 : 0);
}
