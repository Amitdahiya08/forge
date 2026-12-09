import { describe, expect, it } from "vitest";
import { buildAskPrompt, buildAskUrl, MAX_SELECTION_CHARS, MAX_URL_CHARS, truncateSelection } from "../src/components/askPrompt.ts";

const base = { selection: "An idempotency key lets the server recognise a retried request.", title: "Idempotent payments", section: "Retries" };

describe("buildAskPrompt", () => {
  it("includes the context and the selection in a delimited block", () => {
    const p = buildAskPrompt({ ...base, track: "java-spring", level: "beginner" });
    expect(p).toContain("Course: Forge — Slot booking service");
    expect(p).toContain("Page: Idempotent payments");
    expect(p).toContain("Section: Retries");
    expect(p).toContain('"""\nAn idempotency key lets the server recognise a retried request.\n"""');
    expect(p).toMatch(/do not write the solution/);
    expect(p).toMatch(/150–400 words/);
  });

  it("never includes the learner's name, even if settings-like fields are passed", () => {
    const input = { ...base, track: "python-django", level: "intermediate", learner_name: "Priya" } as Parameters<typeof buildAskPrompt>[0];
    const p = buildAskPrompt(input);
    expect(p).not.toContain("Priya");
    expect(buildAskUrl("chatgpt", input)).not.toContain("Priya");
  });

  it("truncates long selections with an ellipsis", () => {
    const long = "seat ".repeat(1000);
    const t = truncateSelection(long);
    expect(t.length).toBe(MAX_SELECTION_CHARS);
    expect(t.endsWith("…")).toBe(true);
    const p = buildAskPrompt({ ...base, selection: long });
    expect(p).toContain("…\n\"\"\"");
    expect(p).not.toContain(long.trim());
  });

  it("keeps the URL under the length limit for both targets", () => {
    const nasty = "if (x < y && a != b) { return \"ok\"; } // ü ✓\n".repeat(200);
    for (const target of ["chatgpt", "claude"] as const) {
      const url = buildAskUrl(target, { ...base, selection: nasty, track: "java-spring", level: "beginner" });
      expect(url.length).toBeLessThanOrEqual(MAX_URL_CHARS);
      expect(decodeURIComponent(url.split("?q=")[1])).toContain("…");
    }
    expect(buildAskUrl("chatgpt", base)).toMatch(/^https:\/\/chatgpt\.com\/\?q=/);
    expect(buildAskUrl("claude", base)).toMatch(/^https:\/\/claude\.ai\/new\?q=/);
  });

  it("gives level-specific instructions", () => {
    const beginner = buildAskPrompt({ ...base, level: "beginner" });
    const intermediate = buildAskPrompt({ ...base, level: "intermediate" });
    const unknown = buildAskPrompt({ ...base, level: null });
    expect(beginner).toMatch(/beginner: assume no backend background/);
    expect(intermediate).toMatch(/intermediate: .*skip the basics/);
    expect(intermediate).not.toMatch(/no backend background/);
    expect(unknown).not.toMatch(/Learner level:/);
  });

  it("uses the track's language for code examples", () => {
    const java = buildAskPrompt({ ...base, track: "java-spring" });
    const python = buildAskPrompt({ ...base, track: "python-django" });
    expect(java).toContain("use Java (Spring Boot)");
    expect(java).toContain("Language track: Java with Spring Boot");
    expect(java).not.toContain("Django");
    expect(python).toContain("use Python (Django)");
    expect(python).not.toContain("Spring");
  });
});
