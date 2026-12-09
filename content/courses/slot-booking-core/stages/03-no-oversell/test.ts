import { defineStageTest } from "@forge/testkit";
import { book, countByStatus, createSlot, describeCounts, expectOnlyStatuses, listBookings, remaining } from "../_shared/slot-api.ts";

export default defineStageTest(async (t) => {
  for (const { capacity, customers } of [
    { capacity: 5, customers: 50 },
    { capacity: 1, customers: 30 },
  ]) {
    const slot = await createSlot(t, { capacity });
    const responses = await t.concurrently(customers, () => book(t, slot.id, t.uuid()));
    const what = `${customers} customers booked a ${capacity}-seat slot at the same moment.`;
    expectOnlyStatuses(t, responses, [201, 409], what);
    const confirmed = countByStatus(responses).get(201) ?? 0;
    if (confirmed > capacity) {
      t.fail(
        `${what} Your service confirmed ${confirmed} bookings for ${capacity} seats: it oversold by ${confirmed - capacity}. Expected exactly ${capacity} × 201 and the rest 409 (${describeCounts(countByStatus(responses))}).`,
        responses.filter((r) => r.status === 201).at(-1)?.exchange,
      );
    }
    if (confirmed < capacity) {
      t.fail(
        `${what} Your service confirmed only ${confirmed} of ${capacity} seats and turned the other customers away with 409 while seats were still free. A 409 must mean the slot is full. Responses: ${describeCounts(countByStatus(responses))}.`,
        responses.find((r) => r.status === 409)?.exchange,
      );
    }
    t.expect(await remaining(t, slot.id), `${what} Afterwards the slot should report "remaining": 0.`).toBe(0);
    const bookings = await listBookings(t, slot.id);
    t.expect(bookings.length, `${what} GET /slots/${slot.id}/bookings should list exactly ${capacity} booking(s), one per 201 response.`).toBe(capacity);
  }
});
