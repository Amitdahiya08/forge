import { z } from "zod";

export const Settings = z.object({
  workspace_path: z.string().min(1),
  current_course: z.string().min(1),
  /** Language track the learner builds in, e.g. java-spring or python-django (D-021). */
  track: z.string().min(1),
  /** Asked once on first visit; used to greet the learner. Never leaves the machine. */
  learner_name: z.string().max(60).nullable(),
  /** True once the welcome screen (name and track) has been completed or skipped. */
  onboarded: z.boolean(),
  /**
   * How much backend experience the learner has (D-026). null means "not asked
   * yet": learners who onboarded before beginner mode, or who skipped the
   * welcome screen. Beginners see chapter primers open and a start guide nudge.
   */
  learner_level: z.enum(["beginner", "intermediate"]).nullable(),
  /** True once the learner has dismissed the Home prompt that asks for their level. */
  level_prompt_dismissed: z.boolean(),
  /**
   * Port Forge starts your service on, overriding forge.yml `port`. null means
   * "use forge.yml". Forge passes it to the service as PORT (D-013).
   */
  service_port: z.number().int().min(1024).max(65535).nullable(),
  theme: z.enum(["system", "light", "dark"]),
  reading_font_size: z.enum(["sm", "md", "lg"]),
  /** Used from M2; stored now so the settings page is stable. */
  tutor_model: z.string().min(1),
  monthly_spend_cap_usd: z.number().min(0),
});
export type Settings = z.infer<typeof Settings>;

export const SettingsPatch = Settings.partial();
export type SettingsPatch = z.infer<typeof SettingsPatch>;
