import { execFileSync } from "node:child_process";

/** `uv --version` if uv is on PATH; the Python track builds and runs through uv. */
export function detectUv(env: NodeJS.ProcessEnv = process.env): string | null {
  try {
    return execFileSync("uv", ["--version"], { env, stdio: ["ignore", "pipe", "ignore"], timeout: 5000 }).toString().trim() || null;
  } catch {
    return null;
  }
}
