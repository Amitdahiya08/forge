import { defineStageTest } from "@forge/testkit";
import { createSlot, expectOnlyStatuses, listBookings, remaining, sameId } from "../_shared/slot-api.ts";

export default defineStageTest(async (t) => {
  const slot = await createSlot(t, { capacity: 5 });
  const user = t.uuid();
  const key = t.uuid();
  const headers = { "Idempotency-Key": key };

  const first = await t.api.post(`/slots/${slot.id}/bookings`, { userId: user }, { headers });
  t.expectStatus(first, 201, `A booking with a new Idempotency-Key should return 201.`);
  const bookingId = first.body?.id;

  const replay = await t.api.post(`/slots/${slot.id}/bookings`, { userId: user }, { headers });
  t.expectStatus(replay, 201, `Expected the second POST with the same Idempotency-Key to return the original booking (201, same id).`);
  if (!sameId(replay.body?.id, bookingId)) {
    t.fail(
      `Expected the second POST with the same Idempotency-Key to return the original booking (id ${bookingId}). Got id ${JSON.stringify(replay.body?.id)}: a second booking was made.`,
      replay.exchange,
    );
  }
  t.expect(await remaining(t, slot.id), `A replayed request must not take another seat: "remaining" on the 5-seat slot should be 4.`).toBe(4);
  t.expect((await listBookings(t, slot.id)).length, `After a booking and its replay, the slot should list exactly 1 booking.`).toBe(1);

  const otherUser = await t.api.post(`/slots/${slot.id}/bookings`, { userId: t.uuid() }, { headers });
  t.expectStatus(otherUser, 422, `Reusing an Idempotency-Key for a different userId should be refused with 422.`);
  const otherSlot = await createSlot(t, { capacity: 2 });
  const elsewhere = await t.api.post(`/slots/${otherSlot.id}/bookings`, { userId: user }, { headers });
  t.expectStatus(elsewhere, 422, `Reusing an Idempotency-Key for a different slot should be refused with 422.`);
  t.expect(await remaining(t, otherSlot.id), `A refused request must not take a seat.`).toBe(2);

  // Simultaneous duplicates.
  const rushSlot = await createSlot(t, { capacity: 5 });
  const rushUser = t.uuid();
  const rushKey = { "Idempotency-Key": t.uuid() };
  const responses = await t.concurrently(10, () => t.api.post(`/slots/${rushSlot.id}/bookings`, { userId: rushUser }, { headers: rushKey }));
  const what = `Ten requests with the same new Idempotency-Key arrived at the same moment.`;
  expectOnlyStatuses(t, responses, [201, 409], what);
  const ids = new Set(responses.filter((r) => r.status === 201).map((r) => String(r.body?.id)));
  if (ids.size > 1) t.fail(`${what} The 201 responses carried ${ids.size} different booking ids; all must be the same booking.`, responses.find((r) => r.status === 201)?.exchange);
  const made = (await listBookings(t, rushSlot.id)).length;
  if (made !== 1) t.fail(`${what} Exactly one booking should exist on the slot; found ${made}.`);

  // Different keys are different requests.
  const twice = await createSlot(t, { capacity: 3 });
  const u = t.uuid();
  t.expectStatus(await t.api.post(`/slots/${twice.id}/bookings`, { userId: u }, { headers: { "Idempotency-Key": t.uuid() } }), 201, `A booking with a new key should return 201.`);
  t.expectStatus(await t.api.post(`/slots/${twice.id}/bookings`, { userId: u }, { headers: { "Idempotency-Key": t.uuid() } }), 201, `A second booking by the same user with a different key is a new request and should return 201.`);
  t.expect((await listBookings(t, twice.id)).length, `Two bookings with two different keys should both exist.`).toBe(2);
});
