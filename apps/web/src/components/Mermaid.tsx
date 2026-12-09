import { useEffect, useId, useState } from "react";
import { isDark } from "../theme.ts";

let mermaidPromise: Promise<typeof import("mermaid").default> | undefined;
function loadMermaid() {
  mermaidPromise ??= import("mermaid").then((m) => m.default);
  return mermaidPromise;
}

/** Client-side Mermaid that re-renders when the theme changes. */
export function Mermaid({ chart }: { chart: string }) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, "");
  const [svg, setSvg] = useState<string>("");
  const [error, setError] = useState<string>("");
  const [themeTick, setThemeTick] = useState(0);

  useEffect(() => {
    const on = () => setThemeTick((n) => n + 1);
    window.addEventListener("forge-theme", on);
    const mq = matchMedia("(prefers-color-scheme: dark)");
    mq.addEventListener("change", on);
    return () => {
      window.removeEventListener("forge-theme", on);
      mq.removeEventListener("change", on);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    loadMermaid()
      .then(async (mermaid) => {
        mermaid.initialize({ startOnLoad: false, theme: isDark() ? "dark" : "neutral", securityLevel: "strict", fontFamily: "inherit" });
        await mermaid.parse(chart); // throws with the parse error; render() would also inject an error graphic into <body>
        const { svg } = await mermaid.render(`m${id}${themeTick}`, chart);
        if (!cancelled) setSvg(svg);
      })
      .catch((e) => !cancelled && setError(String(e?.message ?? e)));
    return () => {
      cancelled = true;
    };
  }, [chart, id, themeTick]);

  if (error) return <pre className="text-xs text-red-600">Diagram failed to render: {error}</pre>;
  return <figure className="not-prose my-6 flex justify-center overflow-x-auto" dangerouslySetInnerHTML={{ __html: svg }} aria-label="Diagram" />;
}
