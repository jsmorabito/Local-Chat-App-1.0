// Which icon the help and settings button wears: the turning solid or the glass orb. The settings
// file is the source of truth; localStorage only remembers the last choice so the first paint
// doesn't flash the other icon while settings load.

const KEY = "local-chat.help-orb";
/** Sent on the window when the choice changes, so the button updates without a reload. */
export const HELP_ICON_CHANGED = "local-chat:help-icon-changed";

export function loadHelpOrb(): boolean {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

export function saveHelpOrb(on: boolean): void {
  try {
    localStorage.setItem(KEY, on ? "1" : "0");
  } catch {
    // Storage can be unavailable; the settings file still has the choice.
  }
}
