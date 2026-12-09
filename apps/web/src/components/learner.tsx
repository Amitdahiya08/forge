import { createContext, useContext, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, type ChapterProgress, type Settings, type Track } from "../api.ts";

/** The learner's first name, or null if they chose not to give one. */
export function useLearnerName(): string | null {
  const s = useQuery({ queryKey: ["settings"], queryFn: () => api<Settings>("/settings") });
  const name = s.data?.learner_name?.trim();
  return name ? name.split(/\s+/)[0]! : null;
}

export type LearnerLevel = NonNullable<Settings["learner_level"]>;

/** "beginner", "intermediate", or null when the learner has not said yet (D-026). */
export function useLearnerLevel(): LearnerLevel | null {
  const s = useQuery({ queryKey: ["settings"], queryFn: () => api<Settings>("/settings") });
  return s.data?.learner_level ?? null;
}

/** ", Sam" or "": for sentences that read well with or without a name. */
export function withName(name: string | null) {
  return name ? `, ${name}` : "";
}

export function timeOfDayGreeting(now = new Date()) {
  const h = now.getHours();
  return h < 5 ? "Working late" : h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}

/** The track a page's MDX is rendered for, so <Java> and <Python> blocks show the right one. */
const TrackContext = createContext<Track | null>(null);
export const TrackProvider = ({ track, children }: { track: Track | null; children: ReactNode }) => (
  <TrackContext.Provider value={track}>{children}</TrackContext.Provider>
);
export const useTrack = () => useContext(TrackContext);

/** One sentence that greets the learner at the top of a chapter, depending on how far they are. */
export function chapterGreeting(name: string | null, number: number, p: ChapterProgress | null, level: LearnerLevel | null = null) {
  const n = withName(name);
  if (!p || p.pct === 0) {
    // Beginners get one encouraging clause, still one sentence (D-026).
    if (level === "beginner") return number === 1 ? `Let's begin${n}; the steps below take you through it one at a time.` : `Ready when you are${n}; take chapter ${number} one step at a time.`;
    return number === 1 ? `Let's begin${n}.` : `Chapter ${number}. Ready when you are${n}.`;
  }
  if (p.pct >= 100) return `You have finished this chapter${n}. Come back to the recall notes before an interview.`;
  if (p.stage_passed && !p.recall_reviewed) return `Stage passed${n}. Go through the recall notes at the end to lock it in.`;
  if (p.read_pct >= 100 && !p.stage_passed) return `Welcome back${n}. You have read this one; the stage is waiting.`;
  return `Welcome back${n}. You are ${p.pct}% through this chapter.`;
}

/**
 * Chapter progress as three segments: read the lesson (40), pass the stage (40),
 * go through the recall notes (20). Widths follow the weights so the bar adds up.
 */
export function ChapterMeter({ p, compact = false }: { p: ChapterProgress; compact?: boolean }) {
  const w = p.has_recall ? { read: 40, stage: 40, recall: 20 } : { read: 50, stage: 50, recall: 0 };
  const seg = (width: number, fill: number, label: string) => (
    <div className="h-full overflow-hidden rounded-sm bg-stone-200 dark:bg-stone-800" style={{ width: `${width}%` }} title={label}>
      <div className="h-full bg-emerald-500 transition-[width]" style={{ width: `${fill}%` }} />
    </div>
  );
  const steps = [
    { done: p.read_pct >= 100, label: p.read_pct > 0 && p.read_pct < 100 ? `Lesson ${p.read_pct}%` : "Lesson" },
    { done: p.stage_passed, label: "Stage" },
    ...(p.has_recall ? [{ done: p.recall_reviewed, label: "Recall" }] : []),
  ];
  return (
    <div className={compact ? "w-full" : "w-full max-w-md"} aria-label={`Chapter progress ${p.pct}%`}>
      <div className="flex items-center gap-2">
        <div className={`flex flex-1 gap-0.5 ${compact ? "h-1.5" : "h-2"}`}>
          {seg(w.read, p.read_pct, `Read the lesson: ${p.read_pct}%`)}
          {seg(w.stage, p.stage_passed ? 100 : 0, p.stage_passed ? "Stage passed" : "Stage not passed yet")}
          {p.has_recall && seg(w.recall, p.recall_reviewed ? 100 : 0, p.recall_reviewed ? "Recall notes done" : "Recall notes not done yet")}
        </div>
        <span className="w-10 text-right font-mono text-xs tabular-nums text-stone-600 dark:text-stone-400">{p.pct}%</span>
      </div>
      {!compact && (
        <ul className="mt-1 flex gap-4 text-xs text-stone-500">
          {steps.map((s) => (
            <li key={s.label} className={s.done ? "text-emerald-700 dark:text-emerald-400" : ""}>
              {s.done ? "✓ " : "○ "}
              {s.label}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
