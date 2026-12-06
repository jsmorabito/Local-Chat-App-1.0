// @vitest-environment jsdom
// Importing MCP servers from other apps (task 6.2b): nothing picked by default, only importable
// servers can be picked, and only the picked ones are sent to Rust.
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor, within } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { McpImportScan, McpServer } from "../lib/backend";
import ConnectorServers from "./ConnectorServers.svelte";

const FOUND: McpImportScan = {
  candidates: [
    {
      id: "Claude Desktop/github",
      app: "Claude Desktop",
      file: "~/Library/Application Support/Claude/claude_desktop_config.json",
      name: "github",
      command: "npx",
      args: ["-y", "@modelcontextprotocol/server-github"],
      envNames: ["GITHUB_TOKEN"],
      headerNames: [],
      alreadyAdded: false,
    },
    {
      id: "Claude Code/remote",
      app: "Claude Code",
      file: "~/.claude.json",
      name: "remote",
      command: "",
      args: [],
      envNames: [],
      url: "https://mcp.example.com/mcp",
      headerNames: ["Authorization"],
      alreadyAdded: false,
    },
    {
      id: "Cursor/old",
      app: "Cursor",
      file: "~/.cursor/mcp.json",
      name: "old",
      command: "",
      args: [],
      envNames: [],
      url: "https://old.example.com/sse",
      headerNames: [],
      alreadyAdded: false,
      problem: "Uses the older SSE transport, which Local Chat doesn't support",
    },
    {
      id: "Cursor/same",
      app: "Cursor",
      file: "~/.cursor/mcp.json",
      name: "same",
      command: "npx",
      args: ["already"],
      envNames: [],
      headerNames: [],
      alreadyAdded: true,
    },
  ],
  problems: [
    {
      app: "Windsurf",
      file: "~/.codeium/windsurf/mcp_config.json",
      problem: "It isn't valid JSON",
    },
  ],
};

/** The import dialog lives in the "+ Add" menu. */
async function openImport(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: "+ Add ▾" }));
  await user.click(screen.getByRole("menuitem", { name: "Import from other apps" }));
}

describe("finding connectors in other apps", () => {
  let imported: string[][];
  let servers: McpServer[];
  let SCAN: McpImportScan;

  beforeEach(() => {
    imported = [];
    servers = [];
    SCAN = structuredClone(FOUND);
    mockIPC((cmd, raw) => {
      const a = (raw ?? {}) as Record<string, unknown>;
      switch (cmd) {
        case "list_mcp_servers":
          return servers;
        case "scan_mcp_imports":
          return SCAN;
        case "import_mcp_servers": {
          const ids = a.ids as string[];
          imported.push(ids);
          servers = ids.map((id, i) => {
            const c = SCAN.candidates.find((x) => x.id === id)!;
            return {
              id: `m-${i}`,
              name: c.name,
              command: c.command,
              args: c.args,
              envNames: c.envNames,
              ...(c.url ? { url: c.url } : {}),
              headerNames: c.headerNames,
              enabled: true,
              status: { id: `m-${i}`, name: c.name, state: "connected", tools: [] },
            };
          });
          return servers;
        }
        default:
          throw new Error(`unexpected ${cmd}`);
      }
    });
  });
  afterEach(() => {
    cleanup();
    clearMocks();
  });

  it("lists what it found with nothing picked, and adds only the picked servers", async () => {
    const user = userEvent.setup();
    render(ConnectorServers, { adding: true });
    await openImport(user);
    const list = await screen.findByRole("list", { name: "Servers found" });
    const boxes = within(list).getAllByRole("checkbox") as HTMLInputElement[];
    expect(boxes.map((b) => b.checked)).toEqual([false, false, false, false]);
    expect(boxes.map((b) => b.disabled)).toEqual([false, false, true, true]);
    expect(list.textContent).toContain("npx -y @modelcontextprotocol/server-github");
    expect(list.textContent).toContain("Environment: GITHUB_TOKEN");
    expect(list.textContent).toContain("Headers: Authorization");
    expect(list.textContent).toContain("older SSE transport");
    expect(list.textContent).toContain("Already added");
    expect(screen.getByText(/Windsurf .*isn't valid JSON/)).toBeTruthy();

    const add = screen.getByRole("button", { name: "Add selected" }) as HTMLButtonElement;
    expect(add.disabled).toBe(true);
    await user.click(boxes[0]!);
    await user.click(screen.getByRole("button", { name: "Add selected (1)" }));
    await waitFor(() => expect(imported).toEqual([["Claude Desktop/github"]]));
    // The panel closes and the new server is listed.
    await waitFor(() => expect(screen.queryByRole("list", { name: "Servers found" })).toBeNull());
    expect((await screen.findByRole("list", { name: "Connectors" })).textContent).toContain(
      "github",
    );
  });

  it("can be cancelled without adding anything", async () => {
    const user = userEvent.setup();
    render(ConnectorServers, { adding: true });
    await openImport(user);
    const list = await screen.findByRole("list", { name: "Servers found" });
    await user.click(within(list).getAllByRole("checkbox")[1]!);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(imported).toEqual([]);
    expect(screen.queryByRole("region", { name: "Servers from other apps" })).toBeNull();
  });

  it("says when nothing was found", async () => {
    SCAN.candidates.length = 0;
    SCAN.problems.length = 0;
    const user = userEvent.setup();
    render(ConnectorServers, { adding: true });
    await openImport(user);
    expect(await screen.findByText("No connectors found in other apps.")).toBeTruthy();
  });
});
