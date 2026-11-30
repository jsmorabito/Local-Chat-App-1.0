import { describe, expect, it } from "vitest";
import { keycaps, shortcutGroups } from "./shortcuts";

describe("keyboard shortcuts", () => {
  it("draws accelerators as Mac keycaps", () => {
    expect(keycaps("Alt+Space")).toEqual(["⌥", "Space"]);
    expect(keycaps("CommandOrControl+Shift+k")).toEqual(["⌘", "⇧", "K"]);
  });

  it("lists the mode keys, and dictation only while it's on", () => {
    const off = shortcutGroups({
      enabled: false,
      triggerKey: "right-option",
      panelShortcut: "Alt+Space",
    });
    expect(off.map((g) => g.title)).toEqual(["App", "Message box", "Permission mode"]);
    expect(off[2]!.shortcuts[1]).toEqual({ keys: ["⌥", "2"], what: "Accept edits" });

    const on = shortcutGroups({ enabled: true, triggerKey: "fn", panelShortcut: "Alt+Space" });
    const dictation = on.find((g) => g.title === "Dictation")!;
    expect(dictation.shortcuts.map((s) => s.keys.join(" "))).toEqual([
      "Hold fn",
      "Tap fn",
      "⌥ Space",
    ]);
  });
});
