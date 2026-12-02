// Turns a key press into a Tauri accelerator ("Alt+Space", "Command+Shift+K"), for recording a
// global shortcut. It reads the physical key (`code`), not the letter it types: with Option held
// a Mac types "˚" for K, but the shortcut is Alt+K.

const NAMED: Record<string, string> = {
  Space: "Space",
  Enter: "Enter",
  Tab: "Tab",
  Backspace: "Backspace",
  Delete: "Delete",
  Home: "Home",
  End: "End",
  PageUp: "PageUp",
  PageDown: "PageDown",
  ArrowUp: "Up",
  ArrowDown: "Down",
  ArrowLeft: "Left",
  ArrowRight: "Right",
  Minus: "Minus",
  Equal: "Equal",
  BracketLeft: "BracketLeft",
  BracketRight: "BracketRight",
  Semicolon: "Semicolon",
  Quote: "Quote",
  Comma: "Comma",
  Period: "Period",
  Slash: "Slash",
  Backslash: "Backslash",
  Backquote: "Backquote",
};

function keyName(code: string): string | null {
  const letter = /^Key([A-Z])$/.exec(code);
  if (letter?.[1]) return letter[1];
  const digit = /^Digit([0-9])$/.exec(code);
  if (digit?.[1]) return digit[1];
  if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) return code;
  return NAMED[code] ?? null;
}

/**
 * The accelerator for a key press, or null while it isn't a usable shortcut yet: only modifiers
 * so far, an unsupported key, or no ⌘, Ctrl or Alt held (Shift alone would fire as you type).
 */
export function acceleratorFromEvent(
  event: Pick<KeyboardEvent, "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">,
): string | null {
  const key = keyName(event.code);
  if (!key) return null;
  if (!event.metaKey && !event.ctrlKey && !event.altKey) return null;
  const parts: string[] = [];
  if (event.ctrlKey) parts.push("Control");
  if (event.altKey) parts.push("Alt");
  if (event.shiftKey) parts.push("Shift");
  if (event.metaKey) parts.push("Command");
  parts.push(key);
  return parts.join("+");
}

/** The shortcuts the app uses itself (settings, help, modes, the floating window's own). A
 *  global shortcut on one of these would fire everywhere and take it from the app. */
export function clashesWithApp(accelerator: string, modeKeys: readonly string[]): boolean {
  const own = new Set<string>();
  for (const mod of ["Command", "Control"]) {
    for (const key of ["Comma", "Slash", "N", "1", "2"]) own.add(`${mod}+${key}`);
  }
  for (const key of modeKeys) own.add(`Alt+${key}`);
  return own.has(accelerator);
}
