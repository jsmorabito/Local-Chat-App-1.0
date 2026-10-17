// Chat body: the selected-text quote and the `## User` / `## Assistant` messages
// (docs/chat-format.md §3). Each parsed message keeps the raw text of its pieces, so anything
// that wasn't changed is written back byte for byte; new or changed pieces are written in
// canonical form.
import { escapeContent, unescapeContent } from "./escape.js";
import { parseParts, renderParts, type Part } from "./parts.js";

export type Role = "user" | "assistant";

export type MessageStatus = "complete" | "streaming" | "cancelled" | "error";

/** The JSON object in a `<!-- chat:msg {...} -->` comment. Unknown keys are kept. */
export interface MessageMeta {
  id?: string;
  time?: string;
  model?: string;
  provider?: string;
  status?: MessageStatus | (string & {});
  error?: string;
  edited?: boolean;
  "edited-from"?: string;
  [key: string]: unknown;
}

/** One entry of the version 0 `[!info]- N tool calls` summary. */
export interface ToolSummaryEntry {
  name: string;
  input: Record<string, unknown>;
}

export interface Message {
  role: Role;
  meta?: MessageMeta;
  /** Assistant only: label from the version 0 `> [!note]- <label>` callout. */
  modelLabel?: string;
  /** Assistant only: skill id from `> [!tip]- Skill: <id>`. */
  skill?: string;
  /** Assistant only: the version 0 tool summary (`> [!info]-`). */
  toolSummary?: ToolSummaryEntry[];
  /**
   * Message content after the callouts and metadata comment, unescaped. When writing, `parts`
   * wins if it changed since reading (or is set on a new message); otherwise `text` is written.
   */
  text: string;
  /** `text` split into text, tool and attachment parts (§3.3). */
  parts?: Part[];
  /** Raw pieces as read, used to write unchanged parts back verbatim. Absent on new messages. */
  source?: MessageSource;
}

export interface MessageSource {
  /** Newlines between the heading line and the content. */
  leading: string;
  /** Newlines after the content, before the next heading or the end of the file. */
  trailing: string;
  /** The message was the last one in the file it was read from. */
  wasLast?: boolean;
  note?: Piece<string>;
  tip?: Piece<string>;
  info?: Piece<ToolSummaryEntry[]>;
  meta?: Piece<MessageMeta>;
  /** Escaped text as read. */
  text: Piece<string>;
  parts?: Part[];
}

interface Piece<T> {
  raw: string;
  value: T;
}

export interface ChatBody {
  /** Text of the `> [!quote] Selected text` callout, when present. */
  selectedText?: string;
  messages: Message[];
  /** Raw text before the first heading, written back verbatim while it is unchanged. */
  lead?: Piece<{ selectedText?: string; preamble?: string }>;
  /** Text before the first heading that isn't a selected-text quote, kept verbatim. */
  preamble?: string;
}

export interface BodyWarning {
  code: "malformed-metadata" | "malformed-tool" | "malformed-attachment";
  message: string;
  messageIndex: number;
}

const HEADING = /^## (User|Assistant)$/;
const NOTE = /^> \[!note\]- ([^\n]+)(?:\n\n?|$)/;
const TIP = /^> \[!tip\]-? Skill: ([^\n]+)(?:\n\n?|$)/;
const INFO = /^> \[!info\]-? \d+ tool calls?(?:\n|$)((?:>[^\n]*(?:\n|$))*)\n?/;
const META = /^<!-- chat:msg (.*) -->(?:\n|$)/;
const SELECTED = /^(\n*)> \[!quote\] Selected text\n((?:>[^\n]*(?:\n|$))*)(\n*)$/;

