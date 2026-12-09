import type { CourseYml, ForgeYml } from "@forge/shared";
import { ENV, urls } from "./env.ts";
import { RunFailure } from "./failure.ts";
import { withJava } from "./java.ts";

/** The workspace's track: forge.yml `track`, else the course's first track (D-021). */
export function resolveTrack(course: CourseYml, forge: ForgeYml) {
  const id = forge.track ?? course.tracks[0]!.id;
  const track = course.tracks.find((t) => t.id === id);
  if (!track) {
    throw new RunFailure(
      "unknown_track",
      `forge.yml says track "${id}", which ${course.slug} does not offer.`,
      `Set "track:" in forge.yml to one of: ${course.tracks.map((t) => t.id).join(", ")}.`,
    );
  }
  return track;
}

/**
 * Environment for the learner's build and service. Every track gets the same
 * variables, so a service in any language can find Postgres, Redis and the
 * payment provider: DATABASE_URL (postgres://), the JDBC form (D-003) and the
 * libpq PG* variables.
 */
export function serviceEnvFor(course: CourseYml, forge: ForgeYml, runId: string): NodeJS.ProcessEnv {
  const track = resolveTrack(course, forge);
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ...course.service_env,
    PORT: String(forge.port),
    DATABASE_URL: urls.pgProxied(),
    JDBC_DATABASE_URL: urls.jdbcProxied(),
    DATABASE_USERNAME: ENV.pg.user,
    DATABASE_PASSWORD: ENV.pg.password,
    PGHOST: ENV.pg.host,
    PGPORT: String(ENV.pg.proxiedPort),
    PGUSER: ENV.pg.user,
    PGPASSWORD: ENV.pg.password,
    PGDATABASE: ENV.pg.database,
    REDIS_URL: urls.redisProxied(),
    PAYMENT_PROVIDER_URL: `http://127.0.0.1:${ENV.paymentProvider.port}`,
    FORGE_RUN_ID: runId,
    FORGE_TRACK: track.id,
  };
  if (track.language === "python") {
    // Unbuffered output so service logs reach the run log as they happen.
    env.PYTHONUNBUFFERED = "1";
    // A virtualenv activated in the shell that started Forge must not leak into the learner's.
    delete env.VIRTUAL_ENV;
  }
  return track.language === "java" ? withJava(env) : env;
}
