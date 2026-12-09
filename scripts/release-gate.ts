// Release gate for a course (authoring guide, "Release gate"; spec 15):
//   1. the reference solution passes the last stage (with all earlier stages
//      as regression) N consecutive times;
//   2. every broken variant in reference/broken/ fails at its stage with the
//      intended message;
//   3. every alternative design in reference/alternatives/ passes.
//
// Usage: npm run gate -- [--course slot-booking-core] [--track java-spring] [--runs 20] [--port 8091]
//                        [--skip-reference] [--skip-broken] [--skip-alternatives] [--variant <name>]
//
// Workspaces are assembled under data/gate/<track>/ as starter/<track> +
// reference/<track>/solution + variant overlay (D-021); nothing is written into content/ or the learner's workspace.
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { parse as parseYaml } from "yaml";
import { z } from "zod";
import { loadCourseDefinition, runGauntlet, runStage } from "@forge/runner";
import type { RunResult } from "@forge/shared";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const contentRoot = path.join(root, "content");
const { values } = parseArgs({
  options: {
    course: { type: "string", default: "slot-booking-core" },
    track: { type: "string" },
    runs: { type: "string", default: "20" },
    port: { type: "string", default: "8091" },
    "skip-reference": { type: "boolean" },
    "skip-broken": { type: "boolean" },
    "skip-alternatives": { type: "boolean" },
    variant: { type: "string" },
    verbose: { type: "boolean" },
    gauntlets: { type: "boolean" },
    "gauntlet-runs": { type: "string" },
  },
});
const course = values.course!;
const def = loadCourseDefinition(contentRoot, course);
const lastStage = def.course.stages.at(-1)!.slug;
const track = values.track ?? def.course.tracks[0]!.id;
if (!def.course.tracks.some((t) => t.id === track)) {
  console.error(`Unknown track "${track}". ${course} offers: ${def.course.tracks.map((t) => t.id).join(", ")}`);
  process.exit(2);
}
const refDir = path.join(def.dir, "reference", track);
const starterDir = path.join(def.dir, "starter", track);
const gateDir = path.join(root, "data", "gate", track);
const stateDir = path.join(gateDir, "runner-state");
console.log(`Release gate for ${course}, track ${track}`);

const Variant = z
  .object({
    description: z.string(),
    stage: z.string(),
    expect: z.enum(["fail", "pass"]),
    /** Substring the failing test's message must contain. */
    message_includes: z.string().optional(),
    /** How many times to run it; race-dependent variants should fail every time. */
    runs: z.number().int().min(1).default(1),
  })
  .strict();
type Variant = z.infer<typeof Variant>;

function assemble(name: string, overlays: string[]): string {
  const dest = path.join(gateDir, name);
  rmSync(dest, { recursive: true, force: true });
  mkdirSync(dest, { recursive: true });
  for (const src of [starterDir, ...overlays]) {
    cpSync(src, dest, { recursive: true, filter: (p) => !p.endsWith("variant.yml") && !/[/\\](target|\.venv|__pycache__)([/\\]|$)/.test(p) });
  }
  const forgeYml = path.join(dest, "forge.yml");
  writeFileSync(forgeYml, readFileSync(forgeYml, "utf8").replace(/^port: \d+/m, `port: ${values.port}`));
  return dest;
}

const log = (line: string) => {
  if (values.verbose || /^\[(build|env|stage:[^\]]+)\].*(FAILED|ERROR|failed|succeeded)/.test(line)) console.log(`    ${line}`);
};

async function run(workspace: string, target: string, i: number): Promise<RunResult> {
  const { result } = await runStage({ contentRoot, stateDir, workspace, course, target, runId: `gate-${Date.now()}-${i}`, log });
  return result;
}

function firstFailure(r: RunResult) {
  return r.tests.find((t) => t.status === "fail");
}

let failures = 0;
const report: string[] = [];

if (!values["skip-reference"] && !values.variant) {
  const n = Number(values.runs);
  console.log(`\n== Reference solution: ${lastStage} (+ all earlier stages) × ${n}`);
  const ws = assemble("reference", [path.join(refDir, "solution")]);
  const durations: number[] = [];
  let passed = 0;
  for (let i = 1; i <= n; i++) {
    const r = await run(ws, lastStage, i);
    durations.push(r.duration_ms);
    const stages = r.tests.map((t) => `${t.stage}:${t.status}`).join(" ");
    console.log(`  run ${String(i).padStart(2)}/${n}: ${r.status.toUpperCase()} ${(r.duration_ms / 1000).toFixed(1)} s  ${stages}`);
    if (r.status !== "pass") {
      const f = firstFailure(r);
      console.log(`    ${r.error?.message ?? f?.message ?? ""}`);
      break;
    }
    passed++;
  }
  const ok = passed === n;
  if (!ok) failures++;
  const avg = durations.reduce((a, b) => a + b, 0) / durations.length / 1000;
  report.push(`${ok ? "PASS" : "FAIL"}  reference passes ${lastStage} with regressions ${passed}/${n} consecutive runs (mean ${avg.toFixed(1)} s per run)`);
}

