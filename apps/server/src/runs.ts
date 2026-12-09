import { EventEmitter } from "node:events";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { desc, eq, and } from "drizzle-orm";
import { runGauntlet, runStage } from "@forge/runner";
import type { RunResult, RunSummary, StartRunBody } from "@forge/shared";
import { schema, type Db } from "./db/index.ts";
import { contentRoot, paths } from "./paths.ts";
import { currentStage, recordRunFinished, recordRunStarted } from "./progress.ts";
import { expandHome, getSettings } from "./settings.ts";
import type { Content } from "./content/loader.ts";

export function newRunId() {
  return `r${Date.now().toString(36)}${randomBytes(3).toString("hex")}`;
}

interface ActiveRun {
  id: string;
  lines: string[];
  emitter: EventEmitter;
  abort: AbortController;
}

export class HttpError extends Error {
  constructor(
    public statusCode: number,
    message: string,
    public extra: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

export type RunListener = (ev: { type: "log"; line: string } | { type: "end"; status: string; result: RunResult | null }) => void;

export class RunManager {
  private active: ActiveRun | undefined;

  constructor(
    private db: Db,
    private content: () => Content,
    private log: (m: string) => void,
  ) {
    mkdirSync(paths.logs, { recursive: true });
  }

  activeId() {
    return this.active?.id;
  }

  start(body: StartRunBody): { id: string; target: string } {
    if (this.active) throw new HttpError(409, "A run is already in progress.", { active_run_id: this.active.id });
    const course = this.content().courses[body.course];
    if (!course) throw new HttpError(404, `Unknown course "${body.course}".`);
    const stageSlugs = course.course.stages.map((s) => s.slug);
    const isGauntlet = body.kind === "gauntlet";
    const target = isGauntlet ? body.target : (body.target ?? currentStage(this.db, body.course, stageSlugs));
    if (!target) throw new HttpError(400, "A gauntlet run needs a target scenario.");
    if (isGauntlet ? !course.gauntlets.some((g) => g.slug === target) : !stageSlugs.includes(target)) {
      throw new HttpError(404, `Unknown ${isGauntlet ? "gauntlet" : "stage"} "${target}" in ${body.course}.`);
    }
    const settings = getSettings(this.db);
    const workspace = path.resolve(expandHome(body.workspace ?? settings.workspace_path));

    const id = newRunId();
    const startedAt = new Date().toISOString();
    const logPath = path.join(paths.logs, `${id}.log`);
    writeFileSync(logPath, "");
    this.db
      .insert(schema.runs)
      .values({ id, kind: body.kind, courseSlug: body.course, targetSlug: target, startedAt, status: "running", logPath })
      .run();
    if (!isGauntlet) recordRunStarted(this.db, body.course, stageSlugs, target, startedAt);

    const run: ActiveRun = { id, lines: [], emitter: new EventEmitter(), abort: new AbortController() };
    run.emitter.setMaxListeners(50);
    this.active = run;
    const onLog = (line: string) => {
      run.lines.push(line);
      appendFileSync(logPath, line + "\n");
      run.emitter.emit("event", { type: "log", line });
    };
    onLog(`[env] run ${id}: ${isGauntlet ? `gauntlet ${target}` : `stage ${target}${body.only ? " (only)" : " plus earlier stages"}`} in ${workspace}`);

    const common = {
      contentRoot,
      stateDir: paths.runnerState,
      workspace,
      course: body.course,
      port: body.port ?? settings.service_port ?? undefined,
      runId: id,
      log: onLog,
      signal: run.abort.signal,
    };
    void (isGauntlet ? runGauntlet({ ...common, scenario: target }) : runStage({ ...common, target, only: body.only }))
      .then(({ result, gitSha }) => this.finish(run, body, stageSlugs, target, result, gitSha))
      .catch((e) => {
        this.log(`run ${id} crashed: ${(e as Error).stack}`);
        const result: RunResult = {
          version: 1,
          kind: body.kind,
          status: "error",
          target,
          duration_ms: Date.now() - Date.parse(startedAt),
          tests: [],
          error: { code: "internal", message: `Forge crashed during the run: ${(e as Error).message}`, fix: "Check the server log, then try again." },
        };
        this.finish(run, body, stageSlugs, target, result, null);
      });
    return { id, target };
  }

  private finish(run: ActiveRun, body: StartRunBody, stageSlugs: string[], target: string, result: RunResult, gitSha: string | null) {
    const finishedAt = new Date().toISOString();
    this.db
      .update(schema.runs)
      .set({ status: result.status, finishedAt, resultJson: result, gitSha })
      .where(eq(schema.runs.id, run.id))
      .run();
    if (body.kind === "stage") recordRunFinished(this.db, body.course, stageSlugs, target, result.status, !!body.only, finishedAt);
    const line = `[env] run ${run.id} finished: ${result.status.toUpperCase()} in ${(result.duration_ms / 1000).toFixed(1)} s`;
    run.lines.push(line);
    appendFileSync(path.join(paths.logs, `${run.id}.log`), line + "\n");
    run.emitter.emit("event", { type: "log", line });
    run.emitter.emit("event", { type: "end", status: result.status, result });
    this.active = undefined;
  }

  cancel(id: string) {
    if (this.active?.id !== id) throw new HttpError(409, "That run is not active.");
    this.active.abort.abort();
  }

  /** Returns existing lines and subscribes to new ones; null if the run is not active. */
  subscribe(id: string, listener: RunListener): { lines: string[]; unsubscribe: () => void } | null {
    if (this.active?.id !== id) return null;
    const run = this.active;
    run.emitter.on("event", listener);
    return { lines: [...run.lines], unsubscribe: () => run.emitter.off("event", listener) };
  }

  getRun(id: string) {
    return this.db.select().from(schema.runs).where(eq(schema.runs.id, id)).get();
  }

  listRuns(course: string, target?: string, limit = 20): RunSummary[] {
    const where = target ? and(eq(schema.runs.courseSlug, course), eq(schema.runs.targetSlug, target)) : eq(schema.runs.courseSlug, course);
    return this.db
      .select()
      .from(schema.runs)
      .where(where)
      .orderBy(desc(schema.runs.startedAt))
      .limit(limit)
      .all()
      .map(toSummary);
  }

  /** Any run left "running" by a crashed server is marked cancelled. */
  recoverInterrupted() {
    this.db
      .update(schema.runs)
      .set({ status: "cancelled", finishedAt: new Date().toISOString() })
      .where(eq(schema.runs.status, "running"))
      .run();
  }

  /** Imports runs the CLI made while the server was down (spec 8.5). */
  importPendingRuns(): number {
    if (!existsSync(paths.pendingRuns)) return 0;
    let n = 0;
    for (const f of readdirSync(paths.pendingRuns).filter((x) => x.endsWith(".json")).sort()) {
      const file = path.join(paths.pendingRuns, f);
      try {
        const p = JSON.parse(readFileSync(file, "utf8")) as PendingRun;
        if (!this.getRun(p.id)) {
          this.db
            .insert(schema.runs)
            .values({
              id: p.id,
              kind: p.kind ?? "stage",
              courseSlug: p.course,
              targetSlug: p.target,
              startedAt: p.started_at,
              finishedAt: p.finished_at,
              status: p.result.status,
              resultJson: p.result,
              logPath: p.log_path,
              gitSha: p.git_sha,
            })
            .run();
          const course = this.content().courses[p.course];
          if (course && (p.kind ?? "stage") === "stage") {
            const slugs = course.course.stages.map((s) => s.slug);
            recordRunStarted(this.db, p.course, slugs, p.target, p.started_at);
            recordRunFinished(this.db, p.course, slugs, p.target, p.result.status, p.only, p.finished_at);
          }
          n++;
        }
        rmSync(file);
      } catch (e) {
        this.log(`could not import ${file}: ${(e as Error).message}`);
      }
    }
    return n;
  }
}

export interface PendingRun {
  id: string;
  kind?: "stage" | "gauntlet";
  course: string;
  target: string;
  only: boolean;
  started_at: string;
  finished_at: string;
  log_path: string;
  git_sha: string | null;
  result: RunResult;
}

export function toSummary(r: typeof schema.runs.$inferSelect): RunSummary {
  return {
    id: r.id,
    kind: r.kind,
    course_slug: r.courseSlug,
    target_slug: r.targetSlug,
    started_at: r.startedAt,
    finished_at: r.finishedAt,
    status: r.status,
  };
}
