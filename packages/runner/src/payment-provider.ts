import http from "node:http";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";

/**
 * Forge's mock payment provider (spec 8.6). It runs inside the runner process,
 * so its webhooks reach the learner's service on 127.0.0.1 and tests control it
 * directly. Contract (stated in the payment-state-machine brief):
 *
 *   POST /charges            {amountCents, reference} + optional Idempotency-Key
 *                            201 {id, reference, amountCents, status: "succeeded"|"declined"}
 *   GET  /charges?reference= 200 [charge...]
 *   GET  /charges/:id        200 charge | 404
 *   POST /charges/:id/refunds 201 {chargeId, refunded: true} (idempotent)
 *   webhook → POST {service}/webhooks/payments {chargeId, reference, status}
 */

export type ChargeStatus = "succeeded" | "declined";

export interface Charge {
  id: string;
  reference: string;
  amountCents: number;
  status: ChargeStatus;
  idempotencyKey: string | null;
  refunded: boolean;
  createdAt: string;
}

/** How the provider handles one charge request. */
export interface Behaviour {
  outcome?: ChargeStatus;
  /** error: 503 before charging. drop: charge, then close the connection without replying. delay: wait delayMs first. */
  fault?: "none" | "error" | "drop" | "delay";
  delayMs?: number;
  /** Send the webhook twice. */
  duplicateWebhook?: boolean;
  /** Send the webhook before the HTTP response. */
  webhookFirst?: boolean;
  /** Kill the learner's service mid-payment: after charging (or, with fault "error", without charging), before replying. */
  killService?: boolean;
}

export interface RandomFaults {
  seed: number;
  decline: number;
  error: number;
  drop: number;
  delay: number;
  delayMs: [number, number];
  duplicateWebhook: number;
}

export interface ProviderStats {
  requests: number;
  charges: number;
  replays: number;
  errors: number;
  drops: number;
  webhooksSent: number;
  webhookFailures: number;
}

