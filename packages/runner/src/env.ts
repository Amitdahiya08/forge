import { existsSync } from "node:fs";
import path from "node:path";
import postgres from "postgres";
import { Redis } from "ioredis";
import { exec } from "./exec.ts";
import { RunFailure } from "./failure.ts";
import { courseDir } from "./course.ts";

/**
 * Fixed host ports for the course environment. The compose file in
 * content/courses/<course>/environment/ publishes exactly these, on 127.0.0.1.
 * Proxied ports go through Toxiproxy so gauntlets can inject faults; the test
 * harness uses the direct ports so faults never affect its own checks.
 */
export const ENV = {
  pg: { host: "127.0.0.1", directPort: 54329, proxiedPort: 54330, user: "forge", password: "forge", database: "slot" },
  redis: { host: "127.0.0.1", directPort: 63799, proxiedPort: 63800 },
  toxiproxy: { url: "http://127.0.0.1:58474" },
  /** Mock payment provider, run inside the Forge process (D-016). */
  paymentProvider: { port: 58480 },
  proxies: [
    { name: "postgres", listen: "0.0.0.0:54330", upstream: "postgres:5432" },
    { name: "redis", listen: "0.0.0.0:63800", upstream: "redis:6379" },
  ],
} as const;

export const urls = {
  pgDirect: (db: string = ENV.pg.database) =>
    `postgres://${ENV.pg.user}:${ENV.pg.password}@${ENV.pg.host}:${ENV.pg.directPort}/${db}`,
  pgProxied: () => `postgres://${ENV.pg.user}:${ENV.pg.password}@${ENV.pg.host}:${ENV.pg.proxiedPort}/${ENV.pg.database}`,
  jdbcProxied: () => `jdbc:postgresql://${ENV.pg.host}:${ENV.pg.proxiedPort}/${ENV.pg.database}`,
  redisDirect: () => `redis://${ENV.redis.host}:${ENV.redis.directPort}`,
  redisProxied: () => `redis://${ENV.redis.host}:${ENV.redis.proxiedPort}`,
};

export type EnvLogger = (line: string) => void;

const DOCKER_FIX =
  "Start Docker Desktop (run `open -a Docker` or open it from Applications), wait until it shows \"Engine running\", then run the test again.";

export async function checkDocker(): Promise<{ ok: boolean; detail: string }> {
  const r = await exec("docker", ["info", "--format", "{{.ServerVersion}}"], { timeoutMs: 15_000 });
  if (r.code === 0) return { ok: true, detail: `Docker engine ${r.stdout.trim()}` };
  if (r.code === 127 || /ENOENT/.test(r.stderr)) return { ok: false, detail: "The docker command was not found on PATH." };
  if (r.timedOut) return { ok: false, detail: "Docker did not answer within 15 seconds." };
  return { ok: false, detail: (r.stderr.trim().split("\n").pop() ?? "Docker is not running.").slice(0, 300) };
}

function composeArgs(contentRoot: string, course: string) {
  const file = path.join(courseDir(contentRoot, course), "environment", "compose.yml");
  if (!existsSync(file)) throw new RunFailure("environment_failed", `The course has no environment file at ${file}.`, "This is a Forge content bug.");
  return ["compose", "-p", `forge-${course}`, "-f", file];
}

async function requireDocker() {
  const d = await checkDocker();
  if (!d.ok) throw new RunFailure("docker_unavailable", `Docker is not running: ${d.detail}`, DOCKER_FIX);
}

/** `docker compose up -d --wait` for the course; containers stay up between runs. */
export async function envUp(contentRoot: string, course: string, log: EnvLogger, signal?: AbortSignal) {
  await requireDocker();
  const ps = await exec("docker", [...composeArgs(contentRoot, course), "ps", "--status", "running", "-q"], { timeoutMs: 20_000 });
  const running = ps.stdout.trim().split("\n").filter(Boolean).length;
  if (running < 3) log(`[env] starting postgres, redis and toxiproxy (docker compose project forge-${course})`);
  const r = await exec("docker", [...composeArgs(contentRoot, course), "up", "-d", "--wait", "--wait-timeout", "120"], {
    timeoutMs: 300_000,
    onLine: (l) => l.trim() && running < 3 && log(`[env] ${l.trim()}`),
    signal,
  });
  if (r.code !== 0) {
    const tail = (r.stderr || r.stdout).trim().split("\n").slice(-8).join("\n");
    const portClash = /port is already allocated|address already in use/i.test(tail);
    throw new RunFailure(
      "environment_failed",
      `Could not start the course environment:\n${tail}`,
      portClash
        ? "Another container or process holds one of Forge's ports (54329, 54330, 63799, 63800, 58474). Run `lsof -i :<port>` to find it, stop it, then run again."
        : "Check Docker Desktop has enough free memory (it is limited to 8 GB), then run `forge env down` and try again.",
    );
  }
  await ensureProxies();
}

export async function envDown(contentRoot: string, course: string, log: EnvLogger) {
  await requireDocker();
  const r = await exec("docker", [...composeArgs(contentRoot, course), "down", "--remove-orphans"], {
    timeoutMs: 120_000,
    onLine: (l) => l.trim() && log(`[env] ${l.trim()}`),
  });
  if (r.code !== 0) throw new RunFailure("environment_failed", r.stderr.trim(), "Check `docker ps` and try again.");
}

async function toxiproxy(method: string, p: string, body?: unknown) {
  const res = await fetch(ENV.toxiproxy.url + p, {
    method,
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok && res.status !== 409) throw new Error(`Toxiproxy ${method} ${p}: ${res.status} ${await res.text()}`);
  return res;
}

async function ensureProxies() {
  const res = await toxiproxy("GET", "/proxies");
  const existing = (await res.json()) as Record<string, unknown>;
  for (const p of ENV.proxies) {
    if (!existing[p.name]) await toxiproxy("POST", "/proxies", { name: p.name, listen: p.listen, upstream: p.upstream, enabled: true });
  }
}

/** Step 3 of a stage run: fresh database, empty Redis, no faults. */
export async function envReset(log: EnvLogger) {
  const admin = postgres(urls.pgDirect("postgres"), { max: 1, onnotice: () => {}, connect_timeout: 10 });
  try {
    await admin.unsafe(`drop database if exists ${ENV.pg.database} with (force)`);
    await admin.unsafe(`create database ${ENV.pg.database}`);
    // In the maintenance database only, so the learner's database is untouched.
    await admin.unsafe(`create extension if not exists pg_stat_statements`);
    await admin.unsafe(`select pg_stat_statements_reset()`);
  } finally {
    await admin.end({ timeout: 2 });
  }
  const redis = new Redis(urls.redisDirect(), { maxRetriesPerRequest: 2, connectTimeout: 5000 });
  try {
    await redis.flushall();
  } finally {
    redis.disconnect();
  }
  await ensureProxies();
  await toxiproxy("POST", "/reset");
  log(`[env] reset: fresh database "${ENV.pg.database}", Redis flushed, no faults`);
}
