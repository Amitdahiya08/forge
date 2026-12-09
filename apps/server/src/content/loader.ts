import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { parse as parseYaml } from "yaml";
import {
  BEGINNER_PRIMER_SECTIONS,
  BEGINNER_START_SECTIONS,
  BeginnerStartFrontmatter,
  BRIEF_SECTIONS,
  CardsYml,
  CatalogYml,
  ScenarioYml,
  type ScenarioYml as Scenario,
  type CatalogProject,
  ExplainBackYml,
  HintsYml,
  InterviewSignalsYml,
  type InterviewSignalsYml as Signals,
  LESSON_SECTIONS,
  RECALL_SECTIONS,
  RecallFrontmatter,
  type TrackDef,
  LessonFrontmatter,
  type CardDef,
  type CourseYml,
  type ExplainBackYml as ExplainBack,
  type HintsYml as Hints,
  type StageDef,
} from "@forge/shared";
import { listCourseSlugs, loadCourseDefinition } from "@forge/runner";
import { compileMdx, h2Headings, splitFrontmatter, wordCount } from "./mdx.ts";
import type { z } from "zod";

export interface LoadedLesson {
  slug: string;
  file: string;
  title: string;
  summary: string;
  minutes: number;
  words: number;
  code: string;
  interviewSignal?: string;
  /** Short recall notes for the chapter (recall/<slug>.mdx), compiled; null if not written yet. */
  recall: { gist: string; code: string } | null;
  /** Beginner primer for the chapter (beginner/<slug>.mdx, D-026), compiled; null if not written yet. */
  beginner: { code: string; words: number } | null;
}

/** The course's start guide for beginners (beginner/_start.mdx, D-026). */
export interface LoadedStartGuide {
  file: string;
  title: string;
  summary: string;
  code: string;
  words: number;
}

export interface LoadedStage {
  def: StageDef;
  index: number;
  dir: string;
  briefCode: string;
  /** The brief's MDX body, for building the copy-to-your-AI prompt. */
  briefSource: string;
  hints: Hints;
  cards: CardDef[];
  explainBack: ExplainBack;
}

export interface LoadedGauntlet {
  slug: string;
  unlockAfter: string;
  dir: string;
  scenario: Scenario;
}

export interface LoadedCourse {
  course: CourseYml;
  gauntlets: LoadedGauntlet[];
  dir: string;
  stages: LoadedStage[];
  lessons: Record<string, LoadedLesson>;
  tracks: (TrackDef & { hasStarter: boolean })[];
  hasStarter: boolean;
  /** null until beginner/_start.mdx is written. */
  startGuide: LoadedStartGuide | null;
}

export interface Content {
  courses: Record<string, LoadedCourse>;
  catalog: CatalogProject[];
  signals: Signals["topics"];
  loadedAt: string;
  warnings: string[];
}

export class ContentValidationError extends Error {
  constructor(public problems: string[]) {
    super(`Content is invalid (${problems.length} problem${problems.length === 1 ? "" : "s"}):\n  ${problems.join("\n  ")}`);
  }
}

function readYaml<T>(file: string, schema: z.ZodType<T>, problems: string[]): T | undefined {
  if (!existsSync(file)) {
    problems.push(`${file}: file is missing`);
    return undefined;
  }
  let raw: unknown;
  try {
    raw = parseYaml(readFileSync(file, "utf8"));
  } catch (e) {
    problems.push(`${file}: not valid YAML: ${(e as Error).message}`);
    return undefined;
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    for (const i of parsed.error.issues) problems.push(`${file}: field "${i.path.map(String).join(".") || "(root)"}": ${i.message}`);
    return undefined;
  }
  return parsed.data;
}

function checkSections(file: string, body: string, required: readonly string[], problems: string[]) {
  const found = h2Headings(body);
  const missing = required.filter((s) => !found.includes(s));
  if (missing.length) problems.push(`${file}: missing section heading(s): ${missing.map((m) => `"## ${m}"`).join(", ")}`);
  const order = found.filter((h) => required.includes(h));
  if (!missing.length && order.join("|") !== required.join("|")) {
    problems.push(`${file}: sections must appear in this order: ${required.join(" · ")} (found: ${order.join(" · ")})`);
  }
}

