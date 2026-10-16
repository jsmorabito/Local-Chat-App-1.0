import { describe, expect, it } from "vitest";
import { sendableText, shouldSend } from "./composer";

describe("composer keys", () => {
  it("sends on Enter only", () => {
    expect(shouldSend({ key: "Enter", shiftKey: false })).toBe(true);
    expect(shouldSend({ key: "Enter", shiftKey: true })).toBe(false);
    expect(shouldSend({ key: "Enter", shiftKey: false, altKey: true })).toBe(false);
    expect(shouldSend({ key: "Enter", shiftKey: false, isComposing: true })).toBe(false);
    expect(shouldSend({ key: "a", shiftKey: false })).toBe(false);
  });

  it("ignores blank messages and trims only trailing whitespace", () => {
    expect(sendableText("   \n\t")).toBeNull();
    expect(sendableText("  indented\ncode  \n\n")).toBe("  indented\ncode");
  });
});
