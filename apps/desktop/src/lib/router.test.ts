import { describe, expect, it } from "vitest";
import { href, parseRoute, type Route } from "./router";

describe("router", () => {
  it.each([
    ["", { name: "chat" }],
    ["#", { name: "chat" }],
    ["#/", { name: "chat" }],
    ["#/chat", { name: "chat" }],
    [
      "#/chat/3f6c2a1e-9b7d-4c1a-8e2f-5d4b3a291c07",
      { name: "chat", chatId: "3f6c2a1e-9b7d-4c1a-8e2f-5d4b3a291c07" },
    ],
    ["#/settings", { name: "settings" }],
    ["#/settings/providers/", { name: "settings", section: "providers" }],
    [
      "#/settings/integrations/obsidian",
      { name: "settings", section: "integrations", item: "obsidian" },
    ],
    ["#/dashboard", { name: "dashboard" }],
    // The old name for the page.
    ["#/widgets", { name: "dashboard" }],
    ["#/styleguide", { name: "styleguide" }],
    ["#/docs", { name: "docs" }],
    ["#/docs/permissions/", { name: "docs", page: "permissions" }],
    [
      "#/docs/permissions/hard-limits",
      { name: "docs", page: "permissions", heading: "hard-limits" },
    ],
    ["#/quick", { name: "quick" }],
    ["#/action", { name: "action" }],
    ["#/nope/x/y", { name: "not-found", hash: "#/nope/x/y" }],
  ] as [string, Route][])("parses %j", (hash, route) => {
    expect(parseRoute(hash)).toEqual(route);
  });

  it("round-trips routes through href, including ids that need encoding", () => {
    const routes: Route[] = [
      { name: "chat" },
      { name: "chat", chatId: "a b/c" },
      { name: "settings", section: "libraries" },
      { name: "settings", section: "integrations", item: "web-search" },
      { name: "dashboard" },
      { name: "styleguide" },
      { name: "docs" },
      { name: "docs", page: "agent-folder" },
      { name: "docs", page: "agent-folder", heading: "what-goes-in-it" },
      { name: "quick" },
      { name: "action" },
      { name: "launcher" },
      { name: "pill" },
    ];
    for (const r of routes) expect(parseRoute(href(r))).toEqual(r);
  });

  it("parses and builds artifacts routes", () => {
    expect(parseRoute("#/artifacts")).toEqual({ name: "artifacts" });
    expect(parseRoute("#/artifacts/lib-1%2FArtifacts%2Fa.html")).toEqual({
      name: "artifacts",
      artifact: "lib-1/Artifacts/a.html",
    });
    expect(parseRoute("#/artifacts/reports/lib-1%2FReports%2Fa.md")).toEqual({
      name: "artifacts",
      report: "lib-1/Reports/a.md",
    });
    expect(href({ name: "artifacts", report: "lib-1/Reports/a.md" })).toBe(
      "#/artifacts/reports/lib-1%2FReports%2Fa.md",
    );
    expect(href({ name: "artifacts" })).toBe("#/artifacts");
    expect(href({ name: "artifacts", artifact: "lib-1/Artifacts/a.html" })).toBe(
      "#/artifacts/lib-1%2FArtifacts%2Fa.html",
    );
  });

  it("parses and builds skills routes", () => {
    expect(parseRoute("#/skills")).toEqual({ name: "skills" });
    expect(parseRoute("#/skills/lib-1%2F.claude%2Fskills%2Fx")).toEqual({
      name: "skills",
      skill: "lib-1/.claude/skills/x",
    });
    expect(href({ name: "skills", skill: "lib-1/.claude/skills/x" })).toBe(
      "#/skills/lib-1%2F.claude%2Fskills%2Fx",
    );
    expect(href({ name: "skills" })).toBe("#/skills");
  });

  it("parses and builds code routes", () => {
    expect(parseRoute("#/code")).toEqual({ name: "code" });
    expect(parseRoute("#/code/abc")).toEqual({ name: "code", session: "abc" });
    expect(href({ name: "code", session: "abc" })).toBe("#/code/abc");
    expect(href({ name: "code" })).toBe("#/code");
  });
});
