import { describe, expect, it } from "vitest";
import { CourseYml, ForgeYml, RunResult } from "../src/index.ts";

describe("RunResult schema", () => {
  it("accepts the example from spec 8.3", () => {
    const r = RunResult.safeParse({
      version: 1,
      kind: "stage",
      status: "fail",
      target: "idempotent-booking",
      duration_ms: 8421,
      tests: [
        { stage: "idempotent-booking", status: "fail", attempt: 2, message: "Got 409.", exchange: { request: { method: "POST", url: "/x" }, response: { status: 409 } } },
        { stage: "holds-with-expiry", status: "pass" },
      ],
      service_output_tail: "...",
    });
    expect(r.success).toBe(true);
  });
  it("requires error details to carry a fix", () => {
    const r = RunResult.safeParse({ version: 1, kind: "stage", status: "error", target: "a", duration_ms: 1, tests: [], error: { code: "docker_unavailable", message: "down" } });
    expect(r.success).toBe(false);
  });
  it("rejects an unknown status", () => {
    expect(RunResult.safeParse({ version: 1, kind: "stage", status: "ok", target: "a", duration_ms: 1, tests: [] }).success).toBe(false);
  });
});

describe("forge.yml and course.yml schemas", () => {
  it("defaults health and debug", () => {
    const f = ForgeYml.parse({ course: "c", run: "./run.sh", port: 8080 });
    expect(f.health).toBe("/healthz");
    expect(f.debug).toBe(false);
  });
  it("rejects unknown forge.yml keys", () => {
    expect(ForgeYml.safeParse({ course: "c", run: "./run.sh", port: 8080, prot: 1 }).success).toBe(false);
  });
  it("rejects a non-kebab stage slug", () => {
    const r = CourseYml.safeParse({
      slug: "c", name: "C", order: 1, estimated_weeks: 1,
      stages: [{ slug: "Bad_Slug", name: "x", lesson: "l", topics: ["t"], difficulty: "easy" }],
    });
    expect(r.success).toBe(false);
  });
});
