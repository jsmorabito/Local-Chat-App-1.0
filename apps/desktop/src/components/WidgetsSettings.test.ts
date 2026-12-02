// @vitest-environment jsdom
// Settings › Connectors › Widgets: which connector tools each widget may run.
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor, within } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { WidgetInfo } from "../lib/backend";
import WidgetsSettings from "./WidgetsSettings.svelte";

describe("Widgets in Settings", () => {
  let widgets: WidgetInfo[];
  let calls: { cmd: string; args: Record<string, unknown> }[];

  const widget = (granted: boolean[]): WidgetInfo => ({
    id: "active-projects",
    name: "Active projects",
    version: "0.2.0",
    entry: "index.html",
    tools: [
      { connection: "Task App", tool: "list_projects", granted: granted[0]!, available: true },
      {
        connection: "Linear (Fielder)",
        tool: "list_projects",
        granted: granted[1]!,
        available: false,
      },
    ],
  });

  beforeEach(() => {
    widgets = [widget([true, false])];
    calls = [];
    mockIPC((cmd, args) => {
      calls.push({ cmd, args: (args ?? {}) as Record<string, unknown> });
      if (cmd === "list_widgets") return { widgets: structuredClone(widgets), problems: [] };
      if (cmd === "set_widget_prompt_hidden") return null;
      if (cmd === "set_widget_grants") {
        const a = args as { widgetId: string; tools: { connection: string }[] };
        const w = widgets.find((x) => x.id === a.widgetId)!;
        for (const t of w.tools) t.granted = a.tools.some((g) => g.connection === t.connection);
        return null;
      }
      throw new Error(`unexpected ${cmd}`);
    });
  });
  afterEach(() => {
    cleanup();
    clearMocks();
  });

  it("lists each widget with the tools it uses and what's allowed", async () => {
    render(WidgetsSettings);
    const list = await screen.findByRole("list", { name: "Widgets" });
    expect(await within(list).findByText("Active projects")).toBeTruthy();
    const task = within(list).getByLabelText("list_projects on Task App") as HTMLInputElement;
    const linear = within(list).getByLabelText(
      "list_projects on Linear (Fielder)",
    ) as HTMLInputElement;
    expect(task.checked).toBe(true);
    expect(linear.checked).toBe(false);
    // A connector that isn't there is said so.
    expect(within(list).getByText("Not connected")).toBeTruthy();
  });

  it("allows one more tool without touching the others", async () => {
    const user = userEvent.setup();
    render(WidgetsSettings);
    await user.click(await screen.findByLabelText("list_projects on Linear (Fielder)"));
    await waitFor(() => expect(calls.some((c) => c.cmd === "set_widget_grants")).toBe(true));
    expect(calls.find((c) => c.cmd === "set_widget_grants")!.args).toEqual({
      widgetId: "active-projects",
      tools: [
        { connection: "Task App", tool: "list_projects" },
        { connection: "Linear (Fielder)", tool: "list_projects" },
      ],
    });
  });

  it("takes one tool back and leaves the other allowed", async () => {
    widgets = [widget([true, true])];
    const user = userEvent.setup();
    render(WidgetsSettings);
    await user.click(await screen.findByLabelText("list_projects on Task App"));
    await waitFor(() => expect(calls.some((c) => c.cmd === "set_widget_grants")).toBe(true));
    expect(calls.find((c) => c.cmd === "set_widget_grants")!.args).toEqual({
      widgetId: "active-projects",
      tools: [{ connection: "Linear (Fielder)", tool: "list_projects" }],
    });
  });

  it("removes all access at once, and the button is off when there is none", async () => {
    const user = userEvent.setup();
    render(WidgetsSettings);
    const remove = (await screen.findByRole("button", {
      name: "Remove all access",
    })) as HTMLButtonElement;
    expect(remove.disabled).toBe(false);
    await user.click(remove);
    await waitFor(() =>
      expect(calls.find((c) => c.cmd === "set_widget_grants")?.args).toEqual({
        widgetId: "active-projects",
        tools: [],
      }),
    );
    await waitFor(() =>
      expect(
        (screen.getByRole("button", { name: "Remove all access" }) as HTMLButtonElement).disabled,
      ).toBe(true),
    );
  });

  it("shows what is really saved when a change fails to save", async () => {
    let fail = true;
    mockIPC((cmd, args) => {
      calls.push({ cmd, args: (args ?? {}) as Record<string, unknown> });
      if (cmd === "list_widgets") return { widgets: structuredClone(widgets), problems: [] };
      if (cmd === "set_widget_grants" && fail) throw "The widget's folder is gone";
      return null;
    });
    const user = userEvent.setup();
    render(WidgetsSettings);
    const box = (await screen.findByLabelText(
      "list_projects on Linear (Fielder)",
    )) as HTMLInputElement;
    await user.click(box);
    expect((await screen.findByRole("alert")).textContent).toMatch(/folder is gone/);
    // Not left ticked: nothing was saved.
    await waitFor(() =>
      expect(
        (screen.getByLabelText("list_projects on Linear (Fielder)") as HTMLInputElement).checked,
      ).toBe(false),
    );
    fail = false;
  });

  it("offers Connect for a connector that isn't there, which goes to finding it", async () => {
    const asked: string[] = [];
    const user = userEvent.setup();
    render(WidgetsSettings, { onConnect: (c: string) => asked.push(c) });
    const list = await screen.findByRole("list", { name: "Widgets" });
    // Only the connector that isn't connected (Linear) has it.
    await user.click(await within(list).findByRole("button", { name: "Connect…" }));
    expect(asked).toEqual(["Linear (Fielder)"]);
    expect(within(list).getAllByRole("button", { name: "Connect…" })).toHaveLength(1);
  });

  it("hides and shows a widget's Connect prompt for a connector", async () => {
    const user = userEvent.setup();
    render(WidgetsSettings);
    await user.click(await screen.findByRole("button", { name: "Hide the Connect prompt" }));
    await waitFor(() =>
      expect(calls.find((c) => c.cmd === "set_widget_prompt_hidden")?.args).toEqual({
        widgetId: "active-projects",
        connection: "Linear (Fielder)",
        hidden: true,
      }),
    );
    // Back on the list, it now offers to show it again.
    widgets = [
      {
        ...widgets[0]!,
        tools: widgets[0]!.tools.map((t) => (t.available ? t : { ...t, promptHidden: true })),
      },
    ];
    cleanup();
    render(WidgetsSettings);
    await user.click(await screen.findByRole("button", { name: "Show the Connect prompt" }));
    await waitFor(() =>
      expect(calls.filter((c) => c.cmd === "set_widget_prompt_hidden").at(-1)?.args).toEqual({
        widgetId: "active-projects",
        connection: "Linear (Fielder)",
        hidden: false,
      }),
    );
  });

  it("says what to do when no widgets are installed", async () => {
    widgets = [];
    render(WidgetsSettings);
    expect(await screen.findByText(/No widgets installed/)).toBeTruthy();
  });
});
