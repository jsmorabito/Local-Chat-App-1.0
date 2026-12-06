// @vitest-environment jsdom
// The "⋯" menu on each connector: Edit, Turn off / on, Reconnect and Remove live there, shown on
// hover, instead of as a row of buttons at the bottom of the expanded connector.
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor, within } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { McpServer } from "../lib/backend";
import ConnectorServers from "./ConnectorServers.svelte";

const server = (over: Partial<McpServer> & { id: string; name: string }): McpServer => ({
  command: "npx",
  args: ["-y", "thing"],
  envNames: [],
  headerNames: [],
  enabled: true,
  status: {
    id: over.id,
    name: over.name,
    state: "connected",
    tools: [
      {
        tool: "search",
        name: `mcp__${over.name}__search`,
        description: "",
        enabled: true,
        trusted: false,
      },
    ],
  },
  ...over,
});

describe("connector menu", () => {
  let servers: McpServer[];
  let calls: { cmd: string; args: Record<string, unknown> }[];

  beforeEach(() => {
    servers = [server({ id: "m-1", name: "GitHub" }), server({ id: "m-2", name: "Task App" })];
    calls = [];
    mockIPC((cmd, raw) => {
      const a = (raw ?? {}) as Record<string, unknown>;
      calls.push({ cmd, args: a });
      switch (cmd) {
        case "list_mcp_servers":
          return servers;
        case "update_mcp_server": {
          const input = a.input as { enabled: boolean };
          servers = servers.map((s) =>
            s.id === a.id
              ? {
                  ...s,
                  enabled: input.enabled,
                  status: {
                    ...s.status!,
                    state: input.enabled ? "connected" : "disabled",
                  },
                }
              : s,
          );
          return servers;
        }
        case "reconnect_mcp_server":
          return servers;
        case "remove_mcp_server":
          servers = servers.filter((s) => s.id !== a.id);
          return servers;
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

  const menuFor = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
    await user.click(await screen.findByRole("button", { name: `Actions for ${name}` }));
    return screen.getByRole("menu");
  };

  it("has a menu button on every connector, and no row of buttons at the bottom of one", async () => {
    const user = userEvent.setup();
    render(ConnectorServers, { adding: true });
    expect(await screen.findByRole("button", { name: "Actions for GitHub" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Actions for Task App" })).toBeTruthy();
    // Expanding a connector shows its tools, with none of the old action buttons below them.
    await user.click(screen.getByText("GitHub"));
    expect(await screen.findByRole("list", { name: "Tools" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Remove" })).toBeNull();
  });

  it("offers Edit, Turn off, Reconnect and Remove, and closes on Escape or a click elsewhere", async () => {
    const user = userEvent.setup();
    render(ConnectorServers, { adding: true });
    const menu = await menuFor(user, "GitHub");
    for (const name of ["Edit", "Turn off", "Reconnect", "Remove"]) {
      expect(within(menu).getByRole("menuitem", { name })).toBeTruthy();
    }
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).toBeNull();
    await menuFor(user, "GitHub");
    await user.click(
      screen.getByText("Connectors give the assistant more tools.", { exact: false }),
    );
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("opens one menu at a time, for the connector you pressed", async () => {
    const user = userEvent.setup();
    render(ConnectorServers, { adding: true });
    await menuFor(user, "GitHub");
    await user.click(screen.getByRole("button", { name: "Actions for Task App" }));
    expect(screen.getAllByRole("menu")).toHaveLength(1);
    // Pressing the same button again closes it.
    await user.click(screen.getByRole("button", { name: "Actions for Task App" }));
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("turns a connector off and back on", async () => {
    const user = userEvent.setup();
    render(ConnectorServers, { adding: true });
    let menu = await menuFor(user, "GitHub");
    await user.click(within(menu).getByRole("menuitem", { name: "Turn off" }));
    await waitFor(() =>
      expect(calls.find((c) => c.cmd === "update_mcp_server")?.args.input).toMatchObject({
        enabled: false,
      }),
    );
    expect(screen.queryByRole("menu")).toBeNull();
    // Off: the menu offers Turn on, and no Reconnect for a connector that isn't running.
    menu = await menuFor(user, "GitHub");
    expect(within(menu).getByRole("menuitem", { name: "Turn on" })).toBeTruthy();
    expect(within(menu).queryByRole("menuitem", { name: "Reconnect" })).toBeNull();
  });

  it("reconnects from the menu", async () => {
    const user = userEvent.setup();
    render(ConnectorServers, { adding: true });
    const menu = await menuFor(user, "Task App");
    await user.click(within(menu).getByRole("menuitem", { name: "Reconnect" }));
    await waitFor(() =>
      expect(calls.find((c) => c.cmd === "reconnect_mcp_server")?.args).toMatchObject({
        id: "m-2",
      }),
    );
  });

  it("opens the edit form from the menu", async () => {
    const user = userEvent.setup();
    render(ConnectorServers, { adding: true });
    const menu = await menuFor(user, "GitHub");
    await user.click(within(menu).getByRole("menuitem", { name: "Edit" }));
    const form = await screen.findByRole("form", { name: "Edit connector" });
    expect((within(form).getByLabelText("Name") as HTMLInputElement).value).toBe("GitHub");
  });

  it("removes only after you confirm", async () => {
    const user = userEvent.setup();
    const confirm = vi
      .spyOn(window, "confirm")
      .mockReturnValueOnce(false)
      .mockReturnValueOnce(true);
    render(ConnectorServers, { adding: true });
    let menu = await menuFor(user, "GitHub");
    await user.click(within(menu).getByRole("menuitem", { name: "Remove" }));
    expect(calls.some((c) => c.cmd === "remove_mcp_server")).toBe(false);
    menu = await menuFor(user, "GitHub");
    await user.click(within(menu).getByRole("menuitem", { name: "Remove" }));
    await waitFor(() => expect(screen.queryByText("GitHub")).toBeNull());
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(screen.getByText("Task App")).toBeTruthy();
  });
});
