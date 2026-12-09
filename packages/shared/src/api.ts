import { z } from "zod";

export const StageStatus = z.enum(["locked", "available", "in_progress", "passed", "disputed"]);
export type StageStatus = z.infer<typeof StageStatus>;

export const StartRunBody = z
  .object({
    kind: z.enum(["stage", "gauntlet"]),
    course: z.string(),
    target: z.string().optional(),
    only: z.boolean().optional(),
    /** Overrides the service port for this run (CLI --port). */
    port: z.number().int().min(1024).max(65535).optional(),
    /** Overrides the workspace setting for this run (CLI --workspace). */
    workspace: z.string().optional(),
  })
  .strict();
export type StartRunBody = z.infer<typeof StartRunBody>;

export const DisputeBody = z.object({ note: z.string().min(1).max(4000) }).strict();

export interface HealthCheck {
  name: "database" | "docker" | "workspace" | "service_port" | "java" | "python" | "toolchain" | "api_key";
  ok: boolean;
  /** Not required for the current milestone; shown but does not make overall health fail. */
  optional?: boolean;
  detail: string;
  fix?: string;
}

export interface RunSummary {
  id: string;
  kind: "stage" | "gauntlet" | "drill";
  course_slug: string;
  target_slug: string;
  started_at: string;
  finished_at: string | null;
  status: "running" | "pass" | "fail" | "error" | "cancelled";
}

export type RunEvent =
  | { type: "log"; line: string }
  | { type: "status"; status: string }
  | { type: "result"; result: unknown };
