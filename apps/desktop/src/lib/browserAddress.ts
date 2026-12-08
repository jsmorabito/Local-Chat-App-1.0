// What you type in the floating browser's address bar, turned into a page address.

/**
 * `https://…` as typed, or `https://` put in front of a bare name like `example.com/page`.
 * Returns null for something that isn't an address (a word, or text with spaces), which the
 * view reports instead of guessing a search.
 */
export function pageAddress(input: string): string | null {
  const text = input.trim();
  if (!text || /\s/.test(text)) return null;
  if (/^https?:\/\//i.test(text)) return text;
  // Any other scheme (file:, javascript:, mailto:) is not a page this browser opens.
  if (/^[a-z][a-z0-9+.-]*:(?!\d+(\/|$))/i.test(text)) return null;
  return /^[^/?#.]+(\.[^/?#.]+)+([:/?#]|$)/.test(text) ? `https://${text}` : null;
}
