// Whole chat files: frontmatter plus body (docs/chat-format.md).
import { parseBody, serializeBody, type BodyWarning, type ChatBody } from "./body.js";
import { ChatFormatError, type ChatFormatWarning } from "./errors.js";
import { joinFile, splitFile } from "./file.js";
import {
  newFrontmatter,
  parseFrontmatter,
  serializeFrontmatter,
  type ChatFields,
  type Frontmatter,
} from "./frontmatter.js";

/** The format version this package reads and writes. */
export const CHAT_FORMAT_VERSION = 1;

export interface Chat {
  frontmatter: Frontmatter;
  body: ChatBody;
  /** `chat-format` from the file; 0 when absent (a file written by the current plugin). */
  version: number;
  /** The file is from a newer format version: show it, but never write it (§8). */
  readOnly: boolean;
  /** The file ended with a newline; kept on write. */
  finalNewline: boolean;
}

export type ChatWarning =
  ChatFormatWarning | BodyWarning | { code: "crlf" | "bom"; message: string };

/**
 * Parse a chat file. Throws {@link ChatFormatError} when the text can't be read as a chat at all
 * (no frontmatter, invalid YAML, or no `type: Chat`). Everything recoverable is a warning.
 */
export function parseChat(text: string): { chat: Chat; warnings: ChatWarning[] } {
  const split = splitFile(text);
  const warnings: ChatWarning[] = [];
  if (split.hadBom)
    warnings.push({
      code: "bom",
      message: "The file starts with a byte-order mark; it will be removed on save",
    });
  if (split.hadCrlf)
    warnings.push({
      code: "crlf",
      message: "The file uses CRLF line endings; it will be saved with LF",
    });

  const fm = parseFrontmatter(split.frontmatter);
  warnings.push(...fm.warnings);
  if (fm.frontmatter.fields.type !== "Chat") {
    throw new ChatFormatError("not-a-chat", 'The frontmatter has no "type: Chat"');
  }
  const body = parseBody(split.body);
  warnings.push(...body.warnings);

  const version = fm.frontmatter.fields.chatFormat ?? 0;
  return {
    chat: {
      frontmatter: fm.frontmatter,
      body: body.body,
      version,
      readOnly: version > CHAT_FORMAT_VERSION,
      finalNewline: split.body === "" || split.body.endsWith("\n"),
    },
    warnings,
  };
}

/** Serialize a chat file. Unchanged parts of a parsed chat are written back byte for byte. */
export function serializeChat(chat: Chat): string {
  if (chat.readOnly) {
    throw new ChatFormatError(
      "read-only",
      `This file uses chat-format ${chat.version}, which is newer than ${CHAT_FORMAT_VERSION}`,
    );
  }
  return joinFile(
    serializeFrontmatter(chat.frontmatter),
    serializeBody(chat.body, { finalNewline: chat.finalNewline }),
  );
}

/** A new, empty chat with the given fields (`type: Chat` and `chat-format: 1` are filled in). */
export function newChat(fields: ChatFields): Chat {
  return {
    frontmatter: newFrontmatter({ type: "Chat", chatFormat: CHAT_FORMAT_VERSION, ...fields }),
    body: { messages: [] },
    version: CHAT_FORMAT_VERSION,
    readOnly: false,
    finalNewline: true,
  };
}
