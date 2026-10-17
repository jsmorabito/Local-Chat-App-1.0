// Finds TeX in markdown for the optional math rendering (task 3.5b): `$…$`, `\(…\)` inline and
// `$$…$$`, `\[…\]` as blocks. It only marks the TeX (escaped, as text); KaTeX turns it into
// formulas later, in the view. `$5 and $10` stays text: like Pandoc, an opening `$` can't be
// followed by a space, and a closing `$` can't follow a space or come before a digit.
import type MarkdownIt from "markdown-it";

type InlineRule = Parameters<MarkdownIt["inline"]["ruler"]["before"]>[2];
type BlockRule = Parameters<MarkdownIt["block"]["ruler"]["before"]>[2];

const mathInline: InlineRule = (state, silent) => {
  const src = state.src;
  const pos = state.pos;
  let open: string;
  let close: string;
  let display = false;
  if (src.startsWith("\\(", pos)) [open, close] = ["\\(", "\\)"];
  else if (src.startsWith("$$", pos)) [open, close, display] = ["$$", "$$", true];
  else if (src[pos] === "$") [open, close] = ["$", "$"];
  else return false;

  const start = pos + open.length;
  const dollar = open === "$";
  if (dollar && /\s/.test(src[start] ?? " ")) return false;
  let end = src.indexOf(close, start);
  while (dollar && end !== -1 && src[end - 1] === "\\") end = src.indexOf(close, end + 1);
  if (end === -1 || end === start) return false;
  if (dollar && (/\s/.test(src[end - 1]!) || /\d/.test(src[end + 1] ?? ""))) return false;

  if (!silent) {
    const token = state.push("math_inline", "", 0);
    token.content = src.slice(start, end);
    token.meta = { display };
  }
  state.pos = end + close.length;
  return true;
};

const mathBlock: BlockRule = (state, startLine, endLine, silent) => {
  if (state.sCount[startLine]! - state.blkIndent >= 4) return false;
  const lineText = (n: number) =>
    state.src.slice(state.bMarks[n]! + state.tShift[n]!, state.eMarks[n]);
  const first = lineText(startLine);
  let close: string;
  let rest: string;
  if (first.startsWith("$$")) [close, rest] = ["$$", first.slice(2)];
  else if (first.startsWith("\\[")) [close, rest] = ["\\]", first.slice(2)];
  else return false;

  let content: string;
  let last = startLine;
  const trimmed = rest.trimEnd();
  if (trimmed.length > close.length && trimmed.endsWith(close)) {
    content = trimmed.slice(0, -close.length);
  } else {
    const lines = [rest];
    let found = false;
    for (last = startLine + 1; last < endLine; last++) {
      const text = lineText(last).trimEnd();
      if (text.endsWith(close)) {
        lines.push(text.slice(0, -close.length));
        found = true;
        break;
      }
      lines.push(text);
    }
    // Not closed (yet, while a reply streams): leave it as ordinary text.
    if (!found) return false;
    content = lines.join("\n");
  }
  if (silent) return true;
  state.line = last + 1;
  const token = state.push("math_block", "", 0);
  token.block = true;
  token.content = content.trim();
  token.map = [startLine, state.line];
  return true;
};

export function mathSyntax(md: MarkdownIt, escapeHtml: (s: string) => string): void {
  md.inline.ruler.before("escape", "math_inline", mathInline);
  md.block.ruler.before("fence", "math_block", mathBlock, {
    alt: ["paragraph", "reference", "blockquote", "list"],
  });
  md.renderer.rules.math_inline = (tokens, idx) => {
    const t = tokens[idx]!;
    const kind = (t.meta as { display?: boolean } | null)?.display ? "display" : "inline";
    return `<span class="math" data-math="${kind}">${escapeHtml(t.content)}</span>`;
  };
  md.renderer.rules.math_block = (tokens, idx) =>
    `<div class="math math-display" data-math="display">${escapeHtml(tokens[idx]!.content)}</div>\n`;
}
