import { useState } from "react";
import { api } from "../api.ts";

interface BuildPrompt {
  prompt: string;
  chars: number;
  track: string;
}

/**
 * Copies a ready-made prompt for building this stage with ChatGPT or Claude as
 * a tutor: step by step, typed by hand, with every earlier stage's contract as
 * context (D-028). The prompt is built fresh on each click, so it includes the
 * current file list of the workspace.
 */
export function BuildWithAI({ course, stage }: { course: string; stage: string }) {
  const [state, setState] = useState<"idle" | "copying" | "copied" | "error">("idle");
  const [prompt, setPrompt] = useState<BuildPrompt | null>(null);
  const [error, setError] = useState<string | null>(null);

  const fetchPrompt = async () => {
    const p = await api<BuildPrompt>(`/courses/${course}/stages/${stage}/build-prompt`);
    setPrompt(p);
    return p;
  };

  const copy = async () => {
    setState("copying");
    setError(null);
    try {
      const p = await fetchPrompt();
      await navigator.clipboard.writeText(p.prompt);
      setState("copied");
      setTimeout(() => setState("idle"), 4000);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setState("error");
    }
  };

  return (
    <section className="mb-6 rounded-xl border border-sky-200 bg-sky-50/60 p-4 text-sm dark:border-sky-900 dark:bg-sky-950/20">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="font-semibold">Build it with your AI, by hand</p>
          <p className="mt-0.5 text-stone-600 dark:text-stone-400">
            Copies a prompt for ChatGPT or Claude with this stage, everything you built before it and your project setup. The AI guides you step by step, explains each part and reviews your code, while you type every line yourself. That is where the learning happens.
          </p>
        </div>
        <button
          type="button"
          onClick={copy}
          disabled={state === "copying"}
          className="shrink-0 rounded-md bg-sky-700 px-3 py-1.5 font-medium text-white hover:bg-sky-600 disabled:opacity-50"
        >
          {state === "copied" ? "Copied. Paste it into your AI" : state === "copying" ? "Copying…" : "Copy build prompt"}
        </button>
      </div>
      {error && <p className="mt-2 text-red-600">Could not copy: {error}</p>}
      <details
        className="mt-2"
        onToggle={(e) => {
          if ((e.currentTarget as HTMLDetailsElement).open && !prompt) fetchPrompt().catch((err) => setError(String(err)));
        }}
      >
        <summary className="cursor-pointer text-xs text-stone-500">See what gets copied{prompt ? ` (${Math.round(prompt.chars / 100) / 10}k characters, ${prompt.track})` : ""}</summary>
        {prompt && <pre className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap rounded border border-stone-200 bg-white p-3 text-xs dark:border-stone-800 dark:bg-stone-950">{prompt.prompt}</pre>}
      </details>
    </section>
  );
}
