import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { openDatabase } from "../src/db/index.ts";
import { currentStage, recordDispute, recordRunFinished, stageStatuses } from "../src/progress.ts";

const migrations = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../drizzle");
const stages = ["a", "b", "c"];
const fresh = () => openDatabase(path.join(mkdtempSync(path.join(os.tmpdir(), "forge-db-")), "t.db"), migrations).db;
const now = "2026-11-25T00:00:00.000Z";

describe("stage progress", () => {
  it("starts with stage 1 available and the rest locked", () => {
    const db = fresh();
    expect(stageStatuses(db, "c1", stages).map((s) => s.status)).toEqual(["available", "locked", "locked"]);
    expect(currentStage(db, "c1", stages)).toBe("a");
  });
  it("a full passing run passes the stage and unlocks the next", () => {
    const db = fresh();
    recordRunFinished(db, "c1", stages, "a", "fail", false, now);
    expect(stageStatuses(db, "c1", stages)[0]!.status).toBe("in_progress");
    recordRunFinished(db, "c1", stages, "a", "pass", false, now);
    expect(stageStatuses(db, "c1", stages).map((s) => s.status)).toEqual(["passed", "available", "locked"]);
    expect(currentStage(db, "c1", stages)).toBe("b");
  });
  it("harness errors and cancelled runs change no progress", () => {
    const db = fresh();
    recordRunFinished(db, "c1", stages, "a", "error", false, now);
    recordRunFinished(db, "c1", stages, "a", "cancelled", false, now);
    expect(stageStatuses(db, "c1", stages)[0]).toMatchObject({ status: "available", attempts: 0 });
  });
  it("an --only pass or a failing run does not pass the stage", () => {
    const db = fresh();
    recordRunFinished(db, "c1", stages, "a", "pass", true, now);
    recordRunFinished(db, "c1", stages, "a", "fail", false, now);
    expect(stageStatuses(db, "c1", stages)[0]!.status).toBe("in_progress");
  });
  it("passing a later stage with regressions passes the earlier ones", () => {
    const db = fresh();
    recordRunFinished(db, "c1", stages, "b", "pass", false, now);
    expect(stageStatuses(db, "c1", stages).map((s) => s.status)).toEqual(["passed", "passed", "available"]);
  });
  it("a disputed stage unlocks the next and counts attempts", () => {
    const db = fresh();
    recordRunFinished(db, "c1", stages, "a", "fail", false, now);
    recordRunFinished(db, "c1", stages, "a", "fail", false, now);
    recordDispute(db, "c1", "a", "test assumes ordering");
    const st = stageStatuses(db, "c1", stages);
    expect(st[0]).toMatchObject({ status: "disputed", attempts: 2, dispute_note: "test assumes ordering" });
    expect(st[1]!.status).toBe("available");
  });
});

describe("chapter progress", async () => {
  const { chapterProgress } = await import("../src/progress.ts");
  it("weights reading 40, stage 40 and recall 20", () => {
    expect(chapterProgress(undefined, "available", true).pct).toBe(0);
    expect(chapterProgress({ scrollPct: 50, completedAt: null, recallReviewedAt: null }, "in_progress", true).pct).toBe(20);
    expect(chapterProgress({ scrollPct: 10, completedAt: "2026-12-09T00:00:00Z", recallReviewedAt: null }, "passed", true).pct).toBe(80);
    expect(chapterProgress({ scrollPct: 100, completedAt: "x", recallReviewedAt: "y" }, "disputed", true).pct).toBe(100);
  });
  it("splits 50/50 when the chapter has no recall notes", () => {
    const p = chapterProgress({ scrollPct: 100, completedAt: "x", recallReviewedAt: null }, "available", false);
    expect(p.pct).toBe(50);
    expect(p.has_recall).toBe(false);
  });
});
