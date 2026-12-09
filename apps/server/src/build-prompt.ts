import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import type { TrackDef } from "@forge/shared";
import { h2Headings } from "./content/mdx.ts";
import type { LoadedCourse, LoadedStage } from "./content/loader.ts";

/**
 * Turns brief MDX into plain markdown for an AI chat: keeps the learner's
 * track blocks (<Java>, <Python>, <TypeScript>), drops the other tracks',
 * and unwraps every other component (Callout, Interview, Details).
 */
export function toPromptMarkdown(src: string, language: TrackDef["language"]): string {
  const tags = { java: "Java", python: "Python", typescript: "TypeScript" } as const;
  let out = src;
  for (const [lang, tag] of Object.entries(tags)) {
    const block = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "g");
    out = out.replace(block, (_m, inner: string) => (lang === language ? inner : ""));
  }
  out = out
    .replace(/<Callout[^>]*title="([^"]*)"[^>]*>/g, "**$1**")
    .replace(/<\/?(Callout|Interview|Details)[^>]*>/g, "")
    .replace(/\n{3,}/g, "\n\n");
  return out.trim();
}

/** The `## name` sections of a markdown body, in order, keyed by heading. */
export function sections(md: string): Record<string, string> {
  const out: Record<string, string> = {};
  const names = h2Headings(md);
  let rest = md;
  for (let i = 0; i < names.length; i++) {
    const start = rest.indexOf(`## ${names[i]}`);
    if (start < 0) continue;
    const after = rest.slice(start + names[i]!.length + 3);
    const next = names[i + 1] ? after.indexOf(`\n## ${names[i + 1]}`) : -1;
    out[names[i]!] = (next >= 0 ? after.slice(0, next) : after).trim();
    rest = next >= 0 ? after.slice(next) : "";
  }
  return out;
}

const SKIP = new Set([".venv", "venv", "__pycache__", ".git", "target", "node_modules", ".mvn", ".idea", ".vscode", ".pytest_cache", "docs"]);

/** Up to 150 file paths in the learner's workspace (names only, never contents). */
export function workspaceFiles(root: string): string[] {
  if (!existsSync(root)) return [];
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir).sort()) {
      if (files.length >= 150) return;
      if (SKIP.has(name) || name === ".DS_Store") continue;
      const p = path.join(dir, name);
      const st = statSync(p);
      if (st.isDirectory()) walk(p);
      else files.push(path.relative(root, p));
    }
  };
  walk(root);
  return files;
}

const LANGUAGE_RULES: Record<TrackDef["language"], string> = {
  java: "Idiomatic modern Java and Spring Boot: constructor injection, records for request and response shapes where they fit, and the libraries already in pom.xml.",
  python: "Idiomatic modern Python and Django: type hints on function signatures, small modules, the ORM unless raw SQL is genuinely clearer, and the libraries already in pyproject.toml.",
  typescript: "Idiomatic modern TypeScript: strict types, no `any`, small modules.",
};

export interface BuildPromptInput {
  course: LoadedCourse;
  stage: LoadedStage;
  track: TrackDef;
  workspacePath: string;
}

/**
 * The prompt a learner pastes into ChatGPT or Claude to build one stage with
 * an AI as a tutor (D-028): step by step, typed by hand, with the context of
 * every earlier stage, so the learner never has to explain the project.
 */
