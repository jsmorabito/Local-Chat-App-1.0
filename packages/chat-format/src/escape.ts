// Content escaping (docs/chat-format.md §3.1). The plugin splits a body wherever `## User` or
// `## Assistant` is followed by a newline, even mid-line, so the escape breaks up the `##`.
// Both functions are inverses: unescapeContent(escapeContent(x)) === x for any x.

const HEADING_ESCAPED = /#(\\*)# (User|Assistant)([ \t]*)$/gm;
const HEADING_UNESCAPE = /#\\(\\*)# (User|Assistant)([ \t]*)$/gm;
const COMMENT_ESCAPED = /^(\\*)<!-- chat:/gm;
const COMMENT_UNESCAPE = /^\\(\\*)<!-- chat:/gm;

export function escapeContent(text: string): string {
  return text.replace(HEADING_ESCAPED, "#\\$1# $2$3").replace(COMMENT_ESCAPED, "\\$1<!-- chat:");
}

export function unescapeContent(text: string): string {
  return text.replace(HEADING_UNESCAPE, "#$1# $2$3").replace(COMMENT_UNESCAPE, "$1<!-- chat:");
}
