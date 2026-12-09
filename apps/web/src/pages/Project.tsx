import { Link, useParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { api, type CatalogEntry } from "../api.ts";
import { Badge, Crumbs, ErrorState, Loading } from "../components/ui.tsx";

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3">
      <h2 className="text-lg font-semibold">{title}</h2>
      {children}
    </section>
  );
}

export function ProjectPage() {
  const { slug = "" } = useParams();
  const q = useQuery({ queryKey: ["catalog"], queryFn: () => api<CatalogEntry[]>("/catalog") });
  if (q.isLoading) return <Loading what="Loading project" />;
  if (q.error) return <ErrorState error={q.error} retry={() => q.refetch()} />;
  const p = q.data!.find((x) => x.slug === slug);
  if (!p)
    return (
      <div className="py-10">
        <h1 className="text-xl font-semibold">No such project</h1>
        <Link to="/" className="text-sm underline">
          All projects
        </Link>
      </div>
    );
  const locked = p.status === "locked";
  const built = p.progress?.built_stages ?? [];
  const stagesSpecified = !(p.stages.length === 1 && /written when/.test(p.stages[0]!));

  return (
    <div>
      <Crumbs items={[{ to: "/", label: "Home" }, { label: `Project ${p.order}` }]} />

      <header className="rounded-2xl bg-stone-900 px-6 py-8 text-stone-100 dark:bg-stone-900">
        <p className="text-xs uppercase tracking-wider text-stone-400">
          Project {p.order} of {q.data!.length}
          {p.optional && " · optional"}
        </p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight">{p.name}</h1>
        <p className="mt-2 max-w-3xl text-lg text-stone-300">{p.tagline}</p>
        <dl className="mt-5 flex flex-wrap gap-x-8 gap-y-2 text-sm">
          <div>
            <dt className="text-stone-400">Length</dt>
            <dd>{p.weeks} weeks at 8–10 h/week</dd>
          </div>
          <div>
            <dt className="text-stone-400">Language</dt>
            <dd>{p.tracks.join(" or ")}</dd>
          </div>
          <div>
            <dt className="text-stone-400">Depends on</dt>
            <dd>{p.requires.length ? p.requires.map((n) => `project ${n}`).join(" and ") : "nothing"}</dd>
          </div>
          <div>
            <dt className="text-stone-400">Stages</dt>
            <dd>{stagesSpecified ? `${p.stages.length} stages + gauntlet` : "To be specified"}</dd>
          </div>
          <div>
            <dt className="text-stone-400">Status</dt>
            <dd>{locked ? "🔒 Locked" : `Available · ${p.progress!.stages_built} of ${p.stages.length} stages built`}</dd>
          </div>
        </dl>
      </header>

      <div className="mt-8 grid gap-10 lg:grid-cols-[1fr_18rem]">
        <div className="min-w-0 space-y-10">
          <Section title="What you'll learn">
            <ul className="grid gap-x-6 gap-y-2 rounded-xl border border-stone-200 p-5 text-sm sm:grid-cols-2 dark:border-stone-800">
              {p.outcomes.map((o) => (
                <li key={o} className="flex gap-2">
                  <span className="text-emerald-600" aria-hidden>
                    ✓
                  </span>
                  <span>{o}</span>
                </li>
              ))}
            </ul>
          </Section>

          <Section title="About this project">
            <p className="max-w-[75ch] leading-relaxed text-stone-700 dark:text-stone-300">{p.summary}</p>
          </Section>

          <Section title="Tech stack">
            <div className="overflow-hidden rounded-xl border border-stone-200 dark:border-stone-800">
              <table className="w-full text-sm">
                <tbody>
                  {p.tech.map((t) => (
                    <tr key={t.name} className="border-b border-stone-200 last:border-0 dark:border-stone-800">
                      <th scope="row" className="w-1/3 px-4 py-2.5 text-left font-medium">
                        {t.name}
                      </th>
                      <td className="px-4 py-2.5 text-stone-600 dark:text-stone-400">{t.use}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Section>

          <Section title={`Skills you'll practise (${p.skills.length})`}>
            <ul className="flex flex-wrap gap-2">
              {p.skills.map((s) => (
                <li key={s} className="rounded-full bg-stone-200 px-3 py-1 text-sm dark:bg-stone-800">
                  {s}
                </li>
              ))}
            </ul>
          </Section>

          <Section title="Requirements">
            <ul className="list-disc space-y-1 pl-5 text-sm text-stone-700 dark:text-stone-300">
              {p.prerequisites.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          </Section>

          <Section title="Course content">
            {stagesSpecified ? (
              <ol className="divide-y divide-stone-200 rounded-xl border border-stone-200 text-sm dark:divide-stone-800 dark:border-stone-800">
                {p.stages.map((name, i) => {
                  const b = built[i];
                  return (
                    <li key={name} className="flex items-center gap-3 px-4 py-2.5">
                      <span className="w-6 font-mono text-xs text-stone-500">{String(i + 1).padStart(2, "0")}</span>
                      {b ? (
                        <Link to={`/courses/${p.progress!.course}/stages/${b.slug}`} className="hover:underline">
                          {b.name}
                        </Link>
                      ) : (
                        <span className={locked ? "" : "text-stone-500"}>{name}</span>
                      )}
                      <span className="ml-auto">
                        {b ? <Badge status={b.status} /> : !locked && <span className="text-xs text-stone-500">not built yet</span>}
                      </span>
                    </li>
                  );
                })}
                {p.progress?.gauntlets.length ? (
                  p.progress.gauntlets.map((g) => (
                    <li key={g.slug} className="flex items-center gap-3 bg-stone-50 px-4 py-2.5 dark:bg-stone-900/50">
                      <span className="w-6 font-mono text-xs text-stone-500">★</span>
                      <Link to={`/courses/${p.progress!.course}/gauntlet/${g.slug}`} className="font-medium hover:underline">
                        Gauntlet: {g.name}
                      </Link>
                    </li>
                  ))
                ) : (
                  <li className="flex items-center gap-3 bg-stone-50 px-4 py-2.5 dark:bg-stone-900/50">
                    <span className="w-6 font-mono text-xs text-stone-500">★</span>
                    <span className="font-medium">Gauntlet</span>
                    <span className="ml-auto text-xs text-stone-500">{locked ? "" : "not built yet"}</span>
                  </li>
                )}
              </ol>
            ) : (
              <p className="text-sm text-stone-500">The stage list is written when this project is specified.</p>
            )}
          </Section>

          {p.gauntlet.length > 0 && (
            <Section title="The final test: gauntlet">
              <p className="text-sm text-stone-600 dark:text-stone-400">Your system runs under load with injected failures. It passes only if every one of these holds:</p>
              <ul className="list-disc space-y-1 pl-5 text-sm">
                {p.gauntlet.map((g) => (
                  <li key={g}>{g}</li>
                ))}
              </ul>
            </Section>
          )}

          {p.interview_problems.length > 0 && (
            <Section title="Interview problems this covers">
              <ul className="flex flex-wrap gap-2">
                {p.interview_problems.map((s) => (
                  <li key={s} className="rounded-md border border-stone-300 px-3 py-1 text-sm dark:border-stone-700">
                    {s}
                  </li>
                ))}
              </ul>
            </Section>
          )}
        </div>

        <aside className="h-fit space-y-4 rounded-xl border border-stone-200 p-5 lg:sticky lg:top-16 dark:border-stone-800">
          {locked ? (
            <>
              <p className="font-semibold">🔒 Locked</p>
              <p className="text-sm text-stone-600 dark:text-stone-400">{p.unlocks}</p>
            </>
          ) : (
            <>
              <p className="text-sm text-stone-600 dark:text-stone-400">
                {p.progress!.stages_passed} of {p.stages.length} stages passed
              </p>
              <Link
                to={`/courses/${p.progress!.course}/stages/${p.progress!.current_stage}`}
                className="block rounded-md bg-stone-900 px-4 py-2.5 text-center text-sm font-medium text-white hover:bg-stone-700 dark:bg-stone-100 dark:text-stone-900"
              >
                {p.progress!.stages_passed === 0 ? "Start the course" : "Continue"}
              </Link>
              <Link to={`/courses/${p.progress!.course}`} className="block text-center text-sm underline">
                Stage map
              </Link>
              <p className="text-xs text-stone-500">{p.unlocks}</p>
            </>
          )}
          <div className="border-t border-stone-200 pt-4 text-sm dark:border-stone-800">
            <p className="font-medium">This project includes</p>
            <ul className="mt-2 space-y-1 text-stone-600 dark:text-stone-400">
              <li>{stagesSpecified ? `${p.stages.length} build stages, each with a lesson` : "Build stages, each with a lesson"}</li>
              <li>Automated tests against your own code</li>
              {p.gauntlet.length > 0 && <li>A load and failure gauntlet</li>}
              {p.deliverables.map((d) => (
                <li key={d}>{d}</li>
              ))}
              {p.checklist_items.length > 0 && <li>{p.checklist_items.length} items of the production checklist</li>}
            </ul>
          </div>
        </aside>
      </div>
    </div>
  );
}