/** Small deterministic PRNG so a chaos run can be repeated from its seed. */
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class PaymentProvider {
  private server: http.Server | undefined;
  private charges = new Map<string, Charge>();
  private byKey = new Map<string, { status: number; body: unknown }>();
  private inFlight = new Set<string>();
  private queue: Behaviour[] = [];
  private fallback: Behaviour = { outcome: "succeeded" };
  private random: { cfg: RandomFaults; next: () => number } | undefined;
  private pendingWebhooks = new Set<Promise<void>>();
  private events: { at: number; kind: string }[] = [];
  serviceUrl = "";
  onKillService: (() => Promise<void>) | undefined;
  log: (line: string) => void = () => {};
  stats: ProviderStats = { requests: 0, charges: 0, replays: 0, errors: 0, drops: 0, webhooksSent: 0, webhookFailures: 0 };

  constructor(public readonly port: number) {}

  get url() {
    return `http://127.0.0.1:${this.port}`;
  }

  async start() {
    this.server = http.createServer((req, res) => void this.handle(req, res));
    this.server.keepAliveTimeout = 5000;
    await new Promise<void>((resolve, reject) => {
      this.server!.once("error", reject);
      this.server!.listen(this.port, "127.0.0.1", () => resolve());
    });
    return (this.server.address() as AddressInfo).port;
  }

  async stop() {
    await Promise.allSettled([...this.pendingWebhooks]);
    await new Promise<void>((resolve) => {
      if (!this.server) return resolve();
      this.server.closeAllConnections?.();
      this.server.close(() => resolve());
    });
    this.server = undefined;
  }

  // ---- control (used by stage tests and gauntlets) ----

  reset() {
    this.charges.clear();
    this.byKey.clear();
    this.inFlight.clear();
    this.queue = [];
    this.fallback = { outcome: "succeeded" };
    this.random = undefined;
    this.events = [];
    this.stats = { requests: 0, charges: 0, replays: 0, errors: 0, drops: 0, webhooksSent: 0, webhookFailures: 0 };
  }

  /** Behaviours for the next charge requests, in order (replays of a known Idempotency-Key do not consume one). */
  next(...behaviours: Behaviour[]) {
    this.queue.push(...behaviours);
  }

  setDefault(b: Behaviour) {
    this.fallback = b;
  }

  setRandomFaults(cfg: RandomFaults) {
    this.random = { cfg, next: mulberry32(cfg.seed) };
  }

  list(reference?: string): Charge[] {
    const all = [...this.charges.values()];
    return reference === undefined ? all : all.filter((c) => c.reference === reference);
  }

  requestCount() {
    return this.stats.requests;
  }

  /** Waits until no webhook delivery is in flight. */
  async settle(timeoutMs = 5000) {
    const deadline = Date.now() + timeoutMs;
    while (this.pendingWebhooks.size && Date.now() < deadline) await Promise.race([...this.pendingWebhooks, new Promise((r) => setTimeout(r, 100))]);
  }

  /** Per-event timestamps (ms since epoch) for gauntlet timelines. */
  takeEvents() {
    const e = this.events;
    this.events = [];
    return e;
  }

  // ---- HTTP ----

  private pick(): Behaviour {
    const queued = this.queue.shift();
    if (queued) return queued;
    if (this.random) {
      const { cfg, next } = this.random;
      const r = next();
      const b: Behaviour = { outcome: next() < cfg.decline ? "declined" : "succeeded", duplicateWebhook: next() < cfg.duplicateWebhook };
      if (r < cfg.error) b.fault = "error";
      else if (r < cfg.error + cfg.drop) b.fault = "drop";
      else if (r < cfg.error + cfg.drop + cfg.delay) {
        b.fault = "delay";
        b.delayMs = Math.round(cfg.delayMs[0] + next() * (cfg.delayMs[1] - cfg.delayMs[0]));
      }
      return b;
    }
    return { ...this.fallback };
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse) {
    const url = new URL(req.url ?? "/", this.url);
    const send = (status: number, body: unknown) => {
      if (res.destroyed) return;
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    try {
      if (req.method === "POST" && url.pathname === "/charges") return await this.createCharge(req, res, send);
      if (req.method === "GET" && url.pathname === "/charges") {
        const ref = url.searchParams.get("reference");
        return send(200, this.list(ref ?? undefined).map(publicCharge));
      }
      const m = /^\/charges\/([^/]+)(\/refunds)?$/.exec(url.pathname);
      if (m) {
        const charge = this.charges.get(decodeURIComponent(m[1]!));
        if (!charge) return send(404, { error: "No such charge." });
        if (req.method === "GET" && !m[2]) return send(200, publicCharge(charge));
        if (req.method === "POST" && m[2]) {
          if (charge.status !== "succeeded") return send(409, { error: "Only a succeeded charge can be refunded." });
          if (!charge.refunded) this.log(`[payment] refunded charge ${charge.id} (reference ${charge.reference})`);
          charge.refunded = true;
          return send(201, { chargeId: charge.id, refunded: true });
        }
      }
      send(404, { error: "Not found." });
    } catch (e) {
      send(500, { error: (e as Error).message });
    }
  }

  private async createCharge(req: http.IncomingMessage, res: http.ServerResponse, send: (s: number, b: unknown) => void) {
    this.stats.requests++;
    const raw = await readBody(req);
    let body: { amountCents?: unknown; reference?: unknown };
    try {
      body = JSON.parse(raw || "{}");
    } catch {
      return send(400, { error: "Body must be JSON." });
    }
    const key = (req.headers["idempotency-key"] as string | undefined) ?? null;
    if (key && this.byKey.has(key)) {
      this.stats.replays++;
      const prior = this.byKey.get(key)!;
      return send(prior.status, prior.body);
    }
    if (!Number.isInteger(body.amountCents) || (body.amountCents as number) < 1 || typeof body.reference !== "string" || !body.reference) {
      return send(400, { error: "amountCents (integer ≥ 1) and reference (string) are required." });
    }
    if (key && this.inFlight.has(key)) {
      return send(409, { error: "A request with this Idempotency-Key is still in progress. Retry shortly." });
    }
    if (key) this.inFlight.add(key);
    try {
      return await this.processCharge(key, body as { amountCents: number; reference: string }, res, send);
    } finally {
      if (key) this.inFlight.delete(key);
    }
  }

  private async processCharge(
    key: string | null,
    body: { amountCents: number; reference: string },
    res: http.ServerResponse,
    send: (s: number, b: unknown) => void,
  ) {
    const b = this.pick();
    if (b.fault === "delay") await new Promise((r) => setTimeout(r, b.delayMs ?? 1500));
    if (b.fault === "error") {
      if (b.killService && this.onKillService) {
        this.events.push({ at: Date.now(), kind: "kill_service" });
        this.log(`[payment] killing your service mid-payment (before any charge was made)`);
        await this.onKillService();
      }
      this.stats.errors++;
      this.events.push({ at: Date.now(), kind: "provider_error" });
      return send(503, { error: "Provider temporarily unavailable. No charge was made." });
    }
    const charge: Charge = {
      id: `ch_${randomUUID().replace(/-/g, "").slice(0, 16)}`,
      reference: body.reference,
      amountCents: body.amountCents as number,
      status: b.outcome ?? "succeeded",
      idempotencyKey: key,
      refunded: false,
      createdAt: new Date().toISOString(),
    };
    this.charges.set(charge.id, charge);
    this.stats.charges++;
    const response = publicCharge(charge);
    if (key) this.byKey.set(key, { status: 201, body: response });
    this.log(`[payment] charge ${charge.id} ${charge.status} for reference ${charge.reference}${b.fault && b.fault !== "none" ? ` (fault: ${b.fault})` : ""}`);

    const webhooks = () => this.deliverWebhook(charge, b.duplicateWebhook ? 2 : 1);
    if (b.webhookFirst) await webhooks();
    if (b.killService && this.onKillService) {
      this.events.push({ at: Date.now(), kind: "kill_service" });
      this.log(`[payment] killing your service mid-payment (after charging ${charge.id}, before replying)`);
      await this.onKillService();
    }
    if (b.fault === "drop" || b.killService) {
      this.stats.drops++;
      this.events.push({ at: Date.now(), kind: "provider_drop" });
      res.socket?.destroy();
    } else {
      send(201, response);
    }
    if (!b.webhookFirst) setTimeout(() => void webhooks(), 50);
  }

  private deliverWebhook(charge: Charge, times: number): Promise<void> {
    const p = (async () => {
      for (let n = 0; n < times; n++) {
        let delivered = false;
        for (let attempt = 1; attempt <= 6 && !delivered; attempt++) {
          try {
            const res = await fetch(`${this.serviceUrl}/webhooks/payments`, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ chargeId: charge.id, reference: charge.reference, status: charge.status }),
              signal: AbortSignal.timeout(3000),
            });
            await res.arrayBuffer();
            delivered = res.status >= 200 && res.status < 300;
          } catch {
            delivered = false;
          }
          if (!delivered) {
            this.stats.webhookFailures++;
            await new Promise((r) => setTimeout(r, 400));
          }
        }
        if (delivered) this.stats.webhooksSent++;
      }
    })();
    this.pendingWebhooks.add(p);
    void p.finally(() => this.pendingWebhooks.delete(p));
    return p;
  }
}

function publicCharge(c: Charge) {
  return { id: c.id, reference: c.reference, amountCents: c.amountCents, status: c.status, refunded: c.refunded };
}

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let s = "";
    req.setEncoding("utf8");
    req.on("data", (c) => (s += c));
    req.on("end", () => resolve(s));
    req.on("error", reject);
  });
}
