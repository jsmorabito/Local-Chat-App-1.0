// Splitting a chat file into frontmatter and body (docs/chat-format.md §1–§2).
import { ChatFormatError } from "./errors.js";

const BOM = String.fromCharCode(0xfeff);

export interface SplitFile {
  /** Frontmatter text between the `---` lines, ending with a newline unless empty. */
  frontmatter: string;
  /** Everything after the closing `---` line. */
  body: string;
  /** The input used `\r\n`; it was converted to `\n` (writers always write `\n`). */
  hadCrlf: boolean;
  /** The input started with a byte-order mark; it was removed. */
  hadBom: boolean;
}

export function splitFile(text: string): SplitFile {
  const hadBom = text.startsWith(BOM);
  if (hadBom) text = text.slice(1);
  const hadCrlf = text.includes("\r\n");
  if (hadCrlf) text = text.replace(/\r\n/g, "\n");
  const m = /^---\n((?:[\s\S]*?\n)?)---(?:\n|$)/.exec(text);
  if (!m)
    throw new ChatFormatError(
      "no-frontmatter",
      "A chat file must start with a --- frontmatter block",
    );
  return { frontmatter: m[1]!, body: text.slice(m[0].length), hadCrlf, hadBom };
}

export function joinFile(frontmatter: string, body: string): string {
  return `---\n${frontmatter}---\n${body}`;
}
