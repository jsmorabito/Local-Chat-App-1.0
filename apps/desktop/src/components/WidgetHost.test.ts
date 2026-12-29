// @vitest-environment jsdom
// One widget on the Widgets page (docs/decisions.md D18): the card before you allow its tools,
// the sandboxed frame after, and the messages it may send. Rust is faked at the IPC boundary.
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WidgetInfo } from "../lib/backend";
import WidgetHost from "./WidgetHost.svelte";

const widget = (granted: boolean, connection = "task-app", available = true): WidgetInfo => ({
  id: "active-projects",
  name: "Active projects",
  version: "0.1.0",
  entry: "index.html",
  tools: [{ connection, tool: "list_projects", granted, available }],
});

const request = {
  source: "local-chat-widget",
  type: "call",
  id: "c1",
  connection: "task-app",
  tool: "list_projects",
  args: {},
};

describe("a widget on the Widgets page", () => {
  let calls: { cmd: string; args: Record<string, unknown> }[];

  beforeEach(() => {
    calls = [];
    mockIPC((cmd, args) => {
      calls.push({ cmd, args: (args ?? {}) as Record<string, unknown> });
      if (cmd === "widget_tool_call") return { status: "ok", result: '["Website"]' };
      return null;
    });
    // jsdom has no layout engine, and an iframe with no `src` it can load stays blank.
    window.HTMLIFrameElement.prototype.focus = () => {};
  });
  afterEach(() => {
    cleanup();
    clearMocks();
  });

  it("shows the tools it wants, not the page, until you allow them", async () => {
    const onChange = vi.fn();
    render(WidgetHost, { widget: widget(false), onChange });
    expect(screen.getByText("list_projects")).toBeTruthy();
    expect(document.querySelector("iframe")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Allow these tools" }));
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    expect(calls).toContainEqual({
      cmd: "set_widget_grants",
      args: {
        widgetId: "active-projects",
        tools: [{ connection: "task-app", tool: "list_projects" }],
      },
    });
  });

  it("runs the page in a frame with no access to the app", () => {
    render(WidgetHost, { widget: widget(true), onChange: () => {} });
    const frame = document.querySelector("iframe")!;
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
    expect(frame.getAttribute("src")).toBe("widget://localhost/active-projects/index.html");
  });

  it("answers a call from its own frame, as this widget", async () => {
    render(WidgetHost, { widget: widget(true), onChange: () => {} });
    const frame = document.querySelector("iframe")!;
    const post = vi.spyOn(frame.contentWindow!, "postMessage");
    window.dispatchEvent(
      new MessageEvent("message", { data: request, source: frame.contentWindow }),
    );
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(
        { source: "local-chat-host", type: "result", id: "c1", ok: true, result: '["Website"]' },
        "*",
      ),
    );
    expect(calls).toContainEqual({
      cmd: "widget_tool_call",
      args: {
        widgetId: "active-projects",
        connection: "task-app",
        tool: "list_projects",
        input: {},
      },
    });
  });

  it("tells the widget which tools it declared, from the manifest and no more", async () => {
    render(WidgetHost, {
      widget: {
        ...widget(true),
        tools: [
          { connection: "Task App", tool: "list_projects", granted: true, available: true },
          {
            connection: "Linear (Fielder)",
            tool: "list_projects",
            granted: true,
            available: false,
          },
        ],
      },
      onChange: () => {},
    });
    const frame = document.querySelector("iframe")!;
    const post = vi.spyOn(frame.contentWindow!, "postMessage");
    window.dispatchEvent(
      new MessageEvent("message", {
        data: { source: "local-chat-widget", type: "tools", id: "c2" },
        source: frame.contentWindow,
      }),
    );
    await waitFor(() => expect(post).toHaveBeenCalled());
    const reply = post.mock.calls[0]![0] as { id: string; ok: boolean; result: string };
    expect(reply).toMatchObject({ id: "c2", ok: true });
    expect(JSON.parse(reply.result)).toEqual([
      { connection: "Task App", tool: "list_projects", available: true },
      { connection: "Linear (Fielder)", tool: "list_projects", available: false },
    ]);
    // Nothing was sent to the backend for it.
    expect(calls.some((c) => c.cmd === "widget_tool_call")).toBe(false);
  });

  it("tells the widget the app's colour scheme with its colours, and again when the theme changes", async () => {
    document.documentElement.dataset.theme = "dark";
    try {
      render(WidgetHost, { widget: widget(true), onChange: () => {} });
      const frame = document.querySelector("iframe")!;
      const post = vi.spyOn(frame.contentWindow!, "postMessage");
      frame.dispatchEvent(new Event("load"));
      await waitFor(() => expect(post).toHaveBeenCalled());
      expect(post.mock.calls[0]![0]).toMatchObject({
        source: "local-chat-host",
        type: "theme",
        scheme: "dark",
      });
      // Switching to light sends the new scheme.
      post.mockClear();
      document.documentElement.dataset.theme = "light";
      await waitFor(() => expect(post).toHaveBeenCalled());
      expect(post.mock.calls.at(-1)![0]).toMatchObject({ scheme: "light" });
    } finally {
      delete document.documentElement.dataset.theme;
    }
  });

  it("ignores messages from anywhere else, and malformed ones", async () => {
    render(WidgetHost, { widget: widget(true), onChange: () => {} });
    const frame = document.querySelector("iframe")!;
    window.dispatchEvent(new MessageEvent("message", { data: request, source: window }));
    window.dispatchEvent(new MessageEvent("message", { data: request })); // no source at all
    window.dispatchEvent(
      new MessageEvent("message", { data: { ...request, id: "" }, source: frame.contentWindow }),
    );
    await new Promise((r) => setTimeout(r, 20));
    expect(calls.filter((c) => c.cmd === "widget_tool_call")).toEqual([]);
  });

  it("gives Home back what a call answered last time", async () => {
    localStorage.clear();
    location.hash = "#/home";
    try {
      const answers: unknown[] = [];
      const open = () => {
        const view = render(WidgetHost, { widget: widget(true), onChange: () => {} });
        const source = document.querySelector("iframe")!.contentWindow!;
        vi.spyOn(source, "postMessage").mockImplementation((m: unknown) => void answers.push(m));
        const send = (data: object) =>
          window.dispatchEvent(new MessageEvent("message", { data, source }));
        return { view, send };
      };
      const first = open();
      first.send({ ...request, type: "cached", id: "k1" });
      first.send(request);
      await waitFor(() => expect(answers).toHaveLength(2));
      expect(answers[0]).toMatchObject({ id: "k1", result: "" });
      first.view.unmount();

      open().send({ ...request, type: "cached", id: "k2" });
      expect(answers[2]).toMatchObject({ id: "k2", result: '["Website"]' });
      // Asking for what was kept makes no call of its own.
      expect(calls.filter((c) => c.cmd === "widget_tool_call")).toHaveLength(1);
    } finally {
      location.hash = "";
      localStorage.clear();
    }
  });

  it("stops listening when removed", async () => {
    const { unmount } = render(WidgetHost, { widget: widget(true), onChange: () => {} });
    const source = document.querySelector("iframe")!.contentWindow;
    unmount();
    window.dispatchEvent(new MessageEvent("message", { data: request, source }));
    await new Promise((r) => setTimeout(r, 20));
    expect(calls.filter((c) => c.cmd === "widget_tool_call")).toEqual([]);
  });

  describe("when a connector it needs isn't connected", () => {
    it("offers Connect for a service the app knows, without 'Don't suggest this'", async () => {
      render(WidgetHost, { widget: widget(true, "Linear", false), onChange: () => {} });
      expect(await screen.findByRole("button", { name: "Connect" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Don't suggest this" })).toBeNull();
    });

    it("links to Settings for a connector it has no shortcut for", () => {
      render(WidgetHost, { widget: widget(true, "My CRM", false), onChange: () => {} });
      const connect = screen.getByRole("link", { name: "Connect" });
      // Not saved anywhere yet, so the page that adds your own connector.
      expect(connect.getAttribute("href")).toBe("#/settings/integrations/custom-new");
      expect(screen.getByText(/My CRM isn't connected/)).toBeTruthy();
    });

    it("links to the page of a saved connector of your own that it needs", async () => {
      mockIPC((cmd) =>
        cmd === "list_mcp_servers"
          ? [
              {
                id: "c1",
                name: "My CRM",
                command: "",
                args: [],
                envNames: [],
                url: "https://crm.example.com/mcp",
                enabled: true,
                status: null,
              },
            ]
          : null,
      );
      render(WidgetHost, { widget: widget(true, "My CRM", false), onChange: () => {} });
      await waitFor(() =>
        expect(screen.getByRole("link", { name: "Connect" }).getAttribute("href")).toBe(
          "#/settings/integrations/custom-c1",
        ),
      );
    });

    it("says nothing extra when everything it needs is connected", () => {
      render(WidgetHost, { widget: widget(true), onChange: () => {} });
      expect(screen.queryByRole("button", { name: "Connect" })).toBeNull();
      expect(screen.queryByRole("link", { name: "Connect" })).toBeNull();
    });

    it("shows the page when at least one connector is connected, with a card for the rest", async () => {
      render(WidgetHost, {
        widget: {
          ...widget(true),
          tools: [
            { connection: "Task App", tool: "list_projects", granted: true, available: true },
            {
              connection: "Linear (Fielder)",
              tool: "list_projects",
              granted: true,
              available: false,
            },
          ],
        },
        onChange: () => {},
      });
      expect(document.querySelector("iframe")).not.toBeNull();
      expect(await screen.findByText("Connect Linear (Fielder)")).toBeTruthy();
    });

    it("reloads the page only once the connector shows as available, not when you ask", async () => {
      mockIPC((cmd, args) => {
        calls.push({ cmd, args: (args ?? {}) as Record<string, unknown> });
        if (cmd === "list_mcp_servers") return [];
        if (cmd === "add_mcp_server")
          return [
            {
              id: "s1",
              name: "Linear (Fielder)",
              command: "",
              args: [],
              envNames: [],
              url: "https://mcp.linear.app/mcp",
              enabled: true,
              status: { id: "s1", name: "Linear (Fielder)", state: "connected", tools: [] },
            },
          ];
        return null;
      });
      const two = (fielder: boolean): WidgetInfo => ({
        ...widget(true),
        tools: [
          { connection: "Task App", tool: "list_projects", granted: true, available: true },
          {
            connection: "Linear (Fielder)",
            tool: "list_projects",
            granted: true,
            available: fielder,
          },
        ],
      });
      // The list is refreshed a moment after you connect, as it is in the app.
      const onChange = vi.fn(() =>
        setTimeout(() => void view.rerender({ widget: two(true), onChange }), 60),
      );
      const view = render(WidgetHost, { widget: two(false), onChange });
      const before = document.querySelector("iframe")!;
      await userEvent.click(await screen.findByRole("button", { name: "Connect" }));
      await waitFor(() => expect(onChange).toHaveBeenCalled());
      // Connected, but the widget doesn't yet know: a page loaded now would be told "not there".
      expect(document.querySelector("iframe")).toBe(before);
      await waitFor(() => expect(document.querySelector("iframe")).not.toBe(before));
      expect(screen.queryByRole("button", { name: "Connect" })).toBeNull();
    });

    it("connects a second Linear under the name the widget uses", async () => {
      mockIPC((cmd, args) => {
        calls.push({ cmd, args: (args ?? {}) as Record<string, unknown> });
        if (cmd === "list_mcp_servers") {
          // Another Linear (a different workspace) is already connected.
          return [
            {
              id: "s0",
              name: "Linear (Discourse Graphs)",
              command: "",
              args: [],
              envNames: [],
              url: "https://mcp.linear.app/mcp",
              enabled: true,
              status: {
                id: "s0",
                name: "Linear (Discourse Graphs)",
                state: "connected",
                tools: [],
              },
            },
          ];
        }
        if (cmd === "add_mcp_server")
          return [
            {
              id: "s1",
              name: "Linear (Fielder)",
              command: "",
              args: [],
              envNames: [],
              url: "https://mcp.linear.app/mcp",
              enabled: true,
              status: { id: "s1", name: "Linear (Fielder)", state: "connected", tools: [] },
            },
          ];
        return null;
      });
      const onChange = vi.fn();
      render(WidgetHost, { widget: widget(true, "Linear (Fielder)", false), onChange });
      // Not "Linear is connected": that is the other workspace.
      await userEvent.click(await screen.findByRole("button", { name: "Connect" }));
      await waitFor(() => expect(onChange).toHaveBeenCalled());
      expect(calls.find((c) => c.cmd === "add_mcp_server")?.args.input).toEqual({
        name: "Linear (Fielder)",
        url: "https://mcp.linear.app/mcp",
      });
    });

    it("doesn't take a different word for a known service", () => {
      render(WidgetHost, { widget: widget(true, "Linearity", false), onChange: () => {} });
      expect(screen.getByRole("link", { name: "Connect" })).toBeTruthy();
    });

    it("shows no page until the connector is there, then loads it", async () => {
      mockIPC((cmd, args) => {
        calls.push({ cmd, args: (args ?? {}) as Record<string, unknown> });
        if (cmd === "list_mcp_servers") return [];
        if (cmd === "add_mcp_server")
          return [
            {
              id: "s1",
              name: "Linear",
              command: "",
              args: [],
              envNames: [],
              url: "https://mcp.linear.app/mcp",
              enabled: true,
              status: { id: "s1", name: "Linear", state: "connected", tools: [] },
            },
          ];
        return null;
      });
      // Once connected, the page lists the widget again with its tool available.
      const onChange = vi.fn(
        () => void view.rerender({ widget: widget(true, "Linear", true), onChange }),
      );
      const view = render(WidgetHost, { widget: widget(true, "Linear", false), onChange });
      // Nothing to show without its data.
      expect(document.querySelector("iframe")).toBeNull();
      await userEvent.click(await screen.findByRole("button", { name: "Connect" }));
      await waitFor(() => expect(onChange).toHaveBeenCalled());
      await waitFor(() => expect(document.querySelector("iframe")).not.toBeNull());
      expect(screen.queryByRole("button", { name: "Connect" })).toBeNull();
    });
  });

  describe("hiding a connect prompt", () => {
    const withHidden = (hidden: boolean[], available = [false, true]): WidgetInfo => ({
      ...widget(true),
      tools: [
        {
          connection: "Google Calendar",
          tool: "list_events",
          granted: true,
          available: available[0]!,
          promptHidden: hidden[0]!,
        },
        {
          connection: "Task App",
          tool: "list_issues",
          granted: true,
          available: available[1]!,
          promptHidden: hidden[1]!,
        },
      ],
    });

    it("lets you hide a Connect card, and says it's kept in Settings", async () => {
      const onChange = vi.fn();
      render(WidgetHost, { widget: withHidden([false, false]), onChange });
      await userEvent.click(await screen.findByRole("button", { name: "Hide this prompt" }));
      await waitFor(() => expect(onChange).toHaveBeenCalled());
      expect(calls.find((c) => c.cmd === "set_widget_prompt_hidden")?.args).toEqual({
        widgetId: "active-projects",
        connection: "Google Calendar",
        hidden: true,
      });
      expect(
        screen.getByRole("button", { name: "Hide this prompt" }).getAttribute("title"),
      ).toMatch(/Settings/);
    });

    it("shows no card for a hidden prompt, but the widget still shows", () => {
      render(WidgetHost, { widget: withHidden([true, false]), onChange: () => {} });
      expect(screen.queryByText("Connect Google Calendar")).toBeNull();
      expect(screen.queryByRole("button", { name: "Hide this prompt" })).toBeNull();
      expect(document.querySelector("iframe")).not.toBeNull();
    });

    it("brings the hidden prompts back from the tile", async () => {
      const onChange = vi.fn();
      render(WidgetHost, { widget: withHidden([true, false]), onChange });
      await userEvent.click(screen.getByRole("button", { name: "Show hidden prompts (1)" }));
      await waitFor(() => expect(onChange).toHaveBeenCalled());
      expect(calls.find((c) => c.cmd === "set_widget_prompt_hidden")?.args).toEqual({
        widgetId: "active-projects",
        connection: "Google Calendar",
        hidden: false,
      });
    });

    it("says what it is waiting for when everything it needs is hidden and not connected", async () => {
      const onChange = vi.fn();
      render(WidgetHost, {
        widget: withHidden([true, true], [false, false]),
        onChange,
      });
      expect(document.querySelector("iframe")).toBeNull();
      expect(screen.getByText(/nothing to show until Google Calendar or Task App/)).toBeTruthy();
      await userEvent.click(screen.getByRole("button", { name: "Show the prompts" }));
      await waitFor(() =>
        expect(calls.filter((c) => c.cmd === "set_widget_prompt_hidden")).toHaveLength(2),
      );
    });

    it("says so when it can't hide the prompt", async () => {
      mockIPC((cmd, args) => {
        calls.push({ cmd, args: (args ?? {}) as Record<string, unknown> });
        if (cmd === "set_widget_prompt_hidden") throw "disk full";
        if (cmd === "list_mcp_servers") return [];
        return null;
      });
      render(WidgetHost, { widget: withHidden([false, false]), onChange: () => {} });
      await userEvent.click(await screen.findByRole("button", { name: "Hide this prompt" }));
      expect((await screen.findByRole("alert")).textContent).toMatch(/disk full/);
    });
  });

  it("takes access back", async () => {
    const onChange = vi.fn();
    render(WidgetHost, { widget: widget(true), onChange });
    await userEvent.click(screen.getByRole("button", { name: "Remove access" }));
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    expect(calls).toContainEqual({
      cmd: "set_widget_grants",
      args: { widgetId: "active-projects", tools: [] },
    });
  });
});
