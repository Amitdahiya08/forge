import { and, eq } from "drizzle-orm";
import type { StageStatus } from "@forge/shared";
import { schema, type Db } from "./db/index.ts";

export interface StageProgressView {
  slug: string;
  status: StageStatus;
  attempts: number;
  hints_used: number;
  first_started_at: string | null;
  passed_at: string | null;
  dispute_note: string | null;
}

const DONE: StageStatus[] = ["passed", "disputed"];

/** Status for every stage, deriving locked/available for stages with no row yet. */
export function stageStatuses(db: Db, courseSlug: string, stageSlugs: string[]): StageProgressView[] {
  const rows = db.select().from(schema.stageProgress).where(eq(schema.stageProgress.courseSlug, courseSlug)).all();
  const bySlug = new Map(rows.map((r) => [r.stageSlug, r]));
  const out: StageProgressView[] = [];
  stageSlugs.forEach((slug, i) => {
    const r = bySlug.get(slug);
    const prevDone = i === 0 || DONE.includes(out[i - 1]!.status);
    let status: StageStatus = r?.status ?? (prevDone ? "available" : "locked");
    if (status === "locked" && prevDone) status = "available";
    out.push({
      slug,
      status,
      attempts: r?.attempts ?? 0,
      hints_used: r?.hintsUsed ?? 0,
      first_started_at: r?.firstStartedAt ?? null,
      passed_at: r?.passedAt ?? null,
      dispute_note: r?.disputeNote ?? null,
    });
  });
  return out;
}

/** The first stage not yet passed (or disputed); the last stage when all are done. */
export function currentStage(db: Db, courseSlug: string, stageSlugs: string[]): string {
  const st = stageStatuses(db, courseSlug, stageSlugs);
  return (st.find((s) => !DONE.includes(s.status)) ?? st[st.length - 1]!).slug;
}

function upsert(db: Db, courseSlug: string, stageSlug: string, patch: Partial<typeof schema.stageProgress.$inferInsert>) {
  const where = and(eq(schema.stageProgress.courseSlug, courseSlug), eq(schema.stageProgress.stageSlug, stageSlug));
  const existing = db.select().from(schema.stageProgress).where(where).get();
  if (existing) db.update(schema.stageProgress).set(patch).where(where).run();
  else db.insert(schema.stageProgress).values({ courseSlug, stageSlug, status: "available", ...patch }).run();
  return existing;
}

/** Kept for call sites; progress changes only when a run is graded (see recordRunFinished). */
export function recordRunStarted(_db: Db, _courseSlug: string, _stageSlugs: string[], _target: string, _at: string) {}

/**
 * A graded run (pass or fail) counts as an attempt and starts the stage. Harness
 * errors and cancelled runs grade nothing, so they change no progress. A stage is
 * passed only by a full run (target plus all earlier stages as regression).
 */
export function recordRunFinished(db: Db, courseSlug: string, stageSlugs: string[], target: string, status: string, only: boolean, at: string) {
  if (status !== "pass" && status !== "fail") return;
  const before = stageStatuses(db, courseSlug, stageSlugs).find((s) => s.slug === target);
  upsert(db, courseSlug, target, {
    status: before && (before.status === "available" || before.status === "locked") ? "in_progress" : before?.status,
    attempts: (before?.attempts ?? 0) + 1,
    firstStartedAt: before?.first_started_at ?? at,
  });
  if (status !== "pass" || only) return;
  const view = stageStatuses(db, courseSlug, stageSlugs).find((s) => s.slug === target);
  if (view?.status !== "passed") upsert(db, courseSlug, target, { status: "passed", passedAt: view?.passed_at ?? at });
  // Earlier stages ran as regression and passed, so they count as passed too.
  for (const s of stageSlugs.slice(0, stageSlugs.indexOf(target))) {
    const v = stageStatuses(db, courseSlug, stageSlugs).find((x) => x.slug === s);
    if (v && !DONE.includes(v.status)) upsert(db, courseSlug, s, { status: "passed", passedAt: at });
  }
}

export function recordDispute(db: Db, courseSlug: string, stageSlug: string, note: string) {
  upsert(db, courseSlug, stageSlug, { status: "disputed", disputeNote: note });
}

/**
 * Progress through one chapter (a lesson and its stage), 0–100:
 * reading the lesson is 40 (in proportion to how far you scrolled, all 40 once
 * marked read), passing the stage 40, going through the recall notes 20.
 */
export function chapterProgress(
  lesson: { scrollPct: number; completedAt: string | null; recallReviewedAt: string | null } | undefined,
  stageStatus: string,
  hasRecall: boolean,
) {
  const readPct = lesson?.completedAt ? 100 : Math.round(lesson?.scrollPct ?? 0);
  const stagePassed = stageStatus === "passed" || stageStatus === "disputed";
  const recallReviewed = !!lesson?.recallReviewedAt;
  const weights = hasRecall ? { read: 40, stage: 40, recall: 20 } : { read: 50, stage: 50, recall: 0 };
  const pct = Math.round((weights.read * readPct) / 100 + (stagePassed ? weights.stage : 0) + (recallReviewed ? weights.recall : 0));
  return { pct, read_pct: readPct, stage_passed: stagePassed, recall_reviewed: recallReviewed, has_recall: hasRecall };
}
export type ChapterProgress = ReturnType<typeof chapterProgress>;
