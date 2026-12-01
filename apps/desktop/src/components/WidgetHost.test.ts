// @vitest-environment jsdom
// One widget on the Widgets page (docs/decisions.md D18): the card before you allow its tools,
// the sandboxed frame after, and the messages it may send. Rust is faked at the IPC boundary.
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WidgetInfo } from "../lib/backend";
import WidgetHost from "./WidgetHost.svelte";

const widget = (granted: boolean): WidgetInfo => ({
  id: "active-projects",
  name: "Active projects",
  version: "0.1.0",
  entry: "index.html",
  tools: [{ connection: "task-app", tool: "list_projects", granted, available: true }],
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

  it("stops listening when removed", async () => {
    const { unmount } = render(WidgetHost, { widget: widget(true), onChange: () => {} });
    const source = document.querySelector("iframe")!.contentWindow;
    unmount();
    window.dispatchEvent(new MessageEvent("message", { data: request, source }));
    await new Promise((r) => setTimeout(r, 20));
    expect(calls.filter((c) => c.cmd === "widget_tool_call")).toEqual([]);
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
