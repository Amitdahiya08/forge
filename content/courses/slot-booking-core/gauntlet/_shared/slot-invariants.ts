// Invariants shared by Slot's gauntlets. Each one is a business harm stated as a
// check over the public API and the payment provider's records.
import { holds, violated, type InvariantContext, type InvariantResult } from "@forge/testkit";

export async function noOversell(ctx: InvariantContext): Promise<InvariantResult> {
  const problems: string[] = [];
  for (const slot of ctx.slots) {
    const list = await ctx.api.get(`/slots/${slot.id}/bookings`, { timeoutMs: 15_000 });
    if (list.status !== 200 || !Array.isArray(list.body)) return violated(`GET /slots/${slot.id}/bookings answered ${list.status}.`);
    if (list.body.length > slot.capacity) problems.push(`slot ${slot.id} has ${list.body.length} bookings for ${slot.capacity} seats`);
  }
  return problems.length ? violated(problems.join("; ")) : holds();
}

/** Succeeded, unrefunded charges grouped by reference. */
function liveCharges(ctx: InvariantContext) {
  const byRef = new Map<string, string[]>();
  for (const c of ctx.payment.list()) {
    if (c.status !== "succeeded" || c.refunded) continue;
    byRef.set(c.reference, [...(byRef.get(c.reference) ?? []), c.id]);
  }
  return byRef;
}

/** Counts every succeeded charge, refunded or not: a refund does not undo the customer seeing two charges. */
export async function chargedAtMostOnce(ctx: InvariantContext): Promise<InvariantResult> {
  const byRef = new Map<string, string[]>();
  for (const c of ctx.payment.list()) if (c.status === "succeeded") byRef.set(c.reference, [...(byRef.get(c.reference) ?? []), c.id]);
  const doubles = [...byRef.entries()].filter(([, ids]) => ids.length > 1);
  if (!doubles.length) return holds();
  const sample = doubles.slice(0, 3).map(([ref, ids]) => `reference ${ref}: ${ids.length} charges (${ids.join(", ")})`);
  return violated(`${doubles.length} payment(s) were charged more than once: ${sample.join("; ")}`);
}

export async function everyChargeHasOneBooking(ctx: InvariantContext): Promise<InvariantResult> {
  const bookingIds = new Set<string>();
  for (const slot of ctx.slots) {
    const list = await ctx.api.get(`/slots/${slot.id}/bookings`, { timeoutMs: 15_000 });
    if (Array.isArray(list.body)) for (const b of list.body) bookingIds.add(String(b.id));
  }
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const [ref] of liveCharges(ctx)) {
    const p = await ctx.api.get(`/payments/${encodeURIComponent(ref)}`, { timeoutMs: 15_000 });
    if (p.status !== 200) {
      problems.push(`charge for reference ${ref} matches no payment (GET /payments/${ref} answered ${p.status}) and was not refunded`);
    } else if (p.body?.status !== "SUCCEEDED" || p.body?.bookingId == null) {
      problems.push(`payment ${ref} was charged but is ${p.body?.status} without a booking`);
    } else if (!bookingIds.has(String(p.body.bookingId))) {
      problems.push(`payment ${ref} points at booking ${p.body.bookingId}, which no slot lists`);
    } else if (seen.has(String(p.body.bookingId))) {
      problems.push(`booking ${p.body.bookingId} is claimed by more than one charge`);
    } else seen.add(String(p.body.bookingId));
    if (problems.length >= 5) break;
  }
  return problems.length ? violated(problems.join("; ")) : holds();
}

export async function noStuckPayments(ctx: InvariantContext): Promise<InvariantResult> {
  const refs = new Set(ctx.payment.list().map((c) => c.reference));
  const stuck: string[] = [];
  for (const ref of refs) {
    const p = await ctx.api.get(`/payments/${encodeURIComponent(ref)}`, { timeoutMs: 15_000 });
    if (p.status === 200 && p.body?.status === "PENDING") stuck.push(ref);
  }
  return stuck.length ? violated(`${stuck.length} payment(s) still PENDING after a reconcile pass, e.g. ${stuck.slice(0, 5).join(", ")}`) : holds();
}
