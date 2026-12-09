import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { computeBuildHash, lastSuccessfulBuildHash, recordSuccessfulBuild } from "../src/build.ts";

function workspace() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "forge-ws-"));
  mkdirSync(path.join(dir, "src/main/java"), { recursive: true });
  writeFileSync(path.join(dir, "src/main/java/A.java"), "class A {}");
  writeFileSync(path.join(dir, "pom.xml"), "<project/>");
  return dir;
}

describe("build skip hash", () => {
  it("is stable when nothing changes and ignores unrelated files", () => {
    const ws = workspace();
    const h = computeBuildHash(ws);
    writeFileSync(path.join(ws, "notes.txt"), "scratch");
    expect(computeBuildHash(ws)).toBe(h);
  });
  it("changes when a source file or build config changes", () => {
    const ws = workspace();
    const h = computeBuildHash(ws);
    writeFileSync(path.join(ws, "src/main/java/A.java"), "class A { int x; }");
    const h2 = computeBuildHash(ws);
    expect(h2).not.toBe(h);
    writeFileSync(path.join(ws, "pom.xml"), "<project><x/></project>");
    expect(computeBuildHash(ws)).not.toBe(h2);
  });
  it("changes when the built jar disappears", () => {
    const ws = workspace();
    mkdirSync(path.join(ws, "target"));
    writeFileSync(path.join(ws, "target/app.jar"), "jar");
    const h = computeBuildHash(ws);
    rmSync(path.join(ws, "target"), { recursive: true });
    expect(computeBuildHash(ws)).not.toBe(h);
  });
  it("records hashes outside the workspace", () => {
    const ws = workspace();
    const state = mkdtempSync(path.join(os.tmpdir(), "forge-state-"));
    recordSuccessfulBuild(state, ws, "abc");
    expect(lastSuccessfulBuildHash(state, ws)).toBe("abc");
  });
});

describe("build skip hash for a Python workspace (build_inputs: ['.'])", () => {
  function py() {
    const dir = mkdtempSync(path.join(os.tmpdir(), "forge-py-"));
    mkdirSync(path.join(dir, "booking"), { recursive: true });
    writeFileSync(path.join(dir, "booking/views.py"), "x = 1\n");
    writeFileSync(path.join(dir, "pyproject.toml"), "[project]\nname='slot'\n");
    return dir;
  }
  it("ignores the virtualenv contents, caches and docs, but notices source changes", () => {
    const ws = py();
    const h = computeBuildHash(ws, ["."]);
    mkdirSync(path.join(ws, "booking/__pycache__"), { recursive: true });
    writeFileSync(path.join(ws, "booking/__pycache__/views.cpython-313.pyc"), "bytecode");
    mkdirSync(path.join(ws, "docs"), { recursive: true });
    writeFileSync(path.join(ws, "docs/runbook.md"), "notes");
    expect(computeBuildHash(ws, ["."])).toBe(h);
    writeFileSync(path.join(ws, "booking/views.py"), "x = 2\n");
    expect(computeBuildHash(ws, ["."])).not.toBe(h);
    rmSync(ws, { recursive: true, force: true });
  });
  it("rebuilds when the virtualenv appears or disappears, not when packages inside it change", () => {
    const ws = py();
    const without = computeBuildHash(ws, ["."]);
    mkdirSync(path.join(ws, ".venv/lib"), { recursive: true });
    const withVenv = computeBuildHash(ws, ["."]);
    expect(withVenv).not.toBe(without);
    writeFileSync(path.join(ws, ".venv/lib/pkg.py"), "y = 1");
    expect(computeBuildHash(ws, ["."])).toBe(withVenv);
    rmSync(ws, { recursive: true, force: true });
  });
});
