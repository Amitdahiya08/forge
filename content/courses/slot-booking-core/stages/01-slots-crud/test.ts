import { defineStageTest } from "@forge/testkit";
import { createSlot, experienceName, isId, missingIdLike, sameId, startsAt } from "../_shared/slot-api.ts";

export default defineStageTest(async (t) => {
  // Create a slot.
  const name = experienceName(t, "Old town walk");
  const when = startsAt(10, 9);
  const created = await t.api.post("/slots", { experienceName: name, startsAt: when, capacity: 12 });
  t.expectStatus(created, 201, "Creating a slot with POST /slots should return 201 Created.");
  const slot = created.body;
  if (!slot || typeof slot !== "object") t.fail(`POST /slots returned 201, but the body was not a JSON object. Got: ${created.text.slice(0, 200)}`);
  if (!isId(slot.id)) t.fail(`The created slot must have an "id" (a string or a number). Got: ${JSON.stringify(slot.id)}.`);
  t.expect(slot.experienceName, `The created slot should echo "experienceName".`).toBe(name);
  t.expect(slot.capacity, `The created slot should echo "capacity" as a number.`).toBe(12);
  if (typeof slot.startsAt !== "string" || Date.parse(slot.startsAt) !== Date.parse(when)) {
    t.fail(
      `The created slot should return "startsAt" as the same instant, in ISO-8601 with a UTC offset (for example "${when}"). Sent ${JSON.stringify(when)}, got ${JSON.stringify(slot.startsAt)}.`,
    );
  }

  // Read it back.
  const fetched = await t.api.get(`/slots/${slot.id}`);
  t.expectStatus(fetched, 200, `Reading the slot back with GET /slots/${slot.id} should return 200.`);
  t.expect(sameId(fetched.body?.id, slot.id), `GET /slots/${slot.id} should return the slot with that id.`).toBe(true);
  t.expect(fetched.body?.experienceName, `GET /slots/${slot.id} should return the stored "experienceName".`).toBe(name);
  t.expect(fetched.body?.capacity, `GET /slots/${slot.id} should return the stored "capacity".`).toBe(12);
  if (Date.parse(fetched.body?.startsAt) !== Date.parse(when)) {
    t.fail(`GET /slots/${slot.id} should return the stored "startsAt" (${when}). Got ${JSON.stringify(fetched.body?.startsAt)}.`);
  }

  // A slot that does not exist.
  const missing = missingIdLike(slot.id);
  const notFound = await t.api.get(`/slots/${missing}`);
  t.expectStatus(notFound, 404, `GET /slots/${missing}, for a slot that does not exist, should return 404 Not Found.`);

  // Invalid input is rejected.
  const invalid: [string, Record<string, unknown>][] = [
    ["capacity 0", { experienceName: name, startsAt: when, capacity: 0 }],
    ["a negative capacity", { experienceName: name, startsAt: when, capacity: -3 }],
    ["no experienceName", { startsAt: when, capacity: 5 }],
    ["a blank experienceName", { experienceName: "   ", startsAt: when, capacity: 5 }],
    ["no startsAt", { experienceName: name, capacity: 5 }],
    ['startsAt "next tuesday"', { experienceName: name, startsAt: "next tuesday", capacity: 5 }],
  ];
  for (const [label, body] of invalid) {
    const res = await t.api.post("/slots", body);
    t.expectStatus(res, 400, `POST /slots with ${label} should be rejected with 400 Bad Request, and no slot created.`);
  }

  // List slots for one experience, earliest first.
  const tour = experienceName(t, "Night kayak");
  const later = await createSlot(t, { capacity: 4, experienceName: tour, startsAt: startsAt(12, 18) });
  const earliest = await createSlot(t, { capacity: 4, experienceName: tour, startsAt: startsAt(11, 18) });
  const middle = await createSlot(t, { capacity: 4, experienceName: tour, startsAt: startsAt(11, 20) });
  await createSlot(t, { capacity: 4, experienceName: experienceName(t, "Other tour"), startsAt: startsAt(11, 19) });
  const list = await t.api.get(`/slots?experienceName=${encodeURIComponent(tour)}`);
  t.expectStatus(list, 200, `GET /slots?experienceName=… should return 200.`);
  if (!Array.isArray(list.body)) t.fail(`GET /slots?experienceName=… should return a JSON array of slots. Got: ${list.text.slice(0, 200)}`);
  const ids = (list.body as { id: unknown }[]).map((s) => String(s.id));
  const expected = [earliest, middle, later].map((s) => String(s.id));
  if (ids.length !== 3) {
    t.fail(`GET /slots?experienceName=… should return only the 3 slots for that experience. Got ${ids.length} slots.`);
  }
  t.expect(ids, `GET /slots?experienceName=… should list the slots earliest "startsAt" first.`).toEqual(expected);
});
