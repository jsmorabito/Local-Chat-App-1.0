// Keyboard behaviour of the message input, kept out of the component so it can be tested.

export interface KeyLike {
  key: string;
  shiftKey: boolean;
  altKey?: boolean;
  isComposing?: boolean;
}

/** Enter sends; Shift+Enter (or Alt+Enter) inserts a newline; IME composition never sends. */
export function shouldSend(event: KeyLike): boolean {
  return event.key === "Enter" && !event.shiftKey && !event.altKey && !event.isComposing;
}

/** Text worth sending: anything with non-whitespace content, trimmed at the end only. */
export function sendableText(text: string): string | null {
  return text.trim() === "" ? null : text.replace(/\s+$/, "");
}
