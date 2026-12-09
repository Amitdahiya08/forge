// k6 load for Slot gauntlets. Each iteration is one customer: look at a slot,
// try to hold a seat, pay for it, and poll until the payment settles.
// FORGE_CONFIG (set by Forge): { baseUrl, slotIds, amountCents }.
import http from "k6/http";
import { sleep } from "k6";

const cfg = JSON.parse(__ENV.FORGE_CONFIG);
const json = { headers: { "content-type": "application/json" }, timeout: "5s" };

/** Like a real client, back off for a second after a failure (5xx or no response) instead of hammering. */
function failed(res) {
  if (res.status === 0 || res.status >= 500) {
    sleep(1);
    return true;
  }
  return false;
}

export default function () {
  const slot = cfg.slotIds[Math.floor(Math.random() * cfg.slotIds.length)];
  const user = `vu${__VU}-it${__ITER}-${Math.random().toString(36).slice(2, 10)}`;

  if (failed(http.get(`${cfg.baseUrl}/slots/${slot}`, { timeout: "5s", tags: { name: "GET /slots/{id}" } }))) return;
  const hold = http.post(`${cfg.baseUrl}/slots/${slot}/holds`, JSON.stringify({ userId: user }), { ...json, tags: { name: "POST /slots/{id}/holds" } });
  if (failed(hold)) return;
  if (hold.status === 201) {
    const pay = http.post(`${cfg.baseUrl}/holds/${hold.json("id")}/payments`, JSON.stringify({ amountCents: cfg.amountCents }), {
      ...json,
      tags: { name: "POST /holds/{id}/payments" },
    });
    if (failed(pay)) return;
    if (pay.status === 202) {
      const id = pay.json("id");
      for (let i = 0; i < 12; i++) {
        const p = http.get(`${cfg.baseUrl}/payments/${id}`, { timeout: "5s", tags: { name: "GET /payments/{id}" } });
        if (failed(p)) return;
        if (p.status === 200 && p.json("status") !== "PENDING") break;
        sleep(0.3);
      }
    }
  }
  sleep(0.2 + Math.random() * 0.4);
}
