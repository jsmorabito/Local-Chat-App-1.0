import { describe, expect, it } from "vitest";
// @ts-expect-error plain JS module
import { manifest } from "./make-latest-json.mjs";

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
});