/** Parse a body (the text after the frontmatter's closing `---` line). Line endings must be `\n`. */
export function parseBody(body: string): { body: ChatBody; warnings: BodyWarning[] } {
  const lines = body.split(/(?<=\n)/);
  const warnings: BodyWarning[] = [];
  const sections: { role: Role; text: string }[] = [];
  let lead = "";
  for (const line of lines) {
    const m = HEADING.exec(line.replace(/\n$/, ""));
    if (m) {
      sections.push({ role: m[1] === "User" ? "user" : "assistant", text: "" });
    } else if (sections.length) {
      sections[sections.length - 1]!.text += line;
    } else {
      lead += line;
    }
  }

  const result: ChatBody = { messages: [] };
  const selected = SELECTED.exec(lead);
  if (selected) {
    const selectedText = selected[2]!
      .replace(/\n$/, "")
      .split("\n")
      .map((l) => l.replace(/^> ?/, ""))
      .join("\n");
    result.selectedText = selectedText;
  } else if (lead.replace(/\n/g, "") !== "") {
    result.preamble = lead;
  }
  result.lead = { raw: lead, value: leadValue(result) };

  sections.forEach((section, index) => {
    const message = parseSection(section.role, section.text, index, warnings);
    if (index === sections.length - 1 && message.source) message.source.wasLast = true;
    result.messages.push(message);
  });
  return { body: result, warnings };
}

function parseSection(role: Role, raw: string, index: number, warnings: BodyWarning[]): Message {
  const leading = /^\n*/.exec(raw)![0];
  const trailing = /\n*$/.exec(raw.slice(leading.length))![0];
  let rest = raw.slice(leading.length, raw.length - trailing.length);
  const source: MessageSource = { leading, trailing, text: { raw: "", value: "" } };
  const message: Message = { role, text: "", source };

  if (role === "assistant") {
    let m = NOTE.exec(rest);
    if (m) {
      message.modelLabel = m[1]!.trim();
      source.note = { raw: m[0], value: message.modelLabel };
      rest = rest.slice(m[0].length);
    }
    m = TIP.exec(rest);
    if (m) {
      message.skill = m[1]!.trim();
      source.tip = { raw: m[0], value: message.skill };
      rest = rest.slice(m[0].length);
    }
    m = INFO.exec(rest);
    if (m) {
      message.toolSummary = parseToolSummary(m[1]!);
      source.info = { raw: m[0], value: clone(message.toolSummary) };
      rest = rest.slice(m[0].length);
    }
  }

  const meta = META.exec(rest);
  if (meta) {
    let value: unknown;
    try {
      value = JSON.parse(meta[1]!);
    } catch {
      value = undefined;
    }
    if (value !== null && typeof value === "object" && !Array.isArray(value)) {
      message.meta = value as MessageMeta;
      source.meta = { raw: meta[0], value: clone(message.meta) };
      rest = rest.slice(meta[0].length);
    } else {
      warnings.push({
        code: "malformed-metadata",
        message: `Message ${index + 1} has a chat:msg comment that isn't a JSON object; it is kept as text`,
        messageIndex: index,
      });
    }
  }

  message.text = unescapeContent(rest);
  source.text = { raw: rest, value: message.text };
  const parsed = parseParts(message.text);
  message.parts = parsed.parts;
  source.parts = clone(parsed.parts);
  for (const w of parsed.warnings) {
    warnings.push({
      code: w.code,
      message: `Message ${index + 1}: ${w.message}`,
      messageIndex: index,
    });
  }
  return message;
}

/** Parse the lines of an `[!info]` callout after its title, the way the plugin does. */
function parseToolSummary(lines: string): ToolSummaryEntry[] {
  const calls: ToolSummaryEntry[] = [];
  let name: string | null = null;
  for (const line of lines.split("\n")) {
    const n = /^> \*\*(.+)\*\*$/.exec(line);
    const i = /^> `(.+)`$/.exec(line);
    if (n) {
      name = n[1]!;
    } else if (i && name) {
      let input: Record<string, unknown> = {};
      try {
        const parsed: unknown = JSON.parse(i[1]!.replace(/…$/, ""));
        if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
          input = parsed as Record<string, unknown>;
        }
      } catch {
        // Truncated or malformed input: the plugin uses {} too.
      }
      calls.push({ name, input });
      name = null;
    }
  }
  return calls;
}

/** Render the version 0 tool summary exactly as the plugin does (ChatHistory.renderToolCallBlock). */
export function renderToolSummary(calls: ToolSummaryEntry[]): string {
  const label = calls.length === 1 ? "1 tool call" : `${calls.length} tool calls`;
  let block = `> [!info]- ${label}\n`;
  for (const call of calls) {
    const input = JSON.stringify(call.input);
    const shown = input.length > 300 ? input.slice(0, 297) + "…" : input;
    block += `>\n> **${call.name}**\n> \`${shown}\`\n`;
  }
  return block + "\n";
}

