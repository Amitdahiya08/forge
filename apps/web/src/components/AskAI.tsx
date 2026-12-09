import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, type Settings } from "../api.ts";
import { buildAskUrl, type AskPromptInput, type AskTarget } from "./askPrompt.ts";

export { buildAskPrompt, buildAskUrl } from "./askPrompt.ts";

const SCOPE = ".prose, [data-ask-ai]";
const HINT_KEY = "forge-ask-ai-hint-seen";
const MIN_CHARS = 2;
const BAR_HEIGHT = 40;
const GAP = 8;

interface Pending {
  top: number;
  left: number;
  input: Omit<AskPromptInput, "track" | "level">;
}

function hintSeen(): boolean {
  try {
    return localStorage.getItem(HINT_KEY) === "1";
  } catch {
    return true;
  }
}

function markHintSeen() {
  try {
    localStorage.setItem(HINT_KEY, "1");
  } catch {
    /* storage unavailable */
  }
}

function elementOf(node: Node | null): Element | null {
  if (!node) return null;
  return node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
}

function isEditable(el: Element | null): boolean {
  return !!el?.closest("input, textarea, select, [contenteditable=''], [contenteditable='true']");
}

/** Nearest h2 that comes before `node` in document order, within the same page. */
function precedingH2(node: Node): string | null {
  const headings = Array.from(document.querySelectorAll("main h2"));
  let found: Element | null = null;
  for (const h of headings) {
    if (h.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING || h.contains(node)) found = h;
    else break;
  }
  return found?.textContent ?? null;
}

/** Reads the current selection; returns where to show the button, or null to hide it. */
function readSelection(): Pending | null {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
  const text = sel.toString().trim();
  if (text.length < MIN_CHARS) return null;
  const range = sel.getRangeAt(0);
  const anchor = elementOf(range.commonAncestorContainer);
  if (!anchor || isEditable(anchor) || isEditable(document.activeElement)) return null;
  const scope = anchor.closest(SCOPE);
  if (!scope) return null;
  const rect = range.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) return null;
  // Below the sticky header (about 48px) there must be room above; otherwise go below.
  const above = rect.top - BAR_HEIGHT - GAP;
  const top = above > 56 ? above : Math.min(rect.bottom + GAP, window.innerHeight - BAR_HEIGHT - GAP);
  const left = Math.max(GAP, Math.min(rect.left + rect.width / 2, window.innerWidth - GAP));
  return {
    top,
    left,
    input: {
      selection: text,
      title: document.querySelector("main h1")?.textContent ?? null,
      section: precedingH2(range.startContainer),
    },
  };
}

/**
 * Select text in a lesson, brief or recall note (anything inside `.prose` or
 * `[data-ask-ai]`) and a small bar offers to open ChatGPT or Claude in a new
 * tab with a prompt that asks for a short, simple explanation. Nothing is sent
 * anywhere until the learner clicks; the learner's name is never included.
 */
export function AskAI() {
  const settings = useQuery({ queryKey: ["settings"], queryFn: () => api<Settings>("/settings") });
  const [pending, setPending] = useState<Pending | null>(null);
  const [showHint, setShowHint] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const barRef = useRef<HTMLDivElement>(null);

  const hide = useCallback(() => setPending(null), []);

  useEffect(() => {
    const update = () => {
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => {
        // Keyboard focus moved into the bar: keep it where it is.
        if (barRef.current?.contains(document.activeElement)) return;
        setPending(readSelection());
      }, 150);
    };
    const onKey = (e: KeyboardEvent) => {
      const bar = barRef.current;
      if (e.key === "Escape") {
        if (bar?.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
        setPending(null);
      } else if (e.key === "Tab" && !e.shiftKey && bar && !bar.contains(document.activeElement)) {
        // Keyboard users: Tab after selecting text jumps into the bar.
        e.preventDefault();
        bar.querySelector("button")?.focus();
      }
    };
    const onScroll = () => setPending(null);
    document.addEventListener("selectionchange", update);
    document.addEventListener("mouseup", update);
    document.addEventListener("keyup", update);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, { passive: true, capture: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.clearTimeout(timer.current);
      document.removeEventListener("selectionchange", update);
      document.removeEventListener("mouseup", update);
      document.removeEventListener("keyup", update);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, { capture: true });
      window.removeEventListener("resize", onScroll);
    };
  }, []);

  // First-time tip: shown once there is something to select on the page.
  useEffect(() => {
    if (hintSeen()) return;
    const t = window.setTimeout(() => {
      if (document.querySelector(SCOPE)) setShowHint(true);
    }, 1500);
    return () => window.clearTimeout(t);
  }, []);

  useEffect(() => {
    if (pending && showHint) {
      markHintSeen();
      setShowHint(false);
    }
  }, [pending, showHint]);

  const dismissHint = () => {
    markHintSeen();
    setShowHint(false);
  };

  const open = (target: AskTarget) => {
    if (!pending) return;
    const s = settings.data;
    const url = buildAskUrl(target, {
      ...pending.input,
      track: s?.track ?? null,
      level: s?.learner_level ?? null,
    });
    window.open(url, "_blank", "noopener,noreferrer");
    dismissHint();
    setPending(null);
  };

  return (
    <>
      {pending && (
        <div
          ref={barRef}
          role="toolbar"
          aria-label="Explain the selected text"
          style={{ position: "fixed", top: pending.top, left: pending.left, transform: "translateX(-50%)" }}
          className="z-40 flex items-center gap-1 rounded-full border border-stone-200 bg-white p-1 text-xs shadow-lg dark:border-stone-700 dark:bg-stone-900"
          onMouseDown={(e) => e.preventDefault()}
        >
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => open("chatgpt")}
            aria-label="Ask ChatGPT to explain the selected text (opens a new tab)"
            className="rounded-full bg-stone-900 px-3 py-1.5 font-medium text-white hover:bg-stone-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stone-500 dark:bg-stone-100 dark:text-stone-900 dark:hover:bg-stone-300"
          >
            Ask ChatGPT
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => open("claude")}
            aria-label="Ask Claude to explain the selected text (opens a new tab)"
            className="rounded-full px-2 py-1.5 text-stone-600 hover:bg-stone-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stone-500 dark:text-stone-300 dark:hover:bg-stone-800"
          >
            Claude
          </button>
        </div>
      )}
      {showHint && !pending && (
        <div
          role="status"
          className="fixed bottom-4 right-4 z-40 flex max-w-xs items-start gap-3 rounded-lg border border-stone-200 bg-white p-3 text-sm text-stone-700 shadow-lg dark:border-stone-700 dark:bg-stone-900 dark:text-stone-300"
        >
          <p>Tip: select any text to ask ChatGPT to explain it.</p>
          <button
            type="button"
            onClick={dismissHint}
            aria-label="Dismiss tip"
            className="rounded px-1 text-stone-500 hover:bg-stone-100 hover:text-stone-900 dark:hover:bg-stone-800 dark:hover:text-stone-100"
          >
            ×
          </button>
        </div>
      )}
    </>
  );
}
