// Request helpers shared by the stage tests of slot-booking-core. They only use
// the HTTP contract stated in the stage briefs.
import type { ApiResponse, StageTestContext } from "@forge/testkit";

export type Id = string | number;

export interface Slot {
  id: Id;
  experienceName: string;
  startsAt: string;
  capacity: number;
  remaining?: number;
}

let seq = 0;
/** A unique experience name per call, so tests never depend on other data in the database. */
export function experienceName(t: StageTestContext, label = "Harbour tour") {
  seq += 1;
  return `${label} ${t.uuid().slice(0, 8)}-${seq}`;
}

export function startsAt(daysAhead = 30, hour = 9) {
  const d = new Date(Date.UTC(2031, 0, 1, hour, 0, 0));
  d.setUTCDate(d.getUTCDate() + daysAhead);
  return d.toISOString().replace(".000Z", "Z");
}

export function isId(v: unknown): v is Id {
  return (typeof v === "string" && v.length > 0) || (typeof v === "number" && Number.isFinite(v));
}

/** An id of the same shape as `known` that no record has. */
export function missingIdLike(known: Id): string {
  if (typeof known === "number") return String(known + 1_000_000_000);
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(known)) return "00000000-0000-4000-8000-000000000000";
  if (/^\d+$/.test(known)) return String(BigInt(known) + 1_000_000_000n);
  return `${known}missing`;
}

export function sameId(a: unknown, b: Id) {
  return String(a) === String(b);
}

export async function createSlot(t: StageTestContext, input: { capacity: number; experienceName?: string; startsAt?: string }): Promise<Slot> {
  const body = { experienceName: input.experienceName ?? experienceName(t), startsAt: input.startsAt ?? startsAt(), capacity: input.capacity };
  const res = await t.api.post("/slots", body);
  t.expectStatus(res, 201, `Creating a slot with POST /slots should return 201 Created.`);
  if (!res.body || typeof res.body !== "object") t.fail(`POST /slots returned 201 but the body was not a JSON object. Got: ${res.text.slice(0, 200)}`, res.exchange);
  if (!isId(res.body.id)) t.fail(`The slot returned by POST /slots must have an "id" (string or number). Got: ${JSON.stringify(res.body.id)}.`, res.exchange);
  return res.body as Slot;
}

export async function getSlot(t: StageTestContext, id: Id): Promise<Slot> {
  const res = await t.api.get(`/slots/${id}`);
  t.expectStatus(res, 200, `GET /slots/${id} for a slot that exists should return 200.`);
  return res.body as Slot;
}

export async function remaining(t: StageTestContext, id: Id): Promise<number> {
  const slot = await getSlot(t, id);
  if (typeof slot?.remaining !== "number") {
    t.fail(`GET /slots/${id} must include "remaining", the number of seats still free, as a number. Got: ${JSON.stringify(slot?.remaining)}.`);
  }
  return slot.remaining as number;
}

export function book(t: StageTestContext, slotId: Id, userId: string): Promise<ApiResponse> {
  return t.api.post(`/slots/${slotId}/bookings`, { userId });
}

export async function listBookings(t: StageTestContext, slotId: Id): Promise<{ id: Id; userId: string }[]> {
  const res = await t.api.get(`/slots/${slotId}/bookings`);
  t.expectStatus(res, 200, `GET /slots/${slotId}/bookings should return 200 with the slot's bookings.`);
  if (!Array.isArray(res.body)) t.fail(`GET /slots/${slotId}/bookings must return a JSON array. Got: ${res.text.slice(0, 200)}`, res.exchange);
  return res.body;
}

export function countByStatus(responses: ApiResponse[]) {
  const counts = new Map<number, number>();
  for (const r of responses) counts.set(r.status, (counts.get(r.status) ?? 0) + 1);
  return counts;
}

export function describeCounts(counts: Map<number, number>) {
  return [...counts.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([s, n]) => `${n} × ${s}`)
    .join(", ");
}

