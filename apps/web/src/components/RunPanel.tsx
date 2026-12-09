import { useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api, ApiError, type RunResult } from "../api.ts";
import { ResultView } from "./ResultView.tsx";

const PREFIX = /^\[(env|build|service|stage:[^\]]+|gauntlet)\]/;
const PREFIX_STYLE: Record<string, string> = {
  env: "text-cyan-400",
  build: "text-yellow-300",
  service: "text-stone-500",
  gauntlet: "text-orange-300",
};

function LogLine({ line }: { line: string }) {
  const m = PREFIX.exec(line);
  const tag = m?.[1];
  const rest = m ? line.slice(m[0].length) : line;
  const style = tag ? (PREFIX_STYLE[tag] ?? "text-fuchsia-300") : "";
  const hot = /FAILED|ERROR/.test(rest) ? "text-red-400" : / passed| healthy|succeeded/.test(rest) ? "text-emerald-400" : tag === "service" ? "text-stone-400" : "";
  return (
    <div className="log-line">
      {m && <span className={style}>{m[0]}</span>}
      <span className={hot}>{rest}</span>
    </div>
  );
}

export interface RunPanelHandle {
  start(): void;
}

export function RunPanel({
  course,
  stage,
  activeRunId,
  ref,
  onFinished,
  kind = "stage",
}: {
  course: string;
  /** Stage slug, or the scenario slug when kind is "gauntlet". */
  stage: string;
  activeRunId: string | null;
  ref?: Ref<RunPanelHandle>;
  onFinished?: () => void;
  kind?: "stage" | "gauntlet";
}) {
  const qc = useQueryClient();
  const [runId, setRunId] = useState<string | null>(null);
  const [lines, setLines] = useState<string[]>([]);
  const [result, setResult] = useState<RunResult | null>(null);
  const [running, setRunning] = useState(false);
  const [only, setOnly] = useState(false);
  const [problem, setProblem] = useState<{ message: string; activeId?: string } | null>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const esRef = useRef<EventSource | null>(null);

  const attach = useCallback(
    (id: string) => {
      esRef.current?.close();
      setRunId(id);
      setLines([]);
      setResult(null);
      setRunning(true);
      setProblem(null);
      const es = new EventSource(`/api/runs/${id}/stream`);
      esRef.current = es;
      es.addEventListener("log", (e) => {
        const { line } = JSON.parse((e as MessageEvent).data);
        setLines((ls) => (ls.length > 5000 ? [...ls.slice(-4000), line] : [...ls, line]));
      });
      es.addEventListener("end", (e) => {
        const { result } = JSON.parse((e as MessageEvent).data);
        setResult(result);
        setRunning(false);
        es.close();
        qc.invalidateQueries({ queryKey: ["stage"] });
        qc.invalidateQueries({ queryKey: ["course"] });
        qc.invalidateQueries({ queryKey: ["courses"] });
        onFinished?.();
      });
      es.onerror = () => {
        if (es.readyState === EventSource.CLOSED) return;
        // Server restarted mid-run: stop retrying and say so.
        es.close();
        setRunning(false);
        setProblem({ message: "Lost the connection to the Forge server during the run. Reload the page to see the latest result." });
      };
    },
    [qc, onFinished],
  );

  useEffect(() => {
    if (activeRunId && !runId) attach(activeRunId);
  }, [activeRunId, runId, attach]);
  useEffect(() => () => esRef.current?.close(), []);

  useEffect(() => {
    const el = logRef.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [lines]);

  const start = useCallback(async () => {
    if (running) return;
    setProblem(null);
    try {
      const r = await api<{ id: string }>("/runs", {
        method: "POST",
        body: kind === "gauntlet" ? { kind, course, target: stage } : { kind, course, target: stage, only },
      });
      attach(r.id);
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        setProblem({ message: "Another run is already in progress.", activeId: e.body.active_run_id as string });
      } else setProblem({ message: (e as Error).message });
    }
  }, [running, course, stage, only, attach, kind]);

  useImperativeHandle(ref, () => ({ start }), [start]);

  const cancel = async () => {
    if (runId) await api(`/runs/${runId}/cancel`, { method: "POST" }).catch(() => {});
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={start}
          disabled={running}
          className="rounded-md bg-stone-900 px-4 py-2 text-sm font-medium text-white hover:bg-stone-700 disabled:opacity-50 dark:bg-stone-100 dark:text-stone-900 dark:hover:bg-stone-300"
        >
          {running ? "Running…" : kind === "gauntlet" ? "Run gauntlet" : "Run tests"} <kbd className="ml-1 text-xs opacity-60">r</kbd>
        </button>
        {running && (
          <button type="button" onClick={cancel} className="rounded-md border border-stone-300 px-3 py-2 text-sm dark:border-stone-700">
            Cancel
          </button>
        )}
        {kind === "stage" ? (
          <label className="flex items-center gap-2 text-sm text-stone-600 dark:text-stone-400">
            <input type="checkbox" checked={only} onChange={(e) => setOnly(e.target.checked)} disabled={running} />
            This stage only (skip earlier stages; does not mark the stage passed)
          </label>
        ) : null}
        <span className="text-xs text-stone-500">
          or run <code>{kind === "gauntlet" ? `forge gauntlet ${stage}` : "forge test"}</code> in your terminal
        </span>
      </div>

      {problem && (
        <div className="rounded border border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-800 dark:bg-amber-950/40">
          {problem.message}{" "}
          {problem.activeId && (
            <button className="underline" onClick={() => attach(problem.activeId!)}>
              Watch it
            </button>
          )}
        </div>
      )}

      {runId && (
        <div
          ref={logRef}
          onScroll={(e) => {
            const el = e.currentTarget;
            stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
          }}
          className="h-80 overflow-auto rounded-lg bg-stone-950 p-3 font-mono text-xs leading-5 text-stone-200"
          aria-live="polite"
          aria-label="Run output"
        >
          {lines.map((l, i) => (
            <LogLine key={i} line={l} />
          ))}
          {running && <div className="animate-pulse text-stone-500">▍</div>}
        </div>
      )}

      {result && <ResultView result={result} />}
      {!runId && !problem && (
        <p className="text-sm text-stone-500">
          {kind === "gauntlet"
            ? "Forge builds your service, starts it with a fresh database, runs the load with the faults on schedule, then checks every invariant. Output streams here; the report follows."
            : `Forge builds your service, starts it with a fresh database, and runs this stage's checks${only ? "" : " followed by every earlier stage's"}. Output streams here.`}
        </p>
      )}
    </div>
  );
}
