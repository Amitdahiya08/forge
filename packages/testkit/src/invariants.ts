import type { ApiClient } from "./api.ts";
import type { PaymentControl } from "./context.ts";

export interface InvariantContext {
  api: ApiClient;
  payment: PaymentControl;
  /** The slots the gauntlet created before load started. */
  slots: { id: string | number; capacity: number }[];
  log(message: string): void;
}

export type InvariantResult = { ok: true } | { ok: false; evidence: string };
export type InvariantFn = (ctx: InvariantContext) => Promise<InvariantResult>;

export interface Invariants {
  readonly __forge: "invariants";
  readonly checks: Record<string, InvariantFn>;
}

/** A gauntlet's invariants.ts default-exports defineInvariants({ name: async (ctx) => ... }) (spec 8.6). */
export function defineInvariants(checks: Record<string, InvariantFn>): Invariants {
  return { __forge: "invariants", checks };
}

export function isInvariants(x: unknown): x is Invariants {
  return typeof x === "object" && x !== null && (x as Invariants).__forge === "invariants";
}

export const holds = (): InvariantResult => ({ ok: true });
export const violated = (evidence: string): InvariantResult => ({ ok: false, evidence });
