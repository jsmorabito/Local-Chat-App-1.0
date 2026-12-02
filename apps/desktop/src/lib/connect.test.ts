import type { ToolPart } from "@local-chat/chat-format";
import { describe, expect, it } from "vitest";
import type { McpServer } from "./backend";
import {
  cardState,
  continueMessage,
  isAppleCalendar,
  mayContinue,
  offerOf,
  oauthClient,
  ready,
  usesDevice,
  serverFor,
  serverInput,
  usesCalendar,
} from "./connect";
import { catalogEntry, type CatalogEntry } from "./connectorCatalog";
import { describeCall } from "./toolSummary";

/** A connector that starts a local program from a folder. No catalog entry does now, but the
 * card still supports it, so the tests use their own. */
const folderEntry: CatalogEntry = {
  id: "local-task-app",
  name: "Task App",
  description: "A local Task app.",
  kind: "command",
  command: "pnpm",
  args: ["--silent", "--dir", "/Users/you/Task-App-1.0", "mcp"],
  needs: { type: "folder", arg: 2, label: "Your Task-App-1.0 folder" },
};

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
    expect(serverInput(folderEntry, " /Users/me/Task-App-1.0 ")).toEqual({
      name: "Task App",
      command: "pnpm",
      args: ["--silent", "--dir", "/Users/me/Task-App-1.0", "mcp"],
    });
    // The Task App's address is the user's own, typed in.
    expect(serverInput(catalogEntry("task-app")!, " https://tasks.example.com/mcp ")).toEqual({
      name: "Task App",
      url: "https://tasks.example.com/mcp",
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

  it("connects a second Linear under its own name and finds it by that name", () => {
    const linear = catalogEntry("linear")!;
    const fielder: CatalogEntry = { ...linear, instance: "Linear (Fielder)" };
    expect(serverInput(fielder, "")).toEqual({
      name: "Linear (Fielder)",
      url: "https://mcp.linear.app/mcp",
    });
    // Another workspace's Linear, with the same address, isn't taken for this one.
    const other = server({ name: "Linear (Discourse Graphs)", url: "https://mcp.linear.app/mcp" });
    expect(serverFor(fielder, [other])).toBeUndefined();
    const own = server({ name: "linear (fielder)", url: "https://mcp.linear.app/mcp" });
    expect(serverFor(fielder, [other, own])).toBe(own);
    // Plain Linear still goes by its address.
    expect(serverFor(linear, [other])).toBe(other);
  });

  it("passes a calendar's credentials file path to the program as an environment value", () => {
    const google = catalogEntry("google-calendar-local")!;
    expect(serverInput(google, " /Users/me/gcp-oauth.keys.json ")).toEqual({
      name: "Google Calendar (local server)",
      command: "npx",
      args: ["-y", "@cocal/google-calendar-mcp"],
      env: { GOOGLE_OAUTH_CREDENTIALS: "/Users/me/gcp-oauth.keys.json" },
    });
    expect(ready(google, "")).toBe(false);
    expect(ready(google, "  ")).toBe(false);
    expect(ready(google, "/Users/me/gcp-oauth.keys.json")).toBe(true);
    // Apple Calendar needs nothing from you first, so it has no environment values.
    const apple = catalogEntry("apple-calendar")!;
    expect(serverInput(apple, "")).toEqual({
      name: "Apple Calendar",
      command: "npx",
      args: ["-y", "mcp-server-apple-events"],
    });
    expect(ready(apple, "")).toBe(true);
  });

  it("connects Google Calendar through Google's own server, with a sign-in client you made", () => {
    const google = catalogEntry("google-calendar")!;
    // The address is Google's; nothing from the user goes into the server's settings.
    expect(serverInput(google, "id.apps.googleusercontent.com")).toEqual({
      name: "Google Calendar",
      url: "https://calendarmcp.googleapis.com/mcp/v1",
    });
    // It needs both halves of the client before it lets you connect.
    expect(ready(google, "", false, "")).toBe(false);
    expect(ready(google, "id", false, "")).toBe(false);
    expect(ready(google, "", false, "secret")).toBe(false);
    expect(ready(google, " id ", false, " secret ")).toBe(true);
    // What the sign-in is given: the client, read-only scopes, and the port the redirect was made for.
    const client = oauthClient(google, " id.apps.googleusercontent.com ", " s3cret ")!;
    expect(client).toMatchObject({
      clientId: "id.apps.googleusercontent.com",
      clientSecret: "s3cret",
      port: 53681,
    });
    expect(client.scopes?.every((s) => s.endsWith(".readonly"))).toBe(true);
    // A client with no secret leaves it out.
    expect(oauthClient(google, "id", " ")).not.toHaveProperty("clientSecret");
    // Other services have no client.
    expect(oauthClient(catalogEntry("linear")!, "x", "y")).toBeUndefined();
  });

  it("knows which connectors read the Mac's calendars", () => {
    expect(usesCalendar(catalogEntry("apple-calendar")!)).toBe(true);
    expect(usesCalendar(catalogEntry("google-calendar")!)).toBe(false);
    expect(usesCalendar(catalogEntry("linear")!)).toBe(false);
    // A saved one, whether it came from the catalog or was added by hand.
    expect(isAppleCalendar(server({ name: "Apple Calendar", args: [] }))).toBe(true);
    expect(isAppleCalendar(server({ name: " apple calendar ", args: [] }))).toBe(true);
    expect(isAppleCalendar(server({ name: "Mine", args: ["-y", "mcp-server-apple-events"] }))).toBe(
      true,
    );
    expect(isAppleCalendar(server({ name: "Linear", args: [] }))).toBe(false);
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
    expect(ready(folderEntry, " ")).toBe(false);
    // The Task App needs its address, and a stray word isn't one.
    const task = catalogEntry("task-app")!;
    expect(ready(task, "")).toBe(false);
    expect(ready(task, "tasks")).toBe(false);
    expect(ready(task, "ftp://tasks.example.com/mcp")).toBe(false);
    expect(ready(task, " https://tasks.example.com/mcp ")).toBe(true);
    expect(ready(catalogEntry("github")!, "t")).toBe(true);
  });

  it("finds the saved server and says where it stands", () => {
    const linear = catalogEntry("linear")!;
    expect(serverFor(linear, [server({})])?.id).toBe("s1");
    expect(serverFor(linear, [server({ url: "https://other" })])).toBeUndefined();
    // Typed-in addresses differ for everyone, so the Task App is found by its name.
    const task = catalogEntry("task-app")!;
    expect(
      serverFor(task, [server({ name: "task app", url: "https://tasks.example.com/mcp" })]),
    ).toBeDefined();
    expect(serverFor(task, [server({ name: "Linear" })])).toBeUndefined();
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
