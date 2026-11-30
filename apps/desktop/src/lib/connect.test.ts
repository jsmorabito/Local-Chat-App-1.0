import type { ToolPart } from "@local-chat/chat-format";
import { describe, expect, it } from "vitest";
import type { McpServer } from "./backend";
import {
  cardState,
  continueMessage,
  mayContinue,
  offerOf,
  ready,
  usesDevice,
  serverFor,
  serverInput,
} from "./connect";
import { catalogEntry } from "./connectorCatalog";
import { describeCall } from "./toolSummary";

const part = (over: Partial<ToolPart> & { input?: unknown }): ToolPart => ({
  type: "tool",
  name: "offer_connection",
  meta: { status: "ok" },
  input: { id: "linear", reason: "to file the bug" },
  ...over,
});

const server = (over: Partial<McpServer>): McpServer => ({
  id: "s1",
  name: "Linear",
  command: "",
  args: [],
  envNames: [],
  url: "https://mcp.linear.app/mcp",
  enabled: true,
  status: { id: "s1", name: "Linear", state: "connected", tools: [] },
  ...over,
});

describe("Connect card logic", () => {
  it("shows a card only for an offer Rust accepted, for a known service", () => {
    expect(offerOf(part({}))).toEqual({
      entry: catalogEntry("linear"),
      reason: "to file the bug",
    });
    expect(offerOf(part({ meta: { status: "error" } }))).toBeNull();
    expect(offerOf(part({ meta: {} }))).toBeNull();
    expect(offerOf(part({ name: "list_connections" }))).toBeNull();
    expect(offerOf(part({ input: { id: "jira" } }))).toBeNull();
    expect(offerOf(part({ input: { id: "notion", reason: "  " } }))?.reason).toBeNull();
  });

  it("builds the server from the catalog and what the user filled in", () => {
    const task = catalogEntry("task-app")!;
    expect(serverInput(task, " /Users/me/Task-App-1.0 ")).toEqual({
      name: "Task App",
      command: "pnpm",
      args: ["--silent", "--dir", "/Users/me/Task-App-1.0", "mcp"],
    });
    expect(serverInput(catalogEntry("github")!, "ghp_x")).toEqual({
      name: "GitHub",
      url: "https://api.githubcopilot.com/mcp/",
      headers: { Authorization: "Bearer ghp_x" },
    });
    expect(serverInput(catalogEntry("linear")!, "")).toEqual({
      name: "Linear",
      url: "https://mcp.linear.app/mcp",
    });
  });

  it("signs GitHub in with a code only once the app is registered", () => {
    const github = structuredClone(catalogEntry("github")!);
    expect(usesDevice(github)).toBe(true);
    if (github.needs?.type === "token") github.needs.device!.clientId = " ";
    expect(usesDevice(github)).toBe(false);
    if (github.needs?.type === "token") github.needs.device!.clientId = "Ov23li";
    expect(ready(github, "")).toBe(true);
    expect(ready(github, "", true)).toBe(false);
  });

  it("waits for a folder or token before connecting", () => {
    expect(ready(catalogEntry("linear")!, "")).toBe(true);
    expect(ready(catalogEntry("task-app")!, " ")).toBe(false);
    expect(ready(catalogEntry("github")!, "t")).toBe(true);
  });

  it("finds the saved server and says where it stands", () => {
    const linear = catalogEntry("linear")!;
    expect(serverFor(linear, [server({})])?.id).toBe("s1");
    expect(serverFor(linear, [server({ url: "https://other" })])).toBeUndefined();
    expect(cardState(server({}))).toBe("connected");
    expect(cardState(server({ enabled: false }))).toBe("off");
    expect(cardState(server({ status: null }))).toBe("connecting");
    expect(
      cardState(
        server({ status: { id: "s1", name: "L", state: "failed", needsAuth: true, tools: [] } }),
      ),
    ).toBe("needs-sign-in");
    expect(cardState(server({ status: { id: "s1", name: "L", state: "failed", tools: [] } }))).toBe(
      "failed",
    );
  });

  it("carries on only while the user hasn't written since the card", () => {
    const user = { role: "user" as const };
    const bot = { role: "assistant" as const };
    expect(mayContinue([user, bot], 1)).toBe(true);
    expect(mayContinue([user, bot, user, bot], 1)).toBe(false);
    expect(mayContinue([user, bot], 5)).toBe(false);
    expect(continueMessage("Linear")).toContain("connected Linear");
  });

  it("reads the two tools in plain words", () => {
    expect(describeCall(part({}), false)).toBe("Suggested connecting Linear");
    expect(describeCall(part({ name: "list_connections", input: {} }), true)).toBe(
      "Checking connections",
    );
  });
});
