import { existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";

/**
 * Finds a JDK so build.sh / run.sh work even when JAVA_HOME is not exported
 * in the shell that started Forge (Homebrew's openjdk is keg-only).
 */
export function detectJavaHome(env: NodeJS.ProcessEnv = process.env): string | null {
  const candidates: string[] = [];
  if (env.JAVA_HOME) candidates.push(env.JAVA_HOME);
  try {
    const out = execFileSync("/usr/libexec/java_home", { stdio: ["ignore", "pipe", "ignore"], timeout: 5000 }).toString().trim();
    if (out) candidates.push(out);
  } catch {
    /* no registered JDK */
  }
  candidates.push(
    "/opt/homebrew/opt/openjdk@25/libexec/openjdk.jdk/Contents/Home",
    "/opt/homebrew/opt/openjdk/libexec/openjdk.jdk/Contents/Home",
    "/usr/local/opt/openjdk@25/libexec/openjdk.jdk/Contents/Home",
    // Linux packages (Debian/Ubuntu, Fedora).
    "/usr/lib/jvm/java-25-openjdk-amd64",
    "/usr/lib/jvm/java-25-openjdk-arm64",
    "/usr/lib/jvm/java-25-openjdk",
    "/usr/lib/jvm/default-java",
  );
  return candidates.find((c) => existsSync(path.join(c, "bin", "java"))) ?? null;
}

export function withJava(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const home = detectJavaHome(env);
  if (!home) return env;
  return { ...env, JAVA_HOME: home, PATH: `${path.join(home, "bin")}:${env.PATH ?? ""}` };
}