async function loadLesson(file: string, slug: string, problems: string[], warnings: string[]): Promise<LoadedLesson | undefined> {
  const src = readFileSync(file, "utf8");
  let data: unknown;
  let body: string;
  try {
    ({ data, body } = splitFrontmatter(src));
  } catch (e) {
    problems.push(`${file}: frontmatter is not valid YAML: ${(e as Error).message.split("\n")[0]}`);
    return undefined;
  }
  const fm = LessonFrontmatter.safeParse(data ?? {});
  if (!fm.success) {
    for (const i of fm.error.issues) problems.push(`${file}: frontmatter field "${i.path.map(String).join(".") || "(root)"}": ${i.message}`);
  }
  checkSections(file, body, LESSON_SECTIONS, problems);
  const words = wordCount(body);
  if (words < 900 || words > 1500) warnings.push(`${file}: ${words} words of prose (the guide asks for 900–1,500)`);
  const { code, problems: mdxProblems } = await compileMdx(file, body);
  problems.push(...mdxProblems);
  const courseDir = path.dirname(path.dirname(file));
  const recall = await loadRecall(path.join(courseDir, "recall", `${slug}.mdx`), problems, warnings);
  const beginner = await loadBeginnerPrimer(path.join(courseDir, "beginner", `${slug}.mdx`), problems, warnings);
  if (!fm.success) return undefined;
  return { slug, file, title: fm.data.title, summary: fm.data.summary, minutes: fm.data.minutes, words, code, interviewSignal: fm.data.interview_signal, recall, beginner };
}

/** beginner/<lesson-slug>.mdx: no frontmatter; Why this chapter · What you will build · Steps (D-026). */
async function loadBeginnerPrimer(file: string, problems: string[], warnings: string[]): Promise<LoadedLesson["beginner"]> {
  if (!existsSync(file)) {
    warnings.push(`${file}: no beginner primer for this chapter yet`);
    return null;
  }
  const body = readFileSync(file, "utf8");
  if (/^---\r?\n/.test(body)) {
    problems.push(`${file}: beginner primers have no frontmatter; remove the --- block at the top`);
    return null;
  }
  checkSections(file, body, BEGINNER_PRIMER_SECTIONS, problems);
  const words = wordCount(body);
  if (words > 350) warnings.push(`${file}: ${words} words (beginner primers should stay under 350)`);
  const { code, problems: mdxProblems } = await compileMdx(file, body);
  problems.push(...mdxProblems);
  return { code, words };
}

/** beginner/_start.mdx: frontmatter title and summary; five sections in order (D-026). */
async function loadStartGuide(courseDir: string, problems: string[], warnings: string[]): Promise<LoadedStartGuide | null> {
  const file = path.join(courseDir, "beginner", "_start.mdx");
  if (!existsSync(file)) {
    warnings.push(`${file}: no beginner start guide for this course yet`);
    return null;
  }
  let data: unknown;
  let body: string;
  try {
    ({ data, body } = splitFrontmatter(readFileSync(file, "utf8")));
  } catch (e) {
    problems.push(`${file}: frontmatter is not valid YAML: ${(e as Error).message.split("\n")[0]}`);
    return null;
  }
  const fm = BeginnerStartFrontmatter.safeParse(data ?? {});
  if (!fm.success) for (const i of fm.error.issues) problems.push(`${file}: frontmatter field "${i.path.map(String).join(".") || "(root)"}": ${i.message}`);
  checkSections(file, body, BEGINNER_START_SECTIONS, problems);
  const words = wordCount(body);
  if (words > 700) warnings.push(`${file}: ${words} words (the start guide should stay under 700)`);
  const { code, problems: mdxProblems } = await compileMdx(file, body);
  problems.push(...mdxProblems);
  return fm.success ? { file, title: fm.data.title, summary: fm.data.summary, code, words } : null;
}

