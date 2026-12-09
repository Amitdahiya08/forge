import { Link, useParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { api, type RecallIndex } from "../api.ts";
import { Mdx } from "../components/Mdx.tsx";
import { Crumbs, Empty, ErrorState, Loading } from "../components/ui.tsx";
import { TrackProvider, useLearnerName, withName } from "../components/learner.tsx";

/** Every chapter's recall notes on one page: revision before an interview. */
export function RecallPage() {
  const { course = "" } = useParams();
  const q = useQuery({ queryKey: ["recall", course], queryFn: () => api<RecallIndex>(`/courses/${course}/recall`) });
  const name = useLearnerName();
  if (q.isLoading) return <Loading what="Loading recall notes" />;
  if (q.error) return <ErrorState error={q.error} retry={() => q.refetch()} />;
  const r = q.data!;
  const written = r.chapters.filter((c) => c.recall);
  return (
    <TrackProvider track={r.track}>
      <Crumbs items={[{ to: "/", label: "Home" }, { to: `/courses/${course}`, label: r.name }, { label: "Recall notes" }]} />
      <h1 className="text-2xl font-semibold tracking-tight">Recall notes</h1>
      <p className="mt-1 max-w-[70ch] text-sm text-stone-500">
        Every chapter in two minutes{withName(name)}. Read them a few days after each chapter and again before an interview. The
        <span className="mx-1 rounded bg-violet-600 px-1 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-white">Interview</span>
        boxes are what to say out loud. Shown for {r.track.name}.
      </p>
      <nav className="mt-4 flex flex-wrap gap-2 text-sm" aria-label="Chapters">
        {written.map((c) => (
          <a key={c.number} href={`#ch-${c.number}`} className="rounded-full border border-stone-300 px-2.5 py-0.5 hover:bg-stone-100 dark:border-stone-700 dark:hover:bg-stone-900">
            {c.progress.recall_reviewed ? "✓ " : ""}
            {c.number}. {c.stage.name}
          </a>
        ))}
      </nav>
      {written.length === 0 && <Empty>No recall notes written for this course yet.</Empty>}
      <div className="mt-8 space-y-10">
        {written.map((c) => (
          <section key={c.number} id={`ch-${c.number}`} className="scroll-mt-16 border-t border-stone-200 pt-6 dark:border-stone-800">
            <p className="text-xs uppercase tracking-wider text-stone-500">Chapter {c.number}</p>
            <h2 className="text-lg font-semibold">
              {c.lesson ? (
                <Link to={`/courses/${course}/lessons/${c.lesson.slug}#recall`} className="hover:underline">
                  {c.lesson.title}
                </Link>
              ) : (
                c.stage.name
              )}
            </h2>
            <p className="mt-1 text-sm text-stone-600 dark:text-stone-400">{c.recall!.gist}</p>
            <div className="prose prose-stone prose-sm dark:prose-invert mt-3 max-w-[70ch]">
              <Mdx code={c.recall!.code} />
            </div>
          </section>
        ))}
      </div>
    </TrackProvider>
  );
}
