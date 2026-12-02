import { describe, expect, it } from "vitest";
import { acceleratorFromEvent, clashesWithApp } from "./accelerator";

const press = (
  code: string,
  mods: Partial<Record<"meta" | "ctrl" | "alt" | "shift", boolean>>,
) => ({
  code,
  metaKey: !!mods.meta,
  ctrlKey: !!mods.ctrl,
  altKey: !!mods.alt,
  shiftKey: !!mods.shift,
});

describe("acceleratorFromEvent", () => {
  it("names the physical key, whatever the modifiers type", () => {
    expect(acceleratorFromEvent(press("KeyK", { alt: true }))).toBe("Alt+K");
    expect(acceleratorFromEvent(press("Space", { alt: true }))).toBe("Alt+Space");
    expect(acceleratorFromEvent(press("Digit1", { meta: true, shift: true }))).toBe(
      "Shift+Command+1",
    );
    expect(acceleratorFromEvent(press("F5", { ctrl: true }))).toBe("Control+F5");
    expect(acceleratorFromEvent(press("ArrowUp", { ctrl: true, alt: true }))).toBe(
      "Control+Alt+Up",
    );
    expect(acceleratorFromEvent(press("Backquote", { meta: true }))).toBe("Command+Backquote");
  });

  it("waits for a real shortcut", () => {
    // Only modifiers so far.
    expect(acceleratorFromEvent(press("AltLeft", { alt: true }))).toBeNull();
    // A letter alone, or with Shift alone, would fire while typing.
    expect(acceleratorFromEvent(press("KeyK", {}))).toBeNull();
    expect(acceleratorFromEvent(press("KeyK", { shift: true }))).toBeNull();
    // Keys the shortcut system can't name.
    expect(acceleratorFromEvent(press("NumpadAdd", { alt: true }))).toBeNull();
  });
});

describe("clashesWithApp", () => {
  it("flags the app's own keys and nothing else", () => {
    expect(clashesWithApp("Command+Comma", ["1", "2"])).toBe(true);
    expect(clashesWithApp("Control+N", ["1", "2"])).toBe(true);
    expect(clashesWithApp("Alt+2", ["1", "2"])).toBe(true);
    expect(clashesWithApp("Alt+Space", ["1", "2"])).toBe(false);
    expect(clashesWithApp("Command+Shift+K", ["1", "2"])).toBe(false);
  });
});
