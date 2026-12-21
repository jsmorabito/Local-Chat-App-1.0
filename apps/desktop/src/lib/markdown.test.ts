// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { highlight, renderMarkdown } from "./markdown";

const dom = (html: string) => {
  const div = document.createElement("div");
  div.innerHTML = html;
  return div;
};

describe("wikilinks", () => {
  it("become inert links carrying their target, read as their label or name", () => {
    const d = dom(
      renderMarkdown("See [[LLM Chats/Trip.md#Plans|Trip planning]] and [[Notes/Apollo 11]]."),
    );
    const links = [...d.querySelectorAll("a.wikilink")];
    expect(links.map((a) => [a.getAttribute("data-wikilink"), a.textContent])).toEqual([
      ["LLM Chats/Trip.md", "Trip planning"],
      ["Notes/Apollo 11", "Apollo 11"],
    ]);
    expect(links.every((a) => !a.hasAttribute("href"))).toBe(true);
  });

  it("are left alone in code, and can't carry markup", () => {
    const d = dom(renderMarkdown('`[[x]]` and [[a"><img src=x onerror=alert(1)>|b]]'));
    expect(d.querySelector("code")?.textContent).toBe("[[x]]");
    expect(d.querySelector("img")).toBeNull();
  });
});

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

  it("keeps links to Settings pages, marked to open inside the app, and nothing else with a hash", () => {
    const d = dom(
      renderMarkdown(
        "[a](#/settings/permissions) [b](#/settings) [c](#/chat/x) [d](#/settings/../../x) [e](#top)",
      ),
    );
    const links = [...d.querySelectorAll("a")];
    const kept = links.filter((a) => a.hasAttribute("href"));
    expect(kept.map((a) => a.getAttribute("href"))).toEqual([
      "#/settings/permissions",
      "#/settings",
    ]);
    for (const a of kept) {
      expect(a.hasAttribute("data-app-route")).toBe(true);
      expect(a.hasAttribute("data-external")).toBe(false);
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

describe("math and diagram markup (task 3.5b)", () => {
  const math = (text: string) => dom(renderMarkdown(text, { math: true }));

  it("leaves TeX alone when math is off", () => {
    const d = dom(renderMarkdown("Euler: $e^{i\\pi}+1=0$"));
    expect(d.querySelector("[data-math]")).toBeNull();
    expect(d.textContent).toContain("$e^{i\\pi}+1=0$");
  });

  it("marks inline and display TeX when math is on", () => {
    const d = math("Inline $a^2+b^2$ and \\(x_1\\).\n\n$$\n\\int_0^1 x\\,dx\n$$\n\n\\[ y = mx \\]");
    const inline = [...d.querySelectorAll('[data-math="inline"]')].map((e) => e.textContent);
    expect(inline).toEqual(["a^2+b^2", "x_1"]);
    const display = [...d.querySelectorAll('[data-math="display"]')].map((e) => e.textContent);
    expect(display).toEqual(["\\int_0^1 x\\,dx", "y = mx"]);
  });

  it("doesn't take prices or half-written blocks for math", () => {
    expect(math("It costs $5 and $10.").querySelector("[data-math]")).toBeNull();
    expect(math("$ x $").querySelector("[data-math]")).toBeNull();
    expect(math("$$\n\\frac{1}{2").querySelector("[data-math]")).toBeNull();
    expect(math("`$x$` in code").querySelector("[data-math]")).toBeNull();
  });

  it("keeps TeX as escaped text", () => {
    const d = math("$<img src=x onerror=alert(1)>$");
    expect(d.querySelector("img")).toBeNull();
    expect(d.querySelector("[data-math]")?.textContent).toBe("<img src=x onerror=alert(1)>");
  });

  it("marks mermaid blocks as diagrams only when diagrams are on", () => {
    const src = "```mermaid\ngraph TD; A-->B\n```";
    expect(dom(renderMarkdown(src)).querySelector("[data-diagram]")).toBeNull();
    expect(dom(renderMarkdown(src)).querySelector(".code-lang")?.textContent).toBe("mermaid");
    const d = dom(renderMarkdown(src, { diagrams: true }));
    expect(d.querySelector("[data-diagram] code")?.textContent).toBe("graph TD; A-->B\n");
  });
});
