// @vitest-environment jsdom
// Per-tool switches (task 6.3b): in Settings › Integrations, and "always allow" in the prompt.
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { emit } from "@tauri-apps/api/event";
import { answer, resetApprovals, watchApprovals } from "../lib/approvals";
import type { ApprovalRequest, McpServer } from "../lib/backend";
import ApprovalPrompt from "./ApprovalPrompt.svelte";
import ConnectorServers from "./ConnectorServers.svelte";

const server = (): McpServer => ({
  id: "m-1",
  name: "GitHub",
  command: "npx",
  args: [],
  envNames: [],
  enabled: true,
  status: {
    id: "m-1",
    name: "GitHub",
    state: "connected",
    tools: [
      {
        tool: "search",
        name: "mcp__GitHub__search",
        description: "Search code",
        enabled: true,
        trusted: true,
      },
      {
        tool: "delete_repo",
        name: "mcp__GitHub__delete_repo",
        description: "",
        enabled: true,
        trusted: false,
      },
    ],
  },
});

describe("MCP tool switches", () => {
  afterEach(() => {
    cleanup();
    clearMocks();
  });

  it("turns a tool off and takes back always-allow", async () => {
    let s = server();
    const changes: Record<string, unknown>[] = [];
    mockIPC((cmd, a) => {
      if (cmd === "list_mcp_servers") return [s];
      if (cmd === "set_mcp_tool") {
        const args = a as { tool: string; enabled: boolean | null; trusted: boolean | null };
        changes.push(args);
        const t = s.status!.tools.find((x) => x.tool === args.tool)!;
        if (args.enabled !== null) t.enabled = args.enabled;
        if (args.trusted !== null) t.trusted = args.trusted;
        s = structuredClone(s);
        return [s];
      }
      throw new Error(`unexpected ${cmd}`);
    });
    const user = userEvent.setup();
    render(ConnectorServers);
    await user.click(await screen.findByText("GitHub"));
    expect(screen.getByText("Search code")).toBeTruthy();
    expect(screen.getByText(/Always allowed in Accept edits/)).toBeTruthy();

    await user.click(screen.getByLabelText("delete_repo on"));
    await waitFor(() => expect(changes).toHaveLength(1));
    expect(changes[0]).toMatchObject({
      serverId: "m-1",
      tool: "delete_repo",
      enabled: false,
      trusted: null,
    });
    await waitFor(() =>
      expect((screen.getByLabelText("delete_repo on") as HTMLInputElement).checked).toBe(false),
    );

    await user.click(screen.getByRole("button", { name: "Ask again" }));
    await waitFor(() => expect(changes).toHaveLength(2));
    expect(changes[1]).toMatchObject({ tool: "search", enabled: null, trusted: false });
    await waitFor(() => expect(screen.queryByText(/Always allowed in Accept edits/)).toBeNull());
  });
});

describe("always allow in the approval prompt", () => {
  afterEach(() => {
    cleanup();
    clearMocks();
  });

  const request = (canAlways: boolean): ApprovalRequest => ({
    invocationId: "call-1",
    chatKey: "lib-1/c.md",
    tool: "mcp__GitHub__search",
    action: {
      kind: "execute",
      summary: "Use search from the MCP server GitHub",
      details: "{}",
      targets: [],
    },
    canAlways,
  });

  it("is offered only when Rust says so", async () => {
    const onAnswer = vi.fn();
    const user = userEvent.setup();
    render(ApprovalPrompt, { request: request(true), onAnswer });
    await user.click(
      screen.getByRole("button", { name: "Always allow this tool in Accept edits" }),
    );
    expect(onAnswer).toHaveBeenCalledWith(true, undefined, "always");
    cleanup();
    render(ApprovalPrompt, { request: request(false), onAnswer });
    expect(screen.queryByRole("button", { name: /Always allow/ })).toBeNull();
  });

  it("passes the choice to Rust", async () => {
    const calls: unknown[] = [];
    mockIPC((cmd, a) => {
      calls.push({ cmd, a });
      return null;
    });
    await answer("call-1", true, undefined, "always");
    await answer("call-2", true);
    expect(calls).toEqual([
      {
        cmd: "answer_tool_approval",
        a: { invocationId: "call-1", allow: true, reason: null, remember: "always" },
      },
      {
        cmd: "answer_tool_approval",
        a: { invocationId: "call-2", allow: true, reason: null, remember: null },
      },
    ]);
  });

  it("puts the prompt back when Rust refuses the answer", async () => {
    const seen: number[] = [];
    mockIPC(
      (cmd) => {
        if (cmd === "answer_tool_approval") throw new Error("nope");
        return null;
      },
      { shouldMockEvents: true },
    );
    const stop = watchApprovals("lib/chat.md", (r) => seen.push(r.length));
    await waitFor(() => expect(seen.length).toBeGreaterThan(0));
    await new Promise((r) => setTimeout(r, 20));
    await emit("tool-approval-requested", {
      invocationId: "call-9",
      chatKey: "lib/chat.md",
      tool: "t",
      action: { kind: "execute", summary: "s", details: "", targets: [] },
    });
    await waitFor(() => expect(seen.at(-1)).toBe(1));
    await expect(answer("call-9", true)).rejects.toBeTruthy();
    expect(seen.at(-1)).toBe(1);
    stop();
    resetApprovals();
  });
});
