import type { HttpExchange } from "@forge/shared";
import { ExpectationError } from "./errors.ts";

const STATUS_TEXT: Record<number, string> = {
  200: "OK", 201: "Created", 202: "Accepted", 204: "No Content", 400: "Bad Request", 401: "Unauthorized",
  403: "Forbidden", 404: "Not Found", 405: "Method Not Allowed", 409: "Conflict", 410: "Gone",
  415: "Unsupported Media Type", 422: "Unprocessable Entity", 429: "Too Many Requests",
  500: "Internal Server Error", 502: "Bad Gateway", 503: "Service Unavailable", 504: "Gateway Timeout",
};

export function describeStatus(status: number): string {
  const text = STATUS_TEXT[status];
  return text ? `${status} ${text}` : String(status);
}

export function show(v: unknown): string {
  if (typeof v === "string") return JSON.stringify(v);
  if (v === undefined) return "undefined";
  try {
    const s = JSON.stringify(v);
    return s.length > 300 ? s.slice(0, 300) + "…" : s;
  } catch {
    return String(v);
  }
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a as object);
  const kb = Object.keys(b as object);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => deepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/**
 * Matchers for stage tests. Pass `message` (written in the brief's words) as
 * the second argument: it becomes the failure message, followed by what was
 * actually observed. The generic wording is only a fallback.
 */
export function createExpect(lastExchange: () => HttpExchange | undefined) {
  return function expect<T>(actual: T, message?: string) {
    const fail = (expected: string): never => {
      const observed = `Expected ${expected}; got ${show(actual)}.`;
      throw new ExpectationError(message ? `${message} ${observed}` : observed, lastExchange());
    };
    return {
      toBe(expected: unknown) {
        if (!Object.is(actual, expected)) fail(show(expected));
      },
      toEqual(expected: unknown) {
        if (!deepEqual(actual, expected)) fail(show(expected));
      },
      toHaveLength(n: number) {
        const len = (actual as { length?: number })?.length;
        if (len !== n) {
          const observed = `Expected ${n}; got ${len ?? "no length"}.`;
          throw new ExpectationError(message ? `${message} ${observed}` : observed, lastExchange());
        }
      },
      toBeOneOf(options: readonly unknown[]) {
        if (!options.some((o) => Object.is(o, actual))) fail(`one of ${options.map(show).join(", ")}`);
      },
      toBeTruthy() {
        if (!actual) fail("a truthy value");
      },
      toBeGreaterThan(n: number) {
        if (!((actual as number) > n)) fail(`more than ${n}`);
      },
      toBeLessThanOrEqual(n: number) {
        if (!((actual as number) <= n)) fail(`at most ${n}`);
      },
      toBeCloseTo(target: number, tolerance: number) {
        if (typeof actual !== "number" || Math.abs(actual - target) > tolerance) fail(`${target} ± ${tolerance}`);
      },
    };
  };
}
export type Expect = ReturnType<typeof createExpect>;
