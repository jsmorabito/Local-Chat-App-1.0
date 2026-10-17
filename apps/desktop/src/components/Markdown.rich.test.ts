// @vitest-environment jsdom
// Math (KaTeX, real) and diagrams (Mermaid, mocked: it needs a real layout engine).
import { cleanup, render, waitFor } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Markdown from "./Markdown.svelte";

const mermaid = vi.hoisted(() => ({
  initialize: vi.fn(),
  render: vi.fn<(id: string, source: string) => Promise<{ svg: string }>>(),
}));
vi.mock("mermaid", () => ({ default: mermaid }));

const ON = { math: true, diagrams: true };
const OFF = { math: false, diagrams: false };
const DIAGRAM = "```mermaid\ngraph TD; A-->B\n```";

describe("math and diagrams in messages", () => {
  beforeEach(() => {
    mermaid.initialize.mockReset();
    mermaid.render.mockReset();
  });
  afterEach(() => cleanup());

  it("typesets math with KaTeX when on", async () => {
    const { container } = render(Markdown, { text: "Area: $\\pi r^2$", rendering: ON });
    await waitFor(() => expect(container.querySelector(".katex")).not.toBeNull());
    expect(container.querySelector("[data-math]")?.getAttribute("title")).toBe("\\pi r^2");
  });

  it("shows TeX as text when off", async () => {
    const { container } = render(Markdown, { text: "Area: $\\pi r^2$", rendering: OFF });
    await new Promise((r) => setTimeout(r, 20));
    expect(container.querySelector(".katex")).toBeNull();
    expect(container.textContent).toContain("$\\pi r^2$");
  });

  it("doesn't let TeX create links or run anything", async () => {
    const { container } = render(Markdown, {
      text: "$\\href{javascript:alert(1)}{click}$ and $\\url{https://evil.example}$",
      rendering: ON,
    });
    await waitFor(() => expect(container.querySelectorAll(".katex, .katex-error").length).toBe(2));
    expect(container.querySelector("a")).toBeNull();
  });

  it("draws diagrams, sanitizing the SVG and hiding the source", async () => {
    mermaid.render.mockResolvedValue({
      svg: '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><g onclick="alert(1)"><text>A</text></g></svg>',
    });
    const { container } = render(Markdown, { text: DIAGRAM, rendering: ON });
    await waitFor(() => expect(container.querySelector(".diagram-figure svg")).not.toBeNull());
    expect(mermaid.render).toHaveBeenCalledWith(
      expect.stringMatching(/^diagram-/),
      "graph TD; A-->B\n",
    );
    expect(mermaid.initialize).toHaveBeenCalledWith(
      expect.objectContaining({ securityLevel: "strict" }),
    );
    expect(container.querySelector("script, [onclick]")).toBeNull();
    expect(container.querySelector(".diagram-source")?.hasAttribute("hidden")).toBe(true);
  });

  it("keeps the source and shows the error when a diagram is broken", async () => {
    mermaid.render.mockRejectedValue(new Error("Parse error on line 1"));
    const { container } = render(Markdown, { text: "```mermaid\ngraph ???\n```", rendering: ON });
    await waitFor(() =>
      expect(container.querySelector(".diagram-error")?.textContent).toContain(
        "Parse error on line 1",
      ),
    );
    expect(container.querySelector(".diagram-source")?.hasAttribute("hidden")).toBe(false);
    expect(container.textContent).toContain("graph ???");
  });

  it("waits for a streaming reply to finish before drawing, and never loads Mermaid when off", async () => {
    mermaid.render.mockResolvedValue({ svg: "<svg></svg>" });
    const view = render(Markdown, { text: DIAGRAM, rendering: ON, streaming: true });
    await new Promise((r) => setTimeout(r, 20));
    expect(mermaid.render).not.toHaveBeenCalled();
    await view.rerender({ text: DIAGRAM, rendering: ON, streaming: false });
    await waitFor(() => expect(mermaid.render).toHaveBeenCalledTimes(1));
    cleanup();
    mermaid.render.mockClear();
    render(Markdown, { text: DIAGRAM, rendering: OFF });
    await new Promise((r) => setTimeout(r, 20));
    expect(mermaid.render).not.toHaveBeenCalled();
  });
});