for (const kind of ["broken", "alternatives"] as const) {
  if (kind === "broken" && values["skip-broken"]) continue;
  if (kind === "alternatives" && values["skip-alternatives"]) continue;
  const dir = path.join(refDir, kind);
  if (!existsSync(dir)) continue;
  for (const name of readdirSync(dir).sort()) {
    if (values.variant && values.variant !== name) continue;
    const vfile = path.join(dir, name, "variant.yml");
    if (!existsSync(vfile)) continue;
    const parsed = Variant.safeParse(parseYaml(readFileSync(vfile, "utf8")));
    if (!parsed.success) {
      console.log(`  ${vfile}: invalid: ${parsed.error.message}`);
      failures++;
      continue;
    }
    const v: Variant = parsed.data;
    console.log(`\n== ${kind}/${name} (${v.stage}, expect ${v.expect}${v.runs > 1 ? ` ×${v.runs}` : ""}): ${v.description}`);
    const ws = assemble(`${kind}-${name}`, [path.join(refDir, "solution"), path.join(dir, name)]);
    let ok = true;
    let detail = "";
    for (let i = 1; i <= v.runs; i++) {
      const r = await run(ws, v.stage, i);
      const f = firstFailure(r);
      if (v.expect === "pass") {
        if (r.status !== "pass") {
          ok = false;
          detail = `got ${r.status}: ${r.error?.message ?? f?.message}`;
        }
      } else if (r.status !== "fail" || !f) {
        ok = false;
        detail = `expected fail, got ${r.status}${r.error ? `: ${r.error.message}` : ""}`;
      } else if (f.stage !== v.stage) {
        ok = false;
        detail = `failed at stage ${f.stage}, expected ${v.stage}: ${f.message}`;
      } else if (v.message_includes && !f.message?.includes(v.message_includes)) {
        ok = false;
        detail = `message did not contain ${JSON.stringify(v.message_includes)}: ${f.message}`;
      } else {
        detail = f.message ?? "";
      }
      console.log(`  run ${i}/${v.runs}: ${r.status.toUpperCase()} ${(r.duration_ms / 1000).toFixed(1)} s ${ok ? "as intended" : "NOT as intended"}`);
      console.log(`    ${v.expect === "fail" ? "message" : "detail"}: ${detail || "—"}`);
      if (!ok) break;
    }
    if (!ok) failures++;
    report.push(`${ok ? "PASS" : "FAIL"}  ${kind}/${name}: ${v.expect === "fail" ? `fails at ${v.stage} with the intended message` : `passes ${v.stage}`}${ok ? "" : ` — ${detail}`}`);
  }
}

if (values.gauntlets) {
  const gateFile = path.join(refDir, "gauntlet-gate.yml");
  const cfg = (existsSync(gateFile) ? parseYaml(readFileSync(gateFile, "utf8")) : { reference_runs: 5, variants: [] }) as {
    reference_runs: number;
    variants: { variant: string; scenario: string; fails: string }[];
  };
  const n = Number(values["gauntlet-runs"] ?? cfg.reference_runs);
  const runG = async (ws: string, scenario: string, i: number) =>
    (await runGauntlet({ contentRoot, stateDir, workspace: ws, course, scenario, runId: `gate${Date.now().toString(36)}${i}`, port: Number(values.port), log })).result;
  const ws = assemble("reference", [path.join(refDir, "solution")]);
  for (const g of def.course.gauntlets) {
    console.log(`\n== Gauntlet ${g.slug}: reference × ${n}`);
    let passed = 0;
    for (let i = 1; i <= n; i++) {
      const r = await runG(ws, g.slug, i);
      const gr = r.gauntlet;
      const inv = gr?.invariants.map((x) => `${x.name}:${x.status}`).join(" ") ?? r.error?.message;
      console.log(
        `  run ${i}/${n}: ${r.status.toUpperCase()}  ${gr ? `${gr.requests} req, errors ${(gr.slo.error_rate_actual * 100).toFixed(2)}%, p99 ${gr.slo.p99_actual_ms} ms, faults ${gr.faults.map((f) => `${f.start_s}-${f.end_s}s`).join(",")}` : ""}  ${inv}`,
      );
      if (r.status !== "pass") break;
      passed++;
    }
    if (passed !== n) failures++;
    report.push(`${passed === n ? "PASS" : "FAIL"}  reference passes gauntlet ${g.slug} ${passed}/${n} runs in a row`);
  }
  for (const v of cfg.variants) {
    console.log(`\n== Gauntlet ${v.scenario} with broken/${v.variant}: must violate ${v.fails}`);
    const vws = assemble(`gauntlet-${v.variant}`, [path.join(refDir, "solution"), path.join(refDir, "broken", v.variant)]);
    const r = await runG(vws, v.scenario, 0);
    const hit = r.gauntlet?.invariants.find((x) => x.name === v.fails);
    const ok = hit?.status === "fail";
    console.log(`  ${r.status.toUpperCase()}: ${v.fails} ${hit?.status ?? "not checked"}${hit?.evidence ? ` — ${hit.evidence}` : ""}`);
    if (!ok) failures++;
    report.push(`${ok ? "PASS" : "FAIL"}  broken/${v.variant} violates ${v.fails} in ${v.scenario}${ok ? "" : ` (got ${hit?.status ?? r.status})`}`);
  }
}

console.log(`\n== Release gate summary for ${course} (${track})`);
for (const line of report) console.log(`  ${line}`);
console.log(failures === 0 ? "\nGATE PASSED" : `\nGATE FAILED (${failures} problem${failures === 1 ? "" : "s"})`);
process.exit(failures === 0 ? 0 : 1);
