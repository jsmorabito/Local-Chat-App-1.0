import { describe, expect, it } from "vitest";
import { DEFAULT_LAUNCHER_SHORTCUT, DEFAULT_PANEL_SHORTCUT } from "./backend";
import { isShortcut, keycaps, shortcutGroups } from "./shortcuts";

const voice = {
  enabled: false,
  triggerKey: "right-option",
  panelShortcut: DEFAULT_PANEL_SHORTCUT,
  launcherShortcut: DEFAULT_LAUNCHER_SHORTCUT,
  autoSend: false,
} as const;

describe("keyboard shortcuts", () => {
  it("draws accelerators as Mac keycaps on a Mac and as names elsewhere", () => {
    expect(keycaps("Alt+Space", true)).toEqual(["⌥", "Space"]);
    expect(keycaps("CommandOrControl+Shift+k", true)).toEqual(["⌘", "⇧", "K"]);
    expect(keycaps("CommandOrControl+Shift+k", false)).toEqual(["Ctrl", "Shift", "K"]);
  });

  it("lists the mode keys, and dictation only while it's on", () => {
    const off = shortcutGroups(voice, true);
    expect(off.map((g) => g.title)).toEqual([
      "App",
      "Message box",
      "Permission mode",
      "Launcher",
      "Floating window",
    ]);
    expect(off.find((g) => g.title === "Launcher")!.shortcuts[0]!.keys).toEqual(["⌥", "Space"]);
    expect(off.find((g) => g.title === "Floating window")!.shortcuts[0]!.keys).toEqual([
      "⌥",
      "⇧",
      "Space",
    ]);
    expect(off[2]!.shortcuts[1]).toEqual({ keys: ["⌥", "2"], what: "Accept edits" });

    const on = shortcutGroups({ ...voice, enabled: true, triggerKey: "fn" }, true);
    const dictation = on.find((g) => g.title === "Dictation")!;
    expect(dictation.shortcuts.map((s) => s.keys.join(" "))).toEqual(["Hold fn", "Tap fn"]);
  });

  it("says dictated words wait for review unless auto-send is on", () => {
    const hold = (autoSend: boolean) =>
      shortcutGroups({ ...voice, enabled: true, autoSend }, true).find(
        (g) => g.title === "Dictation",
      )!.shortcuts[0]!.what;
    expect(hold(false)).toBe("Talk, then let go to review it before sending");
    expect(hold(true)).toBe("Talk, then let go to send");
  });

  it("uses Ctrl and Alt off a Mac", () => {
    const groups = shortcutGroups(voice, false);
    expect(groups[0]!.shortcuts[0]!.keys).toEqual(["Ctrl", ","]);
    expect(groups[2]!.shortcuts[0]!.keys).toEqual(["Alt", "1"]);
    // The floating window's key is listed whether or not dictation is on.
    expect(groups[3]!.shortcuts[0]!.keys).toEqual(["Alt", "Space"]);
  });

  it("matches ⌘/ even where the slash needs Shift", () => {
    // The fields isShortcut reads (this test runs without a DOM).
    const key = (init: Partial<KeyboardEvent>) =>
      ({
        metaKey: false,
        ctrlKey: false,
        altKey: false,
        shiftKey: false,
        ...init,
      }) as KeyboardEvent;
    expect(isShortcut(key({ key: "/", metaKey: true, shiftKey: true }), "/", true)).toBe(true);
    expect(isShortcut(key({ key: "/", ctrlKey: true }), "/", true)).toBe(false);
    expect(isShortcut(key({ key: "/", ctrlKey: true }), "/", false)).toBe(true);
    expect(isShortcut(key({ key: "?", metaKey: true, shiftKey: true }), "/", true)).toBe(false);
  });
});