/** Serialize a body. Unchanged pieces are written back as read. */
function leadValue(body: ChatBody): { selectedText?: string; preamble?: string } {
  return clone({ selectedText: body.selectedText, preamble: body.preamble });
}

/** Serialize a body. Unchanged pieces are written back as read. */
export function serializeBody(body: ChatBody, options: { finalNewline?: boolean } = {}): string {
  let out: string;
  if (body.lead && same(body.lead.value, leadValue(body))) {
    out = body.lead.raw;
  } else {
    out = body.preamble ?? "\n";
    if (body.selectedText !== undefined) {
      const quoted = body.selectedText
        .split("\n")
        .map((l) => `> ${l}`)
        .join("\n");
      out += `> [!quote] Selected text\n${quoted}\n\n`;
    }
  }

  body.messages.forEach((message, i) => {
    const last = i === body.messages.length - 1;
    out += serializeMessage(message, last, options.finalNewline ?? true);
  });
  return out;
}

/**
 * A raw piece written back, with its separator fixed if what follows it changed: a piece
 * followed by more content must end with a newline, and a piece at the end has none.
 */
function reuse(raw: string, more: boolean): string {
  if (!more) return raw.replace(/\n+$/, "");
  return raw.endsWith("\n") ? raw : raw + "\n\n";
}

function serializeMessage(message: Message, last: boolean, finalNewline: boolean): string {
  const src = message.source;
  const text = contentToWrite(message);
  const hasMeta = message.meta !== undefined;
  const hasInfo = message.toolSummary !== undefined && message.toolSummary.length > 0;
  const hasTip = message.skill !== undefined;
  let out = (message.role === "user" ? "## User\n" : "## Assistant\n") + (src?.leading ?? "\n");

  if (message.role === "assistant") {
    if (message.modelLabel !== undefined) {
      const more = hasTip || hasInfo || hasMeta || text !== "";
      out +=
        src?.note && src.note.value === message.modelLabel
          ? reuse(src.note.raw, more)
          : `> [!note]- ${message.modelLabel}` + (more ? "\n\n" : "");
    }
    if (hasTip) {
      const more = hasInfo || hasMeta || text !== "";
      out +=
        src?.tip && src.tip.value === message.skill
          ? reuse(src.tip.raw, more)
          : `> [!tip]- Skill: ${message.skill}` + (more ? "\n\n" : "");
    }
    if (hasInfo) {
      const more = hasMeta || text !== "";
      const raw =
        src?.info && same(src.info.value, message.toolSummary)
          ? src.info.raw
          : renderToolSummary(message.toolSummary!);
      out += more ? (raw.endsWith("\n") ? raw : raw + "\n\n") : raw.replace(/\n+$/, "");
    }
  }

  if (hasMeta) {
    const more = text !== "";
    out +=
      src?.meta && same(src.meta.value, message.meta)
        ? reuse(src.meta.raw, more).replace(/\n\n$/, "\n")
        : `<!-- chat:msg ${JSON.stringify(message.meta)} -->` + (more ? "\n" : "");
  }
  out += text;
  const canonical = last ? (finalNewline ? "\n" : "") : "\n\n";
  let trailing = src?.trailing ?? canonical;
  // A message that ended its file (often with no final newline, as the plugin writes) may now
  // be followed by another one: it needs at least a blank line before the next heading.
  if (!last && src?.wasLast && !trailing.endsWith("\n\n")) trailing = "\n\n";
  out += trailing;
  return out;
}

/** The escaped content to write for a message: raw if unchanged, else from parts or text. */
function contentToWrite(message: Message): string {
  const src = message.source;
  const partsChanged =
    message.parts !== undefined && !(src?.parts && same(src.parts, message.parts));
  if (partsChanged) return escapeContent(renderParts(message.parts!));
  if (src && src.text.value === message.text) return src.text.raw;
  return escapeContent(message.text);
}

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
