import { spawn, type ChildProcess } from "node:child_process";
import net from "node:net";

export interface ServiceHandle {
  child: ChildProcess;
  exited: Promise<number | null>;
  hasExited(): boolean;
  exitCode(): number | null;
  stop(): Promise<void>;
}

export class OutputTail {
  private lines: string[] = [];
  constructor(private max = 200) {}
  push(l: string) {
    this.lines.push(l);
    if (this.lines.length > this.max) this.lines.shift();
  }
  text(n = this.max) {
    return this.lines.slice(-n).join("\n");
  }
}

/** True when something already accepts connections on the port. */
export function portInUse(port: number, host = "127.0.0.1"): Promise<boolean> {
  return new Promise((resolve) => {
    const s = net.connect({ port, host });
    s.setTimeout(1000);
    s.once("connect", () => {
      s.destroy();
      resolve(true);
    });
    s.once("timeout", () => {
      s.destroy();
      resolve(false);
    });
    s.once("error", () => resolve(false));
  });
}

/**
 * Starts the learner's run command in its own process group (spec 8.1 step 4)
 * so the whole tree — run.sh and the JVM it starts — can be killed together.
 */
export function startService(command: string, cwd: string, env: NodeJS.ProcessEnv, log: (l: string) => void, tail: OutputTail): ServiceHandle {
  const child = spawn("/bin/sh", ["-c", command], { cwd, env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
  let exitCode: number | null = null;
  let exited = false;
  const exitedP = new Promise<number | null>((resolve) => {
    child.on("exit", (code, sig) => {
      exited = true;
      exitCode = code ?? (sig ? 128 : null);
      resolve(exitCode);
    });
    child.on("error", (e) => {
      log(`[service] could not start: ${e.message}`);
      exited = true;
      resolve(127);
    });
  });
  for (const stream of [child.stdout, child.stderr]) {
    let buf = "";
    stream?.on("data", (chunk: Buffer) => {
      buf += chunk.toString();
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() ?? "";
      for (const l of lines) {
        tail.push(l);
        log(`[service] ${l}`);
      }
    });
  }
  const signalGroup = (sig: NodeJS.Signals) => {
    try {
      if (child.pid) process.kill(-child.pid, sig);
    } catch {
      /* group already gone */
    }
  };
  return {
    child,
    exited: exitedP,
    hasExited: () => exited,
    exitCode: () => exitCode,
    async stop() {
      if (!child.pid) return;
      signalGroup("SIGTERM");
      const done = await Promise.race([exitedP.then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), 10_000))]);
      // Kill the rest of the group even if the shell exited first (the JVM may outlive it).
      signalGroup("SIGKILL");
      if (!done) await Promise.race([exitedP, new Promise((r) => setTimeout(r, 2000))]);
    },
  };
}

export async function waitHealthy(
  url: string,
  timeoutMs: number,
  svc: ServiceHandle,
  signal?: AbortSignal,
): Promise<{ ok: true; ms: number } | { ok: false; reason: "exited" | "timeout" | "aborted"; lastStatus?: number }> {
  const start = Date.now();
  let lastStatus: number | undefined;
  while (Date.now() - start < timeoutMs) {
    if (signal?.aborted) return { ok: false, reason: "aborted" };
    if (svc.hasExited()) return { ok: false, reason: "exited" };
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(2000) });
      lastStatus = res.status;
      await res.arrayBuffer();
      if (res.status === 200) return { ok: true, ms: Date.now() - start };
    } catch {
      /* not listening yet */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return { ok: false, reason: "timeout", lastStatus };
}