export function buildStagePrompt({ course, stage, track, workspacePath }: BuildPromptInput): string {
  const n = stage.index + 1;
  const total = course.stages.length;
  const lesson = course.lessons[stage.def.lesson];
  const earlier = course.stages.slice(0, stage.index);
  const files = workspaceFiles(workspacePath);
  const starterReadme = path.join(course.dir, "starter", track.id, "README.md");
  // Nest the brief's own "## Scenario", "## Contract"… under "## This stage".
  const current = toPromptMarkdown(stage.briefSource, track.language).replace(/^## /gm, "### ");

  const lines: string[] = [];
  lines.push(
    `You are my pair-programming tutor. I am building "Slot", a backend booking service, one stage at a time in a learning app called Forge. Forge grades my service with automated black-box tests (HTTP requests and checks on the database), so the contract below is exact. I am on stage ${n} of ${total}: "${stage.def.name}". I build in ${track.name}.`,
    "",
    "I want to understand every line, so I write the code by hand. Follow these rules for this whole conversation:",
    "",
    "How to help me",
    "1. Start by restating this stage's goal in two or three plain sentences, then give a short plan of 3–7 steps. No code yet.",
    "2. Then go one step at a time. For each step: say what we are doing and why in a few sentences, show only that step's code (usually under 30 lines), then stop and wait until I say I have typed it.",
    "3. I type the code myself instead of copying it. Never give me a whole file or the whole solution in one message, even if I ask. If I do ask, remind me of this rule and carry on step by step.",
    "4. After each code block, explain in short bullets the lines that are not obvious: what they do and why they are needed.",
    "5. For the hard part of the stage (concurrency, retries, failures), first ask me how I would approach it, then guide me towards a correct design.",
    "6. When I paste my code or a test failure, review it: name the bug or the improvement and let me fix it myself before you show a corrected version.",
    "7. Keep explanations short and plain. If I ask what a term means, answer in a few sentences with a small example.",
    "",
    "Code quality (a habit I am building)",
    "- Names say what things are for: `remainingSeats`, `findSlotOrNotFound`, `holdExpiresAt`, not `x`, `tmp`, `data2` or `doIt`.",
    "- Small functions that each do one thing; keep HTTP handling, business rules and database access easy to tell apart.",
    "- Comments only where the reason is not obvious from the code (a business rule, why a lock or transaction is there). No comments that repeat the code.",
    "- Handle errors explicitly and map them to the exact status codes in the contract. Never let a client error become a 500.",
    `- ${LANGUAGE_RULES[track.language]} Ask me before adding a dependency.`,
    "- Only what the contract needs. No extra features, no speculative abstractions.",
    "",
    "Running and testing",
    "- In my workspace folder I run `forge test` (or press Run tests in the Forge app). Forge builds with `./build.sh`, starts the service with `./run.sh` against a fresh, empty database, then runs this stage's tests and every earlier stage's.",
    "- Tell me when to run the tests: early, with the first endpoint, not only at the end. When I paste a failure, help me read it: which request, what was expected, what came back.",
    "",
    "## My project",
    `- Language and framework: ${track.name}.`,
    "- Forge gives my service these environment variables: `PORT` (listen here), `DATABASE_URL` (postgres://…), " +
      (track.language === "java" ? "`JDBC_DATABASE_URL`, `DATABASE_USERNAME`, `DATABASE_PASSWORD`" : "`PGHOST`, `PGPORT`, `PGUSER`, `PGPASSWORD`, `PGDATABASE`") +
      ", `REDIS_URL`, `PAYMENT_PROVIDER_URL`" +
      (Object.keys(course.course.service_env).length ? `, and ${Object.keys(course.course.service_env).map((k) => `\`${k}\``).join(", ")}` : "") +
      ".",
    "- Every test run starts with an empty database, so the service creates its own tables when it starts.",
    "- The service must answer `GET /healthz` with 200 when it is ready.",
  );
  if (files.length) {
    lines.push("- Files in my workspace right now (names only; ask me to paste any file you need to see):", "```text", ...files, "```");
  }
  if (n === 1 && existsSync(starterReadme)) {
    lines.push(
      "",
      "This is my first stage, so help me get set up first: check that the starter builds and passes its health check, and explain how the starter is laid out before we write any endpoint. The starter's README:",
      "",
      "<starter-readme>",
      readFileSync(starterReadme, "utf8").trim(),
      "</starter-readme>",
    );
  }

  if (earlier.length) {
    lines.push(
      "",
      `## What I have already built (stages 1–${n - 1})`,
      "My service already does all of this, and it must keep working: the tests for every earlier stage run again with this one. This stage builds on that code; we extend it, we do not start again.",
    );
    for (const s of earlier) {
      const sec = sections(toPromptMarkdown(s.briefSource, track.language));
      lines.push("", `### Stage ${s.index + 1}: ${s.def.name}`, sec["Contract"] ?? "");
      if (sec["Not specified"]) lines.push("", "Left to my choice:", sec["Not specified"]);
    }
  }

  lines.push("", `## This stage: ${n}. ${stage.def.name}`, "", current);
  if (lesson) {
    lines.push(
      "",
      `The lesson for this stage in Forge is "${lesson.title}". I may have read it; when a step depends on an idea from it, explain the idea briefly instead of assuming I remember it.`,
    );
  }
  lines.push("", "Begin with rule 1: restate the goal and give the plan.");
  return lines.join("\n");
}
