import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { parse as parseYaml } from "yaml";
import { ForgeYml } from "@forge/shared";

export class ForgeYmlError extends Error {
  constructor(
    public code: "workspace_missing" | "forge_yml_missing" | "forge_yml_invalid",
    message: string,
  ) {
    super(message);
  }
}

export function readForgeYml(workspace: string): ForgeYml {
  if (!existsSync(workspace)) throw new ForgeYmlError("workspace_missing", `The workspace ${workspace} does not exist.`);
  const file = path.join(workspace, "forge.yml");
  if (!existsSync(file)) throw new ForgeYmlError("forge_yml_missing", `There is no forge.yml in ${workspace}.`);
  let raw: unknown;
  try {
    raw = parseYaml(readFileSync(file, "utf8"));
  } catch (e) {
    throw new ForgeYmlError("forge_yml_invalid", `forge.yml is not valid YAML: ${(e as Error).message}`);
  }
  const parsed = ForgeYml.safeParse(raw);
  if (!parsed.success) {
    const detail = parsed.error.issues.map((i) => `field "${i.path.join(".") || "(root)"}": ${i.message}`).join("; ");
    throw new ForgeYmlError("forge_yml_invalid", `forge.yml is invalid: ${detail}`);
  }
  return parsed.data;
}
