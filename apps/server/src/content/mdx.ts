import { compile } from "@mdx-js/mdx";
import rehypeShiki from "@shikijs/rehype";
import remarkGfm from "remark-gfm";
import { visit } from "unist-util-visit";
import { parse as parseYaml } from "yaml";

/** Languages lessons and briefs may use in fenced code blocks. */
export const LANGS = ["java", "python", "toml", "ini", "sql", "typescript", "javascript", "bash", "shell", "json", "yaml", "http", "properties", "xml", "text"] as const;

/** Turns ```mermaid fences into <Mermaid chart="..."/> so the client renders them (themed). */
function remarkMermaid(file: string, problems: string[]) {
  return () => (tree: any) => {
    visit(tree, "code", (node: any, index: number | undefined, parent: any) => {
      if (node.lang !== "mermaid" || index === undefined || !parent) return;
      for (const [i, line] of String(node.value).split("\n").entries()) {
        if (line.includes(";")) {
          problems.push(
            `${file}: line ${(node.position?.start.line ?? 0) + 1 + i}: Mermaid diagram line contains ";", which Mermaid treats as a statement separator (use "," or #59;): ${line.trim()}`,
          );
        }
      }
      parent.children[index] = {
        type: "mdxJsxFlowElement",
        name: "Mermaid",
        attributes: [{ type: "mdxJsxAttribute", name: "chart", value: node.value }],
        children: [],
      };
    });
  };
}

/** Every fenced block must name its language (authoring guide, Style). */
function remarkRequireLang(file: string, problems: string[]) {
  return () => (tree: any) => {
    visit(tree, "code", (node: any) => {
      if (!node.lang) problems.push(`${file}: line ${node.position?.start.line}: code block has no language`);
      else if (node.lang !== "mermaid" && !(LANGS as readonly string[]).includes(node.lang))
        problems.push(`${file}: line ${node.position?.start.line}: code language "${node.lang}" is not one of ${LANGS.join(", ")}`);
    });
  };
}

export function splitFrontmatter(src: string): { data: unknown; body: string; bodyLineOffset: number } {
  const m = /^---\n([\s\S]*?)\n---\n/.exec(src);
  if (!m) return { data: undefined, body: src, bodyLineOffset: 0 };
  return { data: parseYaml(m[1]!), body: src.slice(m[0].length), bodyLineOffset: m[0].split("\n").length - 1 };
}

/** `## ` headings outside fenced code, in order. */
export function h2Headings(body: string): string[] {
  const out: string[] = [];
  let inFence = false;
  for (const line of body.split("\n")) {
    if (/^\s*```/.test(line)) inFence = !inFence;
    else if (!inFence && line.startsWith("## ")) out.push(line.slice(3).trim());
  }
  return out;
}

export function wordCount(body: string): number {
  // Prose only: drop fenced code, JSX tags and markdown punctuation.
  const prose = body.replace(/```[\s\S]*?```/g, " ").replace(/<[^>]+>/g, " ").replace(/[#*_`>|\-[\]()]/g, " ");
  return prose.split(/\s+/).filter((w) => /[A-Za-z0-9]/.test(w)).length;
}

export async function compileMdx(file: string, body: string): Promise<{ code: string; problems: string[] }> {
  const problems: string[] = [];
  try {
    const out = await compile(body, {
      outputFormat: "function-body",
      development: false,
      remarkPlugins: [remarkGfm, remarkRequireLang(file, problems), remarkMermaid(file, problems)],
      rehypePlugins: [
        [
          rehypeShiki,
          {
            themes: { light: "github-light", dark: "github-dark" },
            defaultColor: false,
            langs: [...LANGS],
            fallbackLanguage: "text",
          },
        ],
      ],
    });
    return { code: String(out), problems };
  } catch (e) {
    const err = e as Error & { line?: number; place?: { line?: number } };
    const line = err.line ?? err.place?.line;
    return { code: "", problems: [...problems, `${file}${line ? `: line ${line}` : ""}: MDX does not compile: ${err.message}`] };
  }
}
