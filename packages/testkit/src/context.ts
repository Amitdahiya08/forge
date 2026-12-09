import { randomUUID } from "node:crypto";
import postgres from "postgres";
import { Redis } from "ioredis";
import { createApiClient, type ApiClient, type ApiResponse } from "./api.ts";
import { createExpect, describeStatus, type Expect } from "./expect.ts";
import { createFaults, type Faults } from "./faults.ts";
import { ExpectationError, isExpectationError } from "./errors.ts";
import type { HttpExchange } from "@forge/shared";

/** Control of Forge's mock payment provider (implemented by the runner). */
export interface PaymentBehaviour {
  outcome?: "succeeded" | "declined";
  fault?: "none" | "error" | "drop" | "delay";
  delayMs?: number;
  duplicateWebhook?: boolean;
  webhookFirst?: boolean;
  killService?: boolean;
}
export interface PaymentCharge {
  id: string;
  reference: string;
  amountCents: number;
  status: "succeeded" | "declined";
  idempotencyKey: string | null;
  refunded: boolean;
}
export interface PaymentControl {
  /** Behaviours for the next charge requests, in order. */
  next(...behaviours: PaymentBehaviour[]): void;
  setDefault(b: PaymentBehaviour): void;
  /** Charges the provider has made, optionally for one reference. */
  list(reference?: string): PaymentCharge[];
  /** Waits until no webhook is being delivered. */
  settle(timeoutMs?: number): Promise<void>;
  /** Charge requests received so far (including replays and refused ones). */
  requestCount(): number;
}

export interface ContextOptions {
  stage: string;
  baseUrl: string;
  /** Direct (not proxied) connection string for test-side SQL. */
  databaseUrl: string;
  redisUrl: string;
  toxiproxyUrl: string;
  debug: boolean;
  /** The course's service_env, as passed to the learner's service. */
  serviceEnv: Record<string, string>;
  log: (line: string) => void;
  service: { kill(): Promise<void>; restart(): Promise<void> };
  payment?: PaymentControl;
}

export interface StageTestContext {
  api: ApiClient;
  sql: postgres.Sql;
  redis: Redis;
  faults: Faults;
  /**
   * Counts statements your service sends to its database (from Postgres's
   * pg_stat_statements, read in the maintenance database). Forge's own
   * queries are not counted.
   */
  dbStatements: { reset(): Promise<void>; count(): Promise<number> };
  service: { kill(): Promise<void>; restart(): Promise<void> };
  /** Environment variables from course.yml service_env that the service also received. */
  serviceEnv: Readonly<Record<string, string>>;
  payment: PaymentControl;
  expect: Expect;
  /**
   * Fails unless `res.status` is one of `expected`. `what` describes the
   * request in the brief's words, e.g. "Creating a slot (POST /slots) should return 201."
   */
  expectStatus(res: ApiResponse, expected: number | number[], what: string): void;
  /** Fails with `message` and the given (or most recent) HTTP exchange. */
  fail(message: string, exchange?: HttpExchange): never;
  concurrently<T>(n: number, fn: (i: number) => Promise<T>): Promise<T[]>;
  eventually<T>(fn: () => Promise<T>, opts: { timeoutMs: number; intervalMs?: number; message?: string }): Promise<T>;
  log(message: string): void;
  /** Shown in the result for this stage even when it passes. */
  note(message: string): void;
  uuid(): string;
}

export interface CreatedContext {
  t: StageTestContext;
  notes: string[];
  close(): Promise<void>;
}

export function createContext(opts: ContextOptions): CreatedContext {
  const log = (m: string) => opts.log(m);
  const api = createApiClient(opts.baseUrl, log, opts.debug);
  const notes: string[] = [];
  let sqlClient: postgres.Sql | undefined;
  let redisClient: Redis | undefined;
  let adminClient: postgres.Sql | undefined;
  const admin = () => (adminClient ??= postgres(opts.databaseUrl.replace(/\/[^/]+$/, "/postgres"), { max: 1, onnotice: () => {} }));
  const dbName = decodeURIComponent(new URL(opts.databaseUrl).pathname.slice(1));

  const t: StageTestContext = {
    api,
    get sql() {
      sqlClient ??= postgres(opts.databaseUrl, { max: 4, onnotice: () => {} });
      return sqlClient;
    },
    get redis() {
      redisClient ??= new Redis(opts.redisUrl, { maxRetriesPerRequest: 1, lazyConnect: false });
      return redisClient;
    },
    faults: createFaults(opts.toxiproxyUrl),
    dbStatements: {
      async reset() {
        await admin()`select pg_stat_statements_reset()`;
      },
      async count() {
        const rows = await admin()`
          select coalesce(sum(s.calls), 0)::int as n
          from pg_stat_statements s join pg_database d on d.oid = s.dbid
          where d.datname = ${dbName} and s.query not ilike '%pg_stat_statements%'`;
        return rows[0]!.n as number;
      },
    },
    service: opts.service,
    serviceEnv: Object.freeze({ ...opts.serviceEnv }),
    get payment(): PaymentControl {
      if (!opts.payment) throw new Error("The mock payment provider is not running in this context.");
      return opts.payment;
    },
    expect: createExpect(() => api.lastExchange),
    expectStatus(res, expected, what) {
      const list = Array.isArray(expected) ? expected : [expected];
      if (list.includes(res.status)) return;
      let hint = "";
      if (res.status === 404 && !list.includes(404)) hint = " A 404 for every request to this path usually means the endpoint does not exist yet.";
      if (res.status >= 500) hint = " A 5xx means your service threw an error; the [service] output above shows the stack trace.";
      if (res.status === 405) hint = " 405 means the path exists but not for this HTTP method.";
      throw new ExpectationError(
        `${what} Expected ${list.map(describeStatus).join(" or ")}; got ${describeStatus(res.status)}.${hint}`,
        res.exchange,
      );
    },
    fail(message, exchange) {
      throw new ExpectationError(message, exchange ?? api.lastExchange);
    },
    async concurrently(n, fn) {
      // Release all n calls together so they genuinely overlap.
      let release!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      const all = Array.from({ length: n }, (_, i) => gate.then(() => fn(i)));
      release();
      return Promise.all(all);
    },
    async eventually(fn, { timeoutMs, intervalMs = 100, message }) {
      const deadline = Date.now() + timeoutMs;
      let lastErr: unknown;
      for (;;) {
        try {
          return await fn();
        } catch (e) {
          lastErr = e;
        }
        if (Date.now() >= deadline) break;
        await new Promise((r) => setTimeout(r, intervalMs));
      }
      const detail = lastErr instanceof Error ? lastErr.message : String(lastErr);
      const exchange = isExpectationError(lastErr) ? lastErr.exchange : api.lastExchange;
      const waited = (timeoutMs / 1000).toFixed(1);
      throw new ExpectationError(
        message ? `${message} Still not true after ${waited} s. Last check: ${detail}` : `Still not true after ${waited} s: ${detail}`,
        exchange,
      );
    },
    log,
    note: (m) => {
      notes.push(m);
      log(m);
    },
    uuid: () => randomUUID(),
  };

  return {
    t,
    notes,
    async close() {
      await Promise.allSettled([sqlClient?.end({ timeout: 2 }), adminClient?.end({ timeout: 2 }), redisClient?.quit()]);
    },
  };
}
