import { useEffect, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type RunDetail, type StageDetail } from "../api.ts";
import { Mdx } from "../components/Mdx.tsx";
import { BuildWithAI } from "../components/BuildWithAI.tsx";
import { RunPanel, type RunPanelHandle } from "../components/RunPanel.tsx";
import { ResultView } from "../components/ResultView.tsx";
import { Badge, Crumbs, Empty, ErrorState, Loading, timeAgo } from "../components/ui.tsx";
import { ChapterMeter, TrackProvider, useLearnerLevel } from "../components/learner.tsx";

type Tab = "brief" | "run" | "results";

function PastRun({ id }: { id: string }) {
  const q = useQuery({ queryKey: ["run", id], queryFn: () => api<RunDetail>(`/runs/${id}`) });
  if (q.isLoading) return <Loading what="Loading run" />;
  if (q.error) return <ErrorState error={q.error} />;
  if (!q.data?.result) return <p className="text-sm text-stone-500">This run has no result (it is still running, or was interrupted).</p>;
  return (
    <div className="space-y-3">
      <ResultView result={q.data.result} />
      <a href={`/api/runs/${id}/log`} target="_blank" rel="noreferrer" className="text-sm underline">
        Full log
      </a>
      {q.data.git_sha && <span className="ml-3 font-mono text-xs text-stone-500">commit {q.data.git_sha.slice(0, 10)}</span>}
    </div>
  );
}

function Dispute({ course, stage }: { course: string; stage: string }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const m = useMutation({
    mutationFn: () => api(`/stages/${course}/${stage}/dispute`, { method: "POST", body: { note } }),
    onSuccess: () => {
      setOpen(false);
      qc.invalidateQueries({ queryKey: ["stage", course, stage] });
    },
  });
  if (!open)
    return (
      <button type="button" className="text-xs text-stone-500 underline" onClick={() => setOpen(true)}>
        Think the test is wrong? Mark this stage disputed
      </button>
    );
  return (
    <form
      className="space-y-2 rounded-lg border border-stone-200 p-3 text-sm dark:border-stone-800"
      onSubmit={(e) => {
        e.preventDefault();
        m.mutate();
      }}
    >
      <label className="block font-medium" htmlFor="dispute-note">
        What did the test get wrong? (This unlocks the next stage and is recorded.)
      </label>
      <textarea id="dispute-note" value={note} onChange={(e) => setNote(e.target.value)} rows={3} className="w-full rounded border border-stone-300 bg-transparent p-2 dark:border-stone-700" />
      {m.error && <p className="text-red-600">{(m.error as Error).message}</p>}
      <div className="flex gap-2">
        <button disabled={!note.trim() || m.isPending} className="rounded bg-amber-600 px-3 py-1 text-white disabled:opacity-50">
          Mark disputed
        </button>
        <button type="button" onClick={() => setOpen(false)} className="rounded border border-stone-300 px-3 py-1 dark:border-stone-700">
          Cancel
        </button>
      </div>
    </form>
  );
}

