// Optional rendering (task 3.5b): math with KaTeX and diagrams with Mermaid. Each library is
// loaded only the first time it is needed, and only when its setting is on. Both run on text
// renderMarkdown has already escaped and marked; neither is ever given raw message HTML.
import DOMPurify from "dompurify";

type Katex = typeof import("katex").default;
type Mermaid = typeof import("mermaid").default;

let katex: Promise<Katex> | null = null;
let mermaid: Promise<Mermaid> | null = null;

function loadKatex(): Promise<Katex> {
  katex ??= Promise.all([import("katex"), import("katex/dist/katex.min.css")]).then(
    ([m]) => m.default,
  );
  return katex;
}

function loadMermaid(): Promise<Mermaid> {
  mermaid ??= import("mermaid").then((m) => m.default);
  return mermaid;
}

const DONE = "data-rendered";

/** Typeset every `[data-math]` element under `root`. Bad TeX shows as an error in place. */
export async function renderMath(root: HTMLElement): Promise<void> {
  const elements = [...root.querySelectorAll<HTMLElement>(`[data-math]:not([${DONE}])`)];
  if (elements.length === 0) return;
  const k = await loadKatex();
  for (const el of elements) {
    if (!el.isConnected || el.hasAttribute(DONE)) continue;
    const tex = el.textContent ?? "";
    el.setAttribute(DONE, "");
    el.setAttribute("title", tex);
    k.render(tex, el, {
      displayMode: el.dataset.math === "display",
      throwOnError: false,
      // No \href, \url or \includegraphics: message text isn't trusted.
      trust: false,
      strict: "ignore",
      maxSize: 50,
      maxExpand: 1000,
    });
  }
}

function token(name: string, fallback: string): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value || fallback;
}

let diagramCount = 0;

/**
 * Draw every `[data-diagram]` element under `root`. The source stays in the message (hidden
 * once drawn); a diagram that fails keeps its source and shows the error instead.
 */
export async function renderDiagrams(root: HTMLElement): Promise<void> {
  const elements = [...root.querySelectorAll<HTMLElement>(`[data-diagram]:not([${DONE}])`)];
  if (elements.length === 0) return;
  const m = await loadMermaid();
  // Colours follow the design tokens (and so the current theme).
  m.initialize({
    startOnLoad: false,
    securityLevel: "strict",
    theme: "base",
    htmlLabels: false,
    fontFamily: token("--font-sans", "sans-serif"),
    themeVariables: {
      background: token("--color-surface", "white"),
      primaryColor: token("--color-surface-raised", "white"),
      primaryTextColor: token("--color-text", "black"),
      primaryBorderColor: token("--color-border-strong", "gray"),
      lineColor: token("--color-text-muted", "gray"),
      secondaryColor: token("--color-accent-subtle", "lavender"),
      tertiaryColor: token("--color-bg-subtle", "whitesmoke"),
    },
  });
  for (const el of elements) {
    if (!el.isConnected || el.hasAttribute(DONE)) continue;
    el.setAttribute(DONE, "");
    const source = el.querySelector("code")?.textContent ?? "";
    try {
      const { svg } = await m.render(`diagram-${++diagramCount}`, source);
      const figure = document.createElement("div");
      figure.className = "diagram-figure";
      figure.setAttribute("role", "img");
      figure.setAttribute("aria-label", "Diagram");
      figure.innerHTML = DOMPurify.sanitize(svg, {
        USE_PROFILES: { svg: true, svgFilters: true },
      });
      el.prepend(figure);
      el.querySelector("pre")?.setAttribute("hidden", "");
    } catch (e) {
      const error = document.createElement("p");
      error.className = "diagram-error";
      error.textContent = `Couldn't draw this diagram: ${e instanceof Error ? e.message : String(e)}`;
      el.prepend(error);
    }
  }
}
