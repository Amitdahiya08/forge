import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { parse as parseYaml } from "yaml";
import { tsImport } from "tsx/esm/api";
import { ScenarioYml, type ForgeYml, type GauntletFault, type GauntletReport, type RunResult } from "@forge/shared";
import { createApiClient, isInvariants, type InvariantContext } from "@forge/testkit";
import { loadCourseDefinition } from "./course.ts";
import { ENV, envReset, envUp, urls, checkDocker } from "./env.ts";
import { readForgeYml, ForgeYmlError } from "./forge-yml.ts";
import { RunFailure } from "./failure.ts";
import { serviceEnvFor } from "./service-env.ts";
import { computeBuildHash, lastSuccessfulBuildHash, recordSuccessfulBuild, runBuild } from "./build.ts";
import { OutputTail, portInUse, startService, waitHealthy, type ServiceHandle } from "./service.ts";
import { exec } from "./exec.ts";
import { startProvider } from "./stage-run.ts";
import type { PaymentProvider } from "./payment-provider.ts";

export const K6_IMAGE = "grafana/k6:1.4.2";
const HEALTH_TIMEOUT_MS = 60_000;

export interface RunGauntletOptions {
  contentRoot: string;
  stateDir: string;
  workspace: string;
  course: string;
  scenario: string;
  runId: string;
  port?: number;
  log: (line: string) => void;
  signal?: AbortSignal;
}

export function loadScenario(courseDir: string, slug: string): { dir: string; scenario: ScenarioYml } {
  const dir = path.join(courseDir, "gauntlet", slug);
  const file = path.join(dir, "scenario.yml");
  if (!existsSync(file)) throw new RunFailure("unknown_stage", `There is no gauntlet "${slug}" (${file}).`, "Check the scenario name.");
  const parsed = ScenarioYml.safeParse(parseYaml(readFileSync(file, "utf8")));
  if (!parsed.success) {
    throw new RunFailure("internal", `${file}: ${parsed.error.issues.map((i) => `field "${i.path.join(".")}": ${i.message}`).join("; ")}`, "This is a Forge content bug.");
  }
  return { dir, scenario: parsed.data };
}

function percentile(sorted: number[], p: number) {
  if (!sorted.length) return 0;
  return Math.round(sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))]!);
}

interface Sample {
  t: number;
  ms: number;
  status: number;
  name: string;
}

/** Toxiproxy toxics added for one fault, removed when it ends. */
async function addToxic(proxy: string, type: string, attributes: Record<string, number>, streams: ("downstream" | "upstream")[]) {
  const names: string[] = [];
  for (const stream of streams) {
    const name = `gauntlet_${type}_${stream}_${Date.now()}`;
    const res = await fetch(`${ENV.toxiproxy.url}/proxies/${proxy}/toxics`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name, type, stream, toxicity: 1, attributes }),
    });
    if (!res.ok) throw new Error(`Toxiproxy refused ${type}: ${res.status} ${await res.text()}`);
    names.push(name);
  }
  return async () => {
    for (const n of names) await fetch(`${ENV.toxiproxy.url}/proxies/${proxy}/toxics/${n}`, { method: "DELETE" }).catch(() => {});
  };
}

function faultLabel(f: GauntletFault): string {
  switch (f.type) {
    case "latency":
      return `+${f.ms} ms latency on ${f.target}`;
    case "timeout":
      return `${f.target} hangs`;
    case "reset_peer":
      return `${f.target} connections reset`;
    case "kill_service":
      return "your service killed";
    case "kill_container":
      return `${f.target} container killed`;
    case "pause_container":
      return `${f.target} container paused`;
  }
}

