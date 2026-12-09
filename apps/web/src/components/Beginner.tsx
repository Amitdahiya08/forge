import { Link } from "react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, type Settings } from "../api.ts";
import { Mdx } from "./Mdx.tsx";
import type { LearnerLevel } from "./learner.tsx";

/** The two answers to "How much backend experience do you have?" (D-026). */
export const LEVELS: { id: LearnerLevel; name: string; detail: string }[] = [
  { id: "beginner", name: "Beginner", detail: "New to building backend services; you know basic Java or Python." },
  { id: "intermediate", name: "Intermediate", detail: "You have built APIs with a database at work or in projects." },
];

/** Radio cards for the learner's level, styled like the track choice. */
export function LevelChoice({
  value,
  onChange,
  disabled = false,
  name = "learner-level",
}: {
  value: LearnerLevel | null;
  onChange: (level: LearnerLevel) => void;
  disabled?: boolean;
  name?: string;
}) {
  return (
    <div className="space-y-2">
      {LEVELS.map((l) => (
        <label
          key={l.id}
          className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 text-sm ${
            value === l.id ? "border-stone-900 dark:border-stone-200" : "border-stone-200 dark:border-stone-800"
          }`}
        >
          <input type="radio" name={name} value={l.id} checked={value === l.id} disabled={disabled} onChange={() => onChange(l.id)} className="mt-1" />
          <span>
            <span className="font-medium">{l.name}</span>
            <span className="block text-xs text-stone-500">{l.detail}</span>
          </span>
        </label>
      ))}
    </div>
  );
}

/**
 * "Before you start": the chapter's beginner primer above the lesson body.
 * Open for beginners; one quiet line that expands for everyone else.
 */
export function PrimerBox({ code, level, proseSize = "prose-base", className = "" }: { code: string; level: LearnerLevel | null; proseSize?: string; className?: string }) {
  const beginner = level === "beginner";
  return (
    <details
      key={level ?? "none"}
      open={beginner}
      className={`rounded-lg border border-stone-200 bg-stone-100/60 px-4 py-3 dark:border-stone-800 dark:bg-stone-900/50 ${className}`}
    >
      <summary className="cursor-pointer select-none text-sm text-stone-600 marker:text-stone-400 dark:text-stone-400">
        {beginner ? <span className="font-medium text-stone-800 dark:text-stone-200">Before you start</span> : "Beginner primer: why, what and steps"}
      </summary>
      <div className={`prose prose-stone dark:prose-invert mt-3 max-w-none ${proseSize} prose-h2:mb-1 prose-h2:mt-5 prose-h2:text-base prose-h2:first:mt-0`}>
        <Mdx code={code} />
      </div>
    </details>
  );
}

/**
 * Home prompt for learners who onboarded before beginner mode existed (or
 * skipped the welcome screen): asks their level once, can be dismissed.
 */
export function LevelPrompt() {
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: (patch: Partial<Settings>) => api<Settings>("/settings", { method: "PUT", body: patch }),
    onSuccess: (s) => qc.setQueryData(["settings"], s),
  });
  return (
    <section aria-labelledby="level-prompt" className="rounded-lg border border-stone-200 p-4 text-sm dark:border-stone-800">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 id="level-prompt" className="font-medium">
            How much backend experience do you have?
          </h2>
          <p className="mt-0.5 text-xs text-stone-500">Beginners get a short primer open at the top of each chapter and a start guide. You can change this in Settings.</p>
        </div>
        <button
          type="button"
          aria-label="Dismiss"
          className="shrink-0 text-xs text-stone-500 underline"
          disabled={save.isPending}
          onClick={() => save.mutate({ level_prompt_dismissed: true })}
        >
          Not now
        </button>
      </div>
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        {LEVELS.map((l) => (
          <button
            key={l.id}
            type="button"
            disabled={save.isPending}
            onClick={() => save.mutate({ learner_level: l.id, level_prompt_dismissed: true })}
            className="rounded-lg border border-stone-200 p-3 text-left hover:border-stone-900 disabled:opacity-50 dark:border-stone-800 dark:hover:border-stone-200"
          >
            <span className="font-medium">{l.name}</span>
            <span className="block text-xs text-stone-500">{l.detail}</span>
          </button>
        ))}
      </div>
      {save.error && <p className="mt-2 text-red-600">{(save.error as Error).message}</p>}
    </section>
  );
}

/** Link to the course's start guide: a prominent card for beginners, a quiet line for others. */
export function StartGuideLink({ course, prominent }: { course: string; prominent: boolean }) {
  if (!prominent)
    return (
      <p className="mt-2 text-sm text-stone-500">
        New to backend work?{" "}
        <Link to={`/courses/${course}/start`} className="underline">
          Read the start guide
        </Link>
        .
      </p>
    );
  return (
    <Link
      to={`/courses/${course}/start`}
      className="mt-4 flex items-center justify-between gap-4 rounded-xl border-2 border-emerald-300 bg-emerald-50/60 p-4 hover:bg-emerald-50 dark:border-emerald-900 dark:bg-emerald-950/20 dark:hover:bg-emerald-950/40"
    >
      <span>
        <span className="block font-semibold">New here? Start here (5 min)</span>
        <span className="block text-sm text-stone-600 dark:text-stone-400">What you are building, how a chapter works, your tools, and what to do when a test fails.</span>
      </span>
      <span aria-hidden className="text-lg text-emerald-700 dark:text-emerald-400">
        →
      </span>
    </Link>
  );
}
