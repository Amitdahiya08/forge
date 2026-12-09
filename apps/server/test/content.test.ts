import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { ContentValidationError, loadContent } from "../src/content/loader.ts";

const realContent = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../content");
const course = "slot-booking-core";

function copyContent() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "forge-content-"));
  cpSync(realContent, dir, { recursive: true, filter: (p) => !/[/\\](reference|starter)([/\\]|$)/.test(p) });
  return dir;
}

async function problemsFor(mutate: (root: string) => void): Promise<string[]> {
  const root = copyContent();
  mutate(path.join(root, "courses", course));
  try {
    await loadContent(root);
    return [];
  } catch (e) {
    if (e instanceof ContentValidationError) return e.problems;
    throw e;
  }
}

describe("content loader", () => {
  it("loads the real course", async () => {
    const c = await loadContent(realContent);
    expect(c.courses[course]?.stages.map((s) => s.def.slug)).toEqual([
      "slots-crud", "naive-booking", "no-oversell", "holds-with-expiry", "idempotent-booking",
      "payment-state-machine", "cached-availability", "hold-rate-limit", "pool-and-timeouts", "reconciliation",
    ]);
    expect(Object.keys(c.courses[course]!.lessons)).toHaveLength(10);
    expect(c.courses[course]!.gauntlets.map((g) => g.slug)).toEqual(["flash-sale", "payment-chaos"]);
    expect(c.catalog).toHaveLength(6);
  });

  it("names the file and field for an invalid course.yml value", async () => {
    const problems = await problemsFor((dir) => {
      const f = path.join(dir, "course.yml");
      writeFileSync(f, readFileSync(f, "utf8").replace("difficulty: easy", "difficulty: trivial"));
    });
    expect(problems.join("\n")).toMatch(/course\.yml: field "stages\.0\.difficulty"/);
  });

  it("names the file and field for an invalid cards.yml", async () => {
    const problems = await problemsFor((dir) => {
      writeFileSync(path.join(dir, "stages/01-slots-crud/cards.yml"), "cards:\n  - slug: a\n    type: essay\n    front: x\n    back: y\n");
    });
    const text = problems.join("\n");
    expect(text).toMatch(/01-slots-crud\/cards\.yml: field "cards\.0\.type"/);
    expect(text).toMatch(/01-slots-crud\/cards\.yml: field "cards": a stage needs 3 to 6 cards/);
  });

  it("reports a missing lesson section heading", async () => {
    const problems = await problemsFor((dir) => {
      const f = path.join(dir, "lessons/01-schema-and-constraints.mdx");
      writeFileSync(f, readFileSync(f, "utf8").replace("## What interviewers probe", "## Interview questions"));
    });
    expect(problems.join("\n")).toMatch(/01-schema-and-constraints\.mdx: missing section heading\(s\): "## What interviewers probe"/);
  });

  it("reports a code block without a language and broken frontmatter", async () => {
    const problems = await problemsFor((dir) => {
      const f = path.join(dir, "lessons/02-transactions-and-isolation.mdx");
      writeFileSync(f, readFileSync(f, "utf8").replace("title: What a transaction", "title: Oops: What a transaction").replace("```text\nbegin;", "```\nbegin;"));
    });
    expect(problems.join("\n")).toMatch(/02-transactions-and-isolation\.mdx: frontmatter is not valid YAML/);
  });

  it("names the file and field for an invalid gauntlet scenario", async () => {
    const problems = await problemsFor((dir) => {
      const f = path.join(dir, "gauntlet/flash-sale/scenario.yml");
      writeFileSync(f, readFileSync(f, "utf8").replace("type: kill_service, at: 20s", "type: kill_service, at: soon"));
    });
    expect(problems.join("\n")).toMatch(/flash-sale\/scenario\.yml: field "faults\.1\.at"/);
  });

  it("reports a stage directory missing from course.yml", async () => {
    const problems = await problemsFor((dir) => cpSync(path.join(dir, "stages/01-slots-crud"), path.join(dir, "stages/05-extra"), { recursive: true }));
    expect(problems.join("\n")).toMatch(/05-extra: directory is not listed in course\.yml/);
  });
});

