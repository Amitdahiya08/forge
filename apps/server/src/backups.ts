import { existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";

const KEEP = 14;

/** Copies the database to backups/forge-YYYY-MM-DD.db (once per UTC day) and keeps the newest 14. */
export async function backupIfDue(sqlite: Database.Database, dir: string, log: (m: string) => void, now = new Date()) {
  mkdirSync(dir, { recursive: true });
  const name = `forge-${now.toISOString().slice(0, 10)}.db`;
  const file = path.join(dir, name);
  if (!existsSync(file)) {
    await sqlite.backup(file);
    log(`backup written: ${file}`);
  }
  const all = readdirSync(dir)
    .filter((n) => /^forge-\d{4}-\d{2}-\d{2}\.db$/.test(n))
    .sort()
    .reverse();
  for (const old of all.slice(KEEP)) {
    rmSync(path.join(dir, old));
    log(`backup pruned: ${old}`);
  }
}

export function scheduleDailyBackups(sqlite: Database.Database, dir: string, log: (m: string) => void) {
  // Checking hourly makes "once per day" robust to sleep/wake and long-running servers.
  const timer = setInterval(() => backupIfDue(sqlite, dir, log).catch((e) => log(`backup failed: ${(e as Error).message}`)), 60 * 60 * 1000);
  timer.unref();
  return timer;
}
