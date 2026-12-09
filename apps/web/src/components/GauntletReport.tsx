import { useState } from "react";
import type { GauntletReport as Report } from "@forge/shared";

// Colors validated with the dataviz skill's validator (light and dark): requests use
// categorical slot 1 (blue); errors use the reserved status "critical" red, always
// labelled. Fault windows are neutral bands with text labels.
const C = {
  requests: "var(--chart-series-1)",
  errors: "var(--chart-critical)",
};

const W = 760;
const H = 150;
const PAD = { l: 44, r: 12, t: 10, b: 22 };

function niceMax(v: number) {
  if (v <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  return Math.ceil(v / p) * p;
}

function path(points: [number, number][]) {
  return points.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join("");
}

function Panel({
  report,
  title,
  series,
  unit,
  hover,
  setHover,
}: {
  report: Report;
  title: string;
  series: { key: "requests" | "errors" | "p95_ms"; label: string; color: string }[];
  unit: string;
  hover: number | null;
  setHover: (t: number | null) => void;
}) {
  const tl = report.timeline;
  const n = Math.max(tl.length, 1);
  const max = niceMax(Math.max(1, ...tl.flatMap((r) => series.map((s) => r[s.key]))));
  const x = (t: number) => PAD.l + (t / Math.max(n - 1, 1)) * (W - PAD.l - PAD.r);
  const y = (v: number) => PAD.t + (1 - v / max) * (H - PAD.t - PAD.b);
  const ticks = [0, max / 2, max];
  const xTicks = Array.from({ length: Math.floor((n - 1) / 5) + 1 }, (_, i) => i * 5);
  return (
    <figure className="space-y-1">
      <figcaption className="flex flex-wrap items-baseline gap-x-4 text-sm">
        <span className="font-medium">{title}</span>
        {series.length > 1 && (
          <span className="flex gap-3 text-xs text-stone-600 dark:text-stone-400" aria-label="Legend">
            {series.map((s) => (
              <span key={s.key} className="inline-flex items-center gap-1">
                <span className="inline-block h-0.5 w-4 rounded" style={{ background: s.color }} />
                {s.label}
              </span>
            ))}
          </span>
        )}
      </figcaption>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full"
        role="img"
        aria-label={`${title}, over ${n} seconds`}
        onMouseLeave={() => setHover(null)}
        onMouseMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const px = ((e.clientX - r.left) / r.width) * W;
          const t = Math.round(((px - PAD.l) / (W - PAD.l - PAD.r)) * (n - 1));
          setHover(t >= 0 && t < n ? t : null);
        }}
      >
        {report.faults.map((f, i) => (
          <g key={i}>
            <rect x={x(f.start_s)} y={PAD.t} width={Math.max(2, x(f.end_s) - x(f.start_s))} height={H - PAD.t - PAD.b} className="fill-stone-400/20 dark:fill-stone-500/25" />
          </g>
        ))}
        {ticks.map((v) => (
          <g key={v}>
            <line x1={PAD.l} x2={W - PAD.r} y1={y(v)} y2={y(v)} className="stroke-stone-200 dark:stroke-stone-800" strokeWidth={1} />
            <text x={PAD.l - 6} y={y(v) + 3} textAnchor="end" className="fill-stone-500 text-[10px]">
              {Math.round(v)}
            </text>
          </g>
        ))}
        {xTicks.map((t) => (
          <text key={t} x={x(t)} y={H - 6} textAnchor="middle" className="fill-stone-500 text-[10px]">
            {t}s
          </text>
        ))}
        {series.map((s) => {
          const pts = tl.map((r) => [x(r.t), y(r[s.key])] as [number, number]);
          // Direct label at the series' peak, where it is furthest from the other line.
          const peak = tl.reduce((best, r, i) => (r[s.key] > tl[best]![s.key] ? i : best), 0);
          const at = pts[peak];
          return (
            <g key={s.key}>
              <path d={path(pts)} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" />
              {series.length > 1 && at && (
                <text x={Math.min(at[0] + 6, W - PAD.r - 40)} y={Math.max(at[1] - 6, PAD.t + 8)} className="fill-stone-700 text-[10px] dark:fill-stone-300">
                  {s.label}
                </text>
              )}
            </g>
          );
        })}
        {hover !== null && tl[hover] && (
          <g>
            <line x1={x(hover)} x2={x(hover)} y1={PAD.t} y2={H - PAD.b} className="stroke-stone-500" strokeWidth={1} strokeDasharray="3 3" />
            {series.map((s) => (
              <circle key={s.key} cx={x(hover)} cy={y(tl[hover]![s.key])} r={4} fill={s.color} className="stroke-white dark:stroke-stone-950" strokeWidth={2} />
            ))}
          </g>
        )}
      </svg>
      <p className="sr-only">Unit: {unit}.</p>
    </figure>
  );
}

