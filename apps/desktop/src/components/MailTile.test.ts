// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { afterEach, describe, expect, it } from "vitest";
import MailTile from "./MailTile.svelte";

afterEach(() => {
  cleanup();
  clearMocks();
});

describe("MailTile", () => {
  it("lists the inbox, narrows to unread and opens a thread", async () => {
    const calls: { cmd: string; args: Record<string, unknown> }[] = [];
    mockIPC((cmd, args) => {
      calls.push({ cmd, args: args as Record<string, unknown> });
      if (cmd === "floating_sources") return [{ connection: "Gmail", tool: "search_threads" }];
      if (cmd === "floating_tool_call") {
        return {
          status: "ok",
          result: JSON.stringify({
            threads: [{ id: "t1", messages: [{ sender: "a@b.co", subject: "Hello" }] }],
          }),
        };
      }
      return null;
    });
    const user = userEvent.setup();
    render(MailTile);

    await user.click(await screen.findByRole("button", { name: /Hello/ }));
    expect(calls.find((c) => c.cmd === "open_link")?.args.url).toContain("mail.google.com");

    await user.click(screen.getByRole("radio", { name: "Unread" }));
    await screen.findByRole("img", { name: "Unread" });
    const asked = calls.filter((c) => c.cmd === "floating_tool_call").at(-1)!;
    expect(asked.args.input).toMatchObject({ query: "in:inbox is:unread" });
  });

  it("shows on Home the mail it showed last, before Gmail answers", async () => {
    localStorage.clear();
    location.hash = "#/home";
    try {
      mockIPC((cmd) => {
        if (cmd === "floating_sources") return [{ connection: "Gmail", tool: "search_threads" }];
        const thread = { id: "t1", messages: [{ subject: "Hello" }] };
        return { status: "ok", result: JSON.stringify({ threads: [thread] }) };
      });
      render(MailTile);
      await screen.findByRole("button", { name: /Hello/ });
      cleanup();
      clearMocks();

      // Nothing answers this time.
      mockIPC(() => new Promise(() => {}));
      render(MailTile);
      expect(screen.getByRole("button", { name: /Hello/ })).toBeTruthy();
    } finally {
      location.hash = "";
      localStorage.clear();
    }
  });

  it("offers to connect Gmail when it isn't", async () => {
    mockIPC((cmd) => (cmd === "floating_sources" ? [] : null));
    render(MailTile);
    expect(await screen.findByRole("button", { name: "Set up Gmail" })).toBeTruthy();
  });

  it("says why when your mail can't be read", async () => {
    mockIPC((cmd) => {
      if (cmd === "floating_sources") return [{ connection: "Gmail", tool: "search_threads" }];
      if (cmd === "list_mcp_servers") return [];
      return { status: "error", reason: "Sign in again" };
    });
    render(MailTile);
    expect((await screen.findByRole("alert")).textContent).toContain("Sign in again");
  });

  it("says to sign in when Gmail refuses the call for it", async () => {
    mockIPC((cmd) => {
      if (cmd === "floating_sources") return [{ connection: "Gmail", tool: "search_threads" }];
      if (cmd === "list_mcp_servers") return [];
      return { status: "error", reason: "The MCP server failed: … error: Auth required" };
    });
    render(MailTile);
    expect((await screen.findByRole("alert")).textContent).toContain("sign in again");
  });

  const gmail = (status: object) => [{ name: "Gmail", enabled: true, status }];

  it("asks you to sign in when the sign-in is gone", async () => {
    mockIPC((cmd) => {
      if (cmd === "floating_sources") return [];
      if (cmd === "list_mcp_servers") return gmail({ state: "failed", needsAuth: true });
      return null;
    });
    render(MailTile);
    expect(await screen.findByText("Sign in to Gmail")).toBeTruthy();
  });

  it("waits for a connector that is still connecting", async () => {
    mockIPC((cmd) => {
      if (cmd === "floating_sources") return [];
      if (cmd === "list_mcp_servers") return gmail({ state: "connecting" });
      return null;
    });
    render(MailTile);
    expect(await screen.findByText("Connecting to Gmail…")).toBeTruthy();
    expect(screen.queryByText("Connect Gmail")).toBeNull();
  });

  it("shows one account's mail when another fails, and marks older unread mail", async () => {
    mockIPC((cmd, args) => {
      const a = args as { connection: string; input: { view: string } };
      if (cmd === "floating_sources") {
        return ["Gmail", "Gmail (Work)"].map((connection) => ({
          connection,
          tool: "search_threads",
        }));
      }
      if (cmd === "list_mcp_servers") return [];
      if (a.connection === "Gmail (Work)") return { status: "error", reason: "Broken" };
      const thread = { id: "t1", messages: [{ subject: "Hello" }] };
      return { status: "ok", result: JSON.stringify({ threads: [thread] }) };
    });
    render(MailTile);
    expect(await screen.findByRole("button", { name: /Hello/ })).toBeTruthy();
    expect(screen.getByRole("img", { name: "Unread" })).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain("Gmail (Work): ");
  });
});
