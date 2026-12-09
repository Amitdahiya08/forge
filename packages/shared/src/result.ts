import { z } from "zod";

export const HttpExchange = z.object({
  request: z.object({
    method: z.string(),
    url: z.string(),
    headers: z.record(z.string(), z.string()).optional(),
    body: z.unknown().optional(),
  }),
  response: z
    .object({
      status: z.number(),
      headers: z.record(z.string(), z.string()).optional(),
      body: z.unknown().optional(),
      duration_ms: z.number().optional(),
    })
    .nullable(),
  error: z.string().optional(),
});
export type HttpExchange = z.infer<typeof HttpExchange>;

export const TestResult = z.object({
  stage: z.string(),
  status: z.enum(["pass", "fail", "skipped"]),
  attempt: z.number().int().optional(),
  attempts: z.number().int().optional(),
  duration_ms: z.number().optional(),
  message: z.string().optional(),
  exchange: HttpExchange.optional(),
  notes: z.array(z.string()).optional(),
});
export type TestResult = z.infer<typeof TestResult>;

export const RunStatus = z.enum(["running", "pass", "fail", "error", "cancelled"]);
export type RunStatus = z.infer<typeof RunStatus>;

export const ErrorCode = z.enum([
  "docker_unavailable",
  "environment_failed",
  "forge_yml_missing",
  "forge_yml_invalid",
  "workspace_missing",
  "course_mismatch",
  "unknown_track",
  "unknown_stage",
  "port_in_use",
  "service_start_failed",
  "health_timeout",
  "build_command_failed",
  "internal",
]);
export type ErrorCode = z.infer<typeof ErrorCode>;

export const GauntletReport = z.object({
  scenario: z.string(),
  slo: z.object({ p99_ms: z.number(), error_rate_max: z.number(), p99_actual_ms: z.number(), error_rate_actual: z.number(), passed: z.boolean() }),
  latency_ms: z.object({ p50: z.number(), p90: z.number(), p95: z.number(), p99: z.number(), max: z.number() }),
  requests: z.number(),
  errors: z.number(),
  duration_s: z.number(),
  /** One row per second since load started. */
  timeline: z.array(z.object({ t: z.number(), requests: z.number(), errors: z.number(), p95_ms: z.number() })),
  /** Injected faults, in seconds since load started. */
  faults: z.array(z.object({ label: z.string(), type: z.string(), start_s: z.number(), end_s: z.number() })),
  endpoints: z.array(z.object({ name: z.string(), requests: z.number(), errors: z.number(), statuses: z.record(z.string(), z.number()), p95_ms: z.number() })),
  invariants: z.array(z.object({ name: z.string(), description: z.string(), status: z.enum(["pass", "fail"]), evidence: z.string().optional() })),
  provider: z.record(z.string(), z.number()).optional(),
  seed: z.number().optional(),
  notes: z.array(z.string()),
});
export type GauntletReport = z.infer<typeof GauntletReport>;

/** Result schema shared by stage runs, gauntlets and drills (spec 8.3). */
export const RunResult = z.object({
  version: z.literal(1),
  kind: z.enum(["stage", "gauntlet", "drill"]),
  status: z.enum(["pass", "fail", "error", "cancelled"]),
  target: z.string(),
  duration_ms: z.number(),
  tests: z.array(TestResult),
  service_output_tail: z.string().optional(),
  /** Extension (D-005): build step outcome. */
  build: z
    .object({
      status: z.enum(["pass", "fail", "skipped"]),
      duration_ms: z.number().optional(),
      output_tail: z.string().optional(),
      reason: z.string().optional(),
    })
    .optional(),
  /** Extension (D-005): harness error details, present when status is "error". */
  error: z.object({ code: ErrorCode, message: z.string(), fix: z.string() }).optional(),
  /** Extension (D-005): set when the service did not become healthy. */
  summary: z.string().optional(),
  /** Gauntlet runs only (spec 8.6). */
  gauntlet: GauntletReport.optional(),
});
export type RunResult = z.infer<typeof RunResult>;