async function loadRecall(file: string, problems: string[], warnings: string[]): Promise<LoadedLesson["recall"]> {
  if (!existsSync(file)) {
    warnings.push(`${file}: no recall notes for this chapter yet`);
    return null;
  }
  let data: unknown;
  let body: string;
  try {
    ({ data, body } = splitFrontmatter(readFileSync(file, "utf8")));
  } catch (e) {
    problems.push(`${file}: frontmatter is not valid YAML: ${(e as Error).message.split("\n")[0]}`);
    return null;
  }
  const fm = RecallFrontmatter.safeParse(data ?? {});
  if (!fm.success) for (const i of fm.error.issues) problems.push(`${file}: frontmatter field "${i.path.map(String).join(".") || "(root)"}": ${i.message}`);
  checkSections(file, body, RECALL_SECTIONS, problems);
  const words = wordCount(body);
  if (words > 450) warnings.push(`${file}: ${words} words (recall notes should stay under 450)`);
  const { code, problems: mdxProblems } = await compileMdx(file, body);
  problems.push(...mdxProblems);
  return fm.success ? { gist: fm.data.gist, code } : null;
}

async function loadCourse(contentRoot: string, slug: string, problems: string[], warnings: string[]): Promise<LoadedCourse | undefined> {
  let def;
  try {
    def = loadCourseDefinition(contentRoot, slug);
  } catch (e) {
    problems.push((e as Error).message);
    return undefined;
  }
  const lessonsDir = path.join(def.dir, "lessons");
  const lessonFiles = existsSync(lessonsDir) ? readdirSync(lessonsDir).filter((f) => f.endsWith(".mdx")) : [];
  const lessonFileBySlug: Record<string, string> = {};
  for (const f of lessonFiles) {
    const m = /^(\d{2})-([a-z0-9-]+)\.mdx$/.exec(f);
    if (!m) problems.push(`${path.join(lessonsDir, f)}: lesson files must be named <nn>-<lesson-slug>.mdx`);
    else lessonFileBySlug[m[2]!] = path.join(lessonsDir, f);
  }

  const lessons: Record<string, LoadedLesson> = {};
  const stages: LoadedStage[] = [];
  const courseFile = path.join(def.dir, "course.yml");
  for (const [index, s] of def.course.stages.entries()) {
    const dir = def.stageDirs[s.slug]!;
    const lessonFile = lessonFileBySlug[s.lesson];
    if (!lessonFile) {
      problems.push(`${courseFile}: field "stages.${index}.lesson": no lesson file lessons/<nn>-${s.lesson}.mdx`);
    } else if (!lessons[s.lesson]) {
      const l = await loadLesson(lessonFile, s.lesson, problems, warnings);
      if (l) lessons[s.lesson] = l;
    }
    const briefFile = path.join(dir, "brief.mdx");
    let briefCode = "";
    let briefSource = "";
    if (!existsSync(briefFile)) problems.push(`${briefFile}: file is missing`);
    else {
      let body = "";
      try {
        ({ body } = splitFrontmatter(readFileSync(briefFile, "utf8")));
      } catch (e) {
        problems.push(`${briefFile}: frontmatter is not valid YAML: ${(e as Error).message.split("\n")[0]}`);
      }
      checkSections(briefFile, body, BRIEF_SECTIONS, problems);
      briefSource = body;
      const c = await compileMdx(briefFile, body);
      problems.push(...c.problems);
      briefCode = c.code;
    }
    if (!existsSync(path.join(dir, "test.ts"))) problems.push(`${path.join(dir, "test.ts")}: file is missing`);
    const hints = readYaml(path.join(dir, "hints.yml"), HintsYml, problems);
    const cards = readYaml(path.join(dir, "cards.yml"), CardsYml, problems);
    const explainBack = readYaml(path.join(dir, "explain-back.yml"), ExplainBackYml, problems);
    if (cards) {
      const seen = new Set<string>();
      for (const c of cards.cards) {
        if (seen.has(c.slug)) problems.push(`${path.join(dir, "cards.yml")}: field "cards": duplicate card slug "${c.slug}"`);
        seen.add(c.slug);
      }
    }
    if (hints && cards && explainBack) stages.push({ def: s, index, dir, briefCode, briefSource, hints, cards: cards.cards, explainBack });
  }
  const gauntlets: LoadedGauntlet[] = [];
  const stageSlugs = def.course.stages.map((s) => s.slug);
  for (const [i, g] of def.course.gauntlets.entries()) {
    if (!stageSlugs.includes(g.unlock_after)) problems.push(`${courseFile}: field "gauntlets.${i}.unlock_after": no stage "${g.unlock_after}"`);
    const gdir = path.join(def.dir, "gauntlet", g.slug);
    const scenario = readYaml(path.join(gdir, "scenario.yml"), ScenarioYml, problems);
    if (!scenario) continue;
    if (scenario.slug !== g.slug) problems.push(`${path.join(gdir, "scenario.yml")}: field "slug": "${scenario.slug}" does not match its directory "${g.slug}"`);
    for (const f of [scenario.load.script, scenario.invariants.file]) {
      if (!existsSync(path.join(gdir, f))) problems.push(`${path.join(gdir, "scenario.yml")}: references ${f}, which does not exist`);
    }
    const names = scenario.invariants.list.map((x) => x.name);
    if (new Set(names).size !== names.length) problems.push(`${path.join(gdir, "scenario.yml")}: field "invariants.list": duplicate invariant names`);
    gauntlets.push({ slug: g.slug, unlockAfter: g.unlock_after, dir: gdir, scenario });
  }
  const tracks = def.course.tracks.map((t) => ({ ...t, hasStarter: existsSync(path.join(def.dir, "starter", t.id, "forge.yml")) }));
  for (const t of tracks) if (!t.hasStarter) warnings.push(`${path.join(def.dir, "starter", t.id)}: track "${t.id}" has no starter yet`);
  const trackIds = new Set(tracks.map((t) => t.id));
  for (const st of stages) {
    for (const k of Object.keys(st.hints.tracks ?? {}))
      if (!trackIds.has(k)) problems.push(`${path.join(st.dir, "hints.yml")}: field "tracks.${k}": no track "${k}" in course.yml`);
    for (const c of st.cards)
      if (c.track && !trackIds.has(c.track)) problems.push(`${path.join(st.dir, "cards.yml")}: card "${c.slug}": no track "${c.track}" in course.yml`);
  }
  const startGuide = await loadStartGuide(def.dir, problems, warnings);
  const beginnerDir = path.join(def.dir, "beginner");
  if (existsSync(beginnerDir)) {
    const lessonSlugs = new Set(def.course.stages.map((s) => s.lesson));
    for (const f of readdirSync(beginnerDir).filter((x) => x.endsWith(".mdx") && x !== "_start.mdx"))
      if (!lessonSlugs.has(f.slice(0, -4))) warnings.push(`${path.join(beginnerDir, f)}: no lesson "${f.slice(0, -4)}" in course.yml, so this primer is never shown`);
  }
  return { course: def.course, gauntlets, dir: def.dir, stages, lessons, tracks, hasStarter: tracks.some((t) => t.hasStarter), startGuide };
}

