import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { exec } from "./exec.ts";

/** Inputs whose change requires a rebuild (spec 6: source and build-config paths). */
export const DEFAULT_BUILD_INPUTS = ["src", "pom.xml", ".mvn", "mvnw", "build.gradle", "build.gradle.kts", "settings.gradle", "settings.gradle.kts", "gradle", "gradlew", "build.sh", "forge.yml"];
/** Build outputs: if the jar disappears (e.g. `mvn clean`), rebuild even with unchanged sources. */
const OUTPUT_DIRS = ["target", "build/libs"];
/** Never hashed: build outputs, virtualenvs, caches, version control, the learner's docs. */
const SKIP_DIRS = new Set([".venv", "venv", "__pycache__", ".git", "target", "node_modules", "docs", ".pytest_cache", ".mypy_cache", ".ruff_cache", ".idea", ".vscode"]);

function walk(p: string, hash: ReturnType<typeof createHash>, root: string) {
  const st = statSync(p);
  if (st.isDirectory()) {
    for (const name of readdirSync(p).sort()) if (!SKIP_DIRS.has(name) && name !== ".DS_Store") walk(path.join(p, name), hash, root);
  } else if (st.isFile()) {
    hash.update(path.relative(root, p));
    hash.update("\0");
    hash.update(readFileSync(p));
    hash.update("\0");
  }
}

export function computeBuildHash(workspace: string, inputs: readonly string[] = DEFAULT_BUILD_INPUTS): string {
  const hash = createHash("sha256");
  for (const rel of inputs) {
    const p = path.join(workspace, rel);
    if (existsSync(p)) walk(p, hash, workspace);
  }
  for (const rel of OUTPUT_DIRS) {
    const dir = path.join(workspace, rel);
    if (!existsSync(dir)) continue;
    for (const name of readdirSync(dir).filter((n) => n.endsWith(".jar")).sort()) {
      const st = statSync(path.join(dir, name));
      hash.update(`out:${rel}/${name}:${st.size}:${st.mtimeMs}`);
    }
  }
  // Python: a deleted virtualenv must trigger `uv sync` again.
  if (existsSync(path.join(workspace, ".venv"))) hash.update("out:.venv");
  return hash.digest("hex");
}

interface Cache {
  [workspace: string]: string;
}

function cacheFile(stateDir: string) {
  return path.join(stateDir, "build-cache.json");
}

function readCache(stateDir: string): Cache {
  try {
    return JSON.parse(readFileSync(cacheFile(stateDir), "utf8")) as Cache;
  } catch {
    return {};
  }
}

export function lastSuccessfulBuildHash(stateDir: string, workspace: string): string | undefined {
  return readCache(stateDir)[path.resolve(workspace)];
}

export function recordSuccessfulBuild(stateDir: string, workspace: string, hash: string) {
  mkdirSync(stateDir, { recursive: true });
  const cache = readCache(stateDir);
  cache[path.resolve(workspace)] = hash;
  writeFileSync(cacheFile(stateDir), JSON.stringify(cache, null, 2));
}

export function forgetBuild(stateDir: string, workspace: string) {
  const cache = readCache(stateDir);
  delete cache[path.resolve(workspace)];
  mkdirSync(stateDir, { recursive: true });
  writeFileSync(cacheFile(stateDir), JSON.stringify(cache, null, 2));
}

export async function runBuild(command: string, workspace: string, env: NodeJS.ProcessEnv, log: (l: string) => void, signal?: AbortSignal) {
  const lines: string[] = [];
  const r = await exec("/bin/sh", ["-c", command], {
    cwd: workspace,
    env,
    timeoutMs: 600_000,
    signal,
    onLine: (l) => {
      lines.push(l);
      if (lines.length > 400) lines.shift();
      log(`[build] ${l}`);
    },
  });
  // Flush any partial last line not terminated by a newline.
  const tailText = (r.stdout + "\n" + r.stderr).trim();
  return { code: r.code, timedOut: r.timedOut, outputTail: lines.length ? lines.slice(-150).join("\n") : tailText.split("\n").slice(-150).join("\n") };
}
