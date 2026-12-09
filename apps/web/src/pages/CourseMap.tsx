import { Link, useParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { api, type CourseDetail } from "../api.ts";
import { Badge, Crumbs, ErrorState, Loading, timeAgo } from "../components/ui.tsx";
import { ChapterMeter, useLearnerLevel, useLearnerName, withName } from "../components/learner.tsx";
import { StartGuideLink } from "../components/Beginner.tsx";

export function CourseMap() {
  const { course = "" } = useParams();
  const q = useQuery({ queryKey: ["course", course], queryFn: () => api<CourseDetail>(`/courses/${course}`) });
  const name = useLearnerName();
  const level = useLearnerLevel();
  if (q.isLoading) return <Loading what="Loading course" />;
  if (q.error) return <ErrorState error={q.error} retry={() => q.refetch()} />;
  const c = q.data!;
  return (
    <div>
      <Crumbs items={[{ to: "/", label: "Home" }, { label: c.name }]} />
      <h1 className="text-2xl font-semibold tracking-tight">{c.name}</h1>
      <p className="mt-1 text-sm text-stone-500">
        About {c.estimated_weeks} weeks · {c.stages.length} chapters, each a lesson, a stage and recall notes
      </p>
      {c.has_start_guide && <StartGuideLink course={c.slug} prominent={level === "beginner"} />}
      <div className="mt-4 flex flex-wrap items-center gap-4 rounded-xl border border-stone-200 p-4 dark:border-stone-800">
        <div className="min-w-48 flex-1">
          <p className="text-sm">
            {c.overall_pct === 0 ? `Nothing done yet${withName(name)}. Chapter 1 is a gentle start.` : `${c.overall_pct}% of this project done${withName(name)}.`}
          </p>
          <div className="mt-2 h-2 w-full overflow-hidden rounded bg-stone-200 dark:bg-stone-800">
            <div className="h-full bg-emerald-500" style={{ width: `${c.overall_pct}%` }} />
          </div>
        </div>
        <Link to={`/courses/${c.slug}/recall`} className="rounded-md border border-stone-300 px-3 py-1.5 text-sm dark:border-stone-700">
          Recall notes for revision
        </Link>
      </div>
      <ol className="mt-6 space-y-3">
        {c.stages.map((s) => {
          const current = s.slug === c.current_stage;
          return (
            <li
              key={s.slug}
              className={`rounded-xl border p-4 ${current ? "border-stone-900 dark:border-stone-200" : "border-stone-200 dark:border-stone-800"} ${
                s.status === "locked" ? "opacity-60" : ""
              }`}
            >
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <span className="font-mono text-sm text-stone-500">{String(s.number).padStart(2, "0")}</span>
                <Link to={`/courses/${c.slug}/stages/${s.slug}`} className="font-semibold hover:underline">
                  {s.name}
                </Link>
                <Badge status={s.status} />
                {current && <span className="text-xs font-medium text-stone-700 dark:text-stone-300">current</span>}
                <span className="ml-auto text-xs text-stone-500">
                  {s.difficulty}
                  {s.repeat > 1 && ` · runs ${s.repeat}×`}
                  {s.attempts > 0 && ` · ${s.attempts} attempt${s.attempts === 1 ? "" : "s"}`}
                </span>
              </div>
              <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">
                {s.lesson && (
                  <Link to={`/courses/${c.slug}/lessons/${s.lesson.slug}`} className="text-stone-600 hover:underline dark:text-stone-400">
                    {s.lesson.completed ? "✓ " : ""}Lesson: {s.lesson.title} ({s.lesson.minutes} min)
                  </Link>
                )}
                {s.last_run && (
                  <span className="text-stone-500">
                    last run <Badge status={s.last_run.status} /> {timeAgo(s.last_run.started_at)}
                  </span>
                )}
              </div>
              <div className="mt-3">
                <ChapterMeter p={s.chapter} compact />
              </div>
              {s.status === "locked" && <p className="mt-1 text-xs text-stone-500">Unlocks when the previous stage passes. You can still read it.</p>}
            </li>
          );
        })}
      </ol>
      {c.gauntlets.length > 0 && (
        <section className="mt-10">
          <h2 className="text-lg font-semibold">Gauntlets</h2>
          <p className="text-sm text-stone-500">Load and injected failures against your whole service. Each one unlocks when every stage is passed; you can run it any time.</p>
          <ul className="mt-3 grid gap-3 md:grid-cols-2">
            {c.gauntlets.map((g) => (
              <li key={g.slug} className={`rounded-xl border p-4 ${g.unlocked ? "border-stone-300 dark:border-stone-700" : "border-stone-200 opacity-70 dark:border-stone-800"}`}>
                <div className="flex items-baseline gap-2">
                  <Link to={`/courses/${c.slug}/gauntlet/${g.slug}`} className="font-semibold hover:underline">
                    {g.name}
                  </Link>
                  {!g.unlocked && <span className="text-xs text-stone-500">🔒 after stage “{g.unlock_after}”</span>}
                  {g.last_run && (
                    <span className="ml-auto">
                      <Badge status={g.last_run.status} />
                    </span>
                  )}
                </div>
                <p className="mt-1 text-sm text-stone-600 dark:text-stone-400">{g.description}</p>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
