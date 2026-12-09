import { defineStageTest } from "@forge/testkit";
import { book, countByStatus, createSlot, describeCounts, listBookings, missingIdLike, remaining, sameId } from "../_shared/slot-api.ts";

export default defineStageTest(async (t) => {
  const slot = await createSlot(t, { capacity: 3 });
  t.expect(await remaining(t, slot.id), `A new slot with capacity 3 should report "remaining": 3.`).toBe(3);

  // Book every seat, one customer at a time.
  const users = [t.uuid(), t.uuid(), t.uuid()];
  for (const [i, userId] of users.entries()) {
    const res = await book(t, slot.id, userId);
    t.expectStatus(res, 201, `Booking seat ${i + 1} of 3 with POST /slots/${slot.id}/bookings should return 201 Created.`);
    if (res.body?.id === undefined || res.body?.id === null) t.fail(`The booking returned by POST /slots/${slot.id}/bookings must have an "id".`);
    t.expect(res.body?.userId, `The booking should echo the "userId" it was made for.`).toBe(userId);
    t.expect(sameId(res.body?.slotId, slot.id), `The booking's "slotId" should be the slot it was made on (${slot.id}).`).toBe(true);
    t.expect(await remaining(t, slot.id), `After ${i + 1} booking(s) on a capacity-3 slot, "remaining" should be ${2 - i}.`).toBe(2 - i);
  }

  // The slot is full.
  const full = await book(t, slot.id, t.uuid());
  t.expectStatus(full, 409, `Booking a slot with no seats left should return 409 Conflict.`);
  t.expect(await remaining(t, slot.id), `A full slot should report "remaining": 0, and a rejected booking must not change it.`).toBe(0);

  const bookings = await listBookings(t, slot.id);
  t.expect(bookings.length, `GET /slots/${slot.id}/bookings should list the 3 confirmed bookings.`).toBe(3);
  t.expect(
    bookings.map((b) => b.userId).sort(),
    `GET /slots/${slot.id}/bookings should list each booking's "userId".`,
  ).toEqual([...users].sort());

  // Bad requests.
  const unknown = missingIdLike(slot.id);
  t.expectStatus(await book(t, unknown, t.uuid()), 404, `Booking a slot that does not exist (POST /slots/${unknown}/bookings) should return 404.`);
  const other = await createSlot(t, { capacity: 2 });
  t.expectStatus(await t.api.post(`/slots/${other.id}/bookings`, {}), 400, `A booking without "userId" should be rejected with 400.`);
  t.expect(await remaining(t, other.id), `A rejected booking must not take a seat.`).toBe(2);

  // Not graded in this stage: what happens when customers arrive at the same moment.
  const rush = await createSlot(t, { capacity: 5 });
  const responses = await t.concurrently(25, () => book(t, rush.id, t.uuid()));
  const counts = countByStatus(responses);
  const confirmed = counts.get(201) ?? 0;
  const left = await remaining(t, rush.id).catch(() => undefined);
  t.note(
    `Not graded yet: 25 customers tried to book a 5-seat slot at the same moment. Your service answered ${describeCounts(counts)}` +
      (left !== undefined ? ` and now reports "remaining": ${left}.` : ".") +
      (confirmed > 5
        ? ` It confirmed ${confirmed} bookings for 5 seats: an oversell. The next stage fails on this.`
        : confirmed === 5
          ? ` No oversell this time. The next stage repeats this check many times with more customers.`
          : ` Fewer than 5 confirmed even though 25 customers wanted seats; the next stage checks this too.`),
  );
});
