import { z } from "zod";

export const slug = z
  .string()
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "must be kebab-case: lowercase letters, digits and single hyphens");

export const StageDef = z
  .object({
    slug,
    name: z.string().min(1),
    lesson: slug,
    topics: z.array(z.string().min(1)).min(1),
    difficulty: z.enum(["easy", "medium", "hard"]),
    repeat: z.number().int().min(1).max(50).default(1),
    timeout_s: z.number().int().min(5).max(900).default(60),
  })
  .strict();
export type StageDef = z.infer<typeof StageDef>;

export const GauntletDef = z.object({ slug, unlock_after: slug }).strict();

/** Programming languages a track can be written in; lessons show <Java> or <Python> blocks by this. */
export const TrackLanguage = z.enum(["java", "python", "typescript"]);
export type TrackLanguage = z.infer<typeof TrackLanguage>;

/**
 * One language/framework a course can be done in (D-021). Its starter is
 * starter/<id>/ and its reference material reference/<id>/. Stage tests are
 * black-box HTTP and SQL, so every track shares them.
 */
export const TrackDef = z
  .object({
    id: slug,
    name: z.string().min(1),
    language: TrackLanguage,
    /** Shown in Settings and the health check: what to install. */
    toolchain: z.string().min(1),
  })
  .strict();
export type TrackDef = z.infer<typeof TrackDef>;

export const CourseYml = z
  .object({
    slug,
    name: z.string().min(1),
    order: z.number().int().min(1),
    estimated_weeks: z.number().int().min(1),
    checklist_items: z.array(z.number().int().min(1).max(35)).default([]),
    /**
     * Extra environment variables passed to the learner's service in every run
     * of this course (see docs/decisions.md, D-004).
     */
    service_env: z.record(z.string().regex(/^[A-Z][A-Z0-9_]*$/), z.string()).default({}),
    /** Languages the course can be done in; the first is the default. */
    tracks: z.array(TrackDef).min(1),
    stages: z.array(StageDef).min(1),
    gauntlets: z.array(GauntletDef).default([]),
  })
  .strict();
export type CourseYml = z.infer<typeof CourseYml>;

const HintLevels = z
  .object({
    direction: z.string().min(1),
    approach: z.string().min(1),
    pseudocode: z.string().min(1),
  })
  .strict();
export const HintsYml = HintLevels.extend({
  /** Per-track replacements for any level that names a language or library (D-021). */
  tracks: z.record(slug, HintLevels.partial().strict()).optional(),
}).strict();
export type HintsYml = z.infer<typeof HintsYml>;

export const CardType = z.enum(["short", "what_breaks", "read_output", "spot_bug"]);
export const CardDef = z
  .object({
    slug,
    type: CardType,
    front: z.string().min(1),
    back: z.string().min(1),
    /** Only shown to learners on this track; omit for cards that apply to every track (D-021). */
    track: slug.optional(),
  })
  .strict();
export const CardsYml = z
  .object({ cards: z.array(CardDef).min(3, "a stage needs 3 to 6 cards").max(12, "a stage needs 3 to 6 cards per track") })
  .strict();
export type CardDef = z.infer<typeof CardDef>;

export const ExplainBackYml = z
  .object({
    questions: z
      .array(
        z
          .object({
            question: z.string().min(1),
            rubric: z.array(z.string().min(1)).min(3).max(5),
            misconception: z.string().min(1),
            track: slug.optional(),
          })
          .strict(),
      )
      .min(1)
      .max(4),
  })
  .strict();
export type ExplainBackYml = z.infer<typeof ExplainBackYml>;

/** Required lesson headings, in order (authoring guide, "Lessons"). */
export const LESSON_SECTIONS = [
  "Why it matters",
  "The idea",
  "Worked example",
  "How it fails in production",
  "What interviewers probe",
  "Sources",
] as const;

/** Required brief headings, in order (authoring guide, "Stage briefs"). */
export const BRIEF_SECTIONS = ["Scenario", "Contract", "Not specified", "Done when", "Think about"] as const;

export const LessonFrontmatter = z
  .object({
    title: z.string().min(1),
    summary: z.string().min(1),
    minutes: z.number().int().min(5).max(30),
    /** Topic key in content/interview-signals.yml; shows "reported in interviews at" under the title. */
    interview_signal: slug.optional(),
  })
  .strict();

/** Required headings of a chapter's recall notes (recall/<lesson-slug>.mdx). */
export const RECALL_SECTIONS = ["Remember", "Interview focus", "Traps"] as const;

export const RecallFrontmatter = z
  .object({
    /** One line: the chapter in a sentence, shown above the notes. */
    gist: z.string().min(1),
  })
  .strict();

/**
 * Beginner mode (D-026). content/courses/<course>/beginner/_start.mdx is the
 * course's start guide: required headings, in order.
 */
export const BEGINNER_START_SECTIONS = [
  "What you are building",
  "How a chapter works",
  "Your tools",
  "When a test fails",
  "When a word is new",
] as const;

export const BeginnerStartFrontmatter = z
  .object({
    title: z.string().min(1),
    summary: z.string().min(1),
  })
  .strict();

/**
 * beginner/<lesson-slug>.mdx: a chapter primer (no frontmatter). Required
 * headings, in order; "Words you will meet" is optional.
 */
