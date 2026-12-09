import { existsSync } from "node:fs";
import path from "node:path";
import { tsImport } from "tsx/esm/api";
import type { ForgeYml as ForgeYmlType, RunResult, TestResult } from "@forge/shared";
import { createContext, isExpectationError, isStageTest, type StageTest } from "@forge/testkit";
import { loadCourseDefinition, type CourseDefinition } from "./course.ts";
import { ENV, envReset, envUp, urls, checkDocker } from "./env.ts";
import { readForgeYml, ForgeYmlError } from "./forge-yml.ts";
import { RunFailure } from "./failure.ts";
import { serviceEnvFor } from "./service-env.ts";
import { computeBuildHash, lastSuccessfulBuildHash, recordSuccessfulBuild, runBuild } from "./build.ts";
import { OutputTail, portInUse, startService, waitHealthy, type ServiceHandle } from "./service.ts";
import { exec } from "./exec.ts";
import { PaymentProvider } from "./payment-provider.ts";

export interface RunStageOptions {
  contentRoot: string;
  /** Forge-owned directory for runner state (build hashes). Never inside the workspace. */
  stateDir: string;
  workspace: string;
  course: string;
  target: string;
  only?: boolean;
  runId: string;
  log: (line: string) => void;
  signal?: AbortSignal;
  /** Overrides forge.yml `port` (the service-port setting or `forge test --port`). */
  port?: number;
  /** Overrides forge.yml `debug`. */
  debug?: boolean;
}

export interface RunStageOutcome {
  result: RunResult;
  gitSha: string | null;
}

const HEALTH_TIMEOUT_MS = 60_000;

class Cancelled extends Error {}

/** Starts the mock payment provider for one run, pointed at the service's port. */
export async function startProvider(servicePort: number, log: (l: string) => void): Promise<PaymentProvider> {
  const p = new PaymentProvider(ENV.paymentProvider.port);
  p.serviceUrl = `http://127.0.0.1:${servicePort}`;
  p.log = log;
  try {
    await p.start();
  } catch (e) {
    throw new RunFailure(
      "port_in_use",
      `Forge could not start its mock payment provider on port ${ENV.paymentProvider.port}: ${(e as Error).message}`,
      `Another Forge run (or another program) holds port ${ENV.paymentProvider.port}. Find it with \`lsof -nP -iTCP:${ENV.paymentProvider.port} -sTCP:LISTEN\`.`,
    );
  }
  return p;
}

async function loadStageTest(file: string): Promise<StageTest> {
  const mod = (await tsImport(file, import.meta.url)) as { default?: unknown };
  let candidate: unknown = mod.default;
  if (!isStageTest(candidate) && candidate && typeof candidate === "object" && "default" in candidate) {
    candidate = (candidate as { default: unknown }).default;
  }
  if (!isStageTest(candidate)) {
    throw new RunFailure("internal", `${file} does not default-export defineStageTest(...).`, "This is a Forge content bug; report it.");
  }
  return candidate;
}

async function gitSha(workspace: string): Promise<string | null> {
  const r = await exec("git", ["-C", workspace, "rev-parse", "HEAD"], { timeoutMs: 5000 });
  return r.code === 0 ? r.stdout.trim() : null;
}

function withTimeout<T>(p: Promise<T>, ms: number, onTimeout: () => Error): Promise<T> {
  let timer: NodeJS.Timeout;
  return Promise.race([
    p.finally(() => clearTimeout(timer)),
    new Promise<T>((_, reject) => {
      timer = setTimeout(() => reject(onTimeout()), ms);
    }),
  ]);
}

