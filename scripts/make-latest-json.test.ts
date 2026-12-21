import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
// @ts-expect-error plain JS module
import { addPlatform, feed, isNewer, manifest } from "./make-latest-json.mjs";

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

  it("writes a feed with only its own platform", () => {
    const f = feed({
      platform: "linux-x86_64",
      version: "0.15.0",
      url: "https://example.test/a.AppImage",
      signature: "LIN\n",
      notes: "- Linux",
      date: new Date("2026-12-22T00:00:00Z"),
    });
    expect(f).toEqual({
      version: "0.15.0",
      notes: "- Linux",
      pub_date: "2026-12-22T00:00:00.000Z",
      platforms: { "linux-x86_64": { signature: "LIN", url: "https://example.test/a.AppImage" } },
    });
  });

  it("compares versions, so an older release can't take a feed back", () => {
    expect(isNewer("0.15.0", "0.14.0")).toBe(true);
    expect(isNewer("0.14.1", "0.14.0")).toBe(true);
    expect(isNewer("1.0.0", "0.99.9")).toBe(true);
    expect(isNewer("0.10.0", "0.9.0")).toBe(true);
    expect(isNewer("0.14.0", "0.14.0")).toBe(false);
    expect(isNewer("0.13.0", "0.14.0")).toBe(false);
    expect(isNewer("v0.15.0", "0.14.0")).toBe(true);
    // A pre-release is older than the release it leads up to.
    expect(isNewer("0.15.0", "0.15.0-beta.1")).toBe(true);
    expect(isNewer("0.15.0-beta.1", "0.15.0")).toBe(false);
  });

  it("replaces a feed of the same version, but never with an older one", () => {
    const dir = mkdtempSync(join(tmpdir(), "feed-"));
    const sig = join(dir, "sig");
    const current = join(dir, "current.json");
    writeFileSync(sig, "NEW");
    writeFileSync(current, JSON.stringify({ version: "0.15.0" }));
    const run = (version: string) =>
      spawnSync("node", [
        fileURLToPath(new URL("./make-latest-json.mjs", import.meta.url)),
        ...["--feed", "linux-x86_64", version, "https://example.test/a", sig, "", current],
      ]);
    // A re-run uploads a new file, so the feed needs its new signature.
    expect(run("0.15.0").status).toBe(0);
    expect(run("0.14.0").status).toBe(2);
  });
});
