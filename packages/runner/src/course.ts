import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { parse as parseYaml } from "yaml";
import { CourseYml, type StageDef } from "@forge/shared";

export interface CourseDefinition {
  dir: string;
  course: CourseYml;
  /** Absolute paths keyed by stage slug. */
  stageDirs: Record<string, string>;
}

export function courseDir(contentRoot: string, slug: string) {
  return path.join(contentRoot, "courses", slug);
}

export function listCourseSlugs(contentRoot: string): string[] {
  const root = path.join(contentRoot, "courses");
  if (!existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(path.join(root, d.name, "course.yml")))
    .map((d) => d.name);
}

/** Thrown with a message naming the file and field, as spec section 7 requires. */
export class ContentError extends Error {}

export function formatZodIssues(file: string, issues: { path: PropertyKey[]; message: string }[]): string {
  return issues.map((i) => `${file}: field "${i.path.map(String).join(".") || "(root)"}": ${i.message}`).join("\n");
}

export function readYamlFile(file: string): unknown {
  try {
    return parseYaml(readFileSync(file, "utf8"));
  } catch (e) {
    throw new ContentError(`${file}: not valid YAML: ${(e as Error).message}`);
  }
}

export function loadCourseDefinition(contentRoot: string, slug: string): CourseDefinition {
  const dir = courseDir(contentRoot, slug);
  const file = path.join(dir, "course.yml");
  if (!existsSync(file)) throw new ContentError(`${file}: course "${slug}" does not exist`);
  const parsed = CourseYml.safeParse(readYamlFile(file));
  if (!parsed.success) throw new ContentError(formatZodIssues(file, parsed.error.issues));
  const course = parsed.data;
  if (course.slug !== slug) throw new ContentError(`${file}: field "slug": "${course.slug}" does not match its directory name "${slug}"`);

  const stagesRoot = path.join(dir, "stages");
  const found = existsSync(stagesRoot) ? readdirSync(stagesRoot).filter((n) => /^\d{2}-/.test(n)) : [];
  const stageDirs: Record<string, string> = {};
  const seen = new Set<string>();
  course.stages.forEach((s: StageDef, i: number) => {
    if (seen.has(s.slug)) throw new ContentError(`${file}: field "stages.${i}.slug": duplicate stage slug "${s.slug}"`);
    seen.add(s.slug);
    const expected = `${String(i + 1).padStart(2, "0")}-${s.slug}`;
    if (!found.includes(expected)) {
      throw new ContentError(`${file}: field "stages.${i}.slug": expected a directory stages/${expected}/ for stage "${s.slug}"`);
    }
    stageDirs[s.slug] = path.join(stagesRoot, expected);
  });
  for (const name of found) {
    const s = name.slice(3);
    if (!seen.has(s)) throw new ContentError(`${path.join(stagesRoot, name)}: directory is not listed in course.yml "stages"`);
  }
  return { dir, course, stageDirs };
}
