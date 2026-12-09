import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type CourseDetail, type Settings } from "../api.ts";
import { LevelChoice } from "./Beginner.tsx";
import type { LearnerLevel } from "./learner.tsx";

/**
 * Shown once, on first visit: the learner's name (optional, kept on this
 * machine), their backend experience (D-026) and the language they want to
 * build in. No account, no sign-in.
 */
export function Welcome({ settings }: { settings: Settings }) {
  const qc = useQueryClient();
  const course = useQuery({ queryKey: ["course", settings.current_course], queryFn: () => api<CourseDetail>(`/courses/${settings.current_course}`) });
  const [name, setName] = useState(settings.learner_name ?? "");
  const [track, setTrack] = useState(settings.track);
  const [level, setLevel] = useState<LearnerLevel | null>(settings.learner_level);
  const save = useMutation({
    mutationFn: (patch: Partial<Settings>) => api<Settings>("/settings", { method: "PUT", body: patch }),
    onSuccess: (s) => {
      qc.setQueryData(["settings"], s);
      qc.invalidateQueries();
    },
  });
  const tracks = course.data?.tracks ?? [];
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/50 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="welcome-title">
      <form
        className="w-full max-w-lg rounded-2xl border border-stone-200 bg-white p-6 shadow-xl dark:border-stone-800 dark:bg-stone-900"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate({ learner_name: name.trim() || null, learner_level: level, track, onboarded: true });
        }}
      >
        <h1 id="welcome-title" className="text-xl font-semibold tracking-tight">
          Welcome to Forge
        </h1>
        <p className="mt-1 text-sm text-stone-600 dark:text-stone-400">
          A year of building one production-grade system, chapter by chapter. Three quick questions and you are in.
        </p>

        <label htmlFor="welcome-name" className="mt-6 block text-sm font-medium">
          What should Forge call you?
        </label>
        <input
          id="welcome-name"
          autoFocus
          maxLength={60}
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Your first name"
          className="mt-1 w-full rounded-md border border-stone-300 bg-transparent px-3 py-2 dark:border-stone-700"
        />
        <p className="mt-1 text-xs text-stone-500">Used only to greet you in chapters and notes. It stays in data/forge.db on this machine.</p>

        <fieldset className="mt-6">
          <legend className="text-sm font-medium">How much backend experience do you have?</legend>
          <p className="text-xs text-stone-500">Beginners get a short primer at the top of each chapter and a start guide. You can change this later in Settings.</p>
          <div className="mt-2">
            <LevelChoice value={level} onChange={setLevel} name="welcome-level" />
          </div>
        </fieldset>

        <fieldset className="mt-6">
          <legend className="text-sm font-medium">Which language do you want to build in?</legend>
          <p className="text-xs text-stone-500">The lessons and tests are the same; code examples and hints follow your choice. You can change it later in Settings.</p>
          <div className="mt-2 space-y-2">
            {tracks.map((t) => (
              <label
                key={t.id}
                className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 text-sm ${
                  track === t.id ? "border-stone-900 dark:border-stone-200" : "border-stone-200 dark:border-stone-800"
                } ${t.hasStarter ? "" : "opacity-50"}`}
              >
                <input type="radio" name="track" value={t.id} checked={track === t.id} disabled={!t.hasStarter} onChange={() => setTrack(t.id)} className="mt-1" />
                <span>
                  <span className="font-medium">{t.name}</span>
                  <span className="block text-xs text-stone-500">
                    Needs {t.toolchain} and Docker Desktop{t.hasStarter ? "" : " (starter not ready yet)"}
                  </span>
                </span>
              </label>
            ))}
            {course.isLoading && <p className="text-sm text-stone-500">Loading languages…</p>}
          </div>
        </fieldset>

        {save.error && <p className="mt-3 text-sm text-red-600">{(save.error as Error).message}</p>}
        <div className="mt-6 flex items-center justify-between gap-3">
          <button type="button" className="text-sm text-stone-500 underline" onClick={() => save.mutate({ onboarded: true })}>
            Skip
          </button>
          <button disabled={save.isPending} className="rounded-md bg-stone-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50 dark:bg-stone-100 dark:text-stone-900">
            {name.trim() ? `Let's go, ${name.trim().split(/\s+/)[0]}` : "Let's go"}
          </button>
        </div>
      </form>
    </div>
  );
}