/** Runs one gauntlet scenario against the learner's service (spec 8.6). */
export async function runGauntlet(opts: RunGauntletOptions): Promise<{ result: RunResult; gitSha: string | null }> {
  const started = Date.now();
  const { log, signal } = opts;
  const tail = new OutputTail(200);
  const notes: string[] = [];
  let svc: ServiceHandle | undefined;
  let provider: PaymentProvider | undefined;
  let build: RunResult["build"];
  let k6Name: string | undefined;
  const cleanups: (() => Promise<void>)[] = [];
  const shaRes = await exec("git", ["-C", opts.workspace, "rev-parse", "HEAD"], { timeoutMs: 5000 });
  const gitSha = shaRes.code === 0 ? shaRes.stdout.trim() : null;
  const finish = (partial: Omit<RunResult, "version" | "kind" | "target" | "duration_ms">) => ({
    result: { version: 1 as const, kind: "gauntlet" as const, target: opts.scenario, duration_ms: Date.now() - started, build, ...partial },
    gitSha,
  });

  try {
    let forge: ForgeYml;
    try {
      forge = readForgeYml(opts.workspace);
    } catch (e) {
      if (e instanceof ForgeYmlError) throw new RunFailure(e.code, e.message, "Fix forge.yml (see the stage briefs).");
      throw e;
    }
    if (opts.port) forge = { ...forge, port: opts.port };
    const def = loadCourseDefinition(opts.contentRoot, opts.course);
    const { dir, scenario } = loadScenario(def.dir, opts.scenario);
    const docker = await checkDocker();
    if (!docker.ok) {
      throw new RunFailure(
        "docker_unavailable",
        `Docker is not running, so Forge cannot start the environment or the load generator. (${docker.detail})`,
        'Start Docker Desktop (run `open -a Docker`), wait until it shows "Engine running", then run again.',
      );
    }
    const serviceEnv = serviceEnvFor(def.course, forge, opts.runId);

    if (forge.build) {
      const hash = computeBuildHash(opts.workspace, forge.build_inputs);
      if (hash === lastSuccessfulBuildHash(opts.stateDir, opts.workspace)) {
        build = { status: "skipped", reason: "no source or build-config changes since the last successful build" };
        log("[build] skipped: no changes since the last successful build");
      } else {
        log(`[build] ${forge.build}`);
        const t0 = Date.now();
        const b = await runBuild(forge.build, opts.workspace, serviceEnv, log, signal);
        if (b.code !== 0) {
          build = { status: "fail", duration_ms: Date.now() - t0, output_tail: b.outputTail };
          return finish({ status: "fail", summary: "The build failed, so the gauntlet did not run.", tests: [] });
        }
        build = { status: "pass", duration_ms: Date.now() - t0 };
        recordSuccessfulBuild(opts.stateDir, opts.workspace, computeBuildHash(opts.workspace, forge.build_inputs));
      }
    }

    await envUp(opts.contentRoot, opts.course, log, signal);
    await envReset(log);
    const img = await exec("docker", ["image", "inspect", K6_IMAGE], { timeoutMs: 15_000 });
    if (img.code !== 0) {
      log(`[gauntlet] pulling ${K6_IMAGE} (first gauntlet only)`);
      const pull = await exec("docker", ["pull", "-q", K6_IMAGE], { timeoutMs: 600_000, signal });
      if (pull.code !== 0) throw new RunFailure("environment_failed", `Could not pull ${K6_IMAGE}: ${pull.stderr.trim()}`, "Check your internet connection and Docker Desktop.");
    }
    if (await portInUse(forge.port)) {
      throw new RunFailure("port_in_use", `Something is already listening on port ${forge.port}.`, "Choose a free service port in Settings, or stop whatever holds it.");
    }

    provider = await startProvider(forge.port, log);
    if (scenario.payment_faults) {
      const f = scenario.payment_faults;
      provider.setRandomFaults({ seed: f.seed, decline: f.decline, error: f.error, drop: f.drop, delay: f.delay, delayMs: f.delay_ms, duplicateWebhook: f.duplicate_webhook });
      notes.push(`Payment provider misbehaves at random from seed ${f.seed}: ${Math.round(f.error * 100)}% 503, ${Math.round(f.drop * 100)}% charge-then-drop, ${Math.round(f.delay * 100)}% slow, ${Math.round(f.duplicate_webhook * 100)}% duplicate webhooks, ${Math.round(f.decline * 100)}% declines.`);
    }
    // The provider must not kill the service on its own during a gauntlet; kills come from the schedule.
    provider.onKillService = undefined;
    const healthUrl = `http://127.0.0.1:${forge.port}${forge.health}`;
    const start = async () => {
      svc = startService(forge.run, opts.workspace, serviceEnv, log, tail);
      const h = await waitHealthy(healthUrl, HEALTH_TIMEOUT_MS, svc, signal);
      return h;
    };
    log(`[service] starting: ${forge.run} (PORT=${forge.port})`);
    const h = await start();
    if (!h.ok) {
      return finish({
        status: "fail",
        summary: "The service did not become healthy, so the gauntlet did not run.",
        tests: [{ stage: opts.scenario, status: "fail", message: `Your service did not return 200 from ${forge.health}.` }],
        service_output_tail: tail.text(),
      });
    }

    // Setup through the API.
    const api = createApiClient(`http://127.0.0.1:${forge.port}`, () => {}, false);
    const slots: { id: string | number; capacity: number }[] = [];
    for (let i = 0; i < scenario.setup.slots; i++) {
      const res = await api.post("/slots", {
        experienceName: `${scenario.name} ${opts.runId} #${i + 1}`,
        startsAt: new Date(Date.UTC(2032, 0, 1 + i, 10)).toISOString(),
        capacity: scenario.setup.capacity,
      });
      if (res.status !== 201) {
        return finish({
          status: "fail",
          summary: "Setup failed: POST /slots did not return 201.",
          tests: [{ stage: opts.scenario, status: "fail", message: `Creating the gauntlet's slots failed with ${res.status}.`, exchange: res.exchange }],
          service_output_tail: tail.text(80),
        });
      }
      slots.push({ id: res.body.id, capacity: scenario.setup.capacity });
    }
    log(`[gauntlet] created ${slots.length} slot(s) of ${scenario.setup.capacity} seats; starting ${scenario.load.vus} virtual users for ${scenario.load.duration / 1000} s`);

    // Load: k6 in Docker, reaching the service through host.docker.internal.
    const samples: Sample[] = [];
    const config = JSON.stringify({ baseUrl: `http://host.docker.internal:${forge.port}`, slotIds: slots.map((s) => s.id), amountCents: 2500 });
    k6Name = `forge-k6-${opts.runId}`;
    const k6 = spawn(
      "docker",
      [
        "run", "--rm", "-i", "--name", k6Name, "--add-host=host.docker.internal:host-gateway",
        "-v", `${dir}:/scripts:ro`, "-e", `FORGE_CONFIG=${config}`, K6_IMAGE,
        "run", "--quiet", "--no-usage-report", "--out", "json=/dev/stdout", "--vus", String(scenario.load.vus), "--duration", `${scenario.load.duration / 1000}s`,
        `/scripts/${scenario.load.script}`,
      ],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    const t0 = Date.now();
    let buf = "";
    k6.stdout.on("data", (chunk: Buffer) => {
      buf += chunk.toString();
      const lines = buf.split("\n");
      buf = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.includes('"http_req_duration"') || !line.includes('"Point"')) continue;
        try {
          const p = JSON.parse(line) as { data: { time: string; value: number; tags: { status?: string; name?: string } } };
          samples.push({ t: Date.parse(p.data.time) - t0, ms: p.data.value, status: Number(p.data.tags.status ?? 0), name: p.data.tags.name ?? "?" });
        } catch {
          /* partial line */
        }
      }
    });
    let k6err = "";
    k6.stderr.on("data", (c: Buffer) => {
      k6err += c.toString();
      if (k6err.length > 20_000) k6err = k6err.slice(-10_000);
    });
    const k6done = new Promise<number | null>((r) => k6.on("close", (code) => r(code)));
    const progress = setInterval(() => {
      const secs = Math.round((Date.now() - t0) / 1000);
      const recent = samples.filter((s) => s.t > Date.now() - t0 - 5000);
      const errs = recent.filter((s) => s.status === 0 || s.status >= 500).length;
      log(`[gauntlet] ${secs}s: ${samples.length} requests so far, last 5 s: ${recent.length} requests, ${errs} errors`);
    }, 5000);
    const onAbort = () => void exec("docker", ["kill", k6Name!], { timeoutMs: 10_000 });
    signal?.addEventListener("abort", onAbort, { once: true });

    // Fault schedule.
    const faultLog: GauntletReport["faults"] = [];
    const timers: NodeJS.Timeout[] = [];
    const container = (target: string) => `forge-${opts.course}-${target}-1`;
    for (const f of scenario.faults) {
      timers.push(
        setTimeout(async () => {
          const label = faultLabel(f);
          const s = (Date.now() - t0) / 1000;
          log(`[gauntlet] fault at ${s.toFixed(1)} s: ${label}`);
          try {
            if (f.type === "latency" || f.type === "timeout" || f.type === "reset_peer") {
              const undo =
                f.type === "latency"
                  ? await addToxic(f.target, "latency", { latency: f.ms, jitter: 0 }, ["downstream"])
                  : f.type === "timeout"
                    ? await addToxic(f.target, "timeout", { timeout: 0 }, ["upstream", "downstream"])
                    : await addToxic(f.target, "reset_peer", { timeout: 0 }, ["downstream"]);
              cleanups.push(undo);
              await new Promise((r) => setTimeout(r, f.for));
              await undo();
            } else if (f.type === "kill_service") {
              await svc?.stop();
              await new Promise((r) => setTimeout(r, f.restart_after));
              log(`[gauntlet] restarting your service`);
              const r = await start();
              if (!r.ok) notes.push(`Your service did not become healthy again after being killed at ${s.toFixed(1)} s.`);
            } else if (f.type === "kill_container") {
              await exec("docker", ["kill", container(f.target)], { timeoutMs: 20_000 });
              await new Promise((r) => setTimeout(r, f.restart_after));
              await exec("docker", ["start", container(f.target)], { timeoutMs: 60_000 });
            } else if (f.type === "pause_container") {
              await exec("docker", ["pause", container(f.target)], { timeoutMs: 20_000 });
              cleanups.push(async () => void (await exec("docker", ["unpause", container(f.target)], { timeoutMs: 20_000 })));
              await new Promise((r) => setTimeout(r, f.for));
              await exec("docker", ["unpause", container(f.target)], { timeoutMs: 20_000 });
            }
          } catch (e) {
            notes.push(`Fault "${label}" could not be applied fully: ${(e as Error).message}`);
          }
          faultLog.push({ label, type: f.type, start_s: Math.round(s * 10) / 10, end_s: Math.round(((Date.now() - t0) / 1000) * 10) / 10 });
          log(`[gauntlet] fault ended at ${((Date.now() - t0) / 1000).toFixed(1)} s: ${label}`);
        }, f.at),
      );
    }

    const code = await k6done;
    clearInterval(progress);
    signal?.removeEventListener("abort", onAbort);
    timers.forEach(clearTimeout);
    if (signal?.aborted) return finish({ status: "cancelled", tests: [], service_output_tail: tail.text(80) });
    if (code !== 0 && samples.length === 0) {
      throw new RunFailure("internal", `k6 failed (exit ${code}): ${k6err.trim().split("\n").slice(-5).join(" ")}`, "Check `docker ps` and the run log.");
    }
    // Let any fault still in progress finish (e.g. a restart scheduled near the end).
    const deadline = Date.now() + 70_000;
    while (faultLog.length < scenario.faults.filter((f) => f.at < scenario.load.duration).length && Date.now() < deadline) await new Promise((r) => setTimeout(r, 250));
    for (const c of cleanups) await c();

    // Settle: webhooks, a reconcile pass, then the invariants.
    log("[gauntlet] load finished; letting webhooks settle and running a reconcile pass");
    if (!svc || svc.hasExited()) {
      log("[service] restarting your service for the invariant checks");
      await start();
    }
    await provider.settle(15_000);
    await new Promise((r) => setTimeout(r, 2000));
    const rec = await api.post("/admin/reconcile", undefined, { timeoutMs: 30_000 }).catch((e) => ({ status: 0, text: String(e) }) as { status: number; text: string });
    if (rec.status !== 200) notes.push(`POST /admin/reconcile answered ${rec.status}; invariants were checked without a reconcile pass.`);
    await provider.settle(10_000);

    const invFile = path.join(dir, scenario.invariants.file);
    const mod = (await tsImport(invFile, import.meta.url)) as { default?: unknown };
    let inv: unknown = mod.default;
    if (!isInvariants(inv) && inv && typeof inv === "object" && "default" in inv) inv = (inv as { default: unknown }).default;
    if (!isInvariants(inv)) throw new RunFailure("internal", `${invFile} does not default-export defineInvariants(...)`, "This is a Forge content bug.");
    const ctx: InvariantContext = { api: createApiClient(`http://127.0.0.1:${forge.port}`, () => {}, false), payment: provider, slots, log: (m) => log(`[gauntlet] ${m}`) };
    const invariantResults: GauntletReport["invariants"] = [];
    for (const { name, description } of scenario.invariants.list) {
      const check = inv.checks[name];
      if (!check) throw new RunFailure("internal", `${invFile} has no invariant "${name}"`, "This is a Forge content bug.");
      let r;
      try {
        r = await check(ctx);
      } catch (e) {
        r = { ok: false as const, evidence: `The check could not complete: ${(e as Error).message}` };
      }
      invariantResults.push({ name, description, status: r.ok ? "pass" : "fail", evidence: r.ok ? undefined : r.evidence });
      log(`[gauntlet] invariant ${name}: ${r.ok ? "holds" : `VIOLATED: ${r.evidence}`}`);
    }

    // Report.
    const isErr = (s: Sample) => s.status === 0 || s.status >= 500;
    const all = samples.map((s) => s.ms).sort((a, b) => a - b);
    const errors = samples.filter(isErr).length;
    // Whole seconds of the load phase only; the tail is k6 winding down and would draw a false cliff.
    const durationS = Math.max(1, Math.min(Math.ceil(Math.max(0, ...samples.map((s) => s.t)) / 1000), Math.round(scenario.load.duration / 1000)));
    const timeline: GauntletReport["timeline"] = [];
    for (let sec = 0; sec < durationS; sec++) {
      const inSec = samples.filter((s) => s.t >= sec * 1000 && s.t < (sec + 1) * 1000);
      timeline.push({ t: sec, requests: inSec.length, errors: inSec.filter(isErr).length, p95_ms: percentile(inSec.map((s) => s.ms).sort((a, b) => a - b), 95) });
    }
    const byName = new Map<string, Sample[]>();
    for (const s of samples) byName.set(s.name, [...(byName.get(s.name) ?? []), s]);
    const endpoints = [...byName.entries()].map(([name, list]) => {
      const statuses: Record<string, number> = {};
      for (const s of list) statuses[String(s.status)] = (statuses[String(s.status)] ?? 0) + 1;
      return { name, requests: list.length, errors: list.filter(isErr).length, statuses, p95_ms: percentile(list.map((s) => s.ms).sort((a, b) => a - b), 95) };
    });
    const errorRate = samples.length ? errors / samples.length : 1;
    const p99 = percentile(all, 99);
    const sloPassed = samples.length > 0 && p99 <= scenario.slo.p99_ms && errorRate <= scenario.slo.error_rate_max;
    const report: GauntletReport = {
      scenario: scenario.slug,
      slo: { p99_ms: scenario.slo.p99_ms, error_rate_max: scenario.slo.error_rate_max, p99_actual_ms: p99, error_rate_actual: Math.round(errorRate * 10_000) / 10_000, passed: sloPassed },
      latency_ms: { p50: percentile(all, 50), p90: percentile(all, 90), p95: percentile(all, 95), p99, max: Math.round(all[all.length - 1] ?? 0) },
      requests: samples.length,
      errors,
      duration_s: durationS,
      timeline,
      faults: faultLog.sort((a, b) => a.start_s - b.start_s),
      endpoints: endpoints.sort((a, b) => b.requests - a.requests),
      invariants: invariantResults,
      provider: { ...provider.stats },
      seed: scenario.payment_faults?.seed,
      notes,
    };
    log(
      `[gauntlet] ${samples.length} requests, error rate ${(errorRate * 100).toFixed(2)}% (SLO ≤ ${scenario.slo.error_rate_max * 100}%), p99 ${p99} ms (SLO ≤ ${scenario.slo.p99_ms} ms): SLO ${sloPassed ? "met" : "MISSED"}`,
    );
    const failed = invariantResults.some((i) => i.status === "fail") || !sloPassed;
    const tests: RunResult["tests"] = [
      ...invariantResults.map((i) => ({ stage: i.name, status: i.status, message: i.status === "fail" ? `${i.description} Violated: ${i.evidence}` : undefined })),
      {
        stage: "slo",
        status: sloPassed ? ("pass" as const) : ("fail" as const),
        message: sloPassed
          ? undefined
          : `The SLO was missed: p99 ${p99} ms (target ≤ ${scenario.slo.p99_ms} ms), error rate ${(errorRate * 100).toFixed(2)}% (target ≤ ${scenario.slo.error_rate_max * 100}%).`,
      },
    ];
    return finish({ status: failed ? "fail" : "pass", tests, gauntlet: report, service_output_tail: tail.text(80), summary: failed ? "The gauntlet failed: see the invariants and SLO below." : undefined });
  } catch (e) {
    if (signal?.aborted) return finish({ status: "cancelled", tests: [], service_output_tail: tail.text(80) });
    if (e instanceof RunFailure) {
      log(`[env] ERROR: ${e.message}`);
      log(`[env] fix: ${e.fix}`);
      return finish({ status: "error", tests: [], error: { code: e.code, message: e.message, fix: e.fix }, service_output_tail: tail.text(80) || undefined });
    }
    log(`[env] ERROR: ${(e as Error).stack}`);
    return finish({
      status: "error",
      tests: [],
      error: { code: "internal", message: `Forge hit an unexpected error: ${(e as Error).message}`, fix: "Run `forge env reset` and try again." },
      service_output_tail: tail.text(80) || undefined,
    });
  } finally {
    if (k6Name) await exec("docker", ["rm", "-f", k6Name], { timeoutMs: 15_000 });
    for (const c of cleanups) await c().catch(() => {});
    await fetch(`${ENV.toxiproxy.url}/reset`, { method: "POST", signal: AbortSignal.timeout(3000) }).catch(() => {});
    if (provider) await provider.stop();
    if (svc) {
      await svc.stop();
      log("[service] stopped");
    }
  }
}
