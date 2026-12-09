import { Link, useParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { api, ApiError, type CourseDetail, type Settings, type StartGuide } from "../api.ts";
import { Mdx } from "../components/Mdx.tsx";
import { Crumbs, Empty, ErrorState, Loading } from "../components/ui.tsx";
import { TrackProvider, useLearnerName, withName } from "../components/learner.tsx";

const FONT: Record<Settings["reading_font_size"], string> = { sm: "prose-sm", md: "prose-base", lg: "prose-lg" };

/** The course's beginner start guide (beginner/_start.mdx, D-026). */
export function StartPage() {
  const { course = "" } = useParams();
  const q = useQuery({ queryKey: ["start", course], queryFn: () => api<StartGuide>(`/courses/${course}/start`), retry: false });
  const detail = useQuery({ queryKey: ["course", course], queryFn: () => api<CourseDetail>(`/courses/${course}`) });
  const settings = useQuery({ queryKey: ["settings"], queryFn: () => api<Settings>("/settings") });
  const name = useLearnerName();
  const crumbs = <Crumbs items={[{ to: "/", label: "Home" }, { to: `/courses/${course}`, label: detail.data?.name ?? "Course" }, { label: "Start here" }]} />;
  if (q.isLoading) return <Loading what="Loading the start guide" />;
  if (q.error instanceof ApiError && q.error.status === 404)
    return (
      <div>
        {crumbs}
        <Empty>This course has no start guide yet. Chapter 1 is a gentle start; each lesson explains what it needs.</Empty>
      </div>
    );
  if (q.error) return <ErrorState error={q.error} retry={() => q.refetch()} />;
  const g = q.data!;
  const first = detail.data?.stages[0];
  return (
    <TrackProvider track={g.track}>
      {crumbs}
      <article className={`prose prose-stone dark:prose-invert mx-auto max-w-[70ch] ${FONT[settings.data?.reading_font_size ?? "md"]}`}>
        <p className="not-prose text-sm text-stone-500">Start here · about 5 min · {g.track.name}</p>
        <h1>{g.title}</h1>
        <p className="lead">{g.summary}</p>
        <Mdx code={g.code} />
      </article>
      {first && (
        <div className="mx-auto mt-10 flex max-w-[70ch] flex-wrap items-center gap-3 border-t border-stone-200 pt-6 dark:border-stone-800">
          {first.lesson && (
            <Link
              to={`/courses/${course}/lessons/${first.lesson.slug}`}
              className="rounded-md bg-stone-900 px-4 py-2 text-sm font-medium text-white hover:bg-stone-700 dark:bg-stone-100 dark:text-stone-900"
            >
              Begin chapter 1{withName(name)} →
            </Link>
          )}
          <Link to={`/courses/${course}`} className="text-sm text-stone-600 underline dark:text-stone-400">
            See all chapters
          </Link>
        </div>
      )}
    </TrackProvider>
  );
}
