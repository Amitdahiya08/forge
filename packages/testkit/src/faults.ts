/** Toxiproxy control (spec 8.2 `faults`). Targets are proxy names: "postgres", "redis". */
export interface Faults {
  latency(target: string, ms: number, jitterMs?: number): Promise<void>;
  timeout(target: string, ms?: number): Promise<void>;
  /** Blackholes traffic both ways: connections stay open but nothing gets through (a hung dependency). */
  hang(target: string): Promise<void>;
  resetPeer(target: string): Promise<void>;
  cut(target: string): Promise<void>;
  restore(target: string): Promise<void>;
  clear(): Promise<void>;
}

export function createFaults(toxiproxyUrl: string): Faults {
  async function call(method: string, path: string, body?: unknown) {
    const res = await fetch(toxiproxyUrl + path, {
      method,
      headers: body ? { "content-type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) throw new Error(`Toxiproxy ${method} ${path} failed: ${res.status} ${await res.text()}`);
  }
  let n = 0;
  const toxic = (target: string, type: string, attributes: Record<string, number>, stream: "downstream" | "upstream" = "downstream") =>
    call("POST", `/proxies/${target}/toxics`, { name: `${type}_${stream}_${Date.now()}_${n++}`, type, stream, toxicity: 1, attributes });
  return {
    latency: (t, ms, jitter = 0) => toxic(t, "latency", { latency: ms, jitter }),
    timeout: (t, ms = 0) => toxic(t, "timeout", { timeout: ms }),
    hang: async (t) => {
      await toxic(t, "timeout", { timeout: 0 }, "upstream");
      await toxic(t, "timeout", { timeout: 0 }, "downstream");
    },
    resetPeer: (t) => toxic(t, "reset_peer", { timeout: 0 }),
    cut: (t) => call("POST", `/proxies/${t}`, { enabled: false }),
    restore: (t) => call("POST", `/proxies/${t}`, { enabled: true }),
    clear: () => call("POST", "/reset"),
  };
}
