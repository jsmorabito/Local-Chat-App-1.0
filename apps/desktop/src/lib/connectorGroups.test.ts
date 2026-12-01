import { describe, expect, it } from "vitest";
import type { McpServer } from "./backend";
import {
  accessLabel,
  attentionCount,
  baseName,
  groupConnectors,
  needsAttention,
} from "./connectorGroups";

const server = (over: Partial<McpServer>): McpServer => ({
  id: over.name ?? "s",
  name: "S",
  command: "",
  args: [],
  envNames: [],
  enabled: true,
  status: { id: "s", name: "S", state: "connected", tools: [] },
  ...over,
});

describe("baseName", () => {
  it("drops a qualifier after the service's name", () => {
    expect(baseName("Linear (Fielder)")).toBe("Linear");
    expect(baseName("Linear - Fielder")).toBe("Linear");
    expect(baseName("Linear: Fielder")).toBe("Linear");
    expect(baseName("Task App")).toBe("Task App");
    expect(baseName("(Fielder)")).toBe("(Fielder)");
  });
});

describe("groupConnectors", () => {
  it("gathers connections to one service under its first, and leaves single ones alone", () => {
    const list = [
      server({ name: "Linear (Fielder)" }),
      server({ name: "Task App" }),
      server({ name: "linear (Discourse Graphs)" }),
      server({ name: "GitHub" }),
    ];
    const groups = groupConnectors(list);
    expect(groups.map((g) => g.servers.map((s) => s.name))).toEqual([
      ["Linear (Fielder)", "linear (Discourse Graphs)"],
      ["Task App"],
      ["GitHub"],
    ]);
    expect(groups[0]!.label).toBe("Linear");
    expect(groups[1]!.key).toBe("Task App");
  });

  it("treats a plain name and a qualified one as the same service", () => {
    const groups = groupConnectors([
      server({ name: "Linear" }),
      server({ name: "Linear (Fielder)" }),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.servers).toHaveLength(2);
  });

  it("keeps two ways to reach one service apart, as they aren't two accounts", () => {
    const groups = groupConnectors([
      server({ name: "Google Calendar" }),
      server({ name: "Google Calendar (local server)" }),
    ]);
    expect(groups).toHaveLength(2);
    expect(groups.every((g) => g.servers.length === 1)).toBe(true);
    // Two accounts of the first, however, still go together.
    const accounts = groupConnectors([
      server({ name: "Google Calendar" }),
      server({ name: "Google Calendar (Work)" }),
    ]);
    expect(accounts).toHaveLength(1);
    expect(accounts[0]!.servers).toHaveLength(2);
  });

  it("handles an empty list", () => {
    expect(groupConnectors([])).toEqual([]);
  });
});

describe("accessLabel and attention", () => {
  it("says how it connects", () => {
    expect(accessLabel(server({ command: "npx" }))).toBe("Local program");
    expect(accessLabel(server({ url: "https://x/mcp" }))).toBe("Sign-in");
    expect(accessLabel(server({ url: "https://x/mcp", headerNames: ["Authorization"] }))).toBe(
      "Token",
    );
  });

  it("flags only a connector that is on and needs you", () => {
    const failed = server({ status: { id: "s", name: "S", state: "failed", tools: [] } });
    const signIn = server({
      status: { id: "s", name: "S", state: "failed", needsAuth: true, tools: [] },
    });
    const off = server({
      enabled: false,
      status: { id: "s", name: "S", state: "disabled", tools: [] },
    });
    const offButBroken = server({
      enabled: false,
      status: { id: "s", name: "S", state: "failed", tools: [] },
    });
    expect(needsAttention(server({}))).toBe(false);
    expect(needsAttention(failed)).toBe(true);
    expect(needsAttention(signIn)).toBe(true);
    expect(needsAttention(off)).toBe(false);
    expect(needsAttention(offButBroken)).toBe(false);
    expect(attentionCount([server({}), failed, signIn, off])).toBe(2);
  });
});