/** Fails on the first response whose status is not in `allowed`, showing that exchange. */
export function expectOnlyStatuses(t: StageTestContext, responses: ApiResponse[], allowed: number[], what: string) {
  const bad = responses.find((r) => !allowed.includes(r.status));
  if (bad) {
    t.fail(
      `${what} Every response should be ${allowed.join(" or ")}, but got ${describeCounts(countByStatus(responses))}. One of the unexpected responses is shown below.${
        bad.status >= 500 ? " A 5xx means your service threw an error under concurrent load; see the [service] output." : ""
      }`,
      bad.exchange,
    );
  }
}

// ---- holds and payments (stages 4, 6 and later) ----

export function placeHold(t: StageTestContext, slotId: Id, userId: string): Promise<ApiResponse> {
  return t.api.post(`/slots/${slotId}/holds`, { userId });
}

export async function placeHoldOk(t: StageTestContext, slotId: Id, userId = t.uuid()): Promise<{ id: Id; expiresAt: string; userId: string }> {
  const res = await placeHold(t, slotId, userId);
  t.expectStatus(res, 201, `Placing a hold on a slot with free seats (POST /slots/${slotId}/holds) should return 201.`);
  if (!isId(res.body?.id)) t.fail(`The hold returned by POST /slots/${slotId}/holds must have an "id".`, res.exchange);
  return res.body;
}

export interface HoldView {
  id: Id;
  status: "HELD" | "PAYING" | "CONFIRMED" | "EXPIRED";
  bookingId?: Id | null;
}

export async function getHold(t: StageTestContext, holdId: Id): Promise<HoldView> {
  const res = await t.api.get(`/holds/${holdId}`);
  t.expectStatus(res, 200, `GET /holds/${holdId} for a hold that exists should return 200.`);
  const status = res.body?.status;
  if (!["HELD", "PAYING", "CONFIRMED", "EXPIRED"].includes(status)) {
    t.fail(`GET /holds/${holdId} must include "status": one of HELD, PAYING, CONFIRMED, EXPIRED. Got ${JSON.stringify(status)}.`, res.exchange);
  }
  return res.body;
}

export interface PaymentView {
  id: Id;
  holdId: Id;
  status: "PENDING" | "SUCCEEDED" | "FAILED";
  bookingId?: Id | null;
}

export function startPayment(t: StageTestContext, holdId: Id, amountCents = 2500): Promise<ApiResponse> {
  return t.api.post(`/holds/${holdId}/payments`, { amountCents });
}

export async function startPaymentOk(t: StageTestContext, holdId: Id, what: string): Promise<PaymentView> {
  const res = await startPayment(t, holdId);
  t.expectStatus(res, 202, `${what} Starting a payment for a live hold (POST /holds/${holdId}/payments) should return 202 Accepted.`);
  if (!isId(res.body?.id)) t.fail(`The payment returned by POST /holds/${holdId}/payments must have an "id".`, res.exchange);
  if (!["PENDING", "SUCCEEDED", "FAILED"].includes(res.body?.status)) {
    t.fail(`The payment must include "status": PENDING, SUCCEEDED or FAILED. Got ${JSON.stringify(res.body?.status)}.`, res.exchange);
  }
  return res.body;
}

export async function getPayment(t: StageTestContext, paymentId: Id): Promise<PaymentView> {
  const res = await t.api.get(`/payments/${paymentId}`);
  t.expectStatus(res, 200, `GET /payments/${paymentId} for a payment that exists should return 200.`);
  return res.body;
}

/** Polls until the payment leaves PENDING (the brief allows up to 10 s). */
export async function settledPayment(t: StageTestContext, paymentId: Id, what: string, timeoutMs = 10_000): Promise<PaymentView> {
  return t.eventually(
    async () => {
      const p = await getPayment(t, paymentId);
      if (p.status === "PENDING") t.fail(`payment ${paymentId} is still PENDING.`);
      return p;
    },
    { timeoutMs, intervalMs: 200, message: `${what} The payment should reach SUCCEEDED or FAILED within ${timeoutMs / 1000} s.` },
  );
}