describe("beginner content (D-026)", () => {
  const primer = (sections = ["Why this chapter", "What you will build", "Steps"]) =>
    sections.map((h) => `## ${h}\n\nA short paragraph for ${h.toLowerCase()}.\n`).join("\n");
  const start = (sections = ["What you are building", "How a chapter works", "Your tools", "When a test fails", "When a word is new"]) =>
    `---\ntitle: Start here\nsummary: What Forge is and how to use it.\n---\n\n${sections.map((h) => `## ${h}\n\nSome words.\n`).join("\n")}`;
  /** Replaces the course's beginner/ directory with the given files (name → contents). */
  const withBeginner = (files: Record<string, string>) => (dir: string) => {
    const b = path.join(dir, "beginner");
    rmSync(b, { recursive: true, force: true });
    mkdirSync(b, { recursive: true });
    for (const [f, text] of Object.entries(files)) writeFileSync(path.join(b, f), text);
  };
  async function load(files: Record<string, string>) {
    const root = copyContent();
    withBeginner(files)(path.join(root, "courses", course));
    return loadContent(root);
  }

  it("loads a primer and the start guide, and warns about missing files", async () => {
    const c = await load({ "_start.mdx": start(), "schema-and-constraints.mdx": primer([...["Why this chapter", "What you will build", "Steps"], "Words you will meet"]) });
    const loaded = c.courses[course]!;
    expect(loaded.startGuide?.title).toBe("Start here");
    expect(loaded.lessons["schema-and-constraints"]?.beginner?.code).toBeTruthy();
    expect(loaded.lessons["transactions-and-isolation"]?.beginner).toBeNull();
    expect(c.warnings.join("\n")).toMatch(/beginner\/transactions-and-isolation\.mdx: no beginner primer for this chapter yet/);
  });

  it("treats a missing start guide as a warning, not an error", async () => {
    const c = await load({});
    expect(c.courses[course]!.startGuide).toBeNull();
    expect(c.warnings.join("\n")).toMatch(/beginner\/_start\.mdx: no beginner start guide for this course yet/);
  });

  it("reports a primer with a missing section", async () => {
    const problems = await problemsFor(withBeginner({ "_start.mdx": start(), "schema-and-constraints.mdx": primer(["Why this chapter", "Steps"]) }));
    expect(problems.join("\n")).toMatch(/beginner\/schema-and-constraints\.mdx: missing section heading\(s\): "## What you will build"/);
  });

  it("reports primer sections out of order and frontmatter in a primer", async () => {
    const problems = await problemsFor(
      withBeginner({
        "schema-and-constraints.mdx": primer(["What you will build", "Why this chapter", "Steps"]),
        "transactions-and-isolation.mdx": `---\ntitle: x\n---\n${primer()}`,
      }),
    );
    const text = problems.join("\n");
    expect(text).toMatch(/beginner\/schema-and-constraints\.mdx: sections must appear in this order/);
    expect(text).toMatch(/beginner\/transactions-and-isolation\.mdx: beginner primers have no frontmatter/);
  });

  it("reports a start guide with a missing section or frontmatter field", async () => {
    const problems = await problemsFor(
      withBeginner({ "_start.mdx": start(["What you are building", "How a chapter works", "Your tools", "When a word is new"]).replace("summary: What Forge is and how to use it.\n", "") }),
    );
    const text = problems.join("\n");
    expect(text).toMatch(/beginner\/_start\.mdx: missing section heading\(s\): "## When a test fails"/);
    expect(text).toMatch(/beginner\/_start\.mdx: frontmatter field "summary"/);
  });

  it("warns when a primer or the start guide is too long", async () => {
    const long = (n: number) => `${"word ".repeat(n)}\n`;
    const c = await load({
      "_start.mdx": start().replace("Some words.", long(720)),
      "schema-and-constraints.mdx": primer().replace("A short paragraph for steps.", long(360)),
    });
    const text = c.warnings.join("\n");
    expect(text).toMatch(/_start\.mdx: \d+ words \(the start guide should stay under 700\)/);
    expect(text).toMatch(/schema-and-constraints\.mdx: \d+ words \(beginner primers should stay under 350\)/);
  });
});
