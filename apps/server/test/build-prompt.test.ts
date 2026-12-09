import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { loadContent } from "../src/content/loader.ts";
import { buildStagePrompt, toPromptMarkdown } from "../src/build-prompt.ts";

const contentRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../content");

describe("toPromptMarkdown", () => {
  const src = "Shared.\n\n<Java>\n\nUse JDBC.\n\n</Java>\n\n<Python>\n\nUse psycopg.\n\n</Python>\n\n<Callout type=\"warn\" title=\"Careful\">\nBody\n</Callout>";
  it("keeps only the learner's track and unwraps other components", () => {
    const py = toPromptMarkdown(src, "python");
    expect(py).toContain("Use psycopg.");
    expect(py).not.toContain("JDBC");
    expect(py).not.toMatch(/<\/?(Python|Java|Callout)/);
    expect(py).toContain("**Careful**");
    expect(toPromptMarkdown(src, "java")).not.toContain("psycopg");
  });
});

describe("buildStagePrompt", async () => {
  const content = await loadContent(contentRoot);
  const course = content.courses["slot-booking-core"]!;
  const python = course.tracks.find((t) => t.id === "python-django")!;
  const java = course.tracks.find((t) => t.id === "java-spring")!;
  const ws = mkdtempSync(path.join(os.tmpdir(), "forge-ws-"));
  mkdirSync(path.join(ws, "slot"));
  writeFileSync(path.join(ws, "slot/views.py"), "secret = 'do not leak'\n");
  mkdirSync(path.join(ws, ".venv"));
  writeFileSync(path.join(ws, ".venv/x.py"), "");

  it("stage 1 includes setup help and the starter README, and no earlier stages", () => {
    const p = buildStagePrompt({ course, stage: course.stages[0]!, track: python, workspacePath: ws });
    expect(p).toContain("stage 1 of 10");
    expect(p).toContain("<starter-readme>");
    expect(p).not.toContain("What I have already built");
  });

  it("a later stage carries every earlier stage's contract, in the learner's language only", () => {
    const p = buildStagePrompt({ course, stage: course.stages[3]!, track: python, workspacePath: ws });
    for (const s of course.stages.slice(0, 3)) expect(p).toContain(`### Stage ${s.index + 1}: ${s.def.name}`);
    expect(p).toContain("POST /slots/{id}/bookings");
    expect(p).not.toContain("JDBC_DATABASE_URL");
    expect(p).not.toMatch(/<\/?(Python|Java|Callout|Interview)\b/);
    expect(buildStagePrompt({ course, stage: course.stages[3]!, track: java, workspacePath: ws })).toContain("JDBC_DATABASE_URL");
  });

  it("asks for step-by-step, hand-typed code with quality rules", () => {
    const p = buildStagePrompt({ course, stage: course.stages[2]!, track: java, workspacePath: ws });
    expect(p).toContain("Never give me a whole file or the whole solution");
    expect(p).toContain("Names say what things are for");
  });

  it("lists workspace file names but never their contents, and skips virtualenvs", () => {
    const p = buildStagePrompt({ course, stage: course.stages[1]!, track: python, workspacePath: ws });
    expect(p).toContain("slot/views.py");
    expect(p).not.toContain("do not leak");
    expect(p).not.toContain(".venv");
  });

  it("stays a reasonable size at the last stage", () => {
    const p = buildStagePrompt({ course, stage: course.stages.at(-1)!, track: python, workspacePath: ws });
    expect(p.length).toBeLessThan(60_000);
  });
});
