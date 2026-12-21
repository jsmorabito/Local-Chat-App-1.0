// Markdown for assistant messages (build plan task 3.5). Message text comes from a model or from
// a file anyone could have edited, so it is treated as hostile: raw HTML is not rendered, the
// output is sanitized again with DOMPurify, images aren't loaded (a remote image would tell a
// server the chat was opened), and links are kept to http(s) and mailto. Links are opened by the
// view, never by navigating the app window.
import DOMPurify from "dompurify";
import hljs from "highlight.js/lib/common";
import MarkdownIt from "markdown-it";
import { mathSyntax } from "./mathSyntax";

const LANGUAGE_NAME = /^[\w+#.-]{1,32}$/;

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Syntax-highlighted HTML for a code block (escaped plain text for unknown languages). */
export function highlight(code: string, lang: string): string {
  const name = lang.toLowerCase();
  if (name && hljs.getLanguage(name)) {
    try {
      return hljs.highlight(code, { language: name, ignoreIllegals: true }).value;
    } catch {
      // fall through to plain text
    }
  }
  return escapeHtml(code);
}

export interface RenderOptions {
  /** Mark TeX for KaTeX (rendered by the view). */
  math?: boolean;
  /** Mark ```mermaid blocks as diagrams (rendered by the view). */
  diagrams?: boolean;
}

// Code blocks: a header with the language and a copy button above the highlighted code.
function codeBlock(code: string, info: string): string {
  const first = info.trim().split(/\s+/)[0] ?? "";
  const lang = LANGUAGE_NAME.test(first) ? first : "";
  const label = lang ? `<span class="code-lang">${escapeHtml(lang)}</span>` : "<span></span>";
  const cls = lang ? `hljs language-${escapeHtml(lang)}` : "hljs";
  return (
    `<div class="code-block"><div class="code-head">${label}` +
    `<button type="button" class="code-copy" data-copy-code="">Copy</button></div>` +
    `<pre><code class="${cls}">${highlight(code, lang)}</code></pre></div>`
  );
}

// A diagram's source; the view swaps in the drawing, or keeps the source with an error.
function diagramBlock(code: string): string {
  return `<div class="diagram" data-diagram=""><pre class="diagram-source"><code>${escapeHtml(code)}</code></pre></div>`;
}

/** The last part of a path without `.md`: what a wikilink with no alias reads as. */
function linkName(target: string): string {
  const last = target.split("/").filter(Boolean).at(-1) ?? target;
  return last.replace(/\.md$/i, "");
}

// Obsidian wikilinks, `[[path#heading|label]]`: an inert link carrying its target, which the view
// turns into a chip when it names a saved chat (and leaves as plain text otherwise).
function wikilinks(md: MarkdownIt) {
  md.inline.ruler.before("link", "wikilink", (state, silent) => {
    const { src, pos } = state;
    if (src.charCodeAt(pos) !== 0x5b || src.charCodeAt(pos + 1) !== 0x5b) return false;
    const end = src.indexOf("]]", pos + 2);
    if (end < 0) return false;
    const inner = src.slice(pos + 2, end);
    if (!inner.trim() || /[\n[\]]/.test(inner)) return false;
    if (!silent) state.push("wikilink", "", 0).content = inner;
    state.pos = end + 2;
    return true;
  });
  md.renderer.rules.wikilink = (tokens, idx) => {
    const [targetPart = "", ...alias] = tokens[idx]!.content.split("|");
    const target = targetPart.split("#")[0]!.trim();
    const label = alias.join("|").trim() || linkName(target) || target;
    return `<a class="wikilink" data-wikilink="${escapeHtml(target)}">${escapeHtml(label)}</a>`;
  };
}

function build(options: RenderOptions): MarkdownIt {
  const md = new MarkdownIt({ html: false, linkify: true, breaks: false });
  wikilinks(md);
  md.renderer.rules.fence = (tokens, idx) => {
    const t = tokens[idx]!;
    if (options.diagrams && t.info.trim().split(/\s+/)[0]?.toLowerCase() === "mermaid")
      return diagramBlock(t.content);
    return codeBlock(t.content, t.info);
  };
  md.renderer.rules.code_block = (tokens, idx) => codeBlock(tokens[idx]!.content, "");
  // Images: show the alt text (and the address) instead of loading anything.
  md.renderer.rules.image = (tokens, idx) => {
    const token = tokens[idx]!;
    const alt = token.children?.map((c) => c.content).join("") || "image";
    const src = token.attrGet("src") ?? "";
    return `<span class="image-placeholder" title="${escapeHtml(src)}">[${escapeHtml(alt)}]</span>`;
  };
  if (options.math) mathSyntax(md, escapeHtml);
  return md;
}

const instances = new Map<string, MarkdownIt>();
function parser(options: RenderOptions): MarkdownIt {
  const key = `${options.math ? 1 : 0}${options.diagrams ? 1 : 0}`;
  let md = instances.get(key);
  if (!md) instances.set(key, (md = build(options)));
  return md;
}

const SAFE_LINK = /^(https?:|mailto:)/i;
/** A link to a page of this app's Settings or its documentation, which opens in the app instead
 *  of the browser. */
const APP_LINK = /^#\/(settings(\/[a-z0-9-]+){0,2}|docs(\/[a-z0-9-]+){0,2})$/i;

let hooked = false;
function purifier() {
  if (!hooked) {
    DOMPurify.addHook("afterSanitizeAttributes", (node) => {
      if (node.tagName === "A") {
        const href = node.getAttribute("href") ?? "";
        if (APP_LINK.test(href)) {
          node.setAttribute("data-app-route", "");
        } else if (!SAFE_LINK.test(href)) node.removeAttribute("href");
        else {
          node.setAttribute("rel", "noopener noreferrer");
          node.setAttribute("data-external", "");
        }
        node.removeAttribute("target");
      }
    });
    hooked = true;
  }
  return DOMPurify;
}

const ALLOWED_TAGS = [
  "p",
  "br",
  "hr",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "strong",
  "em",
  "s",
  "del",
  "code",
  "pre",
  "blockquote",
  "ul",
  "ol",
  "li",
  "a",
  "table",
  "thead",
  "tbody",
  "tr",
  "th",
  "td",
  "span",
  "div",
  "button",
];

/** Markdown to sanitized HTML. */
export function renderMarkdown(text: string, options: RenderOptions = {}): string {
  const html = parser(options).render(text);
  return purifier().sanitize(html, {
    ALLOWED_TAGS,
    ALLOWED_ATTR: [
      "href",
      "title",
      "class",
      "type",
      "data-copy-code",
      "data-math",
      "data-diagram",
      "data-external",
      "data-wikilink",
      "rel",
      "start",
      "align",
    ],
    ALLOW_DATA_ATTR: false,
  });
}