export function GauntletReport({ report }: { report: Report }) {
  const [hover, setHover] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const row = hover !== null ? report.timeline[hover] : null;
  const activeFaults = hover !== null ? report.faults.filter((f) => hover >= Math.floor(f.start_s) && hover <= Math.ceil(f.end_s)) : [];
  const tile = "rounded-lg border border-stone-200 p-3 dark:border-stone-800";

  return (
    <div className="space-y-6">
      <div className="grid gap-3 sm:grid-cols-4">
        <div className={tile}>
          <p className="text-xs text-stone-500">SLO</p>
          <p className={`text-lg font-semibold ${report.slo.passed ? "text-emerald-700 dark:text-emerald-400" : "text-red-700 dark:text-red-400"}`}>
            {report.slo.passed ? "✓ met" : "✗ missed"}
          </p>
        </div>
        <div className={tile}>
          <p className="text-xs text-stone-500">p99 latency (target ≤ {report.slo.p99_ms} ms)</p>
          <p className="text-lg font-semibold">{report.slo.p99_actual_ms} ms</p>
        </div>
        <div className={tile}>
          <p className="text-xs text-stone-500">Error rate (target ≤ {report.slo.error_rate_max * 100}%)</p>
          <p className="text-lg font-semibold">{(report.slo.error_rate_actual * 100).toFixed(2)}%</p>
        </div>
        <div className={tile}>
          <p className="text-xs text-stone-500">Requests in {report.duration_s} s</p>
          <p className="text-lg font-semibold">{report.requests.toLocaleString()}</p>
        </div>
      </div>
      <p className="text-xs text-stone-500">
        Latency p50 {report.latency_ms.p50} ms · p90 {report.latency_ms.p90} ms · p95 {report.latency_ms.p95} ms · p99 {report.latency_ms.p99} ms · max {report.latency_ms.max} ms. Errors are
        responses with status 5xx or no response at all.
      </p>

      <section className="space-y-3">
        <div className="flex items-center gap-3">
          <h3 className="font-semibold">Timeline</h3>
          <button type="button" className="text-xs underline" onClick={() => setTable((t) => !t)}>
            {table ? "Show chart" : "Show as table"}
          </button>
        </div>
        {report.faults.length > 0 && (
          <ul className="flex flex-wrap gap-2 text-xs">
            {report.faults.map((f, i) => (
              <li key={i} className="rounded bg-stone-400/20 px-2 py-1 dark:bg-stone-500/25">
                {f.start_s}–{f.end_s} s: {f.label}
              </li>
            ))}
          </ul>
        )}
        {table ? (
          <div className="max-h-80 overflow-auto rounded border border-stone-200 dark:border-stone-800">
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-stone-100 dark:bg-stone-900">
                <tr>
                  <th className="px-2 py-1 text-left">Second</th>
                  <th className="px-2 py-1 text-right">Requests</th>
                  <th className="px-2 py-1 text-right">Errors</th>
                  <th className="px-2 py-1 text-right">p95 ms</th>
                  <th className="px-2 py-1 text-left">Faults</th>
                </tr>
              </thead>
              <tbody>
                {report.timeline.map((r) => (
                  <tr key={r.t} className="border-t border-stone-200 dark:border-stone-800">
                    <td className="px-2 py-0.5">{r.t}</td>
                    <td className="px-2 py-0.5 text-right">{r.requests}</td>
                    <td className="px-2 py-0.5 text-right">{r.errors}</td>
                    <td className="px-2 py-0.5 text-right">{r.p95_ms}</td>
                    <td className="px-2 py-0.5">
                      {report.faults
                        .filter((f) => r.t >= Math.floor(f.start_s) && r.t <= Math.ceil(f.end_s))
                        .map((f) => f.label)
                        .join(", ")}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="relative space-y-4">
            <Panel
              report={report}
              title="Requests and errors per second"
              unit="requests per second"
              series={[
                { key: "requests", label: "requests", color: C.requests },
                { key: "errors", label: "errors", color: C.errors },
              ]}
              hover={hover}
              setHover={setHover}
            />
            <Panel report={report} title="p95 latency (ms)" unit="milliseconds" series={[{ key: "p95_ms", label: "p95", color: C.requests }]} hover={hover} setHover={setHover} />
            {row && (
              <div className="pointer-events-none absolute right-0 top-0 rounded-md border border-stone-200 bg-white/95 px-3 py-2 text-xs shadow-sm dark:border-stone-700 dark:bg-stone-900/95">
                <p className="font-medium">{row.t} s</p>
                <p>{row.requests} requests</p>
                <p>{row.errors} errors</p>
                <p>p95 {row.p95_ms} ms</p>
                {activeFaults.map((f) => (
                  <p key={f.label} className="text-stone-600 dark:text-stone-400">
                    fault: {f.label}
                  </p>
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      <section className="space-y-2">
        <h3 className="font-semibold">Invariants</h3>
        <ul className="divide-y divide-stone-200 rounded-lg border border-stone-200 text-sm dark:divide-stone-800 dark:border-stone-800">
          {report.invariants.map((i) => (
            <li key={i.name} className="p-3">
              <p className="flex items-center gap-2">
                <span className={i.status === "pass" ? "text-emerald-600" : "text-red-600"} aria-hidden>
                  {i.status === "pass" ? "✓" : "✗"}
                </span>
                <span className="font-mono text-xs">{i.name}</span>
                <span className="text-xs font-medium">{i.status === "pass" ? "holds" : "violated"}</span>
              </p>
              <p className="mt-1 text-stone-600 dark:text-stone-400">{i.description}</p>
              {i.evidence && <p className="mt-1 text-red-700 dark:text-red-300">{i.evidence}</p>}
            </li>
          ))}
        </ul>
      </section>

      <details className="text-sm">
        <summary className="cursor-pointer font-semibold">By endpoint</summary>
        <table className="mt-2 w-full text-xs">
          <thead>
            <tr className="text-left text-stone-500">
              <th className="py-1">Endpoint</th>
              <th className="py-1 text-right">Requests</th>
              <th className="py-1 text-right">Errors</th>
              <th className="py-1 text-right">p95 ms</th>
              <th className="py-1 pl-4">Statuses</th>
            </tr>
          </thead>
          <tbody>
            {report.endpoints.map((e) => (
              <tr key={e.name} className="border-t border-stone-200 dark:border-stone-800">
                <td className="py-1 font-mono">{e.name}</td>
                <td className="py-1 text-right">{e.requests}</td>
                <td className="py-1 text-right">{e.errors}</td>
                <td className="py-1 text-right">{e.p95_ms}</td>
                <td className="py-1 pl-4">
                  {Object.entries(e.statuses)
                    .map(([s, c]) => `${s === "0" ? "no response" : s}: ${c}`)
                    .join(", ")}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>

      {(report.notes.length > 0 || report.provider) && (
        <div className="space-y-1 text-xs text-stone-500">
          {report.notes.map((n) => (
            <p key={n}>{n}</p>
          ))}
          {report.provider && (
            <p>
              Payment provider: {report.provider.charges} charges, {report.provider.replays} idempotent replays, {report.provider.errors} 503s, {report.provider.drops} dropped
              connections, {report.provider.webhooksSent} webhooks delivered.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
