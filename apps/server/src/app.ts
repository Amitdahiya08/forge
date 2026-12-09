import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import fastifyStatic from "@fastify/static";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { DisputeBody, SettingsPatch, StartRunBody, type RunResult } from "@forge/shared";
import { envDown, envReset, envUp, initWorkspace, InitError, portInUse, RunFailure } from "@forge/runner";
import type Database from "better-sqlite3";
import { schema, type Db } from "./db/index.ts";
import type { Content } from "./content/loader.ts";
import { HttpError, RunManager, toSummary } from "./runs.ts";
import { chapterProgress, currentStage, recordDispute, stageStatuses } from "./progress.ts";
import { expandHome, getSettings, putSettings } from "./settings.ts";
import { healthChecks } from "./health.ts";
import { buildStagePrompt } from "./build-prompt.ts";
import { contentRoot, paths } from "./paths.ts";

export interface AppState {
  db: Db;
  sqlite: Database.Database;
  content: () => Content;
  runs: RunManager;
  serveWeb: boolean;
}

function parse<T>(schemaDef: z.ZodType<T>, value: unknown): T {
  const r = schemaDef.safeParse(value);
  if (!r.success) throw new HttpError(400, r.error.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; "));
  return r.data;
}

const LessonProgressBody = z.object({ scroll_pct: z.number().min(0).max(100), completed: z.boolean().optional() }).strict();
const InitBody = z.object({ course: z.string().optional(), path: z.string().optional(), track: z.string().optional() }).strict();

export function buildApp(state: AppState): FastifyInstance {
  const app = Fastify({ logger: { level: process.env.FORGE_LOG_LEVEL ?? "warn" } });
  const { db } = state;

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof HttpError) return reply.status(err.statusCode).send({ error: err.message, ...err.extra });
    const status = (err as { statusCode?: number }).statusCode ?? 500;
    if (status >= 500) app.log.error(err);
    return reply.status(status).send({ error: (err as Error).message });
  });

  // Loopback-only server; refuse cross-origin browser requests outright (spec 14).
  const ports = [Number(process.env.FORGE_PORT ?? 4600), Number(process.env.FORGE_WEB_PORT ?? 4601)];
  const allowedOrigins = new Set(ports.flatMap((p) => [`http://127.0.0.1:${p}`, `http://localhost:${p}`]));
  app.addHook("onRequest", async (req, reply) => {
    const origin = req.headers.origin;
    if (origin && !allowedOrigins.has(origin)) {
      return reply.status(403).send({ error: "Cross-origin requests are not allowed." });
    }
  });

  const course = (slug: string) => {
    const c = state.content().courses[slug];
    if (!c) throw new HttpError(404, `Unknown course "${slug}".`);
    return c;
  };
  const lessonRowsFor = (courseSlug: string) => db.select().from(schema.lessonProgress).where(eq(schema.lessonProgress.courseSlug, courseSlug)).all();
  const signalFor = (topic: string | undefined) => {
    const t = topic ? state.content().signals.find((x) => x.topic === topic) : undefined;
    return t ? { label: t.label, companies: t.companies.map((c) => ({ name: c.name, source_url: c.source_url })) } : null;
  };
  /** Every chapter of a course with its progress, in stage order. */
  const chaptersFor = (courseSlug: string) => {
    const c = course(courseSlug);
    const st = stageStatuses(db, c.course.slug, c.course.stages.map((s) => s.slug));
    const rows = lessonRowsFor(c.course.slug);
    return c.stages.map((s, i) => {
      const lesson = c.lessons[s.def.lesson];
      return chapterProgress(rows.find((r) => r.lessonSlug === s.def.lesson), st[i]!.status, !!lesson?.recall);
    });
  };
  const overallPct = (courseSlug: string) => {
    const ch = chaptersFor(courseSlug);
    return ch.length ? Math.round(ch.reduce((n, x) => n + x.pct, 0) / ch.length) : 0;
  };
  /** The learner's track in this course (their Settings choice, else the course default). */
  const trackFor = (courseSlug: string) => {
    const c = course(courseSlug);
    const id = getSettings(db).track;
    const t = c.tracks.find((x) => x.id === id) ?? c.tracks[0]!;
    return { id: t.id, name: t.name, language: t.language };
  };
  const lastRunByStage = (courseSlug: string) => {
    const map: Record<string, ReturnType<typeof toSummary>> = {};
    for (const r of state.runs.listRuns(courseSlug, undefined, 500)) if (!map[r.target_slug]) map[r.target_slug] = r;
    return map;
  };

  app.get("/api/health", async () => {
    const s = getSettings(db);
    const c = state.content().courses[s.current_course];
    const track = c?.tracks.find((t) => t.id === s.track) ?? c?.tracks[0];
    const checks = await healthChecks(state.sqlite, s.workspace_path, s.current_course, s.service_port, track);
    return { ok: checks.every((c) => c.ok || c.optional), checks, content_loaded_at: state.content().loadedAt, content_warnings: state.content().warnings };
  });

  app.get("/api/settings", async () => getSettings(db));

  // Addition (D-013): is a port free for the learner's service, plus a free suggestion.
  app.get<{ Querystring: { port?: string } }>("/api/ports/check", async (req) => {
    const port = Number(req.query.port);
    if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new HttpError(400, "port must be a whole number from 1024 to 65535.");
    const reserved = new Set([4600, 4601, Number(process.env.FORGE_PORT ?? 4600), Number(process.env.FORGE_WEB_PORT ?? 4601), 54329, 54330, 63799, 63800, 58474]);
    const inUse = reserved.has(port) || (await portInUse(port));
    let suggestion: number | null = null;
    if (inUse) {
      for (let p = 8081; p < 8200; p++) {
        if (!reserved.has(p) && !(await portInUse(p))) {
          suggestion = p;
          break;
        }
      }
    }
    return { port, in_use: inUse, reserved_by_forge: reserved.has(port), suggestion };
  });
  app.put("/api/settings", async (req) => {
    const patch = parse(SettingsPatch, req.body);
    if (patch.current_course && !state.content().courses[patch.current_course]) throw new HttpError(400, `Unknown course "${patch.current_course}".`);
    if (patch.track) {
      const c = state.content().courses[patch.current_course ?? getSettings(db).current_course];
      if (c && !c.tracks.some((t) => t.id === patch.track)) throw new HttpError(400, `Unknown track "${patch.track}". Choose one of: ${c.tracks.map((t) => t.id).join(", ")}.`);
    }
    if (patch.learner_name !== undefined && patch.learner_name !== null) patch.learner_name = patch.learner_name.trim() || null;
    return putSettings(db, patch);
  });

  // Addition (D-014): every project in the year, with progress for the ones that are built.
  app.get("/api/catalog", async () => {
    return state.content().catalog.map((p) => {
      const c = p.course ? state.content().courses[p.course] : undefined;
      if (!c) return { ...p, status: "locked" as const, progress: null };
      const slugs = c.course.stages.map((s) => s.slug);
      const st = stageStatuses(db, c.course.slug, slugs);
      return {
        ...p,
        status: "available" as const,
        progress: {
          course: c.course.slug,
          stages_built: slugs.length,
          overall_pct: overallPct(c.course.slug),
          stages_passed: st.filter((s) => s.status === "passed" || s.status === "disputed").length,
          current_stage: currentStage(db, c.course.slug, slugs),
          built_stages: c.stages.map((s, i) => ({ slug: s.def.slug, name: s.def.name, status: st[i]!.status })),
          gauntlets: c.gauntlets.map((g) => ({ slug: g.slug, name: g.scenario.name })),
        },
      };
    });
  });

  app.get("/api/courses", async () => {
    return Object.values(state.content().courses)
      .sort((a, b) => a.course.order - b.course.order)
      .map((c) => {
        const slugs = c.course.stages.map((s) => s.slug);
        const st = stageStatuses(db, c.course.slug, slugs);
        return {
          slug: c.course.slug,
          name: c.course.name,
          order: c.course.order,
          estimated_weeks: c.course.estimated_weeks,
          overall_pct: overallPct(c.course.slug),
          stages_total: slugs.length,
          stages_passed: st.filter((s) => s.status === "passed" || s.status === "disputed").length,
          current_stage: currentStage(db, c.course.slug, slugs),
        };
      });
  });

  app.get<{ Params: { slug: string } }>("/api/courses/:slug", async (req) => {
    const c = course(req.params.slug);
    const slugs = c.course.stages.map((s) => s.slug);
    const statuses = stageStatuses(db, c.course.slug, slugs);
    const lessonRows = lessonRowsFor(c.course.slug);
    const lastRuns = lastRunByStage(c.course.slug);
    const chapters = chaptersFor(c.course.slug);
    return {
      slug: c.course.slug,
      name: c.course.name,
      estimated_weeks: c.course.estimated_weeks,
      tracks: c.tracks,
      has_start_guide: !!c.startGuide,
      overall_pct: chapters.length ? Math.round(chapters.reduce((n, x) => n + x.pct, 0) / chapters.length) : 0,
      checklist_items: c.course.checklist_items,
      current_stage: currentStage(db, c.course.slug, slugs),
      stages: c.stages.map((s, i) => {
        const lesson = c.lessons[s.def.lesson];
        const lp = lessonRows.find((r) => r.lessonSlug === s.def.lesson);
        return {
          number: i + 1,
          name: s.def.name,
          difficulty: s.def.difficulty,
          topics: s.def.topics,
          repeat: s.def.repeat,
          ...statuses[i]!,
          lesson: lesson
            ? { slug: lesson.slug, title: lesson.title, minutes: lesson.minutes, completed: !!lp?.completedAt, scroll_pct: lp?.scrollPct ?? 0 }
            : null,
          chapter: chapters[i]!,
          last_run: lastRuns[s.def.slug] ?? null,
        };
      }),
      gauntlets: c.gauntlets.map((g) => {
        const unlockIdx = slugs.indexOf(g.unlockAfter);
        const unlocked = statuses.slice(0, unlockIdx + 1).every((x) => x.status === "passed" || x.status === "disputed");
        return { slug: g.slug, name: g.scenario.name, description: g.scenario.description, unlock_after: g.unlockAfter, unlocked, last_run: lastRuns[g.slug] ?? null };
      }),
    };
  });

  // Addition (M4): one gauntlet scenario with its recent runs.
  app.get<{ Params: { slug: string; scenario: string } }>("/api/courses/:slug/gauntlets/:scenario", async (req) => {
    const c = course(req.params.slug);
    const g = c.gauntlets.find((x) => x.slug === req.params.scenario);
    if (!g) throw new HttpError(404, `Unknown gauntlet "${req.params.scenario}".`);
    const slugs = c.course.stages.map((s) => s.slug);
    const statuses = stageStatuses(db, c.course.slug, slugs);
    const unlocked = statuses.slice(0, slugs.indexOf(g.unlockAfter) + 1).every((x) => x.status === "passed" || x.status === "disputed");
    const unlockStage = c.stages.find((s) => s.def.slug === g.unlockAfter);
    return {
      ...g.scenario,
      unlocked,
      unlock_after: { slug: g.unlockAfter, name: unlockStage?.def.name ?? g.unlockAfter },
      runs: state.runs.listRuns(c.course.slug, g.slug, 20),
      active_run_id: state.runs.activeId() ?? null,
    };
  });

  app.get<{ Params: { slug: string; lesson: string } }>("/api/courses/:slug/lessons/:lesson", async (req) => {
    const c = course(req.params.slug);
    const l = c.lessons[req.params.lesson];
    if (!l) throw new HttpError(404, `Unknown lesson "${req.params.lesson}".`);
    const lp = db
      .select()
      .from(schema.lessonProgress)
      .where(and(eq(schema.lessonProgress.courseSlug, c.course.slug), eq(schema.lessonProgress.lessonSlug, l.slug)))
      .get();
    const stage = c.stages.find((s) => s.def.lesson === l.slug);
    const chapter = stage ? chaptersFor(c.course.slug)[stage.index]! : null;
    const next = stage ? c.stages[stage.index + 1] : undefined;
    const nextLesson = next ? c.lessons[next.def.lesson] : undefined;
    return {
      slug: l.slug,
      title: l.title,
      summary: l.summary,
      minutes: l.minutes,
      code: l.code,
      recall: l.recall,
      beginner: l.beginner ? { code: l.beginner.code } : null,
      track: trackFor(c.course.slug),
      interview_signal: signalFor(l.interviewSignal),
      progress: { scroll_pct: lp?.scrollPct ?? 0, completed_at: lp?.completedAt ?? null, recall_reviewed_at: lp?.recallReviewedAt ?? null },
      chapter,
      stage: stage ? { slug: stage.def.slug, name: stage.def.name, number: stage.index + 1, status: stageStatuses(db, c.course.slug, c.course.stages.map((x) => x.slug))[stage.index]!.status } : null,
      next_lesson: nextLesson ? { slug: nextLesson.slug, title: nextLesson.title } : null,
    };
  });

  // Addition to spec 10 (D-007): saves reading position and completion (F1).
  app.put<{ Params: { slug: string; lesson: string } }>("/api/courses/:slug/lessons/:lesson/progress", async (req) => {
    const c = course(req.params.slug);
    if (!c.lessons[req.params.lesson]) throw new HttpError(404, `Unknown lesson "${req.params.lesson}".`);
    const body = parse(LessonProgressBody, req.body);
    const where = and(eq(schema.lessonProgress.courseSlug, c.course.slug), eq(schema.lessonProgress.lessonSlug, req.params.lesson));
    const existing = db.select().from(schema.lessonProgress).where(where).get();
    const completedAt = existing?.completedAt ?? (body.completed ? new Date().toISOString() : null);
    const scrollPct = Math.max(body.scroll_pct, 0);
    if (existing) db.update(schema.lessonProgress).set({ scrollPct, completedAt }).where(where).run();
    else db.insert(schema.lessonProgress).values({ courseSlug: c.course.slug, lessonSlug: req.params.lesson, scrollPct, completedAt }).run();
    return { scroll_pct: scrollPct, completed_at: completedAt };
  });

  // Marks a chapter's recall notes as gone through (chapter progress).
  app.put<{ Params: { slug: string; lesson: string } }>("/api/courses/:slug/lessons/:lesson/recall", async (req) => {
    const c = course(req.params.slug);
    const l = c.lessons[req.params.lesson];
    if (!l) throw new HttpError(404, `Unknown lesson "${req.params.lesson}".`);
    if (!l.recall) throw new HttpError(404, "This chapter has no recall notes yet.");
    const reviewed = parse(z.object({ reviewed: z.boolean() }).strict(), req.body).reviewed;
    const where = and(eq(schema.lessonProgress.courseSlug, c.course.slug), eq(schema.lessonProgress.lessonSlug, l.slug));
    const at = reviewed ? new Date().toISOString() : null;
    if (db.select().from(schema.lessonProgress).where(where).get()) db.update(schema.lessonProgress).set({ recallReviewedAt: at }).where(where).run();
    else db.insert(schema.lessonProgress).values({ courseSlug: c.course.slug, lessonSlug: l.slug, scrollPct: 0, recallReviewedAt: at }).run();
    return { recall_reviewed_at: at };
  });

  // Beginner start guide for a course (D-026): what you are building, your tools, what to do when stuck.
  app.get<{ Params: { slug: string } }>("/api/courses/:slug/start", async (req) => {
    const c = course(req.params.slug);
    if (!c.startGuide) throw new HttpError(404, "This course has no start guide yet.");
    return { title: c.startGuide.title, summary: c.startGuide.summary, code: c.startGuide.code, track: trackFor(c.course.slug) };
  });

  // Every chapter's recall notes on one page, for revision before an interview.
  app.get<{ Params: { slug: string } }>("/api/courses/:slug/recall", async (req) => {
    const c = course(req.params.slug);
    const chapters = chaptersFor(c.course.slug);
    return {
      slug: c.course.slug,
      name: c.course.name,
      track: trackFor(c.course.slug),
      chapters: c.stages.map((s, i) => {
        const l = c.lessons[s.def.lesson];
        return {
          number: i + 1,
          stage: { slug: s.def.slug, name: s.def.name },
          lesson: l ? { slug: l.slug, title: l.title } : null,
          recall: l?.recall ?? null,
          progress: chapters[i]!,
        };
      }),
    };
  });

  app.get<{ Params: { slug: string; stage: string } }>("/api/courses/:slug/stages/:stage", async (req) => {
    const c = course(req.params.slug);
    const s = c.stages.find((x) => x.def.slug === req.params.stage);
    if (!s) throw new HttpError(404, `Unknown stage "${req.params.stage}".`);
    const slugs = c.course.stages.map((x) => x.slug);
    const status = stageStatuses(db, c.course.slug, slugs)[s.index]!;
    const lesson = c.lessons[s.def.lesson];
    return {
      number: s.index + 1,
      name: s.def.name,
      difficulty: s.def.difficulty,
      topics: s.def.topics,
      repeat: s.def.repeat,
      timeout_s: s.def.timeout_s,
      brief_code: s.briefCode,
      beginner: lesson?.beginner ? { code: lesson.beginner.code } : null,
      track: trackFor(c.course.slug),
      chapter: chaptersFor(c.course.slug)[s.index]!,
      ...status,
      lesson: lesson ? { slug: lesson.slug, title: lesson.title, minutes: lesson.minutes } : null,
      prev: s.index > 0 ? { slug: c.stages[s.index - 1]!.def.slug, name: c.stages[s.index - 1]!.def.name } : null,
      next: c.stages[s.index + 1] ? { slug: c.stages[s.index + 1]!.def.slug, name: c.stages[s.index + 1]!.def.name } : null,
      runs: state.runs.listRuns(c.course.slug, s.def.slug, 20),
      active_run_id: state.runs.activeId() ?? null,
    };
  });

  // The prompt a learner pastes into their own AI to build this stage by hand, with full context (D-028).
  app.get<{ Params: { slug: string; stage: string } }>("/api/courses/:slug/stages/:stage/build-prompt", async (req) => {
    const c = course(req.params.slug);
    const s = c.stages.find((x) => x.def.slug === req.params.stage);
    if (!s) throw new HttpError(404, `Unknown stage "${req.params.stage}".`);
    const settings = getSettings(db);
    const track = c.tracks.find((t) => t.id === settings.track) ?? c.tracks[0]!;
    const prompt = buildStagePrompt({ course: c, stage: s, track, workspacePath: path.resolve(expandHome(settings.workspace_path)) });
    return { prompt, chars: prompt.length, track: track.name };
  });

  app.post<{ Params: { course: string; stage: string } }>("/api/stages/:course/:stage/dispute", async (req) => {
    const c = course(req.params.course);
    if (!c.stages.some((s) => s.def.slug === req.params.stage)) throw new HttpError(404, `Unknown stage "${req.params.stage}".`);
    const { note } = parse(DisputeBody, req.body);
    recordDispute(db, c.course.slug, req.params.stage, note);
    return { ok: true };
  });

  app.post("/api/runs", async (req, reply) => {
    const body = parse(StartRunBody, req.body);
    const r = state.runs.start(body);
    return reply.status(201).send(r);
  });

  app.get("/api/runs/active", async () => ({ id: state.runs.activeId() ?? null }));

  app.get<{ Params: { id: string } }>("/api/runs/:id", async (req) => {
    const r = state.runs.getRun(req.params.id);
    if (!r) throw new HttpError(404, "Unknown run.");
    return { ...toSummary(r), git_sha: r.gitSha, result: (r.resultJson as RunResult | null) ?? null };
  });

  app.post<{ Params: { id: string } }>("/api/runs/:id/cancel", async (req) => {
    state.runs.cancel(req.params.id);
    return { ok: true };
  });

  // Live log over SSE (spec 8.4): replays lines so far, then streams, then sends the result.
  app.get<{ Params: { id: string } }>("/api/runs/:id/stream", async (req, reply) => {
    const r = state.runs.getRun(req.params.id);
    if (!r) throw new HttpError(404, "Unknown run.");
    reply.hijack();
    const raw = reply.raw;
    raw.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive", "x-accel-buffering": "no" });
    const send = (event: string, data: unknown) => raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    const end = (status: string, result: unknown) => {
      send("end", { status, result });
      raw.end();
    };
    const sub = state.runs.subscribe(r.id, (ev) => {
      if (ev.type === "log") send("log", { line: ev.line });
      else {
        sub?.unsubscribe();
        clearInterval(ping);
        end(ev.status, ev.result);
      }
    });
    const ping = setInterval(() => raw.write(": ping\n\n"), 15_000);
    if (sub) {
      for (const line of sub.lines) send("log", { line });
      req.raw.on("close", () => {
        sub.unsubscribe();
        clearInterval(ping);
      });
      return;
    }
    clearInterval(ping);
    // Finished run: replay the log file.
    const lines = r.logPath && existsSync(r.logPath) ? readFileSync(r.logPath, "utf8").split("\n").filter(Boolean) : [];
    for (const line of lines) send("log", { line });
    const fresh = state.runs.getRun(r.id)!;
    end(fresh.status, fresh.resultJson ?? null);
  });

  app.get<{ Params: { id: string } }>("/api/runs/:id/log", async (req, reply) => {
    const r = state.runs.getRun(req.params.id);
    if (!r?.logPath || !existsSync(r.logPath)) throw new HttpError(404, "No log for that run.");
    return reply.type("text/plain; charset=utf-8").send(readFileSync(r.logPath, "utf8"));
  });

  // Used by the CLI so the server stays the only process touching Docker and the workspace when it runs.
  app.post<{ Params: { action: string }; Body: { course?: string } }>("/api/env/:action", async (req) => {
    const s = getSettings(db);
    const courseSlug = (req.body as { course?: string } | undefined)?.course ?? s.current_course;
    course(courseSlug);
    if (state.runs.activeId()) throw new HttpError(409, "A run is in progress; wait for it to finish.", { active_run_id: state.runs.activeId() });
    const lines: string[] = [];
    const log = (l: string) => lines.push(l);
    try {
      if (req.params.action === "up") await envUp(contentRoot, courseSlug, log);
      else if (req.params.action === "down") await envDown(contentRoot, courseSlug, log);
      else if (req.params.action === "reset") {
        await envUp(contentRoot, courseSlug, log);
        await envReset(log);
      } else throw new HttpError(404, `Unknown action "${req.params.action}".`);
    } catch (e) {
      if (e instanceof RunFailure) throw new HttpError(503, e.message, { fix: e.fix, lines });
      throw e;
    }
    return { ok: true, lines };
  });

  app.post("/api/init", async (req) => {
    const s = getSettings(db);
    const body = parse(InitBody, req.body ?? {});
    const courseSlug = body.course ?? s.current_course;
    const c = course(courseSlug);
    const track = body.track ?? (c.tracks.some((t) => t.id === s.track) ? s.track : c.tracks[0]!.id);
    const dest = path.resolve(expandHome(body.path ?? s.workspace_path));
    const lines: string[] = [];
    try {
      await initWorkspace(contentRoot, courseSlug, dest, (l) => lines.push(l), track);
    } catch (e) {
      if (e instanceof InitError) throw new HttpError(409, e.message);
      throw e;
    }
    if (body.path) putSettings(db, { workspace_path: dest });
    if (courseSlug !== s.current_course) putSettings(db, { current_course: courseSlug });
    if (track !== s.track) putSettings(db, { track });
    return { ok: true, path: dest, track, lines };
  });

  app.get<{ Params: { slug: string } }>("/api/status/:slug", async (req) => {
    const c = course(req.params.slug);
    const slugs = c.course.stages.map((s) => s.slug);
    return { current_stage: currentStage(db, c.course.slug, slugs), stages: stageStatuses(db, c.course.slug, slugs), reviews_due: null };
  });

  if (state.serveWeb && existsSync(paths.webDist)) {
    app.register(fastifyStatic, { root: paths.webDist, wildcard: false });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith("/api/")) return reply.status(404).send({ error: "Not found" });
      return reply.sendFile("index.html");
    });
  }
  return app;
}
