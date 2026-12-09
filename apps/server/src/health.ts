import { existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { checkDocker, detectJavaHome, detectUv, portInUse, readForgeYml } from "@forge/runner";
import type { HealthCheck, TrackDef } from "@forge/shared";
import type Database from "better-sqlite3";
import { expandHome } from "./settings.ts";

export async function healthChecks(
  sqlite: Database.Database,
  workspacePath: string,
  course: string,
  servicePort: number | null,
  track: TrackDef | undefined,
): Promise<HealthCheck[]> {
  const checks: HealthCheck[] = [];
  try {
    sqlite.prepare("select 1").get();
    checks.push({ name: "database", ok: true, detail: `SQLite at ${sqlite.name}` });
  } catch (e) {
    checks.push({ name: "database", ok: false, detail: (e as Error).message, fix: "Restart the server; restore from data/backups if the file is corrupt." });
  }

  const docker = await checkDocker();
  checks.push(
    docker.ok
      ? { name: "docker", ok: true, detail: docker.detail }
      : { name: "docker", ok: false, detail: docker.detail, fix: 'Start Docker Desktop (`open -a Docker`) and wait for "Engine running".' },
  );

  const ws = path.resolve(expandHome(workspacePath));
  if (!existsSync(ws)) {
    checks.push({
      name: "workspace",
      ok: false,
      detail: `${ws} does not exist.`,
      fix: `Run \`forge init ${course}${track ? ` --track ${track.id}` : ""}\` in a terminal, or press "Create workspace" in Settings.`,
    });
  } else {
    try {
      const f = readForgeYml(ws);
      const wsTrack = f.track ?? "java-spring";
      checks.push(
        f.course !== course
          ? { name: "workspace", ok: false, detail: `forge.yml is for course "${f.course}"`, fix: `Set course: ${course} in forge.yml.` }
          : track && wsTrack !== track.id
            ? {
                name: "workspace",
                ok: false,
                detail: `${ws} is a ${wsTrack} workspace, but your chosen language is ${track.name}.`,
                fix: `Switch the language back in Settings, or point the workspace at a new empty folder and create a ${track.id} workspace there.`,
              }
            : { name: "workspace", ok: true, detail: `${ws} (forge.yml ok, ${wsTrack})` },
      );
      const port = servicePort ?? f.port;
      const source = servicePort ? "from Settings" : "from forge.yml";
      checks.push(
        (await portInUse(port))
          ? {
              name: "service_port",
              ok: false,
              detail: `Port ${port} (${source}) is already in use by another process, so Forge cannot start your service there.`,
              fix: "Choose a free service port in Settings, or stop whatever holds it.",
            }
          : { name: "service_port", ok: true, detail: `Your service will run on port ${port} (${source}); it is free.` },
      );
    } catch (e) {
      checks.push({ name: "workspace", ok: false, detail: (e as Error).message, fix: "Restore forge.yml from the starter." });
    }
  }

  if (track?.language === "python") {
    const uv = detectUv();
    checks.push(
      uv
        ? { name: "toolchain", ok: true, detail: `${uv} (installs Python 3.13 and your dependencies on the first build)` }
        : { name: "toolchain", ok: false, detail: "uv was not found on PATH.", fix: "Install uv: `brew install uv` (macOS) or `curl -LsSf https://astral.sh/uv/install.sh | sh`." },
    );
  } else {
    const javaHome = detectJavaHome();
    if (!javaHome) {
      checks.push({ name: "toolchain", ok: false, detail: "No JDK found.", fix: "Install JDK 25: `brew install openjdk@25` (macOS) or your distribution's openjdk-25 package." });
    } else {
      const r = spawnSync(path.join(javaHome, "bin", "java"), ["-version"], { encoding: "utf8", timeout: 10_000 });
      const version = (r.stderr || r.stdout || "").split("\n")[0] ?? "";
      checks.push({ name: "toolchain", ok: true, detail: `${version.trim()} at ${javaHome}` });
    }
  }

  checks.push(
    process.env.ANTHROPIC_API_KEY
      ? { name: "api_key", ok: true, optional: true, detail: "ANTHROPIC_API_KEY is set (used by the tutor from M2)." }
      : {
          name: "api_key",
          ok: false,
          optional: true,
          detail: "No ANTHROPIC_API_KEY. The tutor arrives in M2; everything else works without it.",
          fix: "Add ANTHROPIC_API_KEY=... to apps/server/.env when the tutor is built.",
        },
  );
  return checks;
}
