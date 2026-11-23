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

/**
 * Chats made in Auto during this session. Their file says Manual (D5), so a view that reopens
 * one (the page remounts after a new chat's first send) restores Auto from here, never from the
 * file. Kept in memory only: a restart opens them in Manual.
 */
export const autoChats = new Set<string>();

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
