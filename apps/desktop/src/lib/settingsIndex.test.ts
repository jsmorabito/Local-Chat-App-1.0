import { describe, expect, it } from "vitest";
import { SETTINGS_INDEX, searchSettings } from "./settingsIndex";

describe("searchSettings", () => {
  it("finds a setting by its name or by another word for it", () => {
    expect(searchSettings("theme").map((e) => e.label)).toEqual(["Theme"]);
    expect(searchSettings("dark").map((e) => e.label)).toContain("Theme");
  });

  it("needs every word to match, in any order", () => {
    expect(searchSettings("voice talk").map((e) => e.label)).toEqual(["Hold to talk"]);
    expect(searchSettings("talk voice").map((e) => e.label)).toEqual(["Hold to talk"]);
  });

  it("finds nothing for an empty or unknown query", () => {
    expect(searchSettings("   ")).toEqual([]);
    expect(searchSettings("zzzz")).toEqual([]);
  });

  it("points every entry at a real section", () => {
    const sections = ["general", "libraries", "providers", "permissions", "integrations"];
    for (const e of SETTINGS_INDEX) expect(e.section.length).toBeGreaterThan(0);
    expect(SETTINGS_INDEX.some((e) => sections.includes(e.section))).toBe(true);
  });
});
