import type { Settings } from "@forge/shared";

export function applyTheme(theme: Settings["theme"]) {
  try {
    localStorage.setItem("forge-theme", theme);
  } catch {
    /* storage unavailable */
  }
  const dark = theme === "dark" || (theme === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.classList.toggle("dark", dark);
  window.dispatchEvent(new Event("forge-theme"));
}

export function isDark() {
  return document.documentElement.classList.contains("dark");
}
