import { defineStageTest, type StageTestContext } from "@forge/testkit";
import {
  createSlot,
  getHold,
  listBookings,
  missingIdLike,
  placeHoldOk,
  remaining,
  sameId,
  settledPayment,
  startPayment,
  startPaymentOk,
  expectOnlyStatuses,
  countByStatus,
  describeCounts,
  type Id,
} from "../_shared/slot-api.ts";

/** Succeeded, unrefunded charges the provider holds for one payment. */
function charged(t: StageTestContext, paymentId: Id) {
  return t.payment.list(String(paymentId)).filter((c) => c.status === "succeeded" && !c.refunded);
}

async function expectConsistent(t: StageTestContext, paymentId: Id, slotId: Id, userId: string, what: string) {
  const p = await settledPayment(t, paymentId, what);
  await t.payment.settle();
  const charges = charged(t, paymentId);
  if (p.status === "SUCCEEDED") {
    if (charges.length !== 1) t.fail(`${what} The payment is SUCCEEDED, so the provider should hold exactly 1 succeeded charge for reference ${paymentId}; it holds ${charges.length}.`);
    const bookings = await listBookings(t, slotId);
    const mine = bookings.filter((b) => b.userId === userId);
    if (mine.length !== 1) t.fail(`${what} A SUCCEEDED payment must produce exactly one booking for the hold's user; found ${mine.length}.`);
  } else {
    if (charges.length !== 0) t.fail(`${what} The payment is FAILED, but the provider charged the customer (${charges.length} succeeded charge for reference ${paymentId}). A charge must end with a booking.`);
  }
  return p;
}

