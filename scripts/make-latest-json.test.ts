import { describe, expect, it } from "vitest";
// @ts-expect-error plain JS module
import { addPlatform, manifest } from "./make-latest-json.mjs";

describe("make-latest-json", () => {
  it("writes the shape the Tauri updater reads", () => {
    const m = manifest({
      version: "0.5.0",
      url: "https://example.test/a.tar.gz",
      signature: "SIG\n",
      notes: "- New",
      date: new Date("2026-12-06T00:00:00Z"),
    });
    expect(m).toEqual({
      version: "0.5.0",
      notes: "- New",
      pub_date: "2026-12-06T00:00:00.000Z",
      platforms: {
        "darwin-aarch64": { signature: "SIG", url: "https://example.test/a.tar.gz" },
      },
    });
  });

  it("adds a platform and keeps the others, the version and the notes", () => {
    const mac = manifest({
      version: "0.5.0",
      url: "https://example.test/mac.tar.gz",
      signature: "MAC\n",
      notes: "- New",
      date: new Date("2026-12-06T00:00:00Z"),
    });
    const both = addPlatform(mac, "linux-x86_64", {
      url: "https://example.test/a.AppImage",
      signature: "LIN\n",
    });
    expect(both.version).toBe("0.5.0");
    expect(both.notes).toBe("- New");
    expect(both.pub_date).toBe(mac.pub_date);
    expect(both.platforms).toEqual({
      "darwin-aarch64": { signature: "MAC", url: "https://example.test/mac.tar.gz" },
      "linux-x86_64": { signature: "LIN", url: "https://example.test/a.AppImage" },
    });
    // The input is not changed.
    expect(Object.keys(mac.platforms)).toEqual(["darwin-aarch64"]);
  });

  it("replaces a platform that is already there (a re-run)", () => {
    const first = addPlatform({ version: "1.0.0", platforms: {} }, "linux-x86_64", {
      url: "https://example.test/old",
      signature: "OLD",
    });
    const again = addPlatform(first, "linux-x86_64", {
      url: "https://example.test/new",
      signature: "NEW",
    });
    expect(again.platforms["linux-x86_64"]).toEqual({
      signature: "NEW",
      url: "https://example.test/new",
    });
  });
});
