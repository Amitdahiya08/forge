import { sqliteTable, text, integer, real, primaryKey } from "drizzle-orm/sqlite-core";

// Spec section 5. Times are ISO strings in UTC. Content lives in files; these
// tables reference it by slug. Tables for M2+ are created now so later
// milestones add code, not a disruptive migration.

export const settings = sqliteTable("settings", {
  key: text("key").primaryKey(),
  value: text("value", { mode: "json" }).notNull(),
});

export const stageProgress = sqliteTable(
  "stage_progress",
  {
    courseSlug: text("course_slug").notNull(),
    stageSlug: text("stage_slug").notNull(),
    status: text("status", { enum: ["locked", "available", "in_progress", "passed", "disputed"] }).notNull(),
    firstStartedAt: text("first_started_at"),
    passedAt: text("passed_at"),
    attempts: integer("attempts").notNull().default(0),
    hintsUsed: integer("hints_used").notNull().default(0),
    disputeNote: text("dispute_note"),
  },
  (t) => [primaryKey({ columns: [t.courseSlug, t.stageSlug] })],
);

export const lessonProgress = sqliteTable(
  "lesson_progress",
  {
    courseSlug: text("course_slug").notNull(),
    lessonSlug: text("lesson_slug").notNull(),
    scrollPct: real("scroll_pct").notNull().default(0),
    completedAt: text("completed_at"),
    /** When the learner went through the chapter's recall notes (chapter progress). */
    recallReviewedAt: text("recall_reviewed_at"),
  },
  (t) => [primaryKey({ columns: [t.courseSlug, t.lessonSlug] })],
);

export const runs = sqliteTable("runs", {
  id: text("id").primaryKey(),
  kind: text("kind", { enum: ["stage", "gauntlet", "drill"] }).notNull(),
  courseSlug: text("course_slug").notNull(),
  targetSlug: text("target_slug").notNull(),
  startedAt: text("started_at").notNull(),
  finishedAt: text("finished_at"),
  status: text("status", { enum: ["running", "pass", "fail", "error", "cancelled"] }).notNull(),
  resultJson: text("result_json", { mode: "json" }),
  logPath: text("log_path"),
  gitSha: text("git_sha"),
});

export const notes = sqliteTable("notes", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  courseSlug: text("course_slug").notNull(),
  stageSlug: text("stage_slug"),
  bodyMd: text("body_md").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const cards = sqliteTable("cards", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  source: text("source", { enum: ["authored", "own"] }).notNull(),
  contentRef: text("content_ref"),
  courseSlug: text("course_slug").notNull(),
  stageSlug: text("stage_slug").notNull(),
  frontMd: text("front_md").notNull(),
  backMd: text("back_md").notNull(),
  type: text("type").notNull(),
  fsrsState: text("fsrs_state", { mode: "json" }),
  dueAt: text("due_at"),
  suspended: integer("suspended", { mode: "boolean" }).notNull().default(false),
});

export const reviews = sqliteTable("reviews", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  cardId: integer("card_id").notNull(),
  rating: integer("rating").notNull(),
  reviewedAt: text("reviewed_at").notNull(),
  elapsedMs: integer("elapsed_ms"),
});

export const chats = sqliteTable("chats", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  courseSlug: text("course_slug").notNull(),
  stageSlug: text("stage_slug"),
  mode: text("mode").notNull(),
  title: text("title"),
  createdAt: text("created_at").notNull(),
});

export const chatMessages = sqliteTable("chat_messages", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  chatId: integer("chat_id").notNull(),
  seq: integer("seq").notNull(),
  role: text("role").notNull(),
  contentJson: text("content_json", { mode: "json" }).notNull(),
  createdAt: text("created_at").notNull(),
  usageJson: text("usage_json", { mode: "json" }),
});

export const artefacts = sqliteTable("artefacts", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  courseSlug: text("course_slug").notNull(),
  kind: text("kind", { enum: ["design_doc", "runbook", "postmortem"] }).notNull(),
  path: text("path").notNull(),
  lastReviewedAt: text("last_reviewed_at"),
  reviewJson: text("review_json", { mode: "json" }),
});

export const mockInterviews = sqliteTable("mock_interviews", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  courseSlug: text("course_slug").notNull(),
  problemSlug: text("problem_slug").notNull(),
  chatId: integer("chat_id"),
  scoreJson: text("score_json", { mode: "json" }),
  finishedAt: text("finished_at"),
});

export const sessions = sqliteTable("sessions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  startedAt: text("started_at").notNull(),
  endedAt: text("ended_at"),
  activeSeconds: integer("active_seconds").notNull().default(0),
  courseSlug: text("course_slug"),
});

export const explainBacks = sqliteTable("explain_backs", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  courseSlug: text("course_slug").notNull(),
  stageSlug: text("stage_slug").notNull(),
  question: text("question").notNull(),
  answerMd: text("answer_md"),
  gradeJson: text("grade_json", { mode: "json" }),
  createdAt: text("created_at").notNull(),
});
