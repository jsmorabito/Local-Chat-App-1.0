// Permission modes in the UI (task 5.4). What each mode allows is decided in Rust (gate.rs);
// this file only names them and maps the shortcuts.
export type PermissionMode = "manual" | "accept-edits" | "plan" | "bypass" | "auto";

export interface ModeInfo {
  id: PermissionMode;
  label: string;
  /** What it means, in one line, for the dropdown's title. */
  hint: string;
  /** Alt + this digit selects it. */
  key: string;
}

export const MODES: ModeInfo[] = [
  {
    id: "manual",
    label: "Manual",
    hint: "Reads run; every change and command asks first",
    key: "1",
  },
  {
    id: "accept-edits",
    label: "Accept edits",
    hint: "Note changes run; commands ask first",
    key: "2",
  },
  { id: "plan", label: "Plan", hint: "Reads only, until you approve the plan", key: "3" },
  { id: "bypass", label: "Bypass", hint: "Nothing asks first (hard limits still apply)", key: "4" },
  {
    id: "auto",
    label: "Auto",
    hint: "Reads run; a reviewer model allows, denies or asks about the rest",
    key: "5",
  },
];

/**
 * A mode from a chat file. Unknown values are Manual, and so is Auto: a file can't turn on a
 * mode where something other than the user allows changes (D5); the user chooses it again.
 */
export function modeFromFile(value: string | undefined): PermissionMode {
  if (value === "auto") return "manual";
  return MODES.some((m) => m.id === value) ? (value as PermissionMode) : "manual";
}

const AUTO_KEY = "local-chat:auto-chats";

/**
 * Chats you put in Auto yourself, by chat key. A chat file's `auto` is only a request (D5), so a
 * view restores Auto from here, never from the file. Kept in the app's own storage on this Mac,
 * which tools and other apps can't write, so the choice survives a restart.
 */
class AutoChats {
  #keys = new Set<string>();
  constructor() {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(AUTO_KEY) ?? "[]");
      if (Array.isArray(saved)) for (const k of saved) if (typeof k === "string") this.#keys.add(k);
    } catch {
      // Storage can be blocked or hold something else; start empty.
    }
  }
  #save() {
    try {
      localStorage.setItem(AUTO_KEY, JSON.stringify([...this.#keys]));
    } catch {
      // Not remembered past this session; the chat asks again after a restart.
    }
  }
  has(key: string): boolean {
    return this.#keys.has(key);
  }
  add(key: string): void {
    if (this.#keys.has(key)) return;
    this.#keys.add(key);
    this.#save();
  }
  delete(key: string): void {
    if (this.#keys.delete(key)) this.#save();
  }
  /** A renamed or moved chat keeps Auto under its new key. */
  follow(from: string, to: string): void {
    if (from === to || !this.#keys.delete(from)) return;
    this.#keys.add(to);
    this.#save();
  }
  clear(): void {
    this.#keys.clear();
    this.#save();
  }
}

export const autoChats = new AutoChats();

/** Alt+1…5 (by physical key, since Alt changes the character on macOS). */
export function modeForShortcut(event: {
  altKey: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  code: string;
}): PermissionMode | null {
  if (!event.altKey || event.ctrlKey || event.metaKey) return null;
  const digit = /^Digit([1-5])$/.exec(event.code)?.[1];
  return MODES.find((m) => m.key === digit)?.id ?? null;
}

/** Reviewer denials that switch a chat from Auto to Manual; the same numbers as Rust's gate. */
export const FALLBACK_CONSECUTIVE = 3;
export const FALLBACK_TOTAL = 20;

export const APPROVE_PLAN_MESSAGE = "The plan is approved. Go ahead and carry it out.";
