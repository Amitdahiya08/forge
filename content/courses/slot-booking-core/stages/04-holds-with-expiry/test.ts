import { defineStageTest, type ApiResponse, type StageTestContext } from "@forge/testkit";
import {
  book,
  countByStatus,
  createSlot,
  describeCounts,
  expectOnlyStatuses,
  listBookings,
  missingIdLike,
  remaining,
  sameId,
  type Id,
} from "../_shared/slot-api.ts";

function hold(t: StageTestContext, slotId: Id, userId: string): Promise<ApiResponse> {
  return t.api.post(`/slots/${slotId}/holds`, { userId });
}
function confirm(t: StageTestContext, holdId: Id): Promise<ApiResponse> {
  return t.api.post(`/holds/${holdId}/confirm`);
}

export default defineStageTest(async (t) => {
  const TTL_S = Number(t.serviceEnv.HOLD_TTL_SECONDS ?? 600);
  // A hold takes a seat and says when it lapses.
  const slot = await createSlot(t, { capacity: 2 });
  const alice = t.uuid();
  const before = Date.now();
  const h = await hold(t, slot.id, alice);
  t.expectStatus(h, 201, `Placing a hold with POST /slots/${slot.id}/holds should return 201 Created.`);
  const holdId = h.body?.id as Id;
  if (holdId === undefined || holdId === null) t.fail(`The hold returned by POST /slots/${slot.id}/holds must have an "id".`);
  t.expect(h.body?.userId, `The hold should echo the "userId" it was placed for.`).toBe(alice);
  t.expect(sameId(h.body?.slotId, slot.id), `The hold's "slotId" should be ${slot.id}.`).toBe(true);
  const expiresAt = Date.parse(h.body?.expiresAt);
  if (Number.isNaN(expiresAt)) t.fail(`The hold must include "expiresAt" as an ISO-8601 instant. Got ${JSON.stringify(h.body?.expiresAt)}.`);
  t.expect(
    (expiresAt - before) / 1000,
    `"expiresAt" should be HOLD_TTL_SECONDS (${TTL_S} s in tests) after the hold was placed, in seconds from the request.`,
  ).toBeCloseTo(TTL_S, 1.5);
  t.expect(await remaining(t, slot.id), `A held seat is not free: after one hold on a 2-seat slot, "remaining" should be 1.`).toBe(1);

  // Direct bookings respect holds.
  const bob = t.uuid();
  t.expectStatus(await book(t, slot.id, bob), 201, `With 1 seat free (the other held), a direct booking should still return 201.`);
  t.expect(await remaining(t, slot.id), `With one seat held and one booked, "remaining" should be 0.`).toBe(0);
  t.expectStatus(await hold(t, slot.id, t.uuid()), 409, `A hold on a slot whose seats are all held or booked should return 409.`);
  t.expectStatus(await book(t, slot.id, t.uuid()), 409, `A direct booking while the last seat is held by someone else should return 409.`);

  // Confirming turns the hold into a booking.
  const c = await confirm(t, holdId);
  t.expectStatus(c, 201, `Confirming a live hold with POST /holds/${holdId}/confirm should return 201 with the booking.`);
  t.expect(c.body?.userId, `The booking created by confirming a hold should have the hold's "userId".`).toBe(alice);
  t.expect(sameId(c.body?.slotId, slot.id), `The booking created by confirming a hold should have "slotId" ${slot.id}.`).toBe(true);
  t.expect(await remaining(t, slot.id), `Confirming a hold must not free or take another seat: "remaining" should stay 0.`).toBe(0);
  const bookings = await listBookings(t, slot.id);
  t.expect(
    bookings.map((b) => b.userId).sort(),
    `After confirming the hold, GET /slots/${slot.id}/bookings should list both bookings (the confirmed hold and the direct booking).`,
  ).toEqual([alice, bob].sort());
  t.expectStatus(await confirm(t, holdId), 409, `Confirming a hold that is already confirmed should return 409.`);
  const unknownHold = missingIdLike(holdId);
  t.expectStatus(await confirm(t, unknownHold), 404, `Confirming a hold that does not exist (POST /holds/${unknownHold}/confirm) should return 404.`);

  // An expired hold frees its seat and can no longer be confirmed.
  const single = await createSlot(t, { capacity: 1 });
  const lapsing = await hold(t, single.id, t.uuid());
  t.expectStatus(lapsing, 201, `Placing a hold on a free 1-seat slot should return 201.`);
  t.expectStatus(await book(t, single.id, t.uuid()), 409, `While the only seat is held, a direct booking should return 409.`);
  const lapseAt = Date.parse(lapsing.body?.expiresAt);
  await t.eventually(
    async () => {
      const r = await remaining(t, single.id);
      if (r !== 1) t.fail(`"remaining" is ${r}.`);
    },
    {
      timeoutMs: Math.max(0, lapseAt - Date.now()) + 2_000,
      intervalMs: 200,
      message: `A hold that has expired must free its seat: within 2 s after its "expiresAt", the 1-seat slot should report "remaining": 1.`,
    },
  );
  t.expectStatus(await confirm(t, lapsing.body.id), 410, `Confirming a hold after its "expiresAt" should return 410 Gone.`);
  t.expectStatus(await book(t, single.id, t.uuid()), 201, `Once a hold has expired, its seat can be booked: expected 201.`);

  // Holds under contention.
  const rush = await createSlot(t, { capacity: 3 });
  const holds = await t.concurrently(30, () => hold(t, rush.id, t.uuid()));
  const what = `30 customers placed holds on a 3-seat slot at the same moment.`;
  expectOnlyStatuses(t, holds, [201, 409], what);
  const held = countByStatus(holds).get(201) ?? 0;
  if (held !== 3) {
    t.fail(
      `${what} Expected exactly 3 holds (201) and 27 rejections (409); got ${describeCounts(countByStatus(holds))}.${held > 3 ? " More holds than seats is an oversell." : ""}`,
      holds.find((r) => r.status === (held > 3 ? 201 : 409))?.exchange,
    );
  }

  // The same hold confirmed twice at once.
  const one = await createSlot(t, { capacity: 1 });
  const g = await hold(t, one.id, t.uuid());
  t.expectStatus(g, 201, `Placing a hold on a free slot should return 201.`);
  const confirms = await t.concurrently(10, () => confirm(t, g.body.id));
  const dbl = `The same hold was confirmed by 10 requests at the same moment (a customer double-clicking "Pay").`;
  expectOnlyStatuses(t, confirms, [201, 409], dbl);
  const ok = countByStatus(confirms).get(201) ?? 0;
  if (ok !== 1) t.fail(`${dbl} Exactly one should succeed (201) and the rest return 409; got ${describeCounts(countByStatus(confirms))}.`);
  t.expect((await listBookings(t, one.id)).length, `${dbl} The slot should have exactly 1 booking.`).toBe(1);
});
