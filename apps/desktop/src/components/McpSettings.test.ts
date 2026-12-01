// @vitest-environment jsdom
// Settings › MCP servers (task 6.1c), against a fake Rust side.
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

  const view = () => structuredClone(servers);

  beforeEach(() => {
    servers = [];
    calls = [];
    secrets = {};
    next = 1;
    needsSignIn = false;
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
});
