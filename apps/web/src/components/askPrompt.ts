/**
 * Builds the prompt that "Ask ChatGPT" / "Claude" opens with. Pure and
 * deterministic so it can be unit-tested. It never takes the learner's name or
 * any other personal data: only the selected text, where it sits in the
 * course, the language track and the learner's level.
 */

export const MAX_SELECTION_CHARS = 1500;

export interface AskPromptInput {
  selection: string;
  /** The page's h1: lesson or stage title. */
  title?: string | null;
  /** Nearest h2 above the selection. */
  section?: string | null;
  /** Settings track id, e.g. "java-spring" or "python-django". */
  track?: string | null;
  level?: string | null;
}

const TRACKS: Record<string, { label: string; code: string }> = {
  "java-spring": { label: "Java with Spring Boot", code: "Java (Spring Boot)" },
  "python-django": { label: "Python with Django", code: "Python (Django)" },
};

export function trackInfo(track?: string | null): { label: string; code: string } {
  if (track && TRACKS[track]) return TRACKS[track];
  return { label: track ? track : "not chosen yet", code: "the learner's language (Java/Spring Boot or Python/Django)" };
}

/** Collapses whitespace and cuts to `max` characters, ending with "…". */
export function truncateSelection(text: string, max = MAX_SELECTION_CHARS): string {
  const clean = text.replace(/\r\n?/g, "\n").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max - 1).trimEnd()}…`;
}

function oneLine(s: string | null | undefined, max = 120): string | null {
  if (!s) return null;
  const t = s.replace(/\s+/g, " ").trim();
  if (!t) return null;
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

export function buildAskPrompt(input: AskPromptInput): string {
  const selection = truncateSelection(input.selection, MAX_SELECTION_CHARS);
  const { label, code } = trackInfo(input.track);
  const title = oneLine(input.title);
  const section = oneLine(input.section);
  const level = input.level === "beginner" || input.level === "intermediate" ? input.level : null;

  const levelLine =
    level === "beginner"
      ? "The learner is a beginner: assume no backend background. Use plain words, explain any term the first time it appears, and prefer an everyday analogy over technical detail."
      : level === "intermediate"
        ? "The learner is intermediate: they know basic programming and HTTP. Be concise, skip the basics, and focus on the exact idea in the text."
        : "Assume the learner is fairly new to backend development: keep it plain, but do not over-explain simple programming ideas.";

  const context = [
    "Course: Forge — Slot booking service (a small booking API: customers hold and book seats in time slots and pay for them)",
    title ? `Page: ${title}` : null,
    section ? `Section: ${section}` : null,
    `Language track: ${label}`,
    level ? `Learner level: ${level}` : null,
  ].filter(Boolean);

  return [
    "You are a patient tutor helping someone learn backend development. Explain the selected text below in the simplest way that is still correct.",
    "",
    "How to answer:",
    "1. Start with a plain answer in one or two sentences.",
    `2. Give one small everyday analogy or one tiny concrete example. If code helps, use ${code}, at most 10 lines.`,
    '3. "Why it matters here": one or two lines on how this shows up in Slot, for example when booking seats or taking payments.',
    "4. When you use a technical term, define it inline in a few words.",
    "5. End by suggesting one or two short follow-up questions I could ask.",
    "",
    "Keep the whole answer to about 150–400 words (one screen). No history, no lists of alternatives, no long caveats.",
    levelLine,
    "If the selected text is an exercise or task, explain what it asks and the ideas behind it, but do not write the solution or the implementation for me.",
    "",
    "Context:",
    ...context.map((c) => `- ${c}`),
    "",
    'Selected text (between the """ lines):',
    '"""',
    selection,
    '"""',
  ].join("\n");
}

export const MAX_URL_CHARS = 7000;

export const ASK_TARGETS = {
  chatgpt: "https://chatgpt.com/?q=",
  claude: "https://claude.ai/new?q=",
} as const;
export type AskTarget = keyof typeof ASK_TARGETS;

/**
 * The full URL to open. Percent-encoding can triple the length of text, so if
 * the URL is still over MAX_URL_CHARS the selection is cut further until it fits.
 */
export function buildAskUrl(target: AskTarget, input: AskPromptInput, maxUrl = MAX_URL_CHARS): string {
  const base = ASK_TARGETS[target];
  let budget = MAX_SELECTION_CHARS;
  for (;;) {
    const selection = truncateSelection(input.selection, budget);
    const url = base + encodeURIComponent(buildAskPrompt({ ...input, selection }));
    if (url.length <= maxUrl || budget <= 100) return url;
    budget = Math.floor(budget * 0.8);
  }
}
