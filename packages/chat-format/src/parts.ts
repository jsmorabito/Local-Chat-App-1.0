// Message parts: text, `[!tool]` callouts and `[!attachment]` callouts
// (docs/chat-format.md §3.3, §4, §5). Parts are separated by a blank line.

export type ToolStatus = "ok" | "error" | "denied" | "blocked" | "cancelled" | "pending";

/** The JSON object in a `<!-- chat:tool {...} -->` comment. Unknown keys are kept. */
export interface ToolMeta {
  id?: string;
  status?: ToolStatus | (string & {});
  time?: string;
  server?: string;
  reason?: string;
  truncated?: boolean;
  /** Auto's prompt-injection screen flagged the result, for this reason. */
  flagged?: string;
  /** The user chose not to pass a flagged result to the model; it is never sent. */
  withheld?: boolean;
  /** Auto mode's reviewer's verdict on the call, and why. */
  review?: { decision: string; reason: string };
  [key: string]: unknown;
}

export interface TextPart {
  type: "text";
  text: string;
}

export interface ToolPart {
  type: "tool";
  name: string;
  meta: ToolMeta;
  /** The parsed tool input. */
  input: unknown;
  /** The input exactly as written, reused while `input` is unchanged. */
  inputText?: string;
  /** The result text; absent while pending, or when denied or blocked. */
  result?: string;
}

/** The JSON object in a `<!-- chat:attachment {...} -->` comment. Unknown keys are kept. */
export interface AttachmentMeta {
  name?: string;
  type?: string;
  size?: number;
  [key: string]: unknown;
}

export interface Attachment {
  meta: AttachmentMeta;
  /** Link label, normally the file name. */
  label: string;
  /** Relative, URL-encoded path, for example `attachments/<chat id>/photo.png`. */
  href: string;
  /** Written as an image embed (`![…](…)`) rather than a link. */
  embed: boolean;
}

export interface AttachmentsPart {
  type: "attachments";
  items: Attachment[];
}

export type Part = TextPart | ToolPart | AttachmentsPart;

export interface PartWarning {
  code: "malformed-tool" | "malformed-attachment";
  message: string;
}

/** Results longer than this many UTF-8 bytes are cut when written (§4). */
export const TOOL_RESULT_LIMIT = 64 * 1024;

const TOOL_TITLE = /^> \[!tool\]- (.+?)(?: · (\S+))?$/;
const ATTACHMENT_TITLE = /^> \[!attachment\]- \d+ attachments?$/;

/** Split unescaped message content into parts. Malformed callouts are kept as text, with a warning. */
export function parseParts(text: string): { parts: Part[]; warnings: PartWarning[] } {
  const lines = text.split("\n");
  const parts: Part[] = [];
  const warnings: PartWarning[] = [];
  let buffer: string[] = [];

  const flush = () => {
    // The blank line that separates a text part from a callout belongs to the separator.
    while (buffer.length && buffer[buffer.length - 1] === "") buffer.pop();
    while (buffer.length && buffer[0] === "") buffer.shift();
    if (buffer.length) parts.push({ type: "text", text: buffer.join("\n") });
    buffer = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const startsBlock =
      (i === 0 || lines[i - 1] === "") && (TOOL_TITLE.test(line) || ATTACHMENT_TITLE.test(line));
    if (!startsBlock) {
      buffer.push(line);
      continue;
    }
    let end = i;
    while (end + 1 < lines.length && lines[end + 1]!.startsWith(">")) end++;
    const block = lines.slice(i, end + 1);
    const parsed = TOOL_TITLE.test(line) ? parseTool(block) : parseAttachments(block);
    if (typeof parsed === "string") {
      warnings.push({
        code: TOOL_TITLE.test(line) ? "malformed-tool" : "malformed-attachment",
        message: parsed,
      });
      buffer.push(...block);
    } else {
      flush();
      parts.push(parsed);
    }
    i = end;
  }
  flush();
  return { parts, warnings };
}

/** Lines inside a callout without their `> ` prefix, or null if a line isn't quoted properly. */
function unquote(lines: string[]): string[] | null {
  const out: string[] = [];
  for (const line of lines) {
    if (line === ">") out.push("");
    else if (line.startsWith("> ")) out.push(line.slice(2));
    else return null;
  }
  return out;
}

