import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { run } from "@mdx-js/mdx";
import * as runtime from "react/jsx-runtime";
import { Mermaid } from "./Mermaid.tsx";
import { ErrorState } from "./ui.tsx";
import { useLearnerName, useTrack, withName } from "./learner.tsx";

function Pre(props: ComponentProps<"pre">) {
  const ref = useRef<HTMLPreElement>(null);
  const [copied, setCopied] = useState(false);
  return (
    <div className="group relative">
      <button
        type="button"
        onClick={() => {
          navigator.clipboard.writeText(ref.current?.innerText ?? "").then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1200);
          });
        }}
        className="absolute right-2 top-2 rounded border border-stone-300 bg-white/80 px-2 py-0.5 text-xs text-stone-600 opacity-0 transition group-hover:opacity-100 focus:opacity-100 dark:border-stone-700 dark:bg-stone-900/80 dark:text-stone-300"
        aria-label="Copy code"
      >
        {copied ? "Copied" : "Copy"}
      </button>
      <pre ref={ref} {...props} />
    </div>
  );
}

const CALLOUT: Record<string, string> = {
  info: "border-sky-300 bg-sky-50 dark:border-sky-800 dark:bg-sky-950/40",
  warn: "border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/30",
};
function Callout({ type = "info", title, children }: { type?: "info" | "warn"; title?: string; children: ReactNode }) {
  return (
    <aside className={`my-6 rounded-lg border-l-4 px-5 py-1 ${CALLOUT[type] ?? CALLOUT.info}`}>
      {title && <p className="font-semibold">{title}</p>}
      {children}
    </aside>
  );
}

function Details({ summary, children }: { summary: string; children: ReactNode }) {
  return (
    <details className="my-6 rounded-lg border border-stone-200 px-4 py-2 dark:border-stone-800">
      <summary className="cursor-pointer font-medium">{summary}</summary>
      {children}
    </details>
  );
}

/** Shown only to learners on that language's track; with no track known, both show, labelled. */
function TrackBlock({ language, label, children }: { language: string; label: string; children: ReactNode }) {
  const track = useTrack();
  if (track && track.language !== language) return null;
  if (track) return <>{children}</>;
  return (
    <div className="my-4 border-l-2 border-stone-300 pl-4 dark:border-stone-700">
      <p className="not-prose text-xs font-medium uppercase tracking-wide text-stone-500">{label}</p>
      {children}
    </div>
  );
}
const Java = ({ children }: { children: ReactNode }) => <TrackBlock language="java" label="Java + Spring Boot">{children}</TrackBlock>;
const Python = ({ children }: { children: ReactNode }) => <TrackBlock language="python" label="Python + Django">{children}</TrackBlock>;
const TypeScript = ({ children }: { children: ReactNode }) => <TrackBlock language="typescript" label="TypeScript">{children}</TrackBlock>;

/**
 * The few points worth saying out loud in an interview. Used sparingly (about
 * one per lesson), so it keeps its weight.
 */
function Interview({ children, title }: { children: ReactNode; title?: string }) {
  const name = useLearnerName();
  return (
    <aside className="my-6 rounded-lg border border-violet-300 bg-violet-50 px-5 py-1 dark:border-violet-800 dark:bg-violet-950/30">
      <p className="mt-3 flex items-center gap-2 text-sm font-semibold text-violet-900 dark:text-violet-200">
        <span className="rounded bg-violet-600 px-1.5 py-0.5 text-[10px] uppercase tracking-wider text-white">Interview</span>
        {title ?? `Worth saying out loud in an interview${withName(name)}`}
      </p>
      {children}
    </aside>
  );
}

function textOf(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  return "";
}

/** Lessons' "What interviewers probe" heading gets a quiet marker so the section stands out. */
function H2(props: ComponentProps<"h2">) {
  const text = textOf(props.children);
  if (text === "What interviewers probe" || text === "Interview focus") {
    return (
      <h2 {...props} className="flex items-center gap-2">
        {props.children}
        <span className="not-prose rounded bg-violet-600 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-white">Interview</span>
      </h2>
    );
  }
  return <h2 {...props} />;
}

function A(props: ComponentProps<"a">) {
  const external = props.href?.startsWith("http");
  return <a {...props} target={external ? "_blank" : undefined} rel={external ? "noreferrer" : undefined} />;
}

const components = { pre: Pre, a: A, h2: H2, Mermaid, Callout, Details, Java, Python, TypeScript, Interview };

/** Renders MDX compiled on the server (outputFormat: function-body). Lesson MDX is trusted, authored in-repo. */
export function Mdx({ code }: { code: string }) {
  const [Content, setContent] = useState<React.ComponentType<{ components: typeof components }> | null>(null);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => {
    let cancelled = false;
    run(code, { ...runtime, baseUrl: import.meta.url })
      .then((mod) => !cancelled && setContent(() => mod.default as never))
      .catch((e) => !cancelled && setError(e));
    return () => {
      cancelled = true;
    };
  }, [code]);
  if (error) return <ErrorState error={error} />;
  if (!Content) return null;
  return <Content components={components} />;
}
