import { useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type LessonDetail, type Settings } from "../api.ts";
import { Mdx } from "../components/Mdx.tsx";
import { Crumbs, ErrorState, Loading } from "../components/ui.tsx";
import { ChapterMeter, TrackProvider, chapterGreeting, useLearnerLevel, useLearnerName, withName } from "../components/learner.tsx";
import { PrimerBox } from "../components/Beginner.tsx";
import type { InterviewSignal } from "../api.ts";

const FONT: Record<Settings["reading_font_size"], string> = { sm: "prose-sm", md: "prose-base", lg: "prose-lg" };

export function LessonPage() {
  const { course = "", lesson = "" } = useParams();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["lesson", course, lesson], queryFn: () => api<LessonDetail>(`/courses/${course}/lessons/${lesson}`) });
  const settings = useQuery({ queryKey: ["settings"], queryFn: () => api<Settings>("/settings") });
  const save = useMutation({
    mutationFn: (body: { scroll_pct: number; completed?: boolean }) =>
      api<{ completed_at: string | null }>(`/courses/${course}/lessons/${lesson}/progress`, { method: "PUT", body }),
    onSuccess: (r) => {
      if (r.completed_at) {
        qc.invalidateQueries({ queryKey: ["course", course] });
        qc.invalidateQueries({ queryKey: ["lesson", course, lesson] });
        qc.setQueryData<LessonDetail>(["lesson", course, lesson], (old) => (old ? { ...old, progress: { ...old.progress, completed_at: r.completed_at } } : old));
      }
    },
  });
  const name = useLearnerName();
  const level = useLearnerLevel();
  const recall = useMutation({
    mutationFn: (reviewed: boolean) => api<{ recall_reviewed_at: string | null }>(`/courses/${course}/lessons/${lesson}/recall`, { method: "PUT", body: { reviewed } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["lesson", course, lesson] });
      qc.invalidateQueries({ queryKey: ["course", course] });
      qc.invalidateQueries({ queryKey: ["recall", course] });
      qc.invalidateQueries({ queryKey: ["catalog"] });
    },
  });
  const [pct, setPct] = useState(0);
  const restored = useRef(false);
  const lastSaved = useRef(0);

  // Restore the saved reading position once the content has rendered.
  useEffect(() => {
    if (!q.data || restored.current) return;
    restored.current = true;
    const target = q.data.progress.scroll_pct;
    if (target > 2 && target < 98) {
      setTimeout(() => {
        const max = document.documentElement.scrollHeight - innerHeight;
        scrollTo({ top: (max * target) / 100 });
      }, 300);
    }
  }, [q.data]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onScroll = () => {
      const max = document.documentElement.scrollHeight - innerHeight;
      const p = max > 0 ? Math.min(100, Math.round((scrollY / max) * 100)) : 100;
      setPct(p);
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (Math.abs(p - lastSaved.current) >= 5 || p >= 98) {
          lastSaved.current = p;
          save.mutate({ scroll_pct: p, completed: p >= 98 ? true : undefined });
        }
      }, 800);
    };
    addEventListener("scroll", onScroll, { passive: true });
    return () => {
      removeEventListener("scroll", onScroll);
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [course, lesson]);

  if (q.isLoading) return <Loading what="Loading lesson" />;
  if (q.error) return <ErrorState error={q.error} retry={() => q.refetch()} />;
  const l = q.data!;
  const completed = !!l.progress.completed_at;
  return (
    <TrackProvider track={l.track}>
      <div className="fixed left-0 right-0 top-0 z-20 h-0.5 bg-transparent">
        <div className="h-full bg-emerald-500 transition-[width]" style={{ width: `${pct}%` }} />
      </div>
      <Crumbs
        items={[
          { to: "/", label: "Home" },
          { to: `/courses/${course}`, label: "Course" },
          ...(l.stage ? [{ to: `/courses/${course}/stages/${l.stage.slug}`, label: `Stage ${l.stage.number}` }] : []),
          { label: "Lesson" },
        ]}
      />
      {l.stage && l.chapter && (
        <div className="mx-auto mb-6 max-w-[70ch] rounded-xl border border-stone-200 p-4 dark:border-stone-800">
          <p className="text-sm text-stone-700 dark:text-stone-300">{chapterGreeting(name, l.stage.number, l.chapter, level)}</p>
          <div className="mt-3">
            <ChapterMeter p={l.chapter} />
          </div>
        </div>
      )}
      <article className={`prose prose-stone dark:prose-invert mx-auto max-w-[70ch] ${FONT[settings.data?.reading_font_size ?? "md"]}`}>
        <p className="not-prose text-sm text-stone-500">
          {l.stage ? `Chapter ${l.stage.number} · ` : ""}
          {l.minutes} min read{completed && " · ✓ read"} · {l.track.name}
        </p>
        <h1>{l.title}</h1>
        <p className="lead">{l.summary}</p>
        {l.interview_signal && <SignalLine s={l.interview_signal} />}
        {!l.beginner && <Mdx code={l.code} />}
      </article>
      {l.beginner && (
        <>
          <PrimerBox code={l.beginner.code} level={level} proseSize={FONT[settings.data?.reading_font_size ?? "md"]} className="mx-auto mb-8 max-w-[70ch]" />
          <article className={`prose prose-stone dark:prose-invert mx-auto max-w-[70ch] ${FONT[settings.data?.reading_font_size ?? "md"]}`}>
            <Mdx code={l.code} />
          </article>
        </>
      )}

      {l.recall && (
        <section id="recall" className="mx-auto mt-12 max-w-[70ch] rounded-xl border-2 border-emerald-300 bg-emerald-50/50 p-6 dark:border-emerald-900 dark:bg-emerald-950/20">
          <p className="text-xs font-semibold uppercase tracking-wider text-emerald-800 dark:text-emerald-400">Recall notes</p>
          <h2 className="mt-1 text-lg font-semibold">The chapter in two minutes{withName(name)}</h2>
          <p className="mt-1 text-sm text-stone-600 dark:text-stone-400">{l.recall.gist}</p>
          <div className={`prose prose-stone dark:prose-invert mt-4 max-w-none ${FONT[settings.data?.reading_font_size ?? "md"]}`}>
            <Mdx code={l.recall.code} />
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-3 text-sm">
            {l.progress.recall_reviewed_at ? (
              <>
                <span className="text-emerald-700 dark:text-emerald-400">✓ Gone through</span>
                <button type="button" className="text-xs text-stone-500 underline" onClick={() => recall.mutate(false)}>
                  Undo
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => recall.mutate(true)}
                disabled={recall.isPending}
                className="rounded-md bg-emerald-700 px-3 py-1.5 font-medium text-white hover:bg-emerald-600 disabled:opacity-50"
              >
                I've gone through these
              </button>
            )}
            <Link to={`/courses/${course}/recall`} className="text-stone-600 underline dark:text-stone-400">
              All recall notes
            </Link>
          </div>
        </section>
      )}

      <div className="mx-auto mt-10 flex max-w-[70ch] flex-wrap items-center gap-3 border-t border-stone-200 pt-6 dark:border-stone-800">
        {!completed && (
          <button
            type="button"
            onClick={() => save.mutate({ scroll_pct: 100, completed: true })}
            className="rounded-md border border-stone-300 px-4 py-2 text-sm dark:border-stone-700"
          >
            Mark as read
          </button>
        )}
        {l.stage && (
          <Link
            to={`/courses/${course}/stages/${l.stage.slug}`}
            className="rounded-md bg-stone-900 px-4 py-2 text-sm font-medium text-white hover:bg-stone-700 dark:bg-stone-100 dark:text-stone-900"
          >
            Go to stage {l.stage.number}: {l.stage.name} →
          </Link>
        )}
        {l.next_lesson && l.stage?.status === "passed" && (
          <Link to={`/courses/${course}/lessons/${l.next_lesson.slug}`} className="text-sm text-stone-600 underline dark:text-stone-400">
            Next chapter: {l.next_lesson.title}
          </Link>
        )}
      </div>
    </TrackProvider>
  );
}

/** One quiet line: where candidates report being asked about this, with the source. */
function SignalLine({ s }: { s: InterviewSignal }) {
  const names = s.companies.map((c) => c.name);
  const list = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0];
  return (
    <p className="not-prose -mt-2 mb-6 text-sm text-stone-500">
      <span className="mr-1.5 inline-block rounded bg-violet-100 px-1.5 py-0.5 text-[11px] font-medium text-violet-800 dark:bg-violet-950 dark:text-violet-300">Asked in interviews</span>
      “{s.label}” is reported by candidates at {list}.{" "}
      <a href={s.companies[0]!.source_url} target="_blank" rel="noreferrer" className="underline">
        Source
      </a>
    </p>
  );
}
