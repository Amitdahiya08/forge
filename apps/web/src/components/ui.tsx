import type { ReactNode } from "react";
import { Link } from "react-router";
import type { StageStatus } from "@forge/shared";

export function Loading({ what = "Loading" }: { what?: string }) {
  return <div className="animate-pulse py-10 text-sm text-stone-500">{what}…</div>;
}

export function ErrorState({ error, retry }: { error: unknown; retry?: () => void }) {
  const message = error instanceof Error ? error.message : String(error);
  return (
    <div role="alert" className="my-6 rounded-lg border border-red-300 bg-red-50 p-4 text-sm text-red-900 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200">
      <p className="font-medium">Something went wrong</p>
      <p className="mt-1">{message}</p>
      {retry && (
        <button onClick={retry} className="mt-3 rounded border border-red-400 px-3 py-1 hover:bg-red-100 dark:hover:bg-red-900/40">
          Try again
        </button>
      )}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="rounded-lg border border-dashed border-stone-300 p-6 text-sm text-stone-500 dark:border-stone-700">{children}</div>;
}

const STATUS_STYLE: Record<string, string> = {
  passed: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300",
  pass: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300",
  in_progress: "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300",
  available: "bg-stone-200 text-stone-800 dark:bg-stone-800 dark:text-stone-200",
  locked: "bg-stone-100 text-stone-400 dark:bg-stone-900 dark:text-stone-500",
  disputed: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
  fail: "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300",
  error: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-300",
  running: "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300",
  cancelled: "bg-stone-200 text-stone-600 dark:bg-stone-800 dark:text-stone-400",
};
const STATUS_LABEL: Record<string, string> = {
  in_progress: "in progress",
  error: "harness error",
};

export function Badge({ status }: { status: StageStatus | string }) {
  return (
    <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_STYLE[status] ?? STATUS_STYLE.available}`}>
      {STATUS_LABEL[status] ?? status}
    </span>
  );
}

export function Crumbs({ items }: { items: { to?: string; label: string }[] }) {
  return (
    <nav className="mb-4 text-sm text-stone-500" aria-label="Breadcrumb">
      {items.map((it, i) => (
        <span key={i}>
          {i > 0 && <span className="mx-1.5">/</span>}
          {it.to ? (
            <Link className="hover:text-stone-900 hover:underline dark:hover:text-stone-100" to={it.to}>
              {it.label}
            </Link>
          ) : (
            <span className="text-stone-700 dark:text-stone-300">{it.label}</span>
          )}
        </span>
      ))}
    </nav>
  );
}

export function timeAgo(iso: string | null | undefined) {
  if (!iso) return "";
  const s = Math.round((Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString();
}
