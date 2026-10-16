export type ChatFormatErrorCode =
  | "no-frontmatter"
  | "invalid-yaml"
  | "duplicate-key"
  | "not-a-mapping"
  | "not-a-chat"
  | "read-only";

/** Thrown when a file can't be read as a chat at all. Recoverable oddities are warnings instead. */
export class ChatFormatError extends Error {
  constructor(
    readonly code: ChatFormatErrorCode,
    message: string,
    /** 1-based line number within the frontmatter block, when known. */
    readonly line?: number,
  ) {
    super(message);
    this.name = "ChatFormatError";
  }
}

/** Something odd that was read without losing data (for example a known key with an unexpected shape). */
export interface ChatFormatWarning {
  code: "unexpected-shape";
  key: string;
  message: string;
}
