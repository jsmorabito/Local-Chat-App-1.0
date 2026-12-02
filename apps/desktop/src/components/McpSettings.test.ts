// @vitest-environment jsdom
// Settings › Connectors (task 6.1c), against a fake Rust side.
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor, within } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { McpServer } from "../lib/backend";
import { parseArgs, parseEnv, parseHeaders } from "../lib/mcpForm";
import McpSettings from "./McpSettings.svelte";

describe("MCP servers screen", () => {
  let servers: McpServer[];
  let calls: { cmd: string; args: Record<string, unknown> }[];
  let secrets: Record<string, { env: Record<string, string>; headers: Record<string, string> }>;
  let next: number;
  /** A server reached by URL asks you to sign in before it connects (like Linear, the Task App). */
  let needsSignIn: boolean;
  /** What macOS says when asked to let Local Chat read the calendars. */
  let calendarAnswer: string;
  /** Where macOS says calendar access stands, as the settings screen reads it. */
  let calendarStatus: string;

  const view = () => structuredClone(servers);

  beforeEach(() => {
    servers = [];
    calls = [];
    secrets = {};
    next = 1;
    needsSignIn = false;
    calendarAnswer = "full-access";
    calendarStatus = "full-access";
    mockIPC((cmd, raw) => {
      const a = (raw ?? {}) as Record<string, unknown>;
      calls.push({ cmd, args: a });
      const input = a.input as {
        name: string;
        command: string;
        args: string[];
        env: Record<string, string> | null;
        url: string | null;
        headers: Record<string, string> | null;
        enabled: boolean;
      };
      const toServer = (id: string, old?: McpServer): McpServer => {
        // Like the real backend, a server added without `enabled` is on.
        const on = input.enabled ?? true;
        const s = secrets[id] ?? { env: {}, headers: {} };
        if (input.env) s.env = input.env;
        if (input.headers) s.headers = input.headers;
        secrets[id] = s;
        return {
          id,
          name: input.name,
          command: input.command,
          args: input.args,
          envNames: input.env ? Object.keys(input.env) : (old?.envNames ?? []),
          ...(input.url ? { url: input.url } : {}),
          headerNames: Object.keys(s.headers),
          enabled: on,
          status:
            needsSignIn && input.url
              ? { id, name: input.name, state: "failed", needsAuth: true, tools: [] }
              : on
                ? {
                    id,
                    name: input.name,
                    state: "connected",
                    tools: [
                      {
                        tool: "search",
                        name: `mcp__${input.name}__search`,
                        description: "",
                        enabled: true,
                        trusted: false,
                      },
                    ],
                  }
                : { id, name: input.name, state: "disabled", tools: [] },
        };
      };
      switch (cmd) {
        case "list_mcp_servers":
          return view();
        case "add_mcp_server": {
          if (!input.command && !input.url)
            throw "Give the command that starts the server (for example npx), or its URL";
          servers.push(toServer(`m-${next++}`));
          return view();
        }
        case "update_mcp_server": {
          const i = servers.findIndex((s) => s.id === a.id);
          servers[i] = toServer(a.id as string, servers[i]);
          return view();
        }
        case "remove_mcp_server":
          servers = servers.filter((s) => s.id !== a.id);
          delete secrets[a.id as string];
          return view();
        case "reconnect_mcp_server":
          return view();
        case "request_calendar_access":
          // Asking is what lets the answer change.
          calendarStatus = calendarAnswer;
          return calendarAnswer;
        case "calendar_access_status":
          return calendarStatus;
        case "open_calendar_privacy_settings":
          return null;
        case "sign_in_mcp_server": {
          needsSignIn = false;
          const s = servers.find((x) => x.id === a.id)!;
          s.status = {
            id: s.id,
            name: s.name,
            state: "connected",
            tools: [
              {
                tool: "list_projects",
                name: "mcp__Task_App__list_projects",
                description: "",
                enabled: true,
                trusted: false,
              },
            ],
          };
          return view();
        }
        default:
          throw new Error(`unexpected ${cmd}`);
      }
    });
  });
  afterEach(() => {
    cleanup();
    clearMocks();
    vi.restoreAllMocks();
  });

  type User = ReturnType<typeof userEvent.setup>;
  /** Pick an entry from the "+ Add" menu. */
  const addVia = async (user: User, item: string) => {
    await user.click(await screen.findByRole("button", { name: "+ Add ▾" }));
    await user.click(screen.getByRole("menuitem", { name: item }));
  };
  /** Pick an entry from a connector's "⋯" menu. */
  const menuItem = async (user: User, connector: string, item: string) => {
    await user.click(await screen.findByRole("button", { name: `Actions for ${connector}` }));
    await user.click(screen.getByRole("menuitem", { name: item }));
  };

  it("adds a stdio server with arguments and env values kept out of the list", async () => {
    const user = userEvent.setup();
    render(McpSettings);
    expect(await screen.findByText(/No connectors yet/)).toBeTruthy();
    await addVia(user, "Local command");
    await user.type(screen.getByLabelText("Name"), "GitHub");
    await user.type(screen.getByLabelText("Command"), "npx");
    await user.type(
      screen.getByLabelText("Arguments, one per line"),
      "-y{Enter}@modelcontextprotocol/server-github",
    );
    await user.type(screen.getByLabelText(/Environment variables/), "GITHUB_TOKEN=test-not-real");
    await user.click(screen.getByRole("button", { name: "Save" }));
    const list = await screen.findByRole("list", { name: "Connectors" });
    await waitFor(() => expect(within(list).getByText("GitHub")).toBeTruthy());
    // The saved values' names show in the connector's details, not the values.
    await user.click(within(list).getByText("GitHub"));
    expect(calls.find((c) => c.cmd === "add_mcp_server")!.args.input).toMatchObject({
      name: "GitHub",
      command: "npx",
      args: ["-y", "@modelcontextprotocol/server-github"],
      env: { GITHUB_TOKEN: "test-not-real" },
      url: null,
    });
    expect(list.textContent).toContain("Connected · 1 tool");
    expect(list.textContent).toContain("env: GITHUB_TOKEN");
    expect(document.body.innerHTML).not.toContain("test-not-real");
  });

  it("adds a URL server with headers", async () => {
    const user = userEvent.setup();
    render(McpSettings);
    await addVia(user, "Custom connector (URL)");
    await user.type(screen.getByLabelText("Name"), "Remote");
    await user.type(screen.getByLabelText("URL"), "https://mcp.example.com/mcp");
    await user.type(screen.getByLabelText(/Headers/), "Authorization: Bearer test-not-real");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls.some((c) => c.cmd === "add_mcp_server")).toBe(true));
    expect(calls.find((c) => c.cmd === "add_mcp_server")!.args.input).toMatchObject({
      command: "",
      url: "https://mcp.example.com/mcp",
      headers: { Authorization: "Bearer test-not-real" },
    });
    const remote = await screen.findByRole("list", { name: "Connectors" });
    await user.click(within(remote).getByText("Remote"));
    expect(remote.textContent).toContain("headers: Authorization");
  });

  it("keeps saved values when editing with the box left empty, and turns servers off and on", async () => {
    const user = userEvent.setup();
    servers = [
      {
        id: "m-9",
        name: "GitHub",
        command: "npx",
        args: ["-y", "server-github"],
        envNames: ["GITHUB_TOKEN"],
        enabled: true,
        status: {
          id: "m-9",
          name: "GitHub",
          state: "connected",
          tools: [
            {
              tool: "search",
              name: "mcp__GitHub__search",
              description: "",
              enabled: true,
              trusted: false,
            },
          ],
        },
      },
    ];
    secrets["m-9"] = { env: { GITHUB_TOKEN: "kept" }, headers: {} };
    render(McpSettings);
    await menuItem(user, "GitHub", "Edit");
    const env = screen.getByLabelText(/Environment variables/) as HTMLTextAreaElement;
    expect(env.value).toBe("");
    expect(env.placeholder).toContain("Saved: GITHUB_TOKEN");
    const nameBox = screen.getByLabelText("Name");
    await user.clear(nameBox);
    await user.type(nameBox, "GH");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls.some((c) => c.cmd === "update_mcp_server")).toBe(true));
    expect(calls.find((c) => c.cmd === "update_mcp_server")!.args.input).toMatchObject({
      name: "GH",
      env: null,
    });
    expect(secrets["m-9"]!.env.GITHUB_TOKEN).toBe("kept");

    await menuItem(user, "GH", "Turn off");
    await waitFor(() => expect(screen.getByText(/Off/)).toBeTruthy());
    expect(calls.at(-1)!.args.input).toMatchObject({ enabled: false, env: null, headers: null });
    await menuItem(user, "GH", "Turn on");
    await waitFor(() => expect(screen.getByText(/Connected/)).toBeTruthy());
  });

  it("reconnects, removes after confirming, and shows errors", async () => {
    const user = userEvent.setup();
    servers = [
      {
        id: "m-9",
        name: "Broken",
        command: "nope",
        args: [],
        envNames: [],
        enabled: true,
        status: {
          id: "m-9",
          name: "Broken",
          state: "failed",
          error: "Couldn't start nope: not found",
          tools: [],
        },
      },
    ];
    const confirm = vi
      .spyOn(window, "confirm")
      .mockReturnValueOnce(false)
      .mockReturnValueOnce(true);
    render(McpSettings);
    expect(await screen.findByText("Couldn't start nope: not found")).toBeTruthy();
    expect(screen.getByText(/Not working/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Reconnect" }));
    await waitFor(() => expect(calls.some((c) => c.cmd === "reconnect_mcp_server")).toBe(true));
    await menuItem(user, "Broken", "Remove");
    expect(calls.some((c) => c.cmd === "remove_mcp_server")).toBe(false);
    await menuItem(user, "Broken", "Remove");
    await waitFor(() => expect(screen.getByText(/No connectors yet/)).toBeTruthy());
    expect(confirm).toHaveBeenCalledTimes(2);

    await addVia(user, "Local command");
    await user.type(screen.getByLabelText("Name"), "Empty");
    (screen.getByLabelText("Command") as HTMLInputElement).required = false;
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Give the command");
  });

  it("parses the form's text boxes", () => {
    expect(parseArgs(" -y \n\n@x/y ")).toEqual(["-y", "@x/y"]);
    expect(parseEnv("A=1\nB = two=2\n")).toEqual({ values: { A: "1", B: "two=2" }, error: null });
    expect(parseEnv("nope").error).toBe("Line 1: use NAME=value");
    expect(parseHeaders("Authorization: Bearer x: y")).toEqual({
      values: { Authorization: "Bearer x: y" },
      error: null,
    });
    expect(parseHeaders("\nbad").error).toBe("Line 2: use Name: value");
  });

  it("connects the Task App from Discover once you give its address, then signs in", async () => {
    needsSignIn = true;
    const user = userEvent.setup();
    render(McpSettings);
    await user.click(await screen.findByRole("tab", { name: "Discover" }));
    const row = screen.getByText("Task App").closest("li")!;
    const connect = within(row).getByRole("button", { name: "Connect" }) as HTMLButtonElement;
    // Nothing to connect to until there is an address.
    expect(connect.disabled).toBe(true);
    await user.type(within(row).getByLabelText("Your Task App's address"), "not an address");
    expect(connect.disabled).toBe(true);
    await user.clear(within(row).getByLabelText("Your Task App's address"));
    await user.type(
      within(row).getByLabelText("Your Task App's address"),
      "https://tasks.example.com/mcp",
    );
    await user.click(connect);
    await waitFor(() => expect(calls.map((c) => c.cmd)).toContain("sign_in_mcp_server"));
    // The address is the one typed in; none comes from the shipped catalog.
    expect(calls.find((c) => c.cmd === "add_mcp_server")!.args.input).toMatchObject({
      name: "Task App",
      url: "https://tasks.example.com/mcp",
    });
    const list = await screen.findByRole("list", { name: "Connectors" });
    await waitFor(() => expect(within(list).getByText(/Connected/)).toBeTruthy());
  });

  it("connects Linear from Discover with one click", async () => {
    needsSignIn = true;
    const user = userEvent.setup();
    render(McpSettings);
    await user.click(await screen.findByRole("tab", { name: "Discover" }));
    const row = screen.getByText("Linear").closest("li")!;
    await user.click(within(row).getByRole("button", { name: "Connect" }));
    await waitFor(() => expect(calls.map((c) => c.cmd)).toContain("sign_in_mcp_server"));
    expect(calls.find((c) => c.cmd === "add_mcp_server")!.args.input).toMatchObject({
      name: "Linear",
      url: "https://mcp.linear.app/mcp",
    });
  });

  it("connects Apple Calendar from Discover with one click", async () => {
    const user = userEvent.setup();
    render(McpSettings);
    await user.click(await screen.findByRole("tab", { name: "Discover" }));
    const row = screen.getByText("Apple Calendar").closest("li")!;
    await user.click(within(row).getByRole("button", { name: "Connect" }));
    await waitFor(() => expect(calls.map((c) => c.cmd)).toContain("add_mcp_server"));
    expect(calls.find((c) => c.cmd === "add_mcp_server")!.args.input).toMatchObject({
      name: "Apple Calendar",
      command: "npx",
      args: ["-y", "mcp-server-apple-events"],
    });
  });

  describe("Apple Calendar and macOS's calendar permission", () => {
    const apple = (over: Partial<McpServer> = {}): McpServer => ({
      id: "apple-1",
      name: "Apple Calendar",
      command: "npx",
      args: ["-y", "mcp-server-apple-events"],
      envNames: [],
      enabled: true,
      status: {
        id: "apple-1",
        name: "Apple Calendar",
        state: "failed",
        error: "Failed to read calendar events",
        tools: [],
      },
      ...over,
    });
    const order = () => calls.map((c) => c.cmd);

    it("says on a connected Apple Calendar that Local Chat hasn't asked for access, and asks when you press Allow", async () => {
      calendarStatus = "not-determined";
      servers = [
        apple({ status: { id: "apple-1", name: "Apple Calendar", state: "connected", tools: [] } }),
      ];
      const user = userEvent.setup();
      render(McpSettings);
      const note = await screen.findByText(/hasn't asked macOS to read your calendars yet/);
      expect(note).toBeTruthy();
      // The connector is "Connected": the missing permission is why reading events fails.
      expect(screen.getByText(/Connected/)).toBeTruthy();
      await user.click(screen.getByRole("button", { name: "Allow calendar access" }));
      await waitFor(() => expect(order()).toContain("request_calendar_access"));
      // Once allowed, the note goes.
      await waitFor(() => expect(screen.queryByText(/hasn't asked macOS/)).toBeNull());
    });

    it("points to Privacy settings when access was turned off", async () => {
      calendarStatus = "denied";
      servers = [
        apple({ status: { id: "apple-1", name: "Apple Calendar", state: "connected", tools: [] } }),
      ];
      const user = userEvent.setup();
      render(McpSettings);
      expect(await screen.findByText(/isn't letting Local Chat read your calendars/)).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Allow calendar access" })).toBeNull();
      await user.click(screen.getByRole("button", { name: /Open Privacy settings/ }));
      await waitFor(() => expect(order()).toContain("open_calendar_privacy_settings"));
    });

    it("says nothing when access is fine, and nothing on other connectors", async () => {
      servers = [
        apple({ status: { id: "apple-1", name: "Apple Calendar", state: "connected", tools: [] } }),
        {
          ...apple(),
          id: "gh",
          name: "GitHub",
          args: ["-y", "other"],
          status: { id: "gh", name: "GitHub", state: "connected", tools: [] },
        },
      ];
      render(McpSettings);
      await screen.findByRole("list", { name: "Connectors" });
      await waitFor(() => expect(order()).toContain("calendar_access_status"));
      expect(screen.queryByRole("status")).toBeNull();
      // Not asked about at all when there's no Apple Calendar.
      cleanup();
      calls.length = 0;
      calendarStatus = "not-determined";
      servers = [
        {
          ...apple(),
          id: "gh",
          name: "GitHub",
          args: ["-y", "other"],
          status: { id: "gh", name: "GitHub", state: "connected", tools: [] },
        },
      ];
      render(McpSettings);
      await screen.findByRole("list", { name: "Connectors" });
      expect(order()).not.toContain("calendar_access_status");
      expect(screen.queryByText(/hasn't asked macOS/)).toBeNull();
    });

    it("asks macOS for calendar access before connecting, so Local Chat is listed in Privacy settings", async () => {
      const user = userEvent.setup();
      render(McpSettings);
      await user.click(await screen.findByRole("tab", { name: "Discover" }));
      const row = screen.getByText("Apple Calendar").closest("li")!;
      await user.click(within(row).getByRole("button", { name: "Connect" }));
      await waitFor(() => expect(order()).toContain("add_mcp_server"));
      expect(order().indexOf("request_calendar_access")).toBeGreaterThanOrEqual(0);
      expect(order().indexOf("request_calendar_access")).toBeLessThan(
        order().indexOf("add_mcp_server"),
      );
    });

    it("doesn't connect when access is denied, and offers to open Privacy settings", async () => {
      calendarAnswer = "denied";
      const user = userEvent.setup();
      render(McpSettings);
      await user.click(await screen.findByRole("tab", { name: "Discover" }));
      const row = screen.getByText("Apple Calendar").closest("li")!;
      await user.click(within(row).getByRole("button", { name: "Connect" }));
      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toMatch(/Privacy & Security › Calendars/);
      expect(order()).not.toContain("add_mcp_server");
      await user.click(screen.getByRole("button", { name: /Open Privacy settings/ }));
      await waitFor(() => expect(order()).toContain("open_calendar_privacy_settings"));
    });

    it("treats write-only access as not enough", async () => {
      calendarAnswer = "write-only";
      const user = userEvent.setup();
      render(McpSettings);
      await user.click(await screen.findByRole("tab", { name: "Discover" }));
      const row = screen.getByText("Apple Calendar").closest("li")!;
      await user.click(within(row).getByRole("button", { name: "Connect" }));
      await screen.findByRole("alert");
      expect(order()).not.toContain("add_mcp_server");
    });

    it("offers Allow calendar access on an Apple Calendar that isn't working, then reconnects it", async () => {
      servers = [apple()];
      const user = userEvent.setup();
      render(McpSettings);
      const list = await screen.findByRole("list", { name: "Connectors" });
      expect(within(list).queryByRole("button", { name: "Reconnect" })).toBeNull();
      await user.click(await within(list).findByRole("button", { name: "Allow calendar access" }));
      await waitFor(() => expect(order()).toContain("reconnect_mcp_server"));
      expect(order().indexOf("request_calendar_access")).toBeLessThan(
        order().indexOf("reconnect_mcp_server"),
      );
    });

    it("doesn't reconnect when access is still denied", async () => {
      calendarAnswer = "denied";
      servers = [apple()];
      const user = userEvent.setup();
      render(McpSettings);
      await user.click(await screen.findByRole("button", { name: "Allow calendar access" }));
      expect((await screen.findByRole("alert")).textContent).toMatch(/Calendars/);
      expect(order()).not.toContain("reconnect_mcp_server");
    });

    it("finds Apple Calendar added by hand too, and leaves other connectors with Reconnect", async () => {
      servers = [
        apple({ name: "My calendar", id: "apple-2" }),
        {
          ...apple(),
          id: "gh",
          name: "GitHub",
          args: ["-y", "other"],
          status: { id: "gh", name: "GitHub", state: "failed", tools: [] },
        },
      ];
      render(McpSettings);
      const list = await screen.findByRole("list", { name: "Connectors" });
      expect(
        await within(list).findAllByRole("button", { name: "Allow calendar access" }),
      ).toHaveLength(1);
      expect(within(list).getAllByRole("button", { name: "Reconnect" })).toHaveLength(1);
    });
  });

  it("opens a set-up card for Google Calendar's own connector, with the tip about Apple Calendar", async () => {
    const user = userEvent.setup();
    render(McpSettings);
    await user.click(await screen.findByRole("tab", { name: "Discover" }));
    const row = screen.getByText("Google Calendar", { selector: "strong" }).closest("li")!;
    // The easier way for a Mac is said right in the list.
    expect(row.textContent).toMatch(/Apple Calendar already shows these events/);
    expect(within(row).queryByLabelText("Client ID")).toBeNull();
    await user.click(within(row).getByRole("button", { name: "Set up" }));
    expect(within(row).getByLabelText("Client ID")).toBeTruthy();
    expect(within(row).getByLabelText("Client secret")).toBeTruthy();
    await user.click(within(row).getByRole("button", { name: "Set up" }));
    expect(within(row).queryByLabelText("Client ID")).toBeNull();
  });

  it("asks for the path to Google's credentials file in Discover before connecting", async () => {
    const user = userEvent.setup();
    render(McpSettings);
    await user.click(await screen.findByRole("tab", { name: "Discover" }));
    const row = screen.getByText("Google Calendar (local server)").closest("li")!;
    const connect = within(row).getByRole("button", { name: "Connect" }) as HTMLButtonElement;
    expect(connect.disabled).toBe(true);
    await user.type(
      within(row).getByLabelText("Your Google credentials file"),
      "/Users/me/gcp-oauth.keys.json",
    );
    await user.click(connect);
    await waitFor(() => expect(calls.map((c) => c.cmd)).toContain("add_mcp_server"));
    expect(calls.find((c) => c.cmd === "add_mcp_server")!.args.input).toMatchObject({
      name: "Google Calendar (local server)",
      command: "npx",
      env: { GOOGLE_OAUTH_CREDENTIALS: "/Users/me/gcp-oauth.keys.json" },
    });
  });

  it("still asks for a token before adding GitHub from Discover", async () => {
    const user = userEvent.setup();
    render(McpSettings);
    await user.click(await screen.findByRole("tab", { name: "Discover" }));
    const row = screen.getByText("GitHub").closest("li")!;
    expect(within(row).queryByRole("button", { name: "Connect" })).toBeNull();
    await user.click(within(row).getByRole("button", { name: "Add" }));
    expect(await screen.findByLabelText("Name")).toBeTruthy();
    expect(calls.some((c) => c.cmd === "add_mcp_server")).toBe(false);
  });

  describe("the list of connectors", () => {
    const linear = (name: string, over: Partial<McpServer> = {}): McpServer => ({
      id: `id-${name}`,
      name,
      command: "",
      args: [],
      envNames: [],
      url: "https://mcp.linear.app/mcp",
      headerNames: [],
      enabled: true,
      status: { id: `id-${name}`, name, state: "connected", tools: [] },
      ...over,
    });

    it("gathers two connections to one service under its name, each with how it signs in", async () => {
      servers = [
        linear("Linear (Fielder)"),
        { ...linear("Task App"), url: "https://tasks.example.com/mcp" },
        linear("Linear (Discourse Graphs)"),
      ];
      render(McpSettings);
      const list = await screen.findByRole("list", { name: "Connectors" });
      const head = await within(list).findByLabelText("Linear, 2 accounts");
      expect(head.textContent).toMatch(/Linear/);
      expect(head.textContent).toMatch(/2 accounts/);
      expect(within(list).getByText("Linear (Fielder)")).toBeTruthy();
      expect(within(list).getByText("Linear (Discourse Graphs)")).toBeTruthy();
      // A connector on its own gets no group heading.
      expect(within(list).queryByLabelText(/Task App, \d accounts/)).toBeNull();
      expect(within(list).getAllByText("Sign-in").length).toBe(3);
    });

    it("tells you how many need you, and can show just those", async () => {
      servers = [
        linear("Linear (Fielder)"),
        linear("GitHub", {
          status: { id: "x", name: "GitHub", state: "failed", needsAuth: true, tools: [] },
        }),
      ];
      const counts: number[] = [];
      const user = userEvent.setup();
      render(McpSettings, { onAttention: (n: number) => counts.push(n) });
      const filter = await screen.findByRole("button", { name: "Needs attention · 1" });
      expect(counts.at(-1)).toBe(1);
      await user.click(filter);
      const list = screen.getByRole("list", { name: "Connectors" });
      expect(within(list).getByText("GitHub")).toBeTruthy();
      expect(within(list).queryByText("Linear (Fielder)")).toBeNull();
      // The action for what needs you is in the row.
      expect(within(list).getByRole("button", { name: "Sign in" })).toBeTruthy();
    });

    it("reports a count only once it knows, never a 0 while loading", async () => {
      servers = [
        linear("GitHub", {
          status: { id: "x", name: "GitHub", state: "failed", needsAuth: true, tools: [] },
        }),
      ];
      const counts: number[] = [];
      render(McpSettings, { onAttention: (n: number) => counts.push(n) });
      await screen.findByRole("button", { name: "Needs attention · 1" });
      expect(counts.length).toBeGreaterThan(0);
      expect(counts.every((n) => n === 1)).toBe(true);
    });

    it("has no filter when nothing needs you", async () => {
      servers = [linear("Linear")];
      render(McpSettings);
      await screen.findByRole("list", { name: "Connectors" });
      expect(screen.queryByRole("button", { name: /Needs attention/ })).toBeNull();
    });

    it("adds another Linear from Discover under the name you give it", async () => {
      servers = [linear("Linear (Discourse Graphs)")];
      needsSignIn = true;
      const user = userEvent.setup();
      render(McpSettings);
      await user.click(await screen.findByRole("tab", { name: "Discover" }));
      const row = screen.getByText("Linear").closest("li")!;
      expect(within(row).getByText(/Added/)).toBeTruthy();
      await user.click(within(row).getByRole("button", { name: "Add another" }));
      const connect = within(row).getByRole("button", { name: "Connect" }) as HTMLButtonElement;
      // It needs a name to tell the two apart.
      expect(connect.disabled).toBe(true);
      await user.type(within(row).getByLabelText(/A name for this Linear connection/), "Fielder");
      expect(connect.disabled).toBe(false);
      await user.click(connect);
      await waitFor(() => expect(calls.map((c) => c.cmd)).toContain("sign_in_mcp_server"));
      expect(calls.find((c) => c.cmd === "add_mcp_server")!.args.input).toMatchObject({
        name: "Linear (Fielder)",
        url: "https://mcp.linear.app/mcp",
      });
    });

    it("won't add a second connection with a name you already use", async () => {
      servers = [linear("Linear (Fielder)")];
      const user = userEvent.setup();
      render(McpSettings);
      await user.click(await screen.findByRole("tab", { name: "Discover" }));
      const row = screen.getByText("Linear").closest("li")!;
      await user.click(within(row).getByRole("button", { name: "Add another" }));
      await user.type(within(row).getByLabelText(/A name for this Linear connection/), "fielder");
      expect(within(row).getByRole("alert").textContent).toMatch(/already have/);
      expect(
        (within(row).getByRole("button", { name: "Connect" }) as HTMLButtonElement).disabled,
      ).toBe(true);
    });

    it("doesn't offer another of a service that needs a token or an address", async () => {
      servers = [
        {
          ...linear("GitHub"),
          url: "https://api.githubcopilot.com/mcp/",
          headerNames: ["Authorization"],
        },
      ];
      const user = userEvent.setup();
      render(McpSettings);
      await user.click(await screen.findByRole("tab", { name: "Discover" }));
      const row = screen.getByText("GitHub").closest("li")!;
      expect(within(row).queryByRole("button", { name: "Add another" })).toBeNull();
    });
  });
});
