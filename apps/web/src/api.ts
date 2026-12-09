import type { HealthCheck, RunResult, RunSummary, Settings, StageStatus } from "@forge/shared";

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public body: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

export async function api<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: init?.method ?? "GET",
      headers: init?.body !== undefined ? { "content-type": "application/json" } : undefined,
      body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
    });
  } catch {
    throw new ApiError(0, "The Forge server is not reachable. Is `npm run dev` still running?");
  }
  const text = await res.text();
  const body = text ? JSON.parse(text) : null;
  if (!res.ok) throw new ApiError(res.status, body?.error ?? `Request failed (${res.status})`, body ?? {});
  return body as T;
}

export interface Track {
  id: string;
  name: string;
  language: "java" | "python" | "typescript";
}

export interface ChapterProgress {
  pct: number;
  read_pct: number;
  stage_passed: boolean;
  recall_reviewed: boolean;
  has_recall: boolean;
}

export interface InterviewSignal {
  label: string;
  companies: { name: string; source_url: string }[];
}

export interface CourseListItem {
  slug: string;
  name: string;
  order: number;
  estimated_weeks: number;
  stages_total: number;
  stages_passed: number;
  current_stage: string;
}

export interface StageProgress {
  slug: string;
  status: StageStatus;
  attempts: number;
  hints_used: number;
  first_started_at: string | null;
  passed_at: string | null;
  dispute_note: string | null;
}

export interface CourseDetail {
  slug: string;
  name: string;
  estimated_weeks: number;
  checklist_items: number[];
  tracks: (Track & { toolchain: string; hasStarter: boolean })[];
  /** True when the course has a beginner start guide (GET /courses/:slug/start). */
  has_start_guide: boolean;
  overall_pct: number;
  current_stage: string;
  stages: (StageProgress & {
    number: number;
    name: string;
    difficulty: string;
    topics: string[];
    repeat: number;
    lesson: { slug: string; title: string; minutes: number; completed: boolean; scroll_pct: number } | null;
    chapter: ChapterProgress;
    last_run: RunSummary | null;
  })[];
  gauntlets: { slug: string; name: string; description: string; unlock_after: string; unlocked: boolean; last_run: RunSummary | null }[];
}

export interface GauntletDetail {
  slug: string;
  name: string;
  description: string;
  slo: { p99_ms: number; error_rate_max: number };
  setup: { slots: number; capacity: number };
  load: { vus: number; duration: number };
  faults: ({ type: string; at: number } & Record<string, unknown>)[];
  payment_faults?: Record<string, unknown>;
  invariants: { list: { name: string; description: string }[] };
  unlocked: boolean;
  unlock_after: { slug: string; name: string };
  runs: RunSummary[];
  active_run_id: string | null;
}

export interface LessonDetail {
  slug: string;
  title: string;
  summary: string;
  minutes: number;
  code: string;
  recall: { gist: string; code: string } | null;
  /** Beginner primer for this chapter (D-026). */
  beginner: { code: string } | null;
  track: Track;
  interview_signal: InterviewSignal | null;
  progress: { scroll_pct: number; completed_at: string | null; recall_reviewed_at: string | null };
  chapter: ChapterProgress | null;
  stage: { slug: string; name: string; number: number; status: string } | null;
  next_lesson: { slug: string; title: string } | null;
}

export interface RecallIndex {
  slug: string;
  name: string;
  track: Track;
  chapters: {
    number: number;
    stage: { slug: string; name: string };
    lesson: { slug: string; title: string } | null;
    recall: { gist: string; code: string } | null;
    progress: ChapterProgress;
  }[];
}

export interface StageDetail extends StageProgress {
  number: number;
  name: string;
  difficulty: string;
  topics: string[];
  repeat: number;
  timeout_s: number;
  brief_code: string;
  /** The chapter's beginner primer (D-026). */
  beginner: { code: string } | null;
  track: Track;
  chapter: ChapterProgress;
  lesson: { slug: string; title: string; minutes: number } | null;
  prev: { slug: string; name: string } | null;
  next: { slug: string; name: string } | null;
  runs: RunSummary[];
  active_run_id: string | null;
}

export interface StartGuide {
  title: string;
  summary: string;
  code: string;
  track: Track;
}

export interface RunDetail extends RunSummary {
  git_sha: string | null;
  result: RunResult | null;
}

export interface Health {
  ok: boolean;
  checks: HealthCheck[];
  content_loaded_at: string;
  content_warnings: string[];
}

export type { Settings, RunResult, RunSummary };

export interface CatalogEntry {
  slug: string;
  order: number;
  course?: string;
  name: string;
  tagline: string;
  weeks: number;
  optional: boolean;
  language: string;
  tracks: string[];
  requires: number[];
  available_in: string;
  unlocks: string;
  summary: string;
  outcomes: string[];
  tech: { name: string; use: string }[];
  skills: string[];
  prerequisites: string[];
  stages: string[];
  gauntlet: string[];
  deliverables: string[];
  interview_problems: string[];
  checklist_items: number[];
  status: "available" | "locked";
  progress: {
    course: string;
    stages_built: number;
    overall_pct: number;
    stages_passed: number;
    current_stage: string;
    built_stages: { slug: string; name: string; status: string }[];
    gauntlets: { slug: string; name: string }[];
  } | null;
}

export interface PortCheck {
  port: number;
  in_use: boolean;
  reserved_by_forge: boolean;
  suggestion: number | null;
}
