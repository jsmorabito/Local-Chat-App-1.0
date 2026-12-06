// @vitest-environment jsdom
// Settings › Integrations, a connector's list (task 6.1c), against a fake Rust side.
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor, within } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { McpServer } from "../lib/backend";
import { parseArgs, parseEnv, parseHeaders } from "../lib/mcpForm";
import { fakeMcp, type FakeMcp } from "../test-support/fake-mcp";
import ConnectorServers from "./ConnectorServers.svelte";

describe("a connector's saved servers", () => {
  let mcp: FakeMcp;
  const order = () => mcp.order();

  beforeEach(() => {
    mcp = fakeMcp();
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
    render(ConnectorServers, { adding: true });
    expect(await screen.findByText(/No connectors of your own yet/)).toBeTruthy();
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
    expect(mcp.calls.find((c) => c.cmd === "add_mcp_server")!.args.input).toMatchObject({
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
    render(ConnectorServers, { adding: true });
    await addVia(user, "Custom connector (URL)");
    await user.type(screen.getByLabelText("Name"), "Remote");
    await user.type(screen.getByLabelText("URL"), "https://mcp.example.com/mcp");
    await user.type(screen.getByLabelText(/Headers/), "Authorization: Bearer test-not-real");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(mcp.calls.some((c) => c.cmd === "add_mcp_server")).toBe(true));
    expect(mcp.calls.find((c) => c.cmd === "add_mcp_server")!.args.input).toMatchObject({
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
    mcp.servers = [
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
    mcp.secrets["m-9"] = { env: { GITHUB_TOKEN: "kept" }, headers: {} };
    render(ConnectorServers, { adding: true });
    await menuItem(user, "GitHub", "Edit");
    const env = screen.getByLabelText(/Environment variables/) as HTMLTextAreaElement;
    expect(env.value).toBe("");
    expect(env.placeholder).toContain("Saved: GITHUB_TOKEN");
    const nameBox = screen.getByLabelText("Name");
    await user.clear(nameBox);
    await user.type(nameBox, "GH");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(mcp.calls.some((c) => c.cmd === "update_mcp_server")).toBe(true));
    expect(mcp.calls.find((c) => c.cmd === "update_mcp_server")!.args.input).toMatchObject({
      name: "GH",
      env: null,
    });
    expect(mcp.secrets["m-9"]!.env.GITHUB_TOKEN).toBe("kept");

    await menuItem(user, "GH", "Turn off");
    await waitFor(() => expect(screen.getByText(/Off/)).toBeTruthy());
    expect(mcp.calls.at(-1)!.args.input).toMatchObject({
      enabled: false,
      env: null,
      headers: null,
    });
    await menuItem(user, "GH", "Turn on");
    await waitFor(() => expect(screen.getByText(/Connected/)).toBeTruthy());
  });

  it("reconnects, removes after confirming, and shows errors", async () => {
    const user = userEvent.setup();
    mcp.servers = [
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
    render(ConnectorServers, { adding: true });
    expect(await screen.findByText("Couldn't start nope: not found")).toBeTruthy();
    expect(screen.getByText(/Not working/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Reconnect" }));
    await waitFor(() => expect(mcp.calls.some((c) => c.cmd === "reconnect_mcp_server")).toBe(true));
    await menuItem(user, "Broken", "Remove");
    expect(mcp.calls.some((c) => c.cmd === "remove_mcp_server")).toBe(false);
    await menuItem(user, "Broken", "Remove");
    await waitFor(() => expect(screen.getByText(/No connectors of your own yet/)).toBeTruthy());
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

    it("says on a connected Apple Calendar that Local Chat hasn't asked for access, and asks when you press Allow", async () => {
      mcp.calendarStatus = "not-determined";
      mcp.servers = [
        apple({ status: { id: "apple-1", name: "Apple Calendar", state: "connected", tools: [] } }),
      ];
      const user = userEvent.setup();
      render(ConnectorServers, { adding: true });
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
      mcp.calendarStatus = "denied";
      mcp.servers = [
        apple({ status: { id: "apple-1", name: "Apple Calendar", state: "connected", tools: [] } }),
      ];
      const user = userEvent.setup();
      render(ConnectorServers, { adding: true });
      expect(await screen.findByText(/isn't letting Local Chat read your calendars/)).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Allow calendar access" })).toBeNull();
      await user.click(screen.getByRole("button", { name: /Open Privacy settings/ }));
      await waitFor(() => expect(order()).toContain("open_calendar_privacy_settings"));
    });

    it("says nothing when access is fine, and nothing on other connectors", async () => {
      mcp.servers = [
        apple({ status: { id: "apple-1", name: "Apple Calendar", state: "connected", tools: [] } }),
        {
          ...apple(),
          id: "gh",
          name: "GitHub",
          args: ["-y", "other"],
          status: { id: "gh", name: "GitHub", state: "connected", tools: [] },
        },
      ];
      render(ConnectorServers, { adding: true });
      await screen.findByRole("list", { name: "Connectors" });
      await waitFor(() => expect(order()).toContain("calendar_access_status"));
      expect(screen.queryByRole("status")).toBeNull();
      // Not asked about at all when there's no Apple Calendar.
      cleanup();
      mcp.calls.length = 0;
      mcp.calendarStatus = "not-determined";
      mcp.servers = [
        {
          ...apple(),
          id: "gh",
          name: "GitHub",
          args: ["-y", "other"],
          status: { id: "gh", name: "GitHub", state: "connected", tools: [] },
        },
      ];
      render(ConnectorServers, { adding: true });
      await screen.findByRole("list", { name: "Connectors" });
      expect(order()).not.toContain("calendar_access_status");
      expect(screen.queryByText(/hasn't asked macOS/)).toBeNull();
    });

    it("offers Allow calendar access on an Apple Calendar that isn't working, then reconnects it", async () => {
      mcp.servers = [apple()];
      const user = userEvent.setup();
      render(ConnectorServers, { adding: true });
      const list = await screen.findByRole("list", { name: "Connectors" });
      expect(within(list).queryByRole("button", { name: "Reconnect" })).toBeNull();
      await user.click(await within(list).findByRole("button", { name: "Allow calendar access" }));
      await waitFor(() => expect(order()).toContain("reconnect_mcp_server"));
      expect(order().indexOf("request_calendar_access")).toBeLessThan(
        order().indexOf("reconnect_mcp_server"),
      );
    });

    it("doesn't reconnect when access is still denied", async () => {
      mcp.calendarAnswer = "denied";
      mcp.servers = [apple()];
      const user = userEvent.setup();
      render(ConnectorServers, { adding: true });
      await user.click(await screen.findByRole("button", { name: "Allow calendar access" }));
      expect((await screen.findByRole("alert")).textContent).toMatch(/Calendars/);
      expect(order()).not.toContain("reconnect_mcp_server");
    });

    it("finds Apple Calendar added by hand too, and leaves other connectors with Reconnect", async () => {
      mcp.servers = [
        apple({ name: "My calendar", id: "apple-2" }),
        {
          ...apple(),
          id: "gh",
          name: "GitHub",
          args: ["-y", "other"],
          status: { id: "gh", name: "GitHub", state: "failed", tools: [] },
        },
      ];
      render(ConnectorServers, { adding: true });
      const list = await screen.findByRole("list", { name: "Connectors" });
      expect(
        await within(list).findAllByRole("button", { name: "Allow calendar access" }),
      ).toHaveLength(1);
      expect(within(list).getAllByRole("button", { name: "Reconnect" })).toHaveLength(1);
    });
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
      mcp.servers = [
        linear("Linear (Fielder)"),
        { ...linear("Task App"), url: "https://tasks.example.com/mcp" },
        linear("Linear (Discourse Graphs)"),
      ];
      render(ConnectorServers, { adding: true });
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
  });

  describe("telling the page what is saved", () => {
    const failed = (name: string): McpServer => ({
      id: name,
      name,
      command: "",
      args: [],
      envNames: [],
      url: "https://mcp.linear.app/mcp",
      enabled: true,
      status: { id: name, name, state: "failed", needsAuth: true, tools: [] },
    });

    it("reports the saved connectors only once it knows, never an empty list while loading", async () => {
      mcp.servers = [failed("Linear")];
      const seen: McpServer[][] = [];
      render(ConnectorServers, { onServers: (list: McpServer[]) => seen.push(list) });
      await waitFor(() => expect(seen.length).toBeGreaterThan(0));
      expect(seen.every((list) => list.length === 1)).toBe(true);
    });

    it("reports again after a change, so a count beside the menu stays right", async () => {
      mcp.servers = [failed("Linear")];
      const seen: McpServer[][] = [];
      const user = userEvent.setup();
      render(ConnectorServers, { onServers: (list: McpServer[]) => seen.push(list) });
      await user.click(await screen.findByRole("button", { name: "Sign in" }));
      await waitFor(() => expect(seen.at(-1)![0]!.status?.state).toBe("connected"));
    });

    it("shows only the connectors it is asked to, and says when there are none", async () => {
      mcp.servers = [failed("Linear"), failed("Notion")];
      render(ConnectorServers, { filter: (s: McpServer) => s.name === "Notion" });
      const list = await screen.findByRole("list", { name: "Connectors" });
      await waitFor(() => expect(within(list).getByText("Notion")).toBeTruthy());
      expect(within(list).queryByText("Linear")).toBeNull();
      cleanup();
      render(ConnectorServers, { filter: () => false });
      expect(await screen.findByText("Nothing saved for this yet.")).toBeTruthy();
    });

    it("doesn't tell the page a list it couldn't read", async () => {
      const seen: McpServer[][] = [];
      mockIPC((cmd) => {
        if (cmd === "list_mcp_servers") throw "busy";
        return null;
      });
      render(ConnectorServers, { onServers: (list: McpServer[]) => seen.push(list) });
      expect((await screen.findByRole("alert")).textContent).toContain("busy");
      expect(seen).toEqual([]);
    });

    it("tells the page which connector was added, and which was edited", async () => {
      const saved: string[] = [];
      const user = userEvent.setup();
      render(ConnectorServers, { adding: true, onSaved: (s: McpServer) => saved.push(s.name) });
      await user.click(await screen.findByRole("button", { name: "+ Add ▾" }));
      await user.click(screen.getByRole("menuitem", { name: "Custom connector (URL)" }));
      await user.type(screen.getByLabelText("Name"), "Remote");
      await user.type(screen.getByLabelText("URL"), "https://mcp.example.com/mcp");
      await user.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() => expect(saved).toEqual(["Remote"]));
      await user.click(await screen.findByRole("button", { name: "Actions for Remote" }));
      await user.click(screen.getByRole("menuitem", { name: "Edit" }));
      const name = screen.getByLabelText("Name");
      await user.clear(name);
      await user.type(name, "Renamed");
      await user.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() => expect(saved).toEqual(["Remote", "Renamed"]));
    });

    it("offers no Add menu except where you add your own", async () => {
      render(ConnectorServers);
      await screen.findByRole("list", { name: "Connectors" });
      expect(screen.queryByRole("button", { name: "+ Add ▾" })).toBeNull();
    });
  });
});
