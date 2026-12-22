// The app's keyboard shortcuts, for the help menu's list: what each one does, with the keys
// drawn as keycaps (Mac symbols on a Mac, names elsewhere). Dictation's keys only work while
// dictation is on, so they only show then.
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

export function isMac(): boolean {
  return typeof navigator !== "undefined" && /Mac/.test(navigator.platform);
}

/** How each modifier and named key is drawn: [on a Mac, elsewhere]. */
const CAPS: Record<string, [string, string]> = {
  alt: ["⌥", "Alt"],
  option: ["⌥", "Alt"],
  shift: ["⇧", "Shift"],
  control: ["⌃", "Ctrl"],
  ctrl: ["⌃", "Ctrl"],
  command: ["⌘", "Super"],
  cmd: ["⌘", "Super"],
  super: ["⌘", "Super"],
  commandorcontrol: ["⌘", "Ctrl"],
  cmdorctrl: ["⌘", "Ctrl"],
  space: ["Space", "Space"],
  enter: ["↩", "Enter"],
  return: ["↩", "Enter"],
};

/** A Tauri accelerator like "CommandOrControl+Shift+K" as keycaps: ["⌘", "⇧", "K"] on a Mac. */
export function keycaps(accelerator: string, mac = isMac()): string[] {
  return accelerator
    .split("+")
    .map((k) => k.trim())
    .filter(Boolean)
    .map((k) => CAPS[k.toLowerCase()]?.[mac ? 0 : 1] ?? (k.length === 1 ? k.toUpperCase() : k));
}

/** The key the app's own shortcuts are held with: ⌘ on a Mac, Ctrl elsewhere. */
export function modKey(mac = isMac()): string {
  return mac ? "⌘" : "Ctrl";
}

const TALK_KEYS: Record<VoiceSettings["triggerKey"], string> = {
  "right-option": "Right ⌥",
  "right-command": "Right ⌘",
  "right-control": "Right ⌃",
  fn: "fn",
};

export function shortcutGroups(
  voice: Pick<
    VoiceSettings,
    "enabled" | "triggerKey" | "panelShortcut" | "launcherShortcut" | "autoSend"
  >,
  mac = isMac(),
): ShortcutGroup[] {
  const cap = (name: string) => keycaps(name, mac)[0]!;
  const groups: ShortcutGroup[] = [
    {
      title: "App",
      shortcuts: [
        { keys: [modKey(mac), ","], what: "Settings" },
        { keys: [modKey(mac), "/"], what: "Keyboard shortcuts" },
      ],
    },
    {
      title: "Message box",
      shortcuts: [
        { keys: [cap("Enter")], what: "Send" },
        { keys: [cap("Shift"), cap("Enter")], what: "New line" },
      ],
    },
    {
      title: "Permission mode",
      shortcuts: MODES.map((m) => ({ keys: [cap("Alt"), m.key], what: m.label })),
    },
  ];
  // Only a Mac has a talk key; elsewhere dictation is run by a desktop shortcut the app can't see.
  if (voice.enabled && mac) {
    const talk = TALK_KEYS[voice.triggerKey] ?? "Right ⌥";
    // Without auto-send, the words wait in the quick window for you to press Send.
    const done = voice.autoSend ? "send" : "review it before sending";
    groups.push({
      title: "Dictation",
      shortcuts: [
        { keys: [`Hold ${talk}`], what: `Talk, then let go to ${done}` },
        { keys: [`Tap ${talk}`], what: `Talk hands-free; tap again to ${done}` },
      ],
    });
  }
  groups.push({
    title: "Launcher",
    shortcuts: [
      { keys: keycaps(voice.launcherShortcut, mac), what: "Show or hide it, from any app" },
    ],
  });
  groups.push({
    title: "Floating window",
    shortcuts: [{ keys: keycaps(voice.panelShortcut, mac), what: "Show or hide it, from any app" }],
  });
  return groups;
}

/**
 * Whether `event` is one of the app's shortcuts: `key` held with ⌘ (Ctrl elsewhere). Shift is
 * allowed, since on some keyboards "/" itself needs it; it changes the key for letters and
 * other punctuation, so it can't turn another key into this one.
 */
export function isShortcut(event: KeyboardEvent, key: string, mac = isMac()): boolean {
  const mod = mac ? event.metaKey : event.ctrlKey;
  return mod && !event.altKey && event.key === key;
}
