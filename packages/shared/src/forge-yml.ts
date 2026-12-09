import { z } from "zod";

/** Contract file at the root of the learner's workspace (spec section 6). */
export const ForgeYml = z
  .object({
    course: z.string().min(1),
    /** Which language track this workspace is (D-021). Omitted means the course's first track. */
    track: z.string().min(1).optional(),
    build: z.string().min(1).optional(),
    run: z.string().min(1),
    port: z.number().int().min(1).max(65535),
    health: z.string().startsWith("/").default("/healthz"),
    debug: z.boolean().default(false),
    /**
     * Paths whose change triggers a rebuild ("." hashes the whole workspace,
     * skipping .venv, __pycache__, .git, target, node_modules and docs).
     * Omitted means the Java/Maven defaults.
     */
    build_inputs: z.array(z.string().min(1)).optional(),
  })
  .strict();
export type ForgeYml = z.infer<typeof ForgeYml>;
