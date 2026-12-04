// @vitest-environment jsdom
// The Connect card the assistant offers in a chat, against a fake Rust side.
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { McpServer } from "../lib/backend";
import { catalogEntry, type CatalogEntry } from "../lib/connectorCatalog";
import ConnectCard from "./ConnectCard.svelte";

describe("Connect card", () => {
  let servers: McpServer[];
  let calls: { cmd: string; args: Record<string, unknown> }[];
  let finishSignIn: (() => void) | null;
  let picked: string | null;
  /** What macOS says when asked to let Local Chat read the calendars. */
  let calendarAnswer: string;

  const linear = (status: McpServer["status"]): McpServer => ({
    id: "s1",
    name: "Linear",
    command: "",
    args: [],
    envNames: [],
    url: "https://mcp.linear.app/mcp",
    enabled: true,
    status,
  });
  const connected = {
    id: "s1",
    name: "Linear",
    state: "connected" as const,
    tools: [
      {
        tool: "save_issue",
        name: "mcp__linear__save_issue",
        description: "",
        enabled: true,
        trusted: false,
      },
    ],
  };

  beforeEach(() => {
    servers = [];
    calls = [];
    finishSignIn = null;
    picked = null;
    calendarAnswer = "full-access";
    mockIPC(async (cmd, raw) => {
      const a = (raw ?? {}) as Record<string, unknown>;
      calls.push({ cmd, args: a });
      switch (cmd) {
        case "list_mcp_servers":
          return structuredClone(servers);
        case "add_mcp_server": {
          const input = a.input as {
            name: string;
            url?: string;
            command?: string;
            args?: string[];
          };
          servers.push({
            id: "s1",
            name: input.name,
            command: input.command ?? "",
            args: input.args ?? [],
            envNames: [],
            ...(input.url ? { url: input.url } : {}),
            enabled: true,
            status: input.url
              ? { id: "s1", name: input.name, state: "failed", needsAuth: true, tools: [] }
              : { ...connected, name: input.name },
          });
          return structuredClone(servers);
        }
        case "sign_in_mcp_server":
          await new Promise<void>((done) => (finishSignIn = done));
          // Whichever server was added is the one that signed in.
          servers = servers.map((s) => ({ ...s, status: { ...connected, name: s.name } }));
          return structuredClone(servers);
        case "service_icon":
          return a.url === "https://tasks.example.com/mcp" || a.url === "https://linear.app"
            ? "data:image/png;base64,AAAA"
            : null;
        case "stop_connection_suggestion":
          return null;
        case "cancel_mcp_sign_in":
          return null;
        case "pick_connection_folder":
          return picked;
        case "request_calendar_access":
          return calendarAnswer;
        case "open_calendar_privacy_settings":
          return null;
        case "open_link":
          return null;
        case "device_sign_in_start":
          return {
            userCode: "WDJB-MJHT",
            verificationUri: "https://github.com/login/device",
            expiresIn: 900,
          };
        case "device_sign_in_finish":
          await new Promise<void>((done) => (finishSignIn = done));
          servers = [
            {
              ...linear({ ...connected, name: "GitHub" }),
              name: "GitHub",
              url: "https://api.githubcopilot.com/mcp/",
            },
          ];
          return structuredClone(servers);
        case "device_sign_in_cancel":
          return null;
        default:
          throw new Error(`unexpected ${cmd}`);
      }
    });
  });

  afterEach(() => {
    cleanup();
    clearMocks();
  });

  it("adds the server, waits for the browser sign-in, then reports it connected", async () => {
    const onConnected = vi.fn();
    render(ConnectCard, {
      offer: { entry: catalogEntry("linear")!, reason: "to add the reminder" },
      onConnected,
    });
    // The card stays short: no description or reason under the title.
    expect(await screen.findByText("Connect Linear")).toBeTruthy();
    expect(screen.queryByText("to add the reminder")).toBeNull();
    await userEvent.click(await screen.findByRole("button", { name: "Connect" }));

    expect(await screen.findByText(/Finish signing in to Linear in your browser/)).toBeTruthy();
    expect(calls.find((c) => c.cmd === "add_mcp_server")?.args.input).toEqual({
      name: "Linear",
      url: "https://mcp.linear.app/mcp",
    });
    expect(onConnected).not.toHaveBeenCalled();

    finishSignIn!();
    expect(await screen.findByText(/Connected · 1 tool/)).toBeTruthy();
    expect(onConnected).toHaveBeenCalledWith("Linear");
  });

  it("asks for your own Task App's address before connecting", async () => {
    const onConnected = vi.fn();
    render(ConnectCard, { offer: { entry: catalogEntry("task-app")!, reason: null }, onConnected });
    const connect = (await screen.findByRole("button", { name: "Connect" })) as HTMLButtonElement;
    expect(connect.disabled).toBe(true);
    await userEvent.type(screen.getByLabelText("Your Task App's address"), "tasks");
    expect(connect.disabled).toBe(true);
    await userEvent.clear(screen.getByLabelText("Your Task App's address"));
    await userEvent.type(
      screen.getByLabelText("Your Task App's address"),
      "https://tasks.example.com/mcp",
    );
    expect(connect.disabled).toBe(false);
    await userEvent.click(connect);
    expect(await screen.findByText(/Finish signing in to Task App in your browser/)).toBeTruthy();
    expect(calls.find((c) => c.cmd === "add_mcp_server")?.args.input).toEqual({
      name: "Task App",
      url: "https://tasks.example.com/mcp",
    });
    finishSignIn!();
    await waitFor(() => expect(onConnected).toHaveBeenCalledWith("Task App"));
  });

  it("fills in the address of a server added before that needs signing in again", async () => {
    servers = [
      {
        id: "s1",
        name: "Task App",
        command: "",
        args: [],
        envNames: [],
        url: "https://tasks.example.com/mcp",
        enabled: true,
        status: { id: "s1", name: "Task App", state: "failed", needsAuth: true, tools: [] },
      },
    ];
    render(ConnectCard, { offer: { entry: catalogEntry("task-app")!, reason: null } });
    const connect = (await screen.findByRole("button", { name: "Connect" })) as HTMLButtonElement;
    // The saved address is used, so the card doesn't ask for it or mention it again.
    await waitFor(() => expect(connect.disabled).toBe(false));
    expect(screen.queryByLabelText("Your Task App's address")).toBeNull();
    expect(screen.queryByText(/MCP|\/mcp/)).toBeNull();
    // If connecting fails (a wrong saved address, say), the address can be edited.
    await userEvent.click(connect);
    expect(await screen.findByLabelText("Your Task App's address")).toBeTruthy();
  });

  it("shows the favicon of the service's site, or a letter when there is none", async () => {
    render(ConnectCard, { offer: { entry: catalogEntry("linear")!, reason: null } });
    const logo = await waitFor(() => {
      const img = document.querySelector("img.badge");
      if (!img) throw new Error("no icon yet");
      return img as HTMLImageElement;
    });
    expect(logo.src).toBe("data:image/png;base64,AAAA");
    // The icon came from the service's own site, which the catalog names.
    expect(calls.find((c) => c.cmd === "service_icon")?.args.url).toBe("https://linear.app");
    cleanup();
    render(ConnectCard, { offer: { entry: catalogEntry("github")!, reason: null } });
    await screen.findByRole("button", { name: "Connect" });
    expect(document.querySelector("img.badge")).toBeNull();
    expect(document.querySelector("span.badge")?.textContent).toBe("G");
  });

  it("takes a saved Task App's icon from its own address", async () => {
    servers = [
      {
        id: "s1",
        name: "Task App",
        command: "",
        args: [],
        envNames: [],
        url: "https://tasks.example.com/mcp",
        enabled: true,
        status: { id: "s1", name: "Task App", state: "failed", needsAuth: true, tools: [] },
      },
    ];
    render(ConnectCard, { offer: { entry: catalogEntry("task-app")!, reason: null } });
    await waitFor(() => expect(document.querySelector("img.badge")).not.toBeNull());
  });

  it("asks for the Google credentials file, links to how to make one, and keeps it as an environment value", async () => {
    const onConnected = vi.fn();
    render(ConnectCard, {
      offer: { entry: catalogEntry("google-calendar-local")!, reason: null },
      onConnected,
    });
    const connect = (await screen.findByRole("button", { name: "Connect" })) as HTMLButtonElement;
    expect(connect.disabled).toBe(true);
    await userEvent.click(
      screen.getByRole("button", { name: /How to create the credentials file/ }),
    );
    expect(calls.find((c) => c.cmd === "open_link")?.args.url).toMatch(/google-calendar-mcp/);
    await userEvent.type(
      screen.getByLabelText("Your Google credentials file"),
      "/Users/me/gcp-oauth.keys.json",
    );
    expect(connect.disabled).toBe(false);
    await userEvent.click(connect);
    await waitFor(() => expect(onConnected).toHaveBeenCalledWith("Google Calendar (local server)"));
    expect(calls.find((c) => c.cmd === "add_mcp_server")?.args.input).toEqual({
      name: "Google Calendar (local server)",
      command: "npx",
      args: ["-y", "@cocal/google-calendar-mcp"],
      env: { GOOGLE_OAUTH_CREDENTIALS: "/Users/me/gcp-oauth.keys.json" },
    });
  });

  it("signs in to Google with the client you made, kept for next time, and shows the address to register", async () => {
    const onConnected = vi.fn();
    render(ConnectCard, {
      offer: { entry: catalogEntry("google-calendar")!, reason: null },
      onConnected,
    });
    const connect = (await screen.findByRole("button", { name: "Connect" })) as HTMLButtonElement;
    // The redirect address to add in Google Cloud is on the card.
    expect(screen.getByText("http://127.0.0.1:53681/callback")).toBeTruthy();
    expect(connect.disabled).toBe(true);
    await userEvent.type(screen.getByLabelText("Client ID"), "abc.apps.googleusercontent.com");
    // Not enough with only the ID.
    expect(connect.disabled).toBe(true);
    await userEvent.type(screen.getByLabelText("Client secret"), "GOCSPX-secret");
    expect(connect.disabled).toBe(false);
    await userEvent.click(connect);
    expect(await screen.findByText(/Finish signing in to Google Calendar/)).toBeTruthy();
    // The server is Google's own, with nothing secret in its settings...
    expect(calls.find((c) => c.cmd === "add_mcp_server")?.args.input).toEqual({
      name: "Google Calendar",
      url: "https://calendarmcp.googleapis.com/mcp/v1",
    });
    // ...and the client goes to the sign-in, which keeps it.
    expect(calls.find((c) => c.cmd === "sign_in_mcp_server")?.args).toMatchObject({
      id: "s1",
      client: {
        clientId: "abc.apps.googleusercontent.com",
        clientSecret: "GOCSPX-secret",
        port: 53681,
      },
    });
    finishSignIn!();
    await waitFor(() => expect(onConnected).toHaveBeenCalledWith("Google Calendar"));
  });

  it("tells the app to stop listening for the browser when you cancel a sign-in", async () => {
    render(ConnectCard, { offer: { entry: catalogEntry("linear")!, reason: null } });
    await userEvent.click(await screen.findByRole("button", { name: "Connect" }));
    await screen.findByText(/Finish signing in to Linear/);
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(calls.some((c) => c.cmd === "cancel_mcp_sign_in")).toBe(true));
    expect(calls.find((c) => c.cmd === "cancel_mcp_sign_in")?.args).toEqual({ id: "s1" });
    finishSignIn!();
  });

  it("asks macOS for calendar access first, then connects Apple Calendar", async () => {
    const onConnected = vi.fn();
    render(ConnectCard, {
      offer: { entry: catalogEntry("apple-calendar")!, reason: null },
      onConnected,
    });
    await userEvent.click(await screen.findByRole("button", { name: "Connect" }));
    await waitFor(() => expect(onConnected).toHaveBeenCalledWith("Apple Calendar"));
    const order = calls.map((c) => c.cmd);
    expect(order.indexOf("request_calendar_access")).toBeLessThan(order.indexOf("add_mcp_server"));
  });

  it("stops at an error with a way to Privacy settings when calendar access is denied", async () => {
    calendarAnswer = "denied";
    const onConnected = vi.fn();
    render(ConnectCard, {
      offer: { entry: catalogEntry("apple-calendar")!, reason: null },
      onConnected,
    });
    await userEvent.click(await screen.findByRole("button", { name: "Connect" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(
      /Privacy & Security › Calendars/,
    );
    expect(calls.some((c) => c.cmd === "add_mcp_server")).toBe(false);
    expect(onConnected).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: /Open Privacy settings/ }));
    await waitFor(() =>
      expect(calls.some((c) => c.cmd === "open_calendar_privacy_settings")).toBe(true),
    );
    // Trying again after allowing it works, and the Privacy link is gone.
    calendarAnswer = "full-access";
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(onConnected).toHaveBeenCalledWith("Apple Calendar"));
  });

  it("doesn't ask about calendars for other services", async () => {
    render(ConnectCard, { offer: { entry: catalogEntry("linear")!, reason: null } });
    await userEvent.click(await screen.findByRole("button", { name: "Connect" }));
    await screen.findByText(/Finish signing in to Linear/);
    expect(calls.some((c) => c.cmd === "request_calendar_access")).toBe(false);
    finishSignIn!();
  });

  it("cancelling the wait goes back to Connect, and a late sign-in doesn't carry on", async () => {
    const onConnected = vi.fn();
    render(ConnectCard, { offer: { entry: catalogEntry("linear")!, reason: null }, onConnected });
    await userEvent.click(await screen.findByRole("button", { name: "Connect" }));
    await userEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(await screen.findByRole("button", { name: "Connect" })).toBeTruthy();
    finishSignIn!();
    await new Promise((r) => setTimeout(r, 20));
    expect(onConnected).not.toHaveBeenCalled();
  });

  it("asks for a folder before connecting a local program", async () => {
    const onConnected = vi.fn();
    const entry: CatalogEntry = {
      id: "local-task-app",
      name: "Task App",
      description: "A local Task app.",
      kind: "command",
      command: "pnpm",
      args: ["--silent", "--dir", "/Users/you/Task-App-1.0", "mcp"],
      needs: { type: "folder", arg: 2, label: "Your Task-App-1.0 folder" },
    };
    render(ConnectCard, { offer: { entry, reason: null }, onConnected });
    const connect = await screen.findByRole("button", { name: "Connect" });
    expect((connect as HTMLButtonElement).disabled).toBe(true);
    picked = "/Users/me/Task-App-1.0";
    await userEvent.click(screen.getByRole("button", { name: "Choose…" }));
    await waitFor(() => expect((connect as HTMLButtonElement).disabled).toBe(false));
    await userEvent.click(connect);
    await waitFor(() => expect(onConnected).toHaveBeenCalledWith("Task App"));
    expect(calls.find((c) => c.cmd === "add_mcp_server")?.args.input).toMatchObject({
      args: ["--silent", "--dir", "/Users/me/Task-App-1.0", "mcp"],
    });
  });

  it("shows a service that's already connected without carrying on", async () => {
    servers = [linear(connected)];
    const onConnected = vi.fn();
    render(ConnectCard, { offer: { entry: catalogEntry("linear")!, reason: null }, onConnected });
    expect(await screen.findByText("Linear is connected.")).toBeTruthy();
    expect(onConnected).not.toHaveBeenCalled();
  });

  it("links to GitHub's token page when pasting a token", async () => {
    render(ConnectCard, { offer: { entry: catalogEntry("github")!, reason: null } });
    await userEvent.click(await screen.findByRole("button", { name: "Use a token instead" }));
    await userEvent.click(await screen.findByRole("button", { name: /Create a token on GitHub/ }));
    expect(calls.find((c) => c.cmd === "open_link")?.args).toEqual({
      url: "https://github.com/settings/personal-access-tokens/new",
    });
    expect(screen.queryByText(/sign in to GitHub in your browser/)).toBeNull();
  });

  describe("with a registered GitHub app", () => {
    const github = (): CatalogEntry => {
      const entry = structuredClone(catalogEntry("github")!);
      if (entry.needs?.type === "token") entry.needs.device!.clientId = "Ov23liTEST";
      return entry;
    };

    it("shows a code, waits for approval, then connects without a token", async () => {
      const onConnected = vi.fn();
      render(ConnectCard, { offer: { entry: github(), reason: null }, onConnected });
      expect(await screen.findByText(/No token needed/)).toBeTruthy();
      await userEvent.click(screen.getByRole("button", { name: "Connect" }));

      expect((await screen.findByLabelText("Sign-in code")).textContent).toBe("WDJB-MJHT");
      expect(screen.getByText(/Waiting for you to approve\./)).toBeTruthy();
      expect(calls.find((c) => c.cmd === "device_sign_in_start")?.args).toEqual({ id: "github" });
      expect(calls.some((c) => c.cmd === "add_mcp_server")).toBe(false);
      expect(onConnected).not.toHaveBeenCalled();

      finishSignIn!();
      expect(await screen.findByText(/Connected · 1 tool/)).toBeTruthy();
      expect(onConnected).toHaveBeenCalledWith("GitHub");
    });

    it("cancelling stops the wait in Rust", async () => {
      render(ConnectCard, { offer: { entry: github(), reason: null } });
      await userEvent.click(await screen.findByRole("button", { name: "Connect" }));
      await userEvent.click(await screen.findByRole("button", { name: "Cancel" }));
      expect(calls.find((c) => c.cmd === "device_sign_in_cancel")?.args).toEqual({ id: "github" });
      expect(await screen.findByRole("button", { name: "Connect" })).toBeTruthy();
    });

    it("closing the card while it shows a code stops the wait in Rust", async () => {
      const { unmount } = render(ConnectCard, { offer: { entry: github(), reason: null } });
      await userEvent.click(await screen.findByRole("button", { name: "Connect" }));
      await screen.findByRole("button", { name: "Cancel" });
      unmount();
      expect(calls.find((c) => c.cmd === "device_sign_in_cancel")?.args).toEqual({ id: "github" });
    });

    it("can paste a token instead", async () => {
      render(ConnectCard, { offer: { entry: github(), reason: null } });
      await userEvent.click(await screen.findByRole("button", { name: "Use a token instead" }));
      expect(screen.getByPlaceholderText("Paste the token")).toBeTruthy();
      expect((screen.getByRole("button", { name: "Connect" }) as HTMLButtonElement).disabled).toBe(
        true,
      );
    });
  });

  it("can be told not to suggest the service again", async () => {
    render(ConnectCard, { offer: { entry: catalogEntry("notion")!, reason: null } });
    await userEvent.click(await screen.findByRole("button", { name: "Don't suggest this" }));
    expect(await screen.findByText(/won't suggest Notion again/)).toBeTruthy();
    expect(calls.find((c) => c.cmd === "stop_connection_suggestion")?.args).toEqual({
      id: "notion",
    });
  });
});
