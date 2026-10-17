// Permission modes in the UI (task 5.4). What each mode allows is decided in Rust (gate.rs);
// this file only names them and maps the shortcuts.
export type PermissionMode = "manual" | "accept-edits" | "plan" | "bypass";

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
];

/** A mode from a chat file. Unknown values and Auto (not built yet) are Manual. */
export function modeFromFile(value: string | undefined): PermissionMode {
  return MODES.some((m) => m.id === value) ? (value as PermissionMode) : "manual";
}

/** Alt+1…4 (by physical key, since Alt changes the character on macOS). */
export function modeForShortcut(event: {
  altKey: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  code: string;
}): PermissionMode | null {
  if (!event.altKey || event.ctrlKey || event.metaKey) return null;
  const digit = /^Digit([1-4])$/.exec(event.code)?.[1];
  return MODES.find((m) => m.key === digit)?.id ?? null;
}

export const APPROVE_PLAN_MESSAGE = "The plan is approved. Go ahead and carry it out.";
