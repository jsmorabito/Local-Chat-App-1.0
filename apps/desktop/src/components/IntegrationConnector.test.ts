// @vitest-environment jsdom
// What an integration's page does for a service the assistant talks to (it was Settings ›
// Connectors): connect it, show its problems with the way out, switch its tools, add another
// account of it, and add your own. Against a fake Rust side.
import { clearMocks } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor, within } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { McpServer } from "../lib/backend";
import { integration } from "../lib/integrations";
import { fakeMcp, type FakeMcp } from "../test-support/fake-mcp";
import IntegrationConnector from "./IntegrationConnector.svelte";

describe("an integration's page for a connector", () => {
  let mcp: FakeMcp;
  beforeEach(() => {
    mcp = fakeMcp();
  });
  afterEach(() => {
    cleanup();
    clearMocks();
    vi.restoreAllMocks();
  });

  const page = (id: string, servers: McpServer[] = mcp.servers) =>
    render(IntegrationConnector, { integration: integration(id, servers)! });

  const saved = (name: string, over: Partial<McpServer> = {}): McpServer => ({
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
  const tool = (name: string, over = {}) => ({
    tool: name,
    name: `mcp__x__${name}`,
    description: `Does ${name}`,
    enabled: true,
    trusted: false,
    ...over,
  });

  /** The connectors list, once something is in it (it is drawn before the saved ones arrive). */
  const listed = async () => {
    const list = await screen.findByRole("list", { name: "Connectors" });
    await waitFor(() => expect(list.querySelector("li")).toBeTruthy());
    return list;
  };

  describe("connecting", () => {
    it("connects the Task App once you give its address, then signs in", async () => {
      mcp.needsSignIn = true;
      const user = userEvent.setup();
      page("task-app");
      const connect = (await screen.findByRole("button", { name: "Connect" })) as HTMLButtonElement;
      expect(connect.disabled).toBe(true);
      await user.type(screen.getByLabelText("Your Task App's address"), "not an address");
      expect(connect.disabled).toBe(true);
      await user.clear(screen.getByLabelText("Your Task App's address"));
      await user.type(
        screen.getByLabelText("Your Task App's address"),
        "https://tasks.example.com/mcp",
      );
      await user.click(connect);
      await waitFor(() => expect(mcp.order()).toContain("sign_in_mcp_server"));
      // The address is the one typed in; none comes from the shipped catalog.
      expect(mcp.calls.find((c) => c.cmd === "add_mcp_server")!.args.input).toMatchObject({
        name: "Task App",
        url: "https://tasks.example.com/mcp",
      });
      // The connector is listed under the card, with its tools.
      const list = await screen.findByRole("list", { name: "Connectors" });
      await waitFor(() => expect(list.textContent).toContain("Connected · 1 tool"));
    });

    it("connects Linear with one click", async () => {
      mcp.needsSignIn = true;
      const user = userEvent.setup();
      page("linear");
      await user.click(await screen.findByRole("button", { name: "Connect" }));
      await waitFor(() => expect(mcp.order()).toContain("sign_in_mcp_server"));
      expect(mcp.calls.find((c) => c.cmd === "add_mcp_server")!.args.input).toMatchObject({
        name: "Linear",
        url: "https://mcp.linear.app/mcp",
      });
    });

    it("asks macOS for calendar access before it adds Apple Calendar", async () => {
      const user = userEvent.setup();
      page("apple-calendar");
      await user.click(await screen.findByRole("button", { name: "Connect" }));
      await waitFor(() => expect(mcp.order()).toContain("add_mcp_server"));
      expect(mcp.order().indexOf("request_calendar_access")).toBeGreaterThanOrEqual(0);
      expect(mcp.order().indexOf("request_calendar_access")).toBeLessThan(
        mcp.order().indexOf("add_mcp_server"),
      );
      expect(mcp.calls.find((c) => c.cmd === "add_mcp_server")!.args.input).toMatchObject({
        name: "Apple Calendar",
        command: "npx",
        args: ["-y", "mcp-server-apple-events"],
      });
    });

    it.each(["denied", "write-only"])(
      "doesn't add Apple Calendar when macOS says %s, and offers Privacy settings",
      async (answer) => {
        mcp.calendarAnswer = answer;
        const user = userEvent.setup();
        page("apple-calendar");
        await user.click(await screen.findByRole("button", { name: "Connect" }));
        expect((await screen.findByRole("alert")).textContent).toMatch(
          /Privacy & Security › Calendars/,
        );
        expect(mcp.order()).not.toContain("add_mcp_server");
        await user.click(screen.getByRole("button", { name: /Open Privacy settings/ }));
        await waitFor(() => expect(mcp.order()).toContain("open_calendar_privacy_settings"));
      },
    );

    it("asks for a token before it adds GitHub", async () => {
      page("github");
      const connect = (await screen.findByRole("button", {
        name: "Use a token instead",
      })) as HTMLButtonElement;
      await userEvent.click(connect);
      expect(await screen.findByLabelText("GitHub personal access token")).toBeTruthy();
      expect((screen.getByRole("button", { name: "Connect" }) as HTMLButtonElement).disabled).toBe(
        true,
      );
      expect(mcp.order()).not.toContain("add_mcp_server");
    });

    it("sets up Google Calendar's own connector with a sign-in client, and offers the local one as another way", async () => {
      const user = userEvent.setup();
      page("google-calendar");
      expect(await screen.findByLabelText("Client ID")).toBeTruthy();
      expect(screen.getByLabelText("Client secret")).toBeTruthy();
      const other = screen.getByRole("region", {
        name: "Another way to connect: Google Calendar (local server)",
      });
      expect(within(other).getByText(/runs on this Mac/)).toBeTruthy();
      const connect = within(other).getByRole("button", { name: "Connect" }) as HTMLButtonElement;
      expect(connect.disabled).toBe(true);
      await user.type(
        within(other).getByLabelText("Your Google credentials file"),
        "/Users/me/gcp-oauth.keys.json",
      );
      await user.click(connect);
      await waitFor(() => expect(mcp.order()).toContain("add_mcp_server"));
      expect(mcp.calls.find((c) => c.cmd === "add_mcp_server")!.args.input).toMatchObject({
        name: "Google Calendar (local server)",
        command: "npx",
        env: { GOOGLE_OAUTH_CREDENTIALS: "/Users/me/gcp-oauth.keys.json" },
      });
      // It is managed on Google Calendar's page, not left without one.
      const list = await screen.findByRole("list", { name: "Connectors" });
      await waitFor(() => expect(list.textContent).toContain("Google Calendar (local server)"));
    });

    it("doesn't talk about a chat carrying on, here on a settings page", async () => {
      const user = userEvent.setup();
      page("linear");
      await user.click(await screen.findByRole("button", { name: "Connect" }));
      const status = await screen.findByText(/^Connected · 1 tool\./, { selector: "p.status" });
      expect(status.textContent).not.toContain("Picking up");
      expect(screen.queryByText(/Picking up where you left off/)).toBeNull();
    });

    it("shows no Connect card once the service is connected", async () => {
      mcp.servers = [saved("Linear")];
      page("linear");
      const list = await listed();
      expect(within(list).getByText("Linear")).toBeTruthy();
      expect(screen.queryByRole("region", { name: "Connect Linear" })).toBeNull();
    });
  });

  describe("sign-in and connection problems", () => {
    it("shows what needs signing in, with the Sign in button, and its card", async () => {
      mcp.servers = [
        saved("Linear", {
          status: { id: "id-Linear", name: "Linear", state: "failed", needsAuth: true, tools: [] },
        }),
      ];
      const user = userEvent.setup();
      page("linear");
      const list = await listed();
      expect(list.textContent).toContain("Not working");
      await user.click(within(list).getByRole("button", { name: "Sign in" }));
      await waitFor(() => expect(mcp.order()).toContain("sign_in_mcp_server"));
      await waitFor(() => expect(list.textContent).toContain("Connected"));
    });

    it("shows the error and Reconnect for a connector that stopped working", async () => {
      mcp.servers = [
        saved("Notion", {
          url: "https://mcp.notion.com/mcp",
          status: {
            id: "id-Notion",
            name: "Notion",
            state: "failed",
            error: "Couldn't reach mcp.notion.com",
            tools: [],
          },
        }),
      ];
      const user = userEvent.setup();
      page("notion");
      expect(await screen.findByText("Couldn't reach mcp.notion.com")).toBeTruthy();
      await user.click(screen.getByRole("button", { name: "Reconnect" }));
      await waitFor(() => expect(mcp.order()).toContain("reconnect_mcp_server"));
    });

    it("offers Allow calendar access, not Reconnect, on an Apple Calendar that isn't working", async () => {
      mcp.servers = [
        saved("Apple Calendar", {
          url: undefined,
          command: "npx",
          args: ["-y", "mcp-server-apple-events"],
          status: {
            id: "id-Apple Calendar",
            name: "Apple Calendar",
            state: "failed",
            error: "Failed to read calendar events",
            tools: [],
          },
        }),
      ];
      const user = userEvent.setup();
      page("apple-calendar");
      const list = await listed();
      expect(within(list).queryByRole("button", { name: "Reconnect" })).toBeNull();
      await user.click(await within(list).findByRole("button", { name: "Allow calendar access" }));
      await waitFor(() => expect(mcp.order()).toContain("reconnect_mcp_server"));
    });

    it("turns a connector off and on, and removes it only after you confirm", async () => {
      mcp.servers = [saved("Linear")];
      const confirm = vi
        .spyOn(window, "confirm")
        .mockReturnValueOnce(false)
        .mockReturnValueOnce(true);
      const user = userEvent.setup();
      page("linear");
      const act = async (item: string) => {
        await user.click(await screen.findByRole("button", { name: "Actions for Linear" }));
        await user.click(screen.getByRole("menuitem", { name: item }));
      };
      await act("Turn off");
      await waitFor(() => expect(screen.getByText(/Off/)).toBeTruthy());
      await act("Turn on");
      await waitFor(() => expect(screen.getByText(/Connected/)).toBeTruthy());
      await act("Remove");
      expect(mcp.order()).not.toContain("remove_mcp_server");
      await act("Remove");
      await waitFor(() => expect(mcp.order()).toContain("remove_mcp_server"));
      expect(confirm).toHaveBeenCalledTimes(2);
    });
  });

  describe("tools", () => {
    it("lists a service's tools with a switch each, and takes back always-allow", async () => {
      mcp.servers = [
        saved("Linear", {
          status: {
            id: "id-Linear",
            name: "Linear",
            state: "connected",
            tools: [tool("save_issue", { trusted: true }), tool("list_issues")],
          },
        }),
      ];
      const user = userEvent.setup();
      page("linear");
      await user.click(await screen.findByText("Linear"));
      expect(screen.getByText("Does save_issue")).toBeTruthy();
      await user.click(screen.getByRole("checkbox", { name: "list_issues on" }));
      await waitFor(() =>
        expect(mcp.calls.find((c) => c.cmd === "set_mcp_tool")!.args).toMatchObject({
          serverId: "id-Linear",
          tool: "list_issues",
          enabled: false,
        }),
      );
      await user.click(screen.getByRole("button", { name: "Ask again" }));
      await waitFor(() =>
        expect(mcp.calls.filter((c) => c.cmd === "set_mcp_tool").at(-1)!.args).toMatchObject({
          tool: "save_issue",
          trusted: false,
        }),
      );
    });
  });

  describe("accounts of one service", () => {
    const two = () => [saved("Linear (Fielder)"), saved("Linear (Discourse Graphs)")];

    it("gathers every account on the service's page, each with how it signs in", async () => {
      mcp.servers = [...two(), saved("Notion", { url: "https://mcp.notion.com/mcp" })];
      page("linear");
      const list = await listed();
      expect(within(list).getByLabelText("Linear, 2 accounts")).toBeTruthy();
      expect(within(list).getByText("Linear (Fielder)")).toBeTruthy();
      expect(within(list).getByText("Linear (Discourse Graphs)")).toBeTruthy();
      expect(within(list).getAllByText("Sign-in").length).toBe(2);
      // Another service's connector isn't on it.
      expect(within(list).queryByText("Notion")).toBeNull();
    });

    it("adds another account under the name you give it", async () => {
      mcp.servers = [saved("Linear (Discourse Graphs)")];
      mcp.needsSignIn = true;
      const user = userEvent.setup();
      page("linear");
      await user.click(await screen.findByRole("button", { name: "Add another account" }));
      // Nothing to connect until it has a name to tell the two apart.
      expect(screen.queryByRole("button", { name: "Connect" })).toBeNull();
      await user.type(screen.getByLabelText(/A name for this Linear connection/), "Fielder");
      await user.click(await screen.findByRole("button", { name: "Connect" }));
      await waitFor(() => expect(mcp.order()).toContain("sign_in_mcp_server"));
      expect(mcp.calls.find((c) => c.cmd === "add_mcp_server")!.args.input).toMatchObject({
        name: "Linear (Fielder)",
        url: "https://mcp.linear.app/mcp",
      });
    });

    it("won't add a second account under a name you already use", async () => {
      mcp.servers = [saved("Linear (Fielder)")];
      const user = userEvent.setup();
      page("linear");
      await user.click(await screen.findByRole("button", { name: "Add another account" }));
      await user.type(screen.getByLabelText(/A name for this Linear connection/), "fielder");
      expect(screen.getByRole("alert").textContent).toMatch(/already have/);
      expect(screen.queryByRole("button", { name: "Connect" })).toBeNull();
    });

    it("doesn't offer another account of a service that needs a token or an address", async () => {
      mcp.servers = [
        saved("GitHub", {
          url: "https://api.githubcopilot.com/mcp/",
          headerNames: ["Authorization"],
        }),
      ];
      page("github");
      await screen.findByRole("list", { name: "Connectors" });
      expect(screen.queryByRole("button", { name: "Add another account" })).toBeNull();
    });
  });

  describe("your own connectors", () => {
    it("adds a connector by its address on the Add custom connector page", async () => {
      const user = userEvent.setup();
      page("custom-new");
      await user.click(await screen.findByRole("button", { name: "+ Add ▾" }));
      expect(screen.getAllByRole("menuitem").map((m) => m.textContent?.trim())).toEqual([
        "Custom connector (URL)",
        "Local command",
        "Import from other apps",
      ]);
      await user.click(screen.getByRole("menuitem", { name: "Custom connector (URL)" }));
      await user.type(screen.getByLabelText("Name"), "Remote");
      await user.type(screen.getByLabelText("URL"), "https://mcp.example.com/mcp");
      await user.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() => expect(mcp.order()).toContain("add_mcp_server"));
      const list = await screen.findByRole("list", { name: "Connectors" });
      await waitFor(() => expect(within(list).getByText("Remote")).toBeTruthy());
    });

    it("shows only your own connectors there, not a service's", async () => {
      mcp.servers = [saved("Linear"), saved("Mine", { url: "https://mine.example.com/mcp" })];
      page("custom-new");
      const list = await listed();
      expect(within(list).getByText("Mine")).toBeTruthy();
      expect(within(list).queryByText("Linear")).toBeNull();
    });

    it("gives each its own page, with its status and tools", async () => {
      mcp.servers = [
        saved("Mine", {
          url: "https://mine.example.com/mcp",
          status: {
            id: "id-Mine",
            name: "Mine",
            state: "connected",
            tools: [tool("do_it")],
          },
        }),
        saved("Other", { url: "https://other.example.com/mcp" }),
      ];
      const user = userEvent.setup();
      page("custom-id-Mine");
      const list = await listed();
      expect(within(list).queryByText("Other")).toBeNull();
      expect(list.textContent).toContain("Connected · 1 tool");
      await user.click(within(list).getByText("Mine"));
      expect(within(list).getByRole("checkbox", { name: "do_it on" })).toBeTruthy();
    });
  });
});
