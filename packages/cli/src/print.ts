import type { RunResult } from "@forge/shared";

const tty = process.stdout.isTTY && !process.env.NO_COLOR;
const wrap = (code: string) => (s: string) => (tty ? `\x1b[${code}m${s}\x1b[0m` : s);
export const colour = {
  red: wrap("31"),
  green: wrap("32"),
  yellow: wrap("33"),
  cyan: wrap("36"),
  magenta: wrap("35"),
  dim: wrap("2"),
  bold: wrap("1"),
};

export function printResult(r: RunResult | null) {
  console.log("");
  if (!r) {
    console.log(colour.red("No result was returned."));
    return;
  }
  const head =
    r.status === "pass"
      ? colour.green(colour.bold("PASS"))
      : r.status === "fail"
        ? colour.red(colour.bold("FAIL"))
        : r.status === "error"
          ? colour.yellow(colour.bold("ERROR (Forge could not run the tests)"))
          : colour.dim("CANCELLED");
  console.log(`${head}  ${r.target}  ${(r.duration_ms / 1000).toFixed(1)} s`);
  if (r.error) {
    console.log(`\n${r.error.message}\n${colour.bold("How to fix:")} ${r.error.fix}`);
  }
  if (r.build?.status === "fail" && r.build.output_tail) {
    console.log(colour.bold("\nBuild output:"));
    console.log(r.build.output_tail);
  }
  if (r.gauntlet) {
    const g = r.gauntlet;
    console.log(`\n  ${g.requests} requests · error rate ${(g.slo.error_rate_actual * 100).toFixed(2)}% (≤ ${g.slo.error_rate_max * 100}%) · p50 ${g.latency_ms.p50} ms · p99 ${g.latency_ms.p99} ms (≤ ${g.slo.p99_ms} ms)`);
    for (const f of g.faults) console.log(colour.dim(`  fault ${f.start_s}–${f.end_s} s: ${f.label}`));
    g.notes.forEach((n) => console.log(colour.cyan(`  note: ${n}`)));
    console.log("");
  }
  for (const t of r.tests) {
    const mark = t.status === "pass" ? colour.green("✓") : t.status === "fail" ? colour.red("✗") : colour.dim("-");
    const rep = t.attempts && t.attempts > 1 ? colour.dim(t.status === "fail" ? ` (attempt ${t.attempt}/${t.attempts})` : ` (${t.attempts}/${t.attempts} runs)`) : "";
    console.log(`  ${mark} ${t.stage}${rep}${t.status === "skipped" ? colour.dim(" skipped") : ""}`);
    if (t.message) console.log(`      ${t.message}`);
    if (t.exchange) {
      const req = t.exchange.request;
      console.log(colour.dim(`      → ${req.method} ${req.url}${req.body !== undefined ? " " + JSON.stringify(req.body) : ""}`));
      const res = t.exchange.response;
      console.log(colour.dim(`      ← ${res ? `${res.status} ${typeof res.body === "string" ? res.body : JSON.stringify(res.body)}`.slice(0, 600) : t.exchange.error}`));
    }
    t.notes?.forEach((n) => console.log(colour.cyan(`      note: ${n}`)));
  }
  if (r.status === "fail" && r.service_output_tail && r.tests.some((t) => t.message?.includes("healthy") || t.message?.includes("exited"))) {
    console.log(colour.bold("\nLast service output:"));
    console.log(r.service_output_tail.split("\n").slice(-40).join("\n"));
  }
}