export default defineStageTest(async (t) => {
  // 1. A normal payment.
  {
    const slot = await createSlot(t, { capacity: 2 });
    const user = t.uuid();
    const hold = await placeHoldOk(t, slot.id, user);
    t.expect((await getHold(t, hold.id)).status, `A new hold should have status HELD.`).toBe("HELD");
    const p = await startPaymentOk(t, hold.id, "Normal payment.");
    const done = await settledPayment(t, p.id, "Normal payment.");
    t.expect(done.status, `With the provider charging normally, the payment should end SUCCEEDED.`).toBe("SUCCEEDED");
    const h = await getHold(t, hold.id);
    t.expect(h.status, `After a successful payment the hold should be CONFIRMED.`).toBe("CONFIRMED");
    const bookings = await listBookings(t, slot.id);
    if (!bookings.some((b) => sameId(b.id, done.bookingId as Id) && b.userId === user)) {
      t.fail(`A SUCCEEDED payment's "bookingId" (${JSON.stringify(done.bookingId)}) should appear in GET /slots/${slot.id}/bookings for the hold's user.`);
    }
    await t.payment.settle();
    t.expect(charged(t, p.id).length, `The provider should hold exactly one succeeded charge for the payment.`).toBe(1);
    t.expectStatus(await startPayment(t, hold.id), 409, `Starting a payment for a CONFIRMED hold should return 409.`);
    t.expectStatus(await t.api.post(`/holds/${hold.id}/confirm`), 409, `Confirming a hold that was paid for should return 409.`);
    t.expect((await listBookings(t, slot.id)).length, `The slot should still have exactly one booking.`).toBe(1);
  }

  // 2. Declined, then paid.
  {
    const slot = await createSlot(t, { capacity: 1 });
    const user = t.uuid();
    const hold = await placeHoldOk(t, slot.id, user);
    t.payment.next({ outcome: "declined" });
    const p = await startPaymentOk(t, hold.id, "Declined card.");
    const done = await settledPayment(t, p.id, "Declined card.");
    t.expect(done.status, `When the provider declines the charge, the payment should end FAILED.`).toBe("FAILED");
    t.expect((await getHold(t, hold.id)).status, `After a declined payment the (unexpired) hold should be HELD again.`).toBe("HELD");
    t.expect((await listBookings(t, slot.id)).length, `A declined payment must not create a booking.`).toBe(0);
    t.expect(await remaining(t, slot.id), `After a declined payment the hold still keeps its seat: "remaining" should be 0.`).toBe(0);
    const again = await startPaymentOk(t, hold.id, "Second attempt after a decline.");
    t.expect((await settledPayment(t, again.id, "Second attempt after a decline.")).status, `A new payment after a decline should succeed.`).toBe("SUCCEEDED");
  }

  // 3–5. Provider faults: each payment must end consistent with what the provider did.
  for (const [label, behaviour] of [
    ["The provider answered 503 (no charge made).", { fault: "error" as const }],
    ["The provider charged the card and then dropped the connection without answering.", { fault: "drop" as const }],
    ["The provider took 2.5 s to answer.", { fault: "delay" as const, delayMs: 2500 }],
  ] as const) {
    const slot = await createSlot(t, { capacity: 1 });
    const user = t.uuid();
    const hold = await placeHoldOk(t, slot.id, user);
    t.payment.next(behaviour);
    const p = await startPaymentOk(t, hold.id, label);
    const done = await expectConsistent(t, p.id, slot.id, user, label);
    if (behaviour.fault === "drop" && done.status !== "SUCCEEDED") {
      t.fail(`${label} The provider made the charge, so the payment must end SUCCEEDED (the customer has paid). It ended ${done.status}.`);
    }
  }

  // 6. Webhook first, and twice.
  {
    const slot = await createSlot(t, { capacity: 1 });
    const user = t.uuid();
    const hold = await placeHoldOk(t, slot.id, user);
    t.payment.next({ webhookFirst: true, duplicateWebhook: true });
    const p = await startPaymentOk(t, hold.id, "Webhook before the response, delivered twice.");
    const done = await expectConsistent(t, p.id, slot.id, user, "The provider sent its webhook before its HTTP response, and sent it twice.");
    t.expect(done.status, `The charge succeeded, so the payment should end SUCCEEDED.`).toBe("SUCCEEDED");
    t.expect((await listBookings(t, slot.id)).length, `A duplicated webhook must not create a second booking.`).toBe(1);
  }

  // 7. Double-click on "Pay".
  {
    const slot = await createSlot(t, { capacity: 1 });
    const hold = await placeHoldOk(t, slot.id);
    const responses = await t.concurrently(5, () => startPayment(t, hold.id));
    const what = `Five payment requests for the same hold arrived at the same moment.`;
    expectOnlyStatuses(t, responses, [202, 409], what);
    const accepted = countByStatus(responses).get(202) ?? 0;
    if (accepted !== 1) t.fail(`${what} Exactly one should be accepted (202) and the rest refused (409); got ${describeCounts(countByStatus(responses))}.`);
    const p = responses.find((r) => r.status === 202)!.body;
    await settledPayment(t, p.id, what);
    await t.payment.settle();
    const forHold = (await getHold(t, hold.id)).status;
    t.expect(forHold, `${what} The accepted payment should confirm the hold.`).toBe("CONFIRMED");
    t.expect(charged(t, p.id).length, `${what} The provider should hold exactly one succeeded charge.`).toBe(1);
  }

  // 8. Expiry while paying, and paying after expiry.
  {
    const slot = await createSlot(t, { capacity: 1 });
    const user = t.uuid();
    const hold = await placeHoldOk(t, slot.id, user);
    t.payment.next({ fault: "delay", delayMs: 3000 });
    const p = await startPaymentOk(t, hold.id, "A slow payment that outlasts the hold.");
    const done = await settledPayment(t, p.id, "The provider took 3 s, longer than the hold's lifetime.");
    t.expect(done.status, `A hold that is PAYING keeps its seat past its expiresAt; when the payment succeeds it should be SUCCEEDED.`).toBe("SUCCEEDED");
    t.expect((await getHold(t, hold.id)).status, `The hold paid for while PAYING should end CONFIRMED, even though its expiresAt passed.`).toBe("CONFIRMED");
    t.expect((await listBookings(t, slot.id)).filter((b) => b.userId === user).length, `The paid hold's user should have exactly one booking.`).toBe(1);

    const other = await createSlot(t, { capacity: 1 });
    const lapsed = await placeHoldOk(t, other.id);
    await t.eventually(
      async () => {
        if ((await getHold(t, lapsed.id)).status !== "EXPIRED") t.fail("not expired yet");
      },
      { timeoutMs: Math.max(0, Date.parse(lapsed.expiresAt) - Date.now()) + 2000, intervalMs: 200, message: `A hold past its expiresAt (and not PAYING) should report status EXPIRED.` },
    );
    t.expectStatus(await startPayment(t, lapsed.id), 410, `Starting a payment for an EXPIRED hold should return 410 Gone.`);
  }

  // Bad requests.
  {
    const slot = await createSlot(t, { capacity: 1 });
    const hold = await placeHoldOk(t, slot.id);
    t.expectStatus(await startPayment(t, hold.id, 0), 400, `A payment with amountCents 0 should be rejected with 400.`);
    t.expectStatus(await startPayment(t, missingIdLike(hold.id)), 404, `Paying for a hold that does not exist should return 404.`);
    t.expectStatus(await t.api.get(`/holds/${missingIdLike(hold.id)}`), 404, `GET /holds/{id} for a hold that does not exist should return 404.`);
  }
});
