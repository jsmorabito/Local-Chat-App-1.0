// What you type in the floating browser's address bar, turned into a page address.

/**
 * Whether `input` names a place on this computer or network without a dotted name: `localhost`,
 * or a bare host with a port, like `intranet:8080`. The browser can't open those, and they
 * shouldn't be sent to a search engine as if they were words.
 */
export function looksLocal(input: string): boolean {
  const text = input.trim();
  if (!text || /\s/.test(text)) return false;
  return /^localhost([:/?#]|$)/i.test(text) || /^[^/?#:.]+:\d+([/?#]|$)/.test(text);
}

/**
 * `https://…` as typed, or `https://` put in front of a bare name like `example.com/page`.
 * Returns null for something that isn't an address (a word, or text with spaces), which the
 * view searches for with the engine chosen in Settings.
 */
export function pageAddress(input: string): string | null {
  const text = input.trim();
  if (!text || /\s/.test(text)) return null;
  if (/^https?:\/\//i.test(text)) return text;
  // Any other scheme (file:, javascript:, mailto:) is not a page this browser opens.
  if (/^[a-z][a-z0-9+.-]*:(?!\d+(\/|$))/i.test(text)) return null;
  return /^[^/?#.]+(\.[^/?#.]+)+([:/?#]|$)/.test(text) ? `https://${text}` : null;
}
