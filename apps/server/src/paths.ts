import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const repoRoot = path.resolve(here, "../../..");
export const dataDir = process.env.FORGE_DATA_DIR ?? path.join(repoRoot, "data");
export const contentRoot = process.env.FORGE_CONTENT_DIR ?? path.join(repoRoot, "content");
export const paths = {
  db: path.join(dataDir, "forge.db"),
  backups: path.join(dataDir, "backups"),
  logs: path.join(dataDir, "logs"),
  pendingRuns: path.join(dataDir, "pending-runs"),
  runnerState: path.join(dataDir, "runner-state"),
  migrations: path.resolve(here, "../drizzle"),
  webDist: path.join(repoRoot, "apps/web/dist"),
  serverInfo: path.join(dataDir, "server.json"),
  envFile: path.resolve(here, "../.env"),
};
