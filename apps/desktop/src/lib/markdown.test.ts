// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { highlight, renderMarkdown } from "./markdown";

const dom = (html: string) => {
  const div = document.createElement("div");
  div.innerHTML = html;
  return div;
};

describe("markdown rendering", () => {
  it("renders common markdown", () => {
    const d = dom(
      renderMarkdown(
        "# Title\n\n**bold** and *it* and `code`\n\n- a\n- b\n\n| x | y |\n|---|---|\n| 1 | 2 |",
      ),
    );
    expect(d.querySelector("h1")?.textContent).toBe("Title");
    expect(d.querySelector("strong")?.textContent).toBe("bold");
    expect(d.querySelector("em")?.textContent).toBe("it");
    expect(d.querySelector("p code")?.textContent).toBe("code");
    expect(d.querySelectorAll("li")).toHaveLength(2);
    expect(d.querySelector("td")?.textContent).toBe("1");
  });

  it("highlights fenced code and adds a copy button and language label", () => {
    const d = dom(renderMarkdown("```ts\nconst x: number = 1; // one\n```"));
    const block = d.querySelector(".code-block")!;
    expect(block.querySelector(".code-lang")?.textContent).toBe("ts");
    expect(block.querySelector("button[data-copy-code]")?.textContent).toBe("Copy");
    const code = block.querySelector("code")!;
    expect(code.className).toContain("language-ts");
    expect(code.textContent).toBe("const x: number = 1; // one\n");
    expect(code.querySelector(".hljs-keyword")?.textContent).toBe("const");
    expect(code.querySelector(".hljs-comment")).not.toBeNull();
  });

  it("escapes code in unknown languages and odd info strings", () => {
    expect(highlight("<b>", "nope")).toBe("&lt;b&gt;");
    const d = dom(
      renderMarkdown('```"><img src=x onerror=alert(1)>\n<script>alert(1)</script>\n```'),
    );
    expect(d.querySelector("img, script")).toBeNull();
    expect(d.querySelector("code")?.textContent).toContain("<script>alert(1)</script>");
    expect(d.querySelector(".code-lang")).toBeNull();
  });

  it("never renders raw HTML, scripts or event attributes", () => {
    const hostile = [
      "<script>alert(1)</script>",
      '<img src="https://tracker.example/p.gif" onerror="alert(1)">',
      '<a href="#" onclick="alert(1)">x</a>',
      "<iframe src='https://evil.example'></iframe>",
      "<style>body{display:none}</style>",
    ].join("\n\n");
    const html = renderMarkdown(hostile);
    const d = dom(html);
    expect(d.querySelector("script, img, iframe, style")).toBeNull();
    expect(d.querySelector("[onclick], [onerror]")).toBeNull();
    // Shown as text instead.
    expect(d.textContent).toContain("<script>alert(1)</script>");
  });

  it("keeps only web and mail links, marked to open outside the app", () => {
    const d = dom(
      renderMarkdown(
        "[ok](https://example.com) [mail](mailto:a@example.com) [bad](javascript:alert(1)) [file](file:///etc/passwd) [data](data:text/html,hi) https://auto.example/x",
      ),
    );
    const links = [...d.querySelectorAll("a")];
    const hrefs = links.map((a) => a.getAttribute("href"));
    expect(hrefs).toContain("https://example.com");
    expect(hrefs).toContain("mailto:a@example.com");
    expect(hrefs).toContain("https://auto.example/x");
    expect(hrefs.some((h) => h && /^(javascript|file|data):/i.test(h))).toBe(false);
    for (const a of links.filter((a) => a.hasAttribute("href"))) {
      expect(a.hasAttribute("data-external")).toBe(true);
      expect(a.getAttribute("rel")).toBe("noopener noreferrer");
      expect(a.hasAttribute("target")).toBe(false);
    }
  });

  it("shows images as placeholders instead of loading them", () => {
    const d = dom(renderMarkdown("![a chart](https://tracker.example/pixel.png)"));
    expect(d.querySelector("img")).toBeNull();
    expect(d.querySelector(".image-placeholder")?.textContent).toBe("[a chart]");
  });

  it("copes with partial markdown while streaming", () => {
    const d = dom(renderMarkdown("Here is code:\n\n```py\nprint('hi'"));
    expect(d.querySelector("code")?.textContent).toContain("print('hi'");
  });
});
