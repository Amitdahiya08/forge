import { defineStageTest, isExpectationError, type ApiResponse, type StageTestContext } from "@forge/testkit";
import { createSlot, experienceName, startsAt } from "../_shared/slot-api.ts";

async function timed(fn: () => Promise<ApiResponse>): Promise<{ res: ApiResponse | null; ms: number; error?: string }> {
  const t0 = performance.now();
  try {
    const res = await fn();
    return { res, ms: Math.round(performance.now() - t0) };
  } catch (e) {
    if (!isExpectationError(e)) throw e;
    return { res: null, ms: Math.round(performance.now() - t0), error: e.message };
  }
}

function newSlot(t: StageTestContext) {
  return t.api.post("/slots", { experienceName: experienceName(t, "Storm watch"), startsAt: startsAt(40), capacity: 5 }, { timeoutMs: 15_000 });
}

export default defineStageTest(async (t) => {
  const slot = await createSlot(t, { capacity: 10 });

  // A slow (not hung) database, checked first while the pool is at its working size.
  await t.faults.latency("postgres", 300);
  try {
    const t0 = performance.now();
    const results = await t.concurrently(30, () => newSlot(t));
    const took = performance.now() - t0;
    const failed = results.filter((r) => r.status !== 201);
    if (failed.length) {
      t.fail(
        `With every database response delayed by 300 ms, 30 simultaneous slot creations should all succeed; ${failed.length} answered ${failed[0]!.status}. A slow database is not a down database: check that your timeouts leave room for requests to queue for a connection.`,
        failed[0]!.exchange,
      );
    }
    if (took > 10_000) t.fail(`With the database slowed by 300 ms, 30 simultaneous slot creations took ${(took / 1000).toFixed(1)} s; they should finish within 10 s.`);
  } finally {
    await t.faults.clear();
  }

  // A hung database.
  await t.faults.hang("postgres");
  try {
    const checks = await Promise.all([
      timed(() => newSlot(t)).then((r) => ({ ...r, what: "Creating a slot (POST /slots)" })),
      timed(() => t.api.post(`/slots/${slot.id}/bookings`, { userId: t.uuid() }, { timeoutMs: 15_000 })).then((r) => ({ ...r, what: `Booking (POST /slots/${slot.id}/bookings)` })),
      timed(() => t.api.post(`/slots/${slot.id}/holds`, { userId: t.uuid() }, { timeoutMs: 15_000 })).then((r) => ({ ...r, what: `Placing a hold (POST /slots/${slot.id}/holds)` })),
    ]);
    for (const c of checks) {
      if (!c.res || c.res.status !== 503 || c.ms > 3_500) {
        const got = c.res ? `It answered ${c.res.status} after ${(c.ms / 1000).toFixed(1)} s.` : `It gave no response at all within ${(c.ms / 1000).toFixed(1)} s.`;
        t.fail(
          `With the database hung, ${c.what} should answer 503 within 3 s. ${got}${
            c.ms > 3_500 ? " The request waited on the database: check which timeout would ever have stopped it." : ""
          }`,
          c.res?.exchange,
        );
      }
    }
  } finally {
    await t.faults.clear();
  }

  // Recovery without a restart.
  await t.eventually(
    async () => {
      const r = await newSlot(t);
      if (r.status !== 201) t.fail(`POST /slots answered ${r.status}.`, r.exchange);
    },
    { timeoutMs: 5_000, intervalMs: 250, message: `After the database recovered, creating a slot should succeed again within 5 s, without restarting the service.` },
  );

});
