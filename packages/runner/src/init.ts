import { cpSync, existsSync, mkdirSync, readdirSync } from "node:fs";
import path from "node:path";
import { courseDir, loadCourseDefinition } from "./course.ts";
import { exec } from "./exec.ts";

export class InitError extends Error {}

/**
 * Creates the learner's workspace from the course starter plus the docs/
 * templates (spec 6). Refuses to touch a non-empty directory. This and
 * artefact templates are the only ways Forge writes into the workspace.
 */
export async function initWorkspace(contentRoot: string, course: string, dest: string, log: (l: string) => void, track?: string) {
  const dir = courseDir(contentRoot, course);
  const def = loadCourseDefinition(contentRoot, course);
  const t = track ?? def.course.tracks[0]!.id;
  if (!def.course.tracks.some((x) => x.id === t)) {
    throw new InitError(`Course "${course}" has no track "${t}". Choose one of: ${def.course.tracks.map((x) => x.id).join(", ")}.`);
  }
  const starter = path.join(dir, "starter", t);
  if (!existsSync(path.join(starter, "forge.yml"))) throw new InitError(`Course "${course}" has no starter for the ${t} track yet.`);
  if (existsSync(dest) && readdirSync(dest).length > 0) {
    throw new InitError(`${dest} already exists and is not empty. Forge will not overwrite it. Move it aside or choose another workspace path in Settings.`);
  }
  mkdirSync(dest, { recursive: true });
  cpSync(starter, dest, {
    recursive: true,
    filter: (src) => !/(^|[/\\])(target|node_modules|\.venv|__pycache__)([/\\]|$)/.test(path.relative(starter, src)),
  });
  const templates = path.join(dir, "templates");
  if (existsSync(templates)) cpSync(templates, path.join(dest, "docs"), { recursive: true });
  log(`created ${dest} from the ${course} starter (${t})`);
  const git = await exec("git", ["init", "-q", "-b", "main"], { cwd: dest, timeoutMs: 10_000 });
  if (git.code === 0) log("initialised an empty git repository (nothing committed)");
  else log(`git init failed (${git.stderr.trim()}); the workspace works without it`);
  return { path: dest, track: t };
}
