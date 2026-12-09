import { defineStageTest } from "@forge/testkit";
import { book, createSlot, getSlot, placeHoldOk, remaining } from "../_shared/slot-api.ts";

export default defineStageTest(async (t) => {
  // Exact after writes.
  const slot = await createSlot(t, { capacity: 4 });
  t.expect(await remaining(t, slot.id), `A new 4-seat slot should report "remaining": 4.`).toBe(4);
  t.expectStatus(await book(t, slot.id, t.uuid()), 201, `Booking a free seat should return 201.`);
  t.expect(await remaining(t, slot.id), `Immediately after a booking, GET /slots/{id} must show the new "remaining" (3), not a cached 4.`).toBe(3);
  const hold = await placeHoldOk(t, slot.id);
  t.expect(await remaining(t, slot.id), `Immediately after a hold, GET /slots/{id} must show "remaining": 2.`).toBe(2);
  t.expectStatus(await t.api.post(`/holds/${hold.id}/confirm`), 201, `Confirming a live hold should return 201.`);
  t.expect(await remaining(t, slot.id), `Confirming a hold moves its seat to a booking: "remaining" should stay 2.`).toBe(2);
  t.expectStatus(await book(t, slot.id, t.uuid()), 201, `Booking a free seat should return 201.`);
  t.expect(await remaining(t, slot.id), `Immediately after another booking, "remaining" should be 1.`).toBe(1);

  // Hits do not reach Postgres, and the cache lives in Redis.
  const warm = await createSlot(t, { capacity: 10 });
  await getSlot(t, warm.id);
  const keys = await t.redis.dbsize();
  if (keys < 1) t.fail(`After reading a slot, Redis (at REDIS_URL) should hold at least one key for the cache; it holds none.`);
  await t.dbStatements.reset();
  for (let i = 0; i < 20; i++) t.expect((await getSlot(t, warm.id)).remaining, `Repeated reads should keep showing "remaining": 10.`).toBe(10);
  const hits = await t.dbStatements.count();
  if (hits > 4) t.fail(`20 reads of an unchanged slot sent ${hits} SQL statements to Postgres; at most 4 were expected. Cache hits should be answered from Redis.`);

  // A stampede after invalidation.
  const hot = await createSlot(t, { capacity: 20 });
  await getSlot(t, hot.id);
  t.expectStatus(await book(t, hot.id, t.uuid()), 201, `Booking a free seat should return 201.`);
  await t.faults.latency("postgres", 300);
  try {
    await t.dbStatements.reset();
    const reads = await t.concurrently(50, () => t.api.get(`/slots/${hot.id}`, { timeoutMs: 15_000 }));
    const bad = reads.find((r) => r.status !== 200 || r.body?.remaining !== 19);
    if (bad) {
      t.fail(
        `With Postgres slowed by 300 ms, 50 simultaneous reads just after a booking should all return 200 with "remaining": 19. One returned ${bad.status} ${JSON.stringify(bad.body?.remaining)}.`,
        bad.exchange,
      );
    }
    const n = await t.dbStatements.count();
    if (n > 10) {
      t.fail(
        `50 simultaneous reads of a slot whose cache entry had just been invalidated sent ${n} SQL statements to Postgres; at most 10 were expected. Every request rebuilt the entry itself: a cache stampede.`,
      );
    }
  } finally {
    await t.faults.clear();
  }
});
