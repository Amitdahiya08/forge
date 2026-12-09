import { defineStageTest } from "@forge/testkit";
import { countByStatus, createSlot, describeCounts, expectOnlyStatuses, placeHold, remaining } from "../_shared/slot-api.ts";

export default defineStageTest(async (t) => {
  const slot = await createSlot(t, { capacity: 50 });
  const greedy = t.uuid();
  const burst = await t.concurrently(12, () => placeHold(t, slot.id, greedy));
  const what = `One user sent 12 hold requests at the same moment.`;
  expectOnlyStatuses(t, burst, [201, 429], what);
  const placed = countByStatus(burst).get(201) ?? 0;
  if (placed !== 5) {
    t.fail(
      `${what} Exactly 5 should be placed (201) and 7 refused (429); got ${describeCounts(countByStatus(burst))}.${placed > 5 ? " The limiter let more than the burst through: check that the check and the update are one atomic step." : ""}`,
      burst.find((r) => r.status === (placed > 5 ? 201 : 429))?.exchange,
    );
  }
  const waits: number[] = [];
  for (const r of burst.filter((x) => x.status === 429)) {
    const raw = r.headers["retry-after"];
    const n = Number(raw);
    if (raw === undefined || !Number.isInteger(n) || n < 1 || n > 10) {
      t.fail(`A 429 must carry a Retry-After header with a whole number of seconds from 1 to 10. Got ${JSON.stringify(raw)}.`, r.exchange);
    }
    waits.push(n);
  }

  t.expectStatus(await placeHold(t, slot.id, t.uuid()), 201, `Another user's hold must not be limited by the first user's burst: expected 201.`);
  t.expect(await remaining(t, slot.id), `Refused holds take no seat: after 5 + 1 holds on a 50-seat slot, "remaining" should be 44.`).toBe(44);

  const wait = Math.min(...waits);
  await new Promise((r) => setTimeout(r, wait * 1000 + 250)); // honouring the server's own Retry-After
  const after = await placeHold(t, slot.id, greedy);
  t.expectStatus(after, 201, `After waiting the Retry-After it was given (${wait} s), the user should be able to place a hold again.`);

  const reads = await t.concurrently(20, () => t.api.get(`/slots/${slot.id}`));
  if (reads.some((r) => r.status === 429)) t.fail(`Only POST /slots/{id}/holds is limited; GET /slots/{id} returned 429.`, reads.find((r) => r.status === 429)!.exchange);
});