export const BEGINNER_PRIMER_SECTIONS = ["Why this chapter", "What you will build", "Steps"] as const;
export const BEGINNER_PRIMER_OPTIONAL_SECTIONS = ["Words you will meet"] as const;

/**
 * content/interview-signals.yml: companies a public page reports asking about a
 * topic. Every entry needs a source URL and the quote that names the company;
 * nothing is shown without one.
 */
export const InterviewSignalsYml = z
  .object({
    topics: z.array(
      z
        .object({
          topic: slug,
          label: z.string().min(1),
          companies: z
            .array(
              z
                .object({ name: z.string().min(1), source_url: z.string().url(), quote: z.string().min(1) })
                .strict(),
            )
            .min(1)
            .max(4),
        })
        .strict(),
    ),
  })
  .strict();
export type InterviewSignalsYml = z.infer<typeof InterviewSignalsYml>;
export type LessonFrontmatter = z.infer<typeof LessonFrontmatter>;

/** content/catalog.yml: every project in the year, built or not (D-014). */
export const CatalogProject = z
  .object({
    slug,
    order: z.number().int().min(1),
    /** content/courses/<course> once the project's content exists. */
    course: slug.optional(),
    name: z.string().min(1),
    tagline: z.string().min(1),
    weeks: z.number().int().min(1),
    optional: z.boolean().default(false),
    language: z.string().min(1),
    /** Language tracks offered for this project, shown on its card ("Java + Spring Boot or Python + Django"). */
    tracks: z.array(z.string().min(1)).min(1),
    /** Projects (by order) that must be finished first. Anything not listed can be skipped. */
    requires: z.array(z.number().int().min(1)).default([]),
    available_in: z.string().min(1),
    unlocks: z.string().min(1),
    summary: z.string().min(1),
    outcomes: z.array(z.string().min(1)).min(3),
    tech: z.array(z.object({ name: z.string().min(1), use: z.string().min(1) }).strict()).min(1),
    skills: z.array(z.string().min(1)).min(1),
    prerequisites: z.array(z.string().min(1)).min(1),
    stages: z.array(z.string().min(1)).min(1),
    gauntlet: z.array(z.string().min(1)),
    deliverables: z.array(z.string().min(1)),
    interview_problems: z.array(z.string().min(1)),
    checklist_items: z.array(z.number().int().min(1).max(35)),
  })
  .strict();
export type CatalogProject = z.infer<typeof CatalogProject>;
export const CatalogYml = z.object({ projects: z.array(CatalogProject).min(1) }).strict();

/** "30s", "1500ms", "2m" → milliseconds. */
export const durationMs = z
  .string()
  .regex(/^\d+(\.\d+)?(ms|s|m)$/, 'must be a duration like "500ms", "10s" or "2m"')
  .transform((v) => {
    const n = parseFloat(v);
    return v.endsWith("ms") ? n : v.endsWith("m") ? n * 60_000 : n * 1000;
  });

export const GauntletFault = z.discriminatedUnion("type", [
  z.object({ type: z.literal("latency"), at: durationMs, target: z.enum(["postgres", "redis"]), ms: z.number().int().min(1), for: durationMs }).strict(),
  z.object({ type: z.literal("timeout"), at: durationMs, target: z.enum(["postgres", "redis"]), for: durationMs }).strict(),
  z.object({ type: z.literal("reset_peer"), at: durationMs, target: z.enum(["postgres", "redis"]), for: durationMs }).strict(),
  z.object({ type: z.literal("kill_service"), at: durationMs, restart_after: durationMs }).strict(),
  z.object({ type: z.literal("kill_container"), at: durationMs, target: z.enum(["postgres", "redis"]), restart_after: durationMs }).strict(),
  z.object({ type: z.literal("pause_container"), at: durationMs, target: z.enum(["postgres", "redis"]), for: durationMs }).strict(),
]);
export type GauntletFault = z.infer<typeof GauntletFault>;

/** gauntlet/<scenario>/scenario.yml (spec 8.6). */
export const ScenarioYml = z
  .object({
    slug,
    name: z.string().min(1),
    /** Shown before the run: what the scenario does, in plain words. */
    description: z.string().min(1),
    slo: z.object({ p99_ms: z.number().int().min(1), error_rate_max: z.number().min(0).max(1) }).strict(),
    setup: z.object({ slots: z.number().int().min(1).max(50), capacity: z.number().int().min(1).max(10_000) }).strict(),
    load: z.object({ script: z.string().min(1), vus: z.number().int().min(1).max(2000), duration: durationMs }).strict(),
    /** Random provider misbehaviour for every charge during the run (seeded, so a run can be repeated). */
    payment_faults: z
      .object({
        seed: z.number().int(),
        decline: z.number().min(0).max(1),
        error: z.number().min(0).max(1),
        drop: z.number().min(0).max(1),
        delay: z.number().min(0).max(1),
        delay_ms: z.tuple([z.number().int().min(0), z.number().int().min(0)]),
        duplicate_webhook: z.number().min(0).max(1),
      })
      .strict()
      .optional(),
    faults: z.array(GauntletFault).default([]),
    invariants: z
      .object({
        file: z.string().min(1),
        /** Each invariant, in plain words, and the business harm it protects against. */
        list: z.array(z.object({ name: slug, description: z.string().min(1) }).strict()).min(1),
      })
      .strict(),
  })
  .strict();
export type ScenarioYml = z.infer<typeof ScenarioYml>;