function parseJsonObject(text: string): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(text);
    return v !== null && typeof v === "object" && !Array.isArray(v)
      ? (v as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** Parse a `[!tool]` callout; returns an error message when it is malformed. */
function parseTool(block: string[]): ToolPart | string {
  const title = TOOL_TITLE.exec(block[0]!)!;
  const lines = unquote(block.slice(1));
  if (!lines) return "A [!tool] callout has a line that doesn't start with '> '";
  const comment = /^<!-- chat:tool (.*) -->$/.exec(lines[0] ?? "");
  const meta = comment ? parseJsonObject(comment[1]!) : null;
  if (!meta) return "A [!tool] callout is missing its chat:tool comment";

  const fences: { lang: string; content: string }[] = [];
  let i = 1;
  while (i < lines.length) {
    const open = /^(`{3,})(json|text)$/.exec(lines[i]!);
    if (!open) return `Unexpected line in a [!tool] callout: ${JSON.stringify(lines[i])}`;
    const close = lines.indexOf(open[1]!, i + 1);
    if (close === -1) return "A [!tool] callout has an unclosed code fence";
    fences.push({ lang: open[2]!, content: lines.slice(i + 1, close).join("\n") });
    i = close + 1;
  }
  const [input, result, extra] = fences;
  if (!input || input.lang !== "json" || (result && result.lang !== "text") || extra) {
    return "A [!tool] callout must have a json block and at most one text block";
  }
  let parsedInput: unknown;
  try {
    parsedInput = JSON.parse(input.content);
  } catch {
    return "A [!tool] callout's input isn't valid JSON";
  }
  const part: ToolPart = {
    type: "tool",
    name: title[1]!,
    meta: meta as ToolMeta,
    input: parsedInput,
    inputText: input.content,
  };
  if (result) part.result = result.content;
  return part;
}

const LINK = /^(!?)\[((?:[^\]\\]|\\.)*)\]\(([^)\s]+)\)$/;

/** Parse an `[!attachment]` callout; returns an error message when it is malformed. */
function parseAttachments(block: string[]): AttachmentsPart | string {
  const lines = unquote(block.slice(1));
  if (!lines || lines.length === 0 || lines.length % 2 !== 0) {
    return "An [!attachment] callout must hold comment and link line pairs";
  }
  const items: Attachment[] = [];
  for (let i = 0; i < lines.length; i += 2) {
    const comment = /^<!-- chat:attachment (.*) -->$/.exec(lines[i]!);
    const meta = comment ? parseJsonObject(comment[1]!) : null;
    const link = LINK.exec(lines[i + 1]!);
    if (!meta || !link) return "An [!attachment] callout has a malformed entry";
    items.push({
      meta: meta as AttachmentMeta,
      embed: link[1] === "!",
      label: link[2]!,
      href: link[3]!,
    });
  }
  return { type: "attachments", items };
}

/** Render parts as unescaped message content, joined by blank lines. */
export function renderParts(parts: Part[]): string {
  return parts.map(renderPart).join("\n\n");
}

function quote(lines: string[]): string {
  return lines.map((l) => (l === "" ? ">" : `> ${l}`)).join("\n");
}

function fenceFor(content: string): string {
  const longest = Math.max(0, ...[...content.matchAll(/`+/g)].map((m) => m[0].length));
  return "`".repeat(Math.max(3, longest + 1));
}

function renderPart(part: Part): string {
  if (part.type === "text") return part.text;
  if (part.type === "attachments") {
    const n = part.items.length;
    const lines = part.items.flatMap((a) => [
      `<!-- chat:attachment ${JSON.stringify(a.meta)} -->`,
      `${a.embed ? "!" : ""}[${a.label}](${a.href})`,
    ]);
    return `> [!attachment]- ${n} attachment${n === 1 ? "" : "s"}\n${quote(lines)}`;
  }
  const status = typeof part.meta.status === "string" ? part.meta.status : "ok";
  const input = part.inputText ?? JSON.stringify(part.input);
  const lines = [`<!-- chat:tool ${JSON.stringify(part.meta)} -->`];
  const inFence = fenceFor(input);
  lines.push(`${inFence}json`, ...input.split("\n"), inFence);
  if (part.result !== undefined) {
    const outFence = fenceFor(part.result);
    lines.push(`${outFence}text`, ...part.result.split("\n"), outFence);
  }
  return `> [!tool]- ${part.name} · ${status}\n${quote(lines)}`;
}

/** Number of UTF-8 bytes in a string, without TextEncoder (not in every target runtime). */
export function utf8Length(s: string): number {
  let n = 0;
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    n += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
  }
  return n;
}

/**
 * Apply the §4 size cap to a tool part: results over {@link TOOL_RESULT_LIMIT} UTF-8 bytes are
 * cut, marked `truncated`, and end with a `[truncated: <bytes> bytes]` line. Returns a new part.
 */
export function capToolResult(part: ToolPart, limit = TOOL_RESULT_LIMIT): ToolPart {
  if (part.result === undefined) return part;
  const total = utf8Length(part.result);
  if (total <= limit) return part;
  let bytes = 0;
  let cut = "";
  for (const ch of part.result) {
    const size = utf8Length(ch);
    if (bytes + size > limit) break;
    bytes += size;
    cut += ch;
  }
  return {
    ...part,
    meta: { ...part.meta, truncated: true },
    result: `${cut}\n[truncated: ${total} bytes]`,
  };
}