/** Loads and validates every course. Throws ContentValidationError naming each file and field. */
export async function loadContent(contentRoot: string): Promise<Content> {
  const problems: string[] = [];
  const warnings: string[] = [];
  const courses: Record<string, LoadedCourse> = {};
  const slugs = listCourseSlugs(contentRoot);
  if (slugs.length === 0) problems.push(`${path.join(contentRoot, "courses")}: no courses found`);
  for (const slug of slugs) {
    const c = await loadCourse(contentRoot, slug, problems, warnings);
    if (c) courses[slug] = c;
  }
  const catalogFile = path.join(contentRoot, "catalog.yml");
  const catalog = readYaml(catalogFile, CatalogYml, problems)?.projects ?? [];
  const seen = new Set<string>();
  catalog.forEach((p, i) => {
    if (seen.has(p.slug)) problems.push(`${catalogFile}: field "projects.${i}.slug": duplicate project slug "${p.slug}"`);
    seen.add(p.slug);
    if (p.course && !courses[p.course] && !problems.some((x) => x.includes(`courses/${p.course}/`)))
      problems.push(`${catalogFile}: field "projects.${i}.course": no course "${p.course}" in content/courses`);
  });
  const signalsFile = path.join(contentRoot, "interview-signals.yml");
  const signals = existsSync(signalsFile) ? (readYaml(signalsFile, InterviewSignalsYml, problems)?.topics ?? []) : [];
  const topics = new Set(signals.map((t) => t.topic));
  for (const c of Object.values(courses))
    for (const l of Object.values(c.lessons))
      if (l.interviewSignal && !topics.has(l.interviewSignal)) problems.push(`${l.file}: frontmatter field "interview_signal": no topic "${l.interviewSignal}" in content/interview-signals.yml`);
  if (problems.length) throw new ContentValidationError(problems);
  return { courses, catalog: [...catalog].sort((a, b) => a.order - b.order), signals, loadedAt: new Date().toISOString(), warnings };
}
