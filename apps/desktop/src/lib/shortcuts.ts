// The app's keyboard shortcuts, for the help menu's list: what each one does, with the keys
// drawn as Mac keycaps. Dictation's keys only work while dictation is on, so they only show then.
import type { VoiceSettings } from "./backend";
import { MODES } from "./modes";

export interface Shortcut {
  keys: string[];
  what: string;
}
export interface ShortcutGroup {
  title: string;
  shortcuts: Shortcut[];
}

const CAPS: Record<string, string> = {
  alt: "⌥",
  option: "⌥",
  shift: "⇧",
  control: "⌃",
  ctrl: "⌃",
  command: "⌘",
  cmd: "⌘",
  super: "⌘",
  commandorcontrol: "⌘",
  cmdorctrl: "⌘",
  space: "Space",
  enter: "↩",
  return: "↩",
};

/** A Tauri accelerator like "CommandOrControl+Shift+K" as keycaps: ["⌘", "⇧", "K"]. */
export function keycaps(accelerator: string): string[] {
  return accelerator
    .split("+")
    .map((k) => k.trim())
    .filter(Boolean)
    .map((k) => CAPS[k.toLowerCase()] ?? (k.length === 1 ? k.toUpperCase() : k));
}

const TALK_KEYS: Record<VoiceSettings["triggerKey"], string> = {
  "right-option": "Right ⌥",
  "right-command": "Right ⌘",
  "right-control": "Right ⌃",
  fn: "fn",
};

export function shortcutGroups(
  voice: Pick<VoiceSettings, "enabled" | "triggerKey" | "panelShortcut">,
): ShortcutGroup[] {
  const groups: ShortcutGroup[] = [
    {
      title: "App",
      shortcuts: [
        { keys: ["⌘", ","], what: "Settings" },
        { keys: ["⌘", "/"], what: "Keyboard shortcuts" },
      ],
    },
    {
      title: "Message box",
      shortcuts: [
        { keys: ["↩"], what: "Send" },
        { keys: ["⇧", "↩"], what: "New line" },
      ],
    },
    {
      title: "Permission mode",
      shortcuts: MODES.map((m) => ({ keys: ["⌥", m.key], what: m.label })),
    },
  ];
  if (voice.enabled) {
    const talk = TALK_KEYS[voice.triggerKey] ?? "Right ⌥";
    groups.push({
      title: "Dictation",
      shortcuts: [
        { keys: [`Hold ${talk}`], what: "Talk, then let go to send" },
        { keys: [`Tap ${talk}`], what: "Talk hands-free; tap again to send" },
        { keys: keycaps(voice.panelShortcut), what: "Floating chat" },
      ],
    });
  }
  return groups;
}

/** ⌘ on a Mac, Ctrl elsewhere: the key the app's shortcuts are held with. */
export function isShortcut(event: KeyboardEvent, key: string): boolean {
  const mod = /Mac/.test(navigator.platform) ? event.metaKey : event.ctrlKey;
  return mod && !event.altKey && !event.shiftKey && event.key === key;
}
