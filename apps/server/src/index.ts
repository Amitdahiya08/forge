import { existsSync, rmSync, watch, writeFileSync } from "node:fs";
import { openDatabase } from "./db/index.ts";
import { backupIfDue, scheduleDailyBackups } from "./backups.ts";
import { ContentValidationError, loadContent, type Content } from "./content/loader.ts";
import { contentRoot, paths } from "./paths.ts";
import { RunManager } from "./runs.ts";
import { buildApp } from "./app.ts";

const log = (m: string) => console.log(`[forge] ${m}`);
const PORT = Number(process.env.FORGE_PORT ?? 4600);

async function main() {
  if (existsSync(paths.envFile)) process.loadEnvFile(paths.envFile);

  // Content first: invalid content must stop the server with file and field named (spec 7).
  let content: Content;
  try {
    content = await loadContent(contentRoot);
  } catch (e) {
    if (e instanceof ContentValidationError) {
      console.error(`[forge] ${e.message}`);
      process.exit(1);
    }
    throw e;
  }
  for (const w of content.warnings) log(`content warning: ${w}`);
  log(`content loaded: ${Object.keys(content.courses).join(", ")}`);

  const { db, sqlite } = openDatabase(paths.db, paths.migrations);
  log(`database ready at ${paths.db}`);
  await backupIfDue(sqlite, paths.backups, log);
  scheduleDailyBackups(sqlite, paths.backups, log);

  const runs = new RunManager(db, () => content, log);
  runs.recoverInterrupted();
  const imported = runs.importPendingRuns();
  if (imported) log(`imported ${imported} run(s) made by the CLI while the server was down`);

  // Recompile content on change; keep serving the last good version if an edit breaks it.
  let timer: NodeJS.Timeout | undefined;
  watch(contentRoot, { recursive: true }, (_ev, file) => {
    if (!file || /(^|\/)(reference|starter|target|node_modules)(\/|$)/.test(file)) return;
    clearTimeout(timer);
    timer = setTimeout(async () => {
      try {
        content = await loadContent(contentRoot);
        log(`content reloaded (${file})`);
      } catch (e) {
        log(`content reload failed, keeping the previous version:\n${(e as Error).message}`);
      }
    }, 300);
  });

  const app = buildApp({ db, sqlite, content: () => content, runs, serveWeb: process.env.NODE_ENV === "production" });
  await app.listen({ host: "127.0.0.1", port: PORT });
  log(`listening on http://127.0.0.1:${PORT}`);
  // Lets the `forge` CLI find this server on whatever port it uses.
  writeFileSync(paths.serverInfo, JSON.stringify({ url: `http://127.0.0.1:${PORT}`, pid: process.pid }));

  const shutdown = async () => {
    rmSync(paths.serverInfo, { force: true });
    await app.close();
    sqlite.close();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
