// Checks one lesson and (optionally) a stage's cards.yml / explain-back.yml
// against the authoring guide, without needing the whole course to load.
// Usage: npx tsx scripts/lesson-check.ts <lesson.mdx> [<stage-dir>]
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { parse as parseYaml } from "yaml";
import { CardsYml, ExplainBackYml, LESSON_SECTIONS, LessonFrontmatter } from "@forge/shared";
import { compileMdx, h2Headings, splitFrontmatter, wordCount } from "../apps/server/src/content/mdx.ts";

const [lessonFile, stageDir] = process.argv.slice(2);
if (!lessonFile) {
  console.error("usage: lesson-check <lesson.mdx> [<stage-dir>]");
  process.exit(2);
}
const problems: string[] = [];
const src = readFileSync(lessonFile, "utf8");
let data: unknown, body = "";
try {
  ({ data, body } = splitFrontmatter(src));
} catch (e) {
  problems.push(`frontmatter is not valid YAML: ${(e as Error).message.split("\n")[0]}`);
}
const fm = LessonFrontmatter.safeParse(data ?? {});
if (!fm.success) fm.error.issues.forEach((i) => problems.push(`frontmatter "${i.path.join(".")}": ${i.message}`));
const found = h2Headings(body).filter((h) => (LESSON_SECTIONS as readonly string[]).includes(h));
if (found.join("|") !== LESSON_SECTIONS.join("|")) problems.push(`sections must be exactly, in order: ${LESSON_SECTIONS.join(" · ")} (found: ${found.join(" · ")})`);
const words = wordCount(body);
if (words < 900 || words > 1500) problems.push(`${words} words of prose; the guide asks for 900–1,500`);
const longBlocks = [...body.matchAll(/```[a-z]*\n([\s\S]*?)```/g)].filter((m) => m[1]!.split("\n").length > 31);
if (longBlocks.length) problems.push(`${longBlocks.length} code block(s) over 30 lines`);
const { problems: mdx } = await compileMdx(lessonFile, body);
problems.push(...mdx);
if (stageDir) {
  for (const [file, schema] of [["cards.yml", CardsYml], ["explain-back.yml", ExplainBackYml]] as const) {
    const f = path.join(stageDir, file);
    if (!existsSync(f)) {
      problems.push(`${f}: missing`);
      continue;
    }
    const r = (schema as typeof CardsYml).safeParse(parseYaml(readFileSync(f, "utf8")));
    if (!r.success) r.error.issues.forEach((i) => problems.push(`${f}: field "${i.path.join(".")}": ${i.message}`));
  }
}
console.log(`${lessonFile}: ${words} words`);
if (problems.length) {
  console.log(problems.map((p) => `  ✗ ${p}`).join("\n"));
  process.exit(1);
}
console.log("  ✓ OK");
