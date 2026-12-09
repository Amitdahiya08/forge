// Validates every course the way the server does at start-up, and reports
// word counts and other authoring-guide warnings.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadContent, ContentValidationError } from "../apps/server/src/content/loader.ts";

const contentRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../content");
try {
  const c = await loadContent(contentRoot);
  for (const [slug, course] of Object.entries(c.courses)) {
    console.log(`${slug}: ${course.stages.length} stages, ${Object.keys(course.lessons).length} lessons, starter: ${course.hasStarter ? "yes" : "no"}`);
    for (const l of Object.values(course.lessons)) console.log(`  lesson ${l.slug}: ${l.words} words of prose, ${l.minutes} min`);
    for (const s of course.stages) console.log(`  stage ${s.index + 1} ${s.def.slug}: ${s.cards.length} cards, ${s.explainBack.questions.length} explain-back`);
  }
  for (const w of c.warnings) console.log(`warning: ${w}`);
  console.log("content OK");
} catch (e) {
  if (e instanceof ContentValidationError) {
    console.error(e.message);
    process.exit(1);
  }
  throw e;
}
