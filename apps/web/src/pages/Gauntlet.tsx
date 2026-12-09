import { useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { api, type GauntletDetail, type RunDetail } from "../api.ts";
import { RunPanel, type RunPanelHandle } from "../components/RunPanel.tsx";
import { ResultView } from "../components/ResultView.tsx";
import { Badge, Crumbs, ErrorState, Loading, timeAgo } from "../components/ui.tsx";

function describeFault(f: GauntletDetail["faults"][number]) {
  const at = `${f.at / 1000} s`;
  switch (f.type) {
    case "latency":
      return `${at}: ${f.target} slows by ${f.ms} ms for ${(f.for as number) / 1000} s`;
    case "timeout":
      return `${at}: ${f.target} hangs for ${(f.for as number) / 1000} s`;
    case "reset_peer":
      return `${at}: ${f.target} connections are reset for ${(f.for as number) / 1000} s`;
    case "kill_service":
      return `${at}: your service is killed, restarted after ${(f.restart_after as number) / 1000} s`;
    case "kill_container":
      return `${at}: the ${f.target} container is killed, restarted after ${(f.restart_after as number) / 1000} s`;
    case "pause_container":
      return `${at}: the ${f.target} container is paused for ${(f.for as number) / 1000} s`;
    default:
      return `${at}: ${f.type}`;
  }
}

function PastRun({ id }: { id: string }) {
  const q = useQuery({ queryKey: ["run", id], queryFn: () => api<RunDetail>(`/runs/${id}`) });
  if (q.isLoading) return <Loading what="Loading report" />;
  if (q.error) return <ErrorState error={q.error} />;
  if (!q.data?.result) return <p className="text-sm text-stone-500">This run has no report (still running, or interrupted).</p>;
  return <ResultView result={q.data.result} />;
}

export function GauntletPage() {
  const { course = "", scenario = "" } = useParams();
  const q = useQuery({ queryKey: ["gauntlet", course, scenario], queryFn: () => api<GauntletDetail>(`/courses/${course}/gauntlets/${scenario}`) });
  const [selected, setSelected] = useState<string | null>(null);
  const panel = useRef<RunPanelHandle>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (e.metaKey || e.ctrlKey || e.altKey || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName)) return;
      if (e.key === "r") {
        e.preventDefault();
        panel.current?.start();
      }
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);
  if (q.isLoading) return <Loading what="Loading gauntlet" />;
  if (q.error) return <ErrorState error={q.error} retry={() => q.refetch()} />;
  const g = q.data!;
  return (
    <div className="space-y-8">
      <div>
        <Crumbs items={[{ to: "/", label: "Home" }, { to: `/courses/${course}`, label: "Course" }, { label: `Gauntlet: ${g.name}` }]} />
        <h1 className="text-2xl font-semibold tracking-tight">{g.name}</h1>
        <p className="mt-2 max-w-[75ch] text-stone-700 dark:text-stone-300">{g.description}</p>
        {!g.unlocked && (
          <p className="mt-3 rounded border border-stone-300 p-3 text-sm dark:border-stone-700">
            🔒 Unlocks when every stage up to{" "}
            <Link className="underline" to={`/courses/${course}/stages/${g.unlock_after.slug}`}>
              {g.unlock_after.name}
            </Link>{" "}
            is passed. You can still run it to see where your service stands.
          </p>
        )}
      </div>

      <div className="grid gap-6 md:grid-cols-3">
        <section className="space-y-2 text-sm">
          <h2 className="font-semibold">SLO</h2>
          <p>p99 latency ≤ {g.slo.p99_ms} ms</p>
          <p>Error rate ≤ {g.slo.error_rate_max * 100}% (5xx or no response)</p>
          <h2 className="pt-2 font-semibold">Load</h2>
          <p>
            {g.load.vus} customers at once for {g.load.duration / 1000} s, across {g.setup.slots} slot{g.setup.slots > 1 ? "s" : ""} of {g.setup.capacity} seats: each one looks, holds, pays and waits for the
            payment.
          </p>
        </section>
        <section className="space-y-2 text-sm">
          <h2 className="font-semibold">Faults on schedule</h2>
          <ul className="list-disc space-y-1 pl-5">
            {g.faults.map((f, i) => (
              <li key={i}>{describeFault(f)}</li>
            ))}
            {g.payment_faults && <li>The payment provider fails, drops, delays, declines and duplicates webhooks at random throughout (fixed seed).</li>}
          </ul>
        </section>
        <section className="space-y-2 text-sm">
          <h2 className="font-semibold">Must hold</h2>
          <ul className="space-y-2">
            {g.invariants.list.map((i) => (
              <li key={i.name}>
                <span className="font-mono text-xs">{i.name}</span>
                <br />
                <span className="text-stone-600 dark:text-stone-400">{i.description}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Run</h2>
        <RunPanel ref={panel} kind="gauntlet" course={course} stage={scenario} activeRunId={g.active_run_id} onFinished={() => q.refetch()} />
      </section>

      {g.runs.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-lg font-semibold">Past reports</h2>
          <div className="grid gap-6 md:grid-cols-[12rem_1fr]">
            <ul className="space-y-1 text-sm">
              {g.runs.map((r) => (
                <li key={r.id}>
                  <button
                    type="button"
                    onClick={() => setSelected(r.id)}
                    className={`flex w-full items-center justify-between rounded px-2 py-1 ${(selected ?? g.runs[0]!.id) === r.id ? "bg-stone-200 dark:bg-stone-800" : "hover:bg-stone-100 dark:hover:bg-stone-900"}`}
                  >
                    <span>{timeAgo(r.started_at)}</span>
                    <Badge status={r.status} />
                  </button>
                </li>
              ))}
            </ul>
            <div className="min-w-0">
              <PastRun id={selected ?? g.runs[0]!.id} />
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
