import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { Settings, type SettingsPatch } from "@forge/shared";
import { schema, type Db } from "./db/index.ts";

export const DEFAULT_SETTINGS: Settings = {
  workspace_path: path.join(os.homedir(), "forge-workspace", "slot"),
  current_course: "slot-booking-core",
  track: "java-spring",
  learner_name: null,
  onboarded: false,
  learner_level: null,
  level_prompt_dismissed: false,
  service_port: null,
  theme: "system",
  reading_font_size: "md",
  tutor_model: "claude-sonnet-5-5",
  monthly_spend_cap_usd: 20,
};

export function getSettings(db: Db): Settings {
  const rows = db.select().from(schema.settings).all();
  const stored: Record<string, unknown> = {};
  for (const r of rows) stored[r.key] = r.value;
  const merged = { ...DEFAULT_SETTINGS, ...stored };
  const parsed = Settings.safeParse(merged);
  return parsed.success ? parsed.data : DEFAULT_SETTINGS;
}

export function putSettings(db: Db, patch: SettingsPatch): Settings {
  db.transaction((tx) => {
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined) continue;
      const existing = tx.select().from(schema.settings).where(eq(schema.settings.key, key)).get();
      if (existing) tx.update(schema.settings).set({ value }).where(eq(schema.settings.key, key)).run();
      else tx.insert(schema.settings).values({ key, value }).run();
    }
  });
  return getSettings(db);
}

export function expandHome(p: string) {
  return p.startsWith("~/") ? path.join(os.homedir(), p.slice(2)) : p;
}
