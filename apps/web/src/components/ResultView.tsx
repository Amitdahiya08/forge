import { useState } from "react";
import type { RunResult } from "../api.ts";
import { GauntletReport } from "./GauntletReport.tsx";

function Json({ value }: { value: unknown }) {
  const text = typeof value === "string" ? value : JSON.stringify(value, null, 2);
  return <pre className="mt-1 max-h-72 overflow-auto rounded bg-stone-100 p-2 text-xs dark:bg-stone-900">{text ?? "—"}</pre>;
}

function TestRow({ t, open: initiallyOpen }: { t: RunResult["tests"][number]; open: boolean }) {
  const [open, setOpen] = useState(initiallyOpen);
  const icon = t.status === "pass" ? "✓" : t.status === "fail" ? "✗" : "–";
  const colour = t.status === "pass" ? "text-emerald-600" : t.status === "fail" ? "text-red-600" : "text-stone-400";
  const expandable = !!(t.message || t.exchange || t.notes?.length);
  return (
    <li className="border-b border-stone-200 py-2 last:border-0 dark:border-stone-800">
      <button
        type="button"
        disabled={!expandable}
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-baseline gap-2 text-left disabled:cursor-default"
        aria-expanded={open}
      >
        <span className={`font-mono ${colour}`}>{icon}</span>
        <span className="font-mono text-sm">{t.stage}</span>
        <span className="text-xs text-stone-500">
          {t.status === "skipped" && "skipped (an earlier check failed)"}
          {t.status === "pass" && t.attempts && t.attempts > 1 && `${t.attempts}/${t.attempts} runs`}
          {t.status === "fail" && t.attempts && t.attempts > 1 && `failed on run ${t.attempt} of ${t.attempts}`}
          {t.duration_ms !== undefined && t.status !== "skipped" && ` · ${(t.duration_ms / 1000).toFixed(1)} s`}
        </span>
        {expandable && <span className="ml-auto text-xs text-stone-400">{open ? "hide" : "details"}</span>}
      </button>
      {open && (
        <div className="mt-2 space-y-3 pl-6 text-sm">
          {t.message && <p className="whitespace-pre-wrap">{t.message}</p>}
          {t.exchange && (
            <div className="grid gap-3 md:grid-cols-2">
              <div>
                <p className="text-xs font-medium uppercase tracking-wide text-stone-500">Request</p>
                <p className="mt-1 font-mono text-xs">
                  {t.exchange.request.method} {t.exchange.request.url}
                </p>
                {t.exchange.request.body !== undefined && <Json value={t.exchange.request.body} />}
              </div>
              <div>
                <p className="text-xs font-medium uppercase tracking-wide text-stone-500">Response</p>
                {t.exchange.response ? (
                  <>
                    <p className="mt-1 font-mono text-xs">
                      {t.exchange.response.status}
                      {t.exchange.response.duration_ms !== undefined && ` · ${t.exchange.response.duration_ms} ms`}
                    </p>
                    <Json value={t.exchange.response.body} />
                  </>
                ) : (
                  <p className="mt-1 text-xs text-red-600">{t.exchange.error ?? "no response"}</p>
                )}
              </div>
            </div>
          )}
          {t.notes?.map((n, i) => (
            <p key={i} className="rounded border-l-4 border-sky-400 bg-sky-50 px-3 py-2 dark:bg-sky-950/40">
              {n}
            </p>
          ))}
        </div>
      )}
    </li>
  );
}

export function ResultView({ result }: { result: RunResult }) {
  const firstFail = result.tests.findIndex((t) => t.status === "fail");
  return (
    <div className="min-w-0 space-y-4">
      {result.status === "pass" && (
        <div className="rounded-lg border border-emerald-300 bg-emerald-50 p-4 dark:border-emerald-800 dark:bg-emerald-950/40">
          <p className="font-semibold text-emerald-900 dark:text-emerald-200">Passed</p>
          <p className="text-sm text-emerald-900/80 dark:text-emerald-200/80">
            {result.kind === "gauntlet"
              ? `Every invariant held and the SLO was met (${(result.duration_ms / 1000).toFixed(1)} s).`
              : `${result.target} and every earlier stage that ran passed in ${(result.duration_ms / 1000).toFixed(1)} s.`}
          </p>
        </div>
      )}
      {result.status === "fail" && (
        <div className="rounded-lg border border-red-300 bg-red-50 p-4 dark:border-red-900 dark:bg-red-950/40">
          <p className="font-semibold text-red-900 dark:text-red-200">
            {result.build?.status === "fail"
              ? "Failed: your code did not build"
              : result.summary?.includes("healthy")
                ? "Failed: your service did not start"
                : "Failed: your service did not do what the brief asks"}
          </p>
          <p className="text-sm text-red-900/80 dark:text-red-200/80">{result.summary ?? "Open the failing check below for what was expected and the exact request and response."}</p>
        </div>
      )}
      {result.status === "error" && result.error && (
        <div role="alert" className="rounded-lg border-2 border-amber-400 bg-amber-50 p-4 dark:border-amber-700 dark:bg-amber-950/40">
          <p className="font-semibold text-amber-900 dark:text-amber-200">Forge could not run the tests</p>
          <p className="mt-1 text-sm text-amber-950 dark:text-amber-100">{result.error.message}</p>
          <p className="mt-3 text-sm">
            <span className="font-semibold">How to fix: </span>
            {result.error.fix}
          </p>
          <p className="mt-2 text-xs text-amber-800/80 dark:text-amber-300/70">This is not a problem with your code. Nothing was graded. ({result.error.code})</p>
        </div>
      )}
      {result.status === "cancelled" && <div className="rounded-lg border border-stone-300 p-4 text-sm dark:border-stone-700">Run cancelled.</div>}

      {result.build?.status === "fail" && (
        <div>
          <p className="text-sm font-medium">Build output</p>
          <pre className="mt-1 max-h-96 overflow-auto rounded bg-stone-900 p-3 text-xs text-stone-100">{result.build.output_tail}</pre>
        </div>
      )}
      {result.build && result.build.status !== "fail" && (
        <p className="text-xs text-stone-500">
          Build: {result.build.status}
          {result.build.reason ? ` (${result.build.reason})` : result.build.duration_ms ? ` in ${(result.build.duration_ms / 1000).toFixed(1)} s` : ""}
        </p>
      )}

      {result.gauntlet && <GauntletReport report={result.gauntlet} />}

      {result.tests.length > 0 && !result.gauntlet && (
        <ul className="rounded-lg border border-stone-200 px-4 dark:border-stone-800">
          {result.tests.map((t, i) => (
            <TestRow key={t.stage + i} t={t} open={i === firstFail || (firstFail < 0 && !!t.notes?.length)} />
          ))}
        </ul>
      )}

      {result.service_output_tail && (
        <details className="text-sm" open={result.tests.some((t) => /healthy|exited/.test(t.message ?? ""))}>
          <summary className="cursor-pointer text-stone-600 dark:text-stone-400">Last output from your service</summary>
          <pre className="mt-1 max-h-96 overflow-auto rounded bg-stone-900 p-3 text-xs text-stone-100">{result.service_output_tail}</pre>
        </details>
      )}
    </div>
  );
}
