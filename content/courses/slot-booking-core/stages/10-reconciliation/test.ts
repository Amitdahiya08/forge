import { defineStageTest, type StageTestContext } from "@forge/testkit";
import { createSlot, getHold, listBookings, placeHoldOk, startPayment, type Id } from "../_shared/slot-api.ts";

async function reconcile(t: StageTestContext) {
  const r = await t.api.post("/admin/reconcile", undefined, { timeoutMs: 15_000 });
  t.expectStatus(r, 200, `POST /admin/reconcile should run a reconciliation pass and return 200.`);
}

/**
 * Starts a payment that the provider interrupts by killing the service. The
 * request itself may fail (a synchronous design) or return 202 first (a
 * background design), so wait until the provider has seen the charge request.
 */
async function payThroughCrash(t: StageTestContext, holdId: Id) {
  const before = t.payment.requestCount();
  try {
    await startPayment(t, holdId);
  } catch {
    /* the service died mid-request: expected */
  }
  await t.eventually(
    async () => {
      if (t.payment.requestCount() === before) t.fail("no charge request yet");
    },
    { timeoutMs: 10_000, intervalMs: 100, message: `After a payment was started, your service should call the provider's POST /charges.` },
  );
}

export default defineStageTest(async (t) => {
  // 1. Killed after the charge, before the answer.
  {
    const slot = await createSlot(t, { capacity: 1 });
    const user = t.uuid();
    const hold = await placeHoldOk(t, slot.id, user);
    t.payment.next({ killService: true });
    await payThroughCrash(t, hold.id);
    t.log("service killed mid-payment (charge made); restarting it");
    await t.service.restart();
    await t.eventually(
      async () => {
        await reconcile(t);
        const h = await getHold(t, hold.id);
        if (h.status !== "CONFIRMED") t.fail(`hold is ${h.status}.`);
      },
      {
        timeoutMs: 15_000,
        intervalMs: 1_000,
        message: `Your service was killed after the provider charged the card. After a restart, reconcile passes should confirm the hold (the customer paid).`,
      },
    );
    const mine = (await listBookings(t, slot.id)).filter((b) => b.userId === user);
    t.expect(mine.length, `The charged customer should have exactly one booking after reconciliation.`).toBe(1);
    const succeeded = t.payment.list().filter((c) => c.status === "succeeded" && !c.refunded);
    const forThis = [];
    for (const c of succeeded) {
      const p = await t.api.get(`/payments/${c.reference}`);
      if (p.status === 200 && String(p.body?.holdId) === String(hold.id)) forThis.push(c);
    }
    t.expect(forThis.length, `There should be exactly one succeeded, unrefunded charge for this hold.`).toBe(1);
  }

  // 2. Killed while the provider was failing: no charge was made.
  {
    const slot = await createSlot(t, { capacity: 1 });
    const hold = await placeHoldOk(t, slot.id);
    t.payment.next({ fault: "error", killService: true });
    await payThroughCrash(t, hold.id);
    t.log("service killed mid-payment (no charge made); restarting it");
    await t.service.restart();
    await t.eventually(
      async () => {
        await reconcile(t);
        const h = await getHold(t, hold.id);
        if (h.status === "PAYING") t.fail(`hold is still PAYING.`);
      },
      {
        timeoutMs: 15_000,
        intervalMs: 1_000,
        message: `Your service was killed while paying and no charge was made. Within a few reconcile passes (payments pending over 5 s count as stuck) the hold should leave PAYING.`,
      },
    );
    const h = await getHold(t, hold.id);
    if (h.status === "CONFIRMED") t.fail(`No charge was made, yet the hold is CONFIRMED: a booking without payment.`);
    t.expect((await listBookings(t, slot.id)).length, `With no charge made, the slot should have no booking.`).toBe(0);
  }

  // 3. A charge nobody owns.
  {
    const orphanRef = `orphan-${t.uuid()}`;
    const res = await fetch(`${process.env.FORGE_PAYMENT_URL ?? "http://127.0.0.1:58480"}/charges`, {
      method: "POST",
      headers: { "content-type": "application/json", "Idempotency-Key": orphanRef },
      body: JSON.stringify({ amountCents: 4100, reference: orphanRef }),
    });
    if (res.status !== 201) throw new Error(`Forge could not create the orphan charge (${res.status}).`);
    await t.payment.settle();
    await reconcile(t);
    const charge = t.payment.list(orphanRef)[0]!;
    if (!charge.refunded) t.fail(`The provider holds a succeeded charge with reference ${orphanRef}, which is not one of your payments. A reconcile pass should refund it (POST /charges/${charge.id}/refunds); it was not refunded.`);
  }

  // 4. Passes are idempotent.
  const before = t.payment.list().map((c) => `${c.id}:${c.refunded}`).join(",");
  await reconcile(t);
  await reconcile(t);
  const after = t.payment.list().map((c) => `${c.id}:${c.refunded}`).join(",");
  t.expect(after, `Running reconcile passes again should change nothing at the provider.`).toBe(before);
});
