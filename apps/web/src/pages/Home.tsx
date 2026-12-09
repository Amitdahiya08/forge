import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { api, type CatalogEntry, type Health, type Settings } from "../api.ts";
import { Empty, ErrorState, Loading } from "../components/ui.tsx";
import { timeOfDayGreeting, useLearnerName } from "../components/learner.tsx";
import { LevelPrompt, StartGuideLink } from "../components/Beginner.tsx";

function ProjectCard({ p }: { p: CatalogEntry }) {
  const locked = p.status === "locked";
  const pct = p.progress?.overall_pct ?? 0;
  return (
    <li
      className={`flex flex-col rounded-xl border p-5 ${
        locked ? "border-stone-200 bg-stone-100/50 dark:border-stone-800 dark:bg-stone-900/40" : "border-stone-300 bg-white dark:border-stone-700 dark:bg-stone-900"
      }`}
    >
      <div className="flex items-center gap-2 text-xs uppercase tracking-wide text-stone-500">
        <span>Project {p.order}</span>
        <span>·</span>
        <span>{p.weeks} weeks</span>
        {p.optional && <span className="rounded bg-stone-200 px-1.5 py-0.5 normal-case dark:bg-stone-800">optional</span>}
        <span className="ml-auto normal-case">
          {locked ? (
            <span className="inline-flex items-center gap-1 text-stone-500">
              <span aria-hidden>🔒</span> Locked
            </span>
          ) : (
            <span className="font-medium text-emerald-700 dark:text-emerald-400">Available</span>
          )}
        </span>
      </div>
      <h2 className="mt-2 text-lg font-semibold leading-snug">
        <Link to={`/projects/${p.slug}`} className="hover:underline">
          {p.name}
        </Link>
      </h2>
      <p className="mt-1 text-sm text-stone-600 dark:text-stone-400">{p.tagline}</p>
      <ul className="mt-3 flex flex-wrap gap-1.5" aria-label="Tech stack">
        {p.tech.slice(0, 6).map((t) => (
          <li key={t.name} className="rounded-full border border-stone-300 px-2 py-0.5 text-xs dark:border-stone-700">
            {t.name}
          </li>
        ))}
        {p.tech.length > 6 && <li className="px-1 text-xs text-stone-500">+{p.tech.length - 6} more</li>}
      </ul>
      <p className="mt-3 text-xs text-stone-500">
        {p.skills.length} skills · {p.stages.length > 1 ? `${p.stages.length} stages` : "stages to be specified"} · {p.tracks.join(" or ")}
      </p>
      <p className="mt-1 text-xs text-stone-500">
        {p.requires.length === 0 ? "No prerequisites" : `Needs project${p.requires.length > 1 ? "s" : ""} ${p.requires.join(" and ")}`}
        {p.order > 1 && p.requires.length > 0 && !p.requires.includes(p.order - 1) && ` · project ${p.order - 1} can be skipped`}
      </p>
      <div className="mt-auto pt-4">
        {p.progress ? (
          <>
            <div className="h-1.5 w-full overflow-hidden rounded bg-stone-200 dark:bg-stone-800">
              <div className="h-full bg-emerald-500" style={{ width: `${pct}%` }} />
            </div>
            <p className="mt-1 text-xs text-stone-500">
              {pct}% done · {p.progress.stages_passed} of {p.progress.stages_built} stages passed
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Link
                to={`/courses/${p.progress.course}/stages/${p.progress.current_stage}`}
                className="rounded-md bg-stone-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-stone-700 dark:bg-stone-100 dark:text-stone-900"
              >
                {p.progress.stages_passed === 0 ? "Start" : "Continue"}
              </Link>
              <Link to={`/projects/${p.slug}`} className="rounded-md border border-stone-300 px-3 py-1.5 text-sm dark:border-stone-700">
                Course overview
              </Link>
            </div>
          </>
        ) : (
          <div className="flex items-end justify-between gap-3">
            <p className="text-xs text-stone-500">{p.unlocks}</p>
            <Link to={`/projects/${p.slug}`} className="shrink-0 rounded-md border border-stone-300 px-3 py-1.5 text-sm dark:border-stone-700">
              See what you'll learn
            </Link>
          </div>
        )}
      </div>
    </li>
  );
}

export function Home() {
  const catalog = useQuery({ queryKey: ["catalog"], queryFn: () => api<CatalogEntry[]>("/catalog") });
  const health = useQuery({ queryKey: ["health"], queryFn: () => api<Health>("/health"), refetchInterval: 30_000 });
  const problems = health.data?.checks.filter((c) => !c.ok && !c.optional) ?? [];
  const totalWeeks = catalog.data?.filter((p) => !p.optional).reduce((n, p) => n + p.weeks, 0);
  const name = useLearnerName();
  const settings = useQuery({ queryKey: ["settings"], queryFn: () => api<Settings>("/settings") });
  const s = settings.data;
  // Ask learners who onboarded before beginner mode for their level, once (D-026).
  const askLevel = !!s && s.onboarded && s.learner_level === null && !s.level_prompt_dismissed;
  // Beginners who have not started project 1 get a nudge to its start guide.
  const first = catalog.data?.find((p) => p.order === 1);
  const nudgeCourse = s?.learner_level === "beginner" && first?.progress && first.progress.overall_pct === 0 ? first.progress.course : null;
  const startGuide = useQuery({
    queryKey: ["start", nudgeCourse],
    queryFn: () => api<{ title: string }>(`/courses/${nudgeCourse}/start`),
    enabled: !!nudgeCourse,
    retry: false,
  });

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">
          {name ? `${timeOfDayGreeting()}, ${name}` : "Your year"}
        </h1>
        {catalog.data && (
          <p className="mt-1 text-sm text-stone-500">
            {catalog.data.length} projects building one system, Slot, from first endpoint to production. About {totalWeeks} weeks of planned work, plus one optional project.
          </p>
        )}
      </div>

      {askLevel && <LevelPrompt />}
      {nudgeCourse && startGuide.data && (
        <div>
          <StartGuideLink course={nudgeCourse} prominent />
        </div>
      )}

      {problems.length > 0 && (
        <div role="alert" className="rounded-lg border-2 border-amber-400 bg-amber-50 p-4 text-sm dark:border-amber-700 dark:bg-amber-950/40">
          <p className="font-semibold">Fix before running tests</p>
          <ul className="mt-2 space-y-1">
            {problems.map((p) => (
              <li key={p.name}>
                <span className="font-medium">{p.name.replace("_", " ")}</span>: {p.detail} {p.fix && <span className="text-stone-600 dark:text-stone-300">({p.fix})</span>}
              </li>
            ))}
          </ul>
          <Link to="/settings" className="mt-2 inline-block underline">
            Open settings
          </Link>
        </div>
      )}

      {catalog.isLoading && <Loading what="Loading projects" />}
      {catalog.error && <ErrorState error={catalog.error} retry={() => catalog.refetch()} />}
      {catalog.data?.length === 0 && <Empty>No projects in content/catalog.yml.</Empty>}
      {catalog.data && (
        <ol className="grid gap-4 md:grid-cols-2">
          {catalog.data.map((p) => (
            <ProjectCard key={p.slug} p={p} />
          ))}
        </ol>
      )}

      <p className="text-xs text-stone-500">Review cards, weekly hours and the tutor arrive in later milestones (M2, M3).</p>
    </div>
  );
}