/** Runs one stage (and, unless `only`, every earlier stage as regression). Spec 8.1. */
export async function runStage(opts: RunStageOptions): Promise<RunStageOutcome> {
  const started = Date.now();
  const { log, signal } = opts;
  const tail = new OutputTail(200);
  let svc: ServiceHandle | undefined;
  let def: CourseDefinition | undefined;
  let build: RunResult["build"];
  let envTouched = false;
  let provider: PaymentProvider | undefined;
  const tests: TestResult[] = [];
  const sha = await gitSha(opts.workspace);

  const finish = (partial: Omit<RunResult, "version" | "kind" | "target" | "duration_ms">): RunStageOutcome => ({
    result: { version: 1, kind: "stage", target: opts.target, duration_ms: Date.now() - started, build, ...partial },
    gitSha: sha,
  });
  const checkCancel = () => {
    if (signal?.aborted) throw new Cancelled();
  };

  try {
    // 1. forge.yml
    let forge: ForgeYmlType;
    try {
      forge = readForgeYml(opts.workspace);
    } catch (e) {
      if (e instanceof ForgeYmlError) {
        const fix =
          e.code === "workspace_missing"
            ? `Run \`forge init ${opts.course}\` to create it, or set the workspace path in Settings.`
            : e.code === "forge_yml_missing"
              ? "forge.yml must sit at the root of your workspace. Restore it from the starter (`forge init` creates it)."
              : "Fix forge.yml so it matches the format in the stage brief (course, run, port, health; build and debug are optional).";
        throw new RunFailure(e.code, e.message, fix);
      }
      throw e;
    }
    if (forge.course !== opts.course) {
      throw new RunFailure(
        "course_mismatch",
        `forge.yml says course "${forge.course}", but this run is for "${opts.course}".`,
        `Set "course: ${opts.course}" in forge.yml, or switch the current course in Settings.`,
      );
    }
    def = loadCourseDefinition(opts.contentRoot, opts.course);
    const stageSlugs = def.course.stages.map((s) => s.slug);
    const targetIndex = stageSlugs.indexOf(opts.target);
    if (targetIndex < 0) {
      throw new RunFailure("unknown_stage", `Stage "${opts.target}" is not part of ${opts.course}.`, `Choose one of: ${stageSlugs.join(", ")}.`);
    }
    const debug = opts.debug ?? forge.debug;
    if (opts.port && opts.port !== forge.port) {
      log(`[env] service port ${opts.port} (overriding forge.yml, which says ${forge.port})`);
      forge = { ...forge, port: opts.port };
    }

    // Fail fast on Docker before spending time on a build.
    const docker = await checkDocker();
    if (!docker.ok) {
      throw new RunFailure(
        "docker_unavailable",
        `Docker is not running, so Forge cannot start Postgres and Redis for your service. (${docker.detail})`,
        'Start Docker Desktop (run `open -a Docker` or open it from Applications), wait until it shows "Engine running", then run the test again.',
      );
    }

    const serviceEnv = serviceEnvFor(def.course, forge, opts.runId);

    // Build (spec 6): skipped when nothing under the source and build-config paths changed.
    if (forge.build) {
      checkCancel();
      const hash = computeBuildHash(opts.workspace, forge.build_inputs);
      if (hash === lastSuccessfulBuildHash(opts.stateDir, opts.workspace)) {
        build = { status: "skipped", reason: "no source or build-config changes since the last successful build" };
        log("[build] skipped: no changes since the last successful build");
      } else {
        log(`[build] ${forge.build}`);
        const t0 = Date.now();
        const b = await runBuild(forge.build, opts.workspace, serviceEnv, log, signal);
        checkCancel();
        if (b.code !== 0) {
          build = { status: "fail", duration_ms: Date.now() - t0, output_tail: b.outputTail };
          log(`[build] failed (exit code ${b.code ?? "killed"})`);
          return finish({
            status: "fail",
            summary: "The build failed, so no tests ran.",
            tests: [
              {
                stage: opts.target,
                status: "fail",
                message: b.timedOut
                  ? `Your build command (${forge.build}) did not finish within 10 minutes.`
                  : `Your build command (${forge.build}) exited with code ${b.code}, so no tests ran. See the build output in this result for the compiler errors.`,
              },
            ],
          });
        }
        build = { status: "pass", duration_ms: Date.now() - t0 };
        log(`[build] succeeded in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
        recordSuccessfulBuild(opts.stateDir, opts.workspace, computeBuildHash(opts.workspace, forge.build_inputs));
      }
    }

    // 2–3. Environment up and reset.
    checkCancel();
    envTouched = true;
    await envUp(opts.contentRoot, opts.course, log, signal);
    checkCancel();
    await envReset(log);

    // 4. Start the learner's service.
    if (await portInUse(forge.port)) {
      throw new RunFailure(
        "port_in_use",
        `Something is already listening on port ${forge.port}, so Forge cannot start your service there.`,
        `Choose a free port for your service in Settings (or run \`forge test --port <port>\`), or find what holds it with \`lsof -nP -iTCP:${forge.port} -sTCP:LISTEN\` and stop it (often your service still running from your IDE or terminal).`,
      );
    }
    provider = await startProvider(forge.port, log);
    log(`[service] starting: ${forge.run} (PORT=${forge.port})`);
    svc = startService(forge.run, opts.workspace, serviceEnv, log, tail);
    provider.onKillService = async () => svc?.stop();

    // 5. Health wait.
    const healthUrl = `http://127.0.0.1:${forge.port}${forge.health}`;
    const h = await waitHealthy(healthUrl, HEALTH_TIMEOUT_MS, svc, signal);
    checkCancel();
    if (!h.ok) {
      const message =
        h.reason === "exited"
          ? `Your service exited with code ${svc.exitCode()} before GET ${forge.health} returned 200. Its last output is below.`
          : `Your service did not return 200 from GET ${forge.health} within ${HEALTH_TIMEOUT_MS / 1000} seconds (last response: ${
              h.lastStatus ? `status ${h.lastStatus}` : "no connection"
            }). Check that it listens on the port in the PORT environment variable (${forge.port}) and that ${forge.health} returns 200.`;
      log(`[service] ${message}`);
      return finish({
        status: "fail",
        summary: "The service did not become healthy, so no tests ran.",
        tests: [{ stage: opts.target, status: "fail", message }],
        service_output_tail: tail.text(),
      });
    }
    log(`[service] healthy after ${(h.ms / 1000).toFixed(1)} s`);

    // 6. Tests: target first, then earlier stages, latest first. Stop at the first failure.
    const order = opts.only ? [opts.target] : stageSlugs.slice(0, targetIndex + 1).reverse();
    let failed = false;
    for (const slug of order) {
      if (failed) {
        tests.push({ stage: slug, status: "skipped" });
        continue;
      }
      checkCancel();
      const stageDef = def.course.stages.find((s) => s.slug === slug)!;
      const testFile = path.join(def.stageDirs[slug]!, "test.ts");
      if (!existsSync(testFile)) throw new RunFailure("internal", `Missing ${testFile}.`, "This is a Forge content bug; report it.");
      const test = await loadStageTest(testFile);
      const stageStart = Date.now();
      const notes: string[] = [];
      let outcome: TestResult = { stage: slug, status: "pass", attempts: stageDef.repeat };
      for (let attempt = 1; attempt <= stageDef.repeat; attempt++) {
        checkCancel();
        const prefix = `[stage:${slug}]`;
        log(`${prefix} ${stageDef.repeat > 1 ? `attempt ${attempt}/${stageDef.repeat}` : "running"}`);
        const ctx = createContext({
          stage: slug,
          baseUrl: `http://127.0.0.1:${forge.port}`,
          databaseUrl: urls.pgDirect(),
          redisUrl: urls.redisDirect(),
          toxiproxyUrl: ENV.toxiproxy.url,
          debug,
          serviceEnv: def.course.service_env,
          payment: provider,
          log: (m) => m.split("\n").forEach((l) => log(`${prefix} ${l}`)),
          service: {
            kill: async () => svc?.stop(),
            restart: async () => {
              await svc?.stop();
              svc = startService(forge.run, opts.workspace, serviceEnv, log, tail);
              const r = await waitHealthy(healthUrl, HEALTH_TIMEOUT_MS, svc, signal);
              if (!r.ok) throw new Error("The service did not become healthy again after a restart.");
            },
          },
        });
        try {
          await withTimeout(
            test.fn(ctx.t),
            stageDef.timeout_s * 1000,
            () =>
              Object.assign(
                new Error(
                  `The test for this stage did not finish within ${stageDef.timeout_s} seconds. Your service may be stuck on a request (for example, waiting for a lock or a database connection).`,
                ),
                { isForgeExpectation: true, exchange: ctx.t.api.lastExchange },
              ),
          );
          if (attempt === 1) notes.push(...ctx.notes);
        } catch (e) {
          if (isExpectationError(e)) {
            let message = e.message;
            if (svc?.hasExited()) message += ` Your service exited (code ${svc.exitCode()}) during the test.`;
            outcome = {
              stage: slug,
              status: "fail",
              attempt,
              attempts: stageDef.repeat,
              message,
              exchange: e.exchange,
            };
            log(`${prefix} FAILED${stageDef.repeat > 1 ? ` on attempt ${attempt}/${stageDef.repeat}` : ""}: ${message}`);
          } else {
            throw new RunFailure(
              "internal",
              `The test for stage "${slug}" crashed: ${(e as Error).stack?.split("\n").slice(0, 3).join(" ") ?? String(e)}`,
              "This is probably a bug in Forge's stage test, not in your code. Mark the stage as disputed with this message.",
            );
          }
        } finally {
          await ctx.close();
        }
        if (outcome.status === "fail") break;
      }
      outcome.duration_ms = Date.now() - stageStart;
      if (notes.length) outcome.notes = notes;
      tests.push(outcome);
      if (outcome.status === "fail") failed = true;
      else log(`[stage:${slug}] passed${stageDef.repeat > 1 ? ` ${stageDef.repeat}/${stageDef.repeat}` : ""} (${outcome.duration_ms} ms)`);
    }

    return finish({ status: failed ? "fail" : "pass", tests, service_output_tail: tail.text(80) });
  } catch (e) {
    if (e instanceof Cancelled || signal?.aborted) {
      log("[env] run cancelled");
      return finish({ status: "cancelled", tests, service_output_tail: tail.text(80) });
    }
    if (e instanceof RunFailure) {
      log(`[env] ERROR: ${e.message}`);
      log(`[env] fix: ${e.fix}`);
      return finish({ status: "error", tests, error: { code: e.code, message: e.message, fix: e.fix }, service_output_tail: tail.text(80) || undefined });
    }
    const err = e as Error;
    log(`[env] ERROR: ${err.message}`);
    return finish({
      status: "error",
      tests,
      error: {
        code: "internal",
        message: `Forge hit an unexpected error: ${err.message}`,
        fix: "Run `forge env reset` and try again. If it repeats, check `docker ps` and the server log.",
      },
      service_output_tail: tail.text(80) || undefined,
    });
  } finally {
    // 7. Always kill the process group, and clear any faults a test left behind.
    if (provider) await provider.stop();
    if (svc) {
      await svc.stop();
      log("[service] stopped");
    }
    if (envTouched) {
      await fetch(`${ENV.toxiproxy.url}/reset`, { method: "POST", signal: AbortSignal.timeout(3000) }).catch(() => {});
    }
  }
}
