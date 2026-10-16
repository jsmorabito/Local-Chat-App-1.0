// Test helper: the example files embedded in docs/chat-format.md, keyed by file name.
import spec from "../../../../docs/chat-format.md?raw";

export const specExamples: Map<string, string> = new Map(
  [...spec.matchAll(/^`````markdown file=(\S+)\n([\s\S]*?)\n`````$/gm)].map((m) => [
    m[1]!,
    m[2]! + "\n",
  ]),
);

/** Split a chat file into its frontmatter text (without `---` lines) and body. */
export function splitFile(file: string): { frontmatter: string; body: string } {
  const m = file.match(/^---\n([\s\S]*?\n)?---\n([\s\S]*)$/);
  if (!m) throw new Error("no frontmatter");
  return { frontmatter: m[1] ?? "", body: m[2]! };
}
