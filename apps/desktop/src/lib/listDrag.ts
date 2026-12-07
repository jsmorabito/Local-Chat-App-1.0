// Moving a bullet (and the bullets nested under it) to another place in a note. These work on
// the note's lines as plain text so they can be tested without an editor.

const ITEM = /^(\s*)(?:[-*+]|\d+[.)])\s/;

/** A line of three or more "-", "*" or "_" is a rule, not a bullet. */
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;

export const isItem = (line: string): boolean => ITEM.test(line) && !RULE.test(line);
/** The spaces and tabs a line starts with. */
export const whitespaceOf = (line: string): string => /^\s*/.exec(line)?.[0] ?? "";
export const indentOf = (line: string): number => whitespaceOf(line).length;

/** The last line of the item at `at`: it takes in the lines under it that are indented more. */
export function blockEnd(lines: string[], at: number): number {
  const base = indentOf(lines[at] ?? "");
  let end = at;
  for (let n = at + 1; n < lines.length; n++) {
    const line = lines[n] ?? "";
    if (line.trim() === "" || indentOf(line) <= base) break;
    end = n;
  }
  return end;
}

export interface Move {
  /** The first and last line (0-based, inclusive) the move rewrites. */
  start: number;
  end: number;
  /** What those lines become. */
  lines: string[];
  /** Which of `lines` is the item that moved. */
  moved: number;
  /** The line (0-based) the item lands before: the drop line is drawn above it. */
  gap: number;
}

/** Where dropping the item at line `from` before or after line `target` would put it, or null
 *  when that leaves it where it is (or inside itself). The item takes the indent of the line it
 *  is dropped next to, so dropping it beside a nested bullet nests it too. */
export function moveItem(
  lines: string[],
  from: number,
  target: number,
  after: boolean,
): Move | null {
  if (!isItem(lines[from] ?? "") || target < 0 || target >= lines.length) return null;
  const end = blockEnd(lines, from);
  if (target >= from && target <= end) return null;
  const gap = after ? (isItem(lines[target] ?? "") ? blockEnd(lines, target) : target) + 1 : target;
  if (gap >= from && gap <= end + 1) return null;

  // The block takes the exact indent (tabs or spaces) of the line it lands beside, and what is
  // nested under it keeps its own extra indent, in whatever the note uses.
  const indent = isItem(lines[target] ?? "") ? whitespaceOf(lines[target] ?? "") : "";
  const own = indentOf(lines[from] ?? "");
  const block = lines.slice(from, end + 1).map((line) => {
    if (line.trim() === "") return line;
    return indent + line.slice(Math.min(own, indentOf(line)));
  });

  const rest = [...lines.slice(0, from), ...lines.slice(end + 1)];
  const at = gap > end ? gap - block.length : gap;
  const next = [...rest.slice(0, at), ...block, ...rest.slice(at)];
  const start = Math.min(from, gap);
  const last = Math.max(end, gap - 1);
  return { start, end: last, lines: next.slice(start, last + 1), moved: at - start, gap };
}