export function StagePage() {
  const { course = "", stage = "" } = useParams();
  const [params, setParams] = useSearchParams();
  const tab = (params.get("tab") as Tab) || "brief";
  const setTab = (t: Tab) => setParams((p) => (p.set("tab", t), p), { replace: true });
  const [selectedRun, setSelectedRun] = useState<string | null>(null);
  const runPanel = useRef<RunPanelHandle>(null);
  const q = useQuery({ queryKey: ["stage", course, stage], queryFn: () => api<StageDetail>(`/courses/${course}/stages/${stage}`) });
  const level = useLearnerLevel();

  // Keyboard: r runs the tests (spec 11), unless typing in a field.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (e.metaKey || e.ctrlKey || e.altKey || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName) || el.isContentEditable) return;
      if (e.key === "r") {
        e.preventDefault();
        setTab("run");
        setTimeout(() => runPanel.current?.start(), 0);
      }
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  });

  useEffect(() => setSelectedRun(null), [stage]);

  if (q.isLoading) return <Loading what="Loading stage" />;
  if (q.error) return <ErrorState error={q.error} retry={() => q.refetch()} />;
  const s = q.data!;
  const tabClass = (t: Tab) =>
    `border-b-2 px-3 py-2 text-sm ${tab === t ? "border-stone-900 font-medium dark:border-stone-100" : "border-transparent text-stone-500 hover:text-stone-900 dark:hover:text-stone-100"}`;

  return (
    <TrackProvider track={s.track}>
      <Crumbs items={[{ to: "/", label: "Home" }, { to: `/courses/${course}`, label: "Course" }, { label: `Stage ${s.number}` }]} />
      <div className="flex flex-wrap items-baseline gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">
          {s.number}. {s.name}
        </h1>
        <Badge status={s.status} />
      </div>
      <p className="mt-1 text-sm text-stone-500">
        <span className="font-mono">{s.slug}</span> · {s.difficulty}
        {s.repeat > 1 && ` · the test runs ${s.repeat} times and every run must pass`}
        {s.attempts > 0 && ` · ${s.attempts} attempt${s.attempts === 1 ? "" : "s"}`} · {s.track.name}
      </p>
      {level === "beginner" && s.beginner && (
        <details className="mt-3 max-w-[75ch] rounded-lg border border-stone-200 bg-stone-100/60 px-4 py-2 dark:border-stone-800 dark:bg-stone-900/50">
          <summary className="cursor-pointer select-none text-sm font-medium text-stone-700 marker:text-stone-400 dark:text-stone-300">Steps to get this passing</summary>
          <div className="prose prose-stone prose-sm dark:prose-invert mt-2 max-w-none prose-h2:mb-1 prose-h2:mt-5 prose-h2:text-base prose-h2:first:mt-0">
            <Mdx code={s.beginner.code} />
          </div>
        </details>
      )}
      <div className="mt-3">
        <ChapterMeter p={s.chapter} />
      </div>
      {s.status === "locked" && (
        <p className="mt-3 rounded border border-stone-300 p-3 text-sm dark:border-stone-700">
          This stage unlocks when {s.prev ? <Link className="underline" to={`/courses/${course}/stages/${s.prev.slug}`}>{s.prev.name}</Link> : "the previous stage"} passes.
          You can read it and run it now; passing it will not count until then.
        </p>
      )}
      {s.status === "disputed" && s.dispute_note && <p className="mt-3 rounded border border-amber-300 p-3 text-sm dark:border-amber-800">Disputed: {s.dispute_note}</p>}

      <div className="mt-6 flex gap-1 border-b border-stone-200 dark:border-stone-800" role="tablist">
        <button role="tab" aria-selected={tab === "brief"} className={tabClass("brief")} onClick={() => setTab("brief")}>
          Brief
        </button>
        <button role="tab" aria-selected={tab === "run"} className={tabClass("run")} onClick={() => setTab("run")}>
          Run
        </button>
        <button role="tab" aria-selected={tab === "results"} className={tabClass("results")} onClick={() => setTab("results")}>
          Results {s.runs.length > 0 && <span className="text-xs text-stone-400">({s.runs.length})</span>}
        </button>
      </div>

      <div className="mt-6">
        <div hidden={tab !== "brief"}>
          <BuildWithAI course={course} stage={stage} />
          {s.lesson && (
            <p className="mb-6 rounded-lg bg-stone-100 p-3 text-sm dark:bg-stone-900">
              Read first:{" "}
              <Link className="font-medium underline" to={`/courses/${course}/lessons/${s.lesson.slug}`}>
                {s.lesson.title}
              </Link>{" "}
              ({s.lesson.minutes} min)
            </p>
          )}
          <article className="prose prose-stone dark:prose-invert max-w-[75ch]">
            <Mdx code={s.brief_code} />
          </article>
        </div>
        <div hidden={tab !== "run"}>
          <RunPanel ref={runPanel} course={course} stage={stage} activeRunId={s.active_run_id} />
        </div>
        <div hidden={tab !== "results"} className="space-y-4">
          {s.runs.length === 0 ? (
            <Empty>No runs yet. Press Run, or run `forge test` in your workspace.</Empty>
          ) : (
            <div className="grid gap-6 md:grid-cols-[14rem_1fr]">
              <ul className="space-y-1 text-sm">
                {s.runs.map((r) => (
                  <li key={r.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedRun(r.id)}
                      className={`flex w-full items-center justify-between rounded px-2 py-1 text-left ${
                        (selectedRun ?? s.runs[0]!.id) === r.id ? "bg-stone-200 dark:bg-stone-800" : "hover:bg-stone-100 dark:hover:bg-stone-900"
                      }`}
                    >
                      <span>{timeAgo(r.started_at)}</span>
                      <Badge status={r.status} />
                    </button>
                  </li>
                ))}
              </ul>
              <div className="min-w-0">
                <PastRun id={selectedRun ?? s.runs[0]!.id} />
              </div>
            </div>
          )}
          <Dispute course={course} stage={stage} />
        </div>
      </div>

      <div className="mt-10 flex justify-between border-t border-stone-200 pt-4 text-sm dark:border-stone-800">
        {s.prev ? <Link to={`/courses/${course}/stages/${s.prev.slug}`}>← {s.prev.name}</Link> : <span />}
        {s.next ? <Link to={`/courses/${course}/stages/${s.next.slug}`}>{s.next.name} →</Link> : <span />}
      </div>
    </TrackProvider>
  );
}
