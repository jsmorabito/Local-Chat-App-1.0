// @vitest-environment jsdom
// The Dashboard: widgets on a grid, in a layout you can change and that is kept. Pointer dragging
// needs real layout, which jsdom doesn't have; the arithmetic is in lib/dashboardLayout.test.ts and
// the keyboard path through the same functions is tested here.
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor, within, fireEvent } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_SETTINGS,
  NO_EXPERIMENTS,
  type DashboardTile,
  type WidgetInfo,
} from "../lib/backend";
import Dashboard from "./Dashboard.svelte";

const widget = (id: string, name: string, size?: { cols: number; rows: number }): WidgetInfo => ({
  id,
  name,
  version: "1.0.0",
  entry: "index.html",
  tools: [],
  ...(size ? { size } : {}),
});

describe("the Dashboard", () => {
  let widgets: WidgetInfo[];
  let saved: DashboardTile[];
  let calls: { cmd: string; args: Record<string, unknown> }[];
  let failSave: boolean;
  let failLoad: boolean;

  beforeEach(() => {
    widgets = [
      widget("calendar", "Calendar", { cols: 12, rows: 8 }),
      widget("projects", "Projects"),
    ];
    saved = [];
    calls = [];
    failSave = false;
    failLoad = false;
    mockIPC((cmd, args) => {
      calls.push({ cmd, args: (args ?? {}) as Record<string, unknown> });
      // The Dashboard is an experimental switch, off until turned on.
      if (cmd === "get_settings")
        return {
          settings: { ...DEFAULT_SETTINGS, experimental: { ...NO_EXPERIMENTS, dashboard: true } },
          warnings: [],
        };
      if (cmd === "list_widgets") return { widgets: structuredClone(widgets), problems: [] };
      if (cmd === "get_dashboard_layout") {
        if (failLoad) throw "no layout";
        return structuredClone(saved);
      }
      if (cmd === "set_dashboard_layout") {
        if (failSave) throw "disk full";
        saved = (args as { tiles: DashboardTile[] }).tiles;
        return structuredClone(saved);
      }
      throw new Error(`unexpected ${cmd}`);
    });
  });
  afterEach(() => {
    cleanup();
    clearMocks();
  });

  const tile = (id: string) => document.querySelector<HTMLElement>(`[data-tile="${id}"]`)!;
  /** The widgets as they sit on the grid: by CSS order, since the elements keep their place. */
  const order = () =>
    Array.from(document.querySelectorAll<HTMLElement>("[data-tile]"))
      .sort((x, y) => Number(x.style.order) - Number(y.style.order))
      .map((e) => e.dataset.tile);

  it("shows your widgets as Home without the Dashboard switch, and closes on Escape", async () => {
    mockIPC((cmd) => {
      calls.push({ cmd, args: {} });
      if (cmd === "list_widgets") return { widgets: structuredClone(widgets), problems: [] };
      if (cmd === "get_dashboard_layout") return [];
      if (cmd === "home_close") return;
      if (cmd === "list_mcp_servers") return [];
      throw new Error(`unexpected ${cmd}`);
    });
    render(Dashboard, { home: true });
    await waitFor(() => expect(order()).toEqual(["calendar", "projects"]));
    expect(screen.queryByRole("heading", { name: "Dashboard" })).toBeNull();

    // With a dialog open, Escape is the dialog's.
    const dialog = document.body.appendChild(document.createElement("div"));
    dialog.setAttribute("role", "dialog");
    await userEvent.keyboard("{Escape}");
    expect(calls.map((c) => c.cmd)).not.toContain("home_close");
    dialog.remove();

    await userEvent.keyboard("{Escape}");
    await userEvent.click(screen.getByRole("button", { name: "Close Home" }));

    await waitFor(() => expect(calls.filter((c) => c.cmd === "home_close")).toHaveLength(2));
  });

  it("offers to add the starter widgets when there are none", async () => {
    let installed: WidgetInfo[] = [];
    mockIPC((cmd) => {
      if (cmd === "list_widgets") return { widgets: structuredClone(installed), problems: [] };
      if (cmd === "get_dashboard_layout") return [];
      if (cmd === "add_starter_widgets") {
        installed = widgets;
        return;
      }
      if (cmd === "list_mcp_servers") return [];
      throw new Error(`unexpected ${cmd}`);
    });
    render(Dashboard, { home: true });

    await userEvent.click(await screen.findByRole("button", { name: "Add starter widgets" }));

    await waitFor(() => expect(order()).toEqual(["calendar", "projects"]));
    expect(screen.queryByText("Add your first widgets")).toBeNull();
  });

  it("fills the left half while dragged to the left edge, and goes back if dragged away", async () => {
    render(Dashboard);
    await waitFor(() => expect(order()).toEqual(["calendar", "projects"]));
    await userEvent.click(screen.getByRole("button", { name: "Edit layout" }));
    const grip = screen.getByRole("button", { name: "Move Projects" });
    grip.setPointerCapture = () => {};
    const before = tile("projects").style.getPropertyValue("--cols");

    await fireEvent.pointerDown(grip, { pointerId: 1 });
    await fireEvent.pointerMove(grip, { pointerId: 1, clientX: 10 });
    expect(tile("projects").style.getPropertyValue("--cols")).toBe("6");
    await fireEvent.pointerMove(grip, { pointerId: 1, clientX: 600 });
    expect(tile("projects").style.getPropertyValue("--cols")).toBe(before);
    await fireEvent.pointerMove(grip, { pointerId: 1, clientX: 10 });
    await fireEvent.pointerUp(grip, { pointerId: 1 });

    await waitFor(() => expect(saved[0]).toMatchObject({ id: "projects", cols: 6 }));
  });

  it("fills the left half with Shift and the left arrow", async () => {
    render(Dashboard);
    await waitFor(() => expect(order()).toEqual(["calendar", "projects"]));
    await userEvent.click(screen.getByRole("button", { name: "Edit layout" }));

    screen.getByRole("button", { name: "Move Projects" }).focus();
    await userEvent.keyboard("{Shift>}{ArrowLeft}{/Shift}");

    await waitFor(() => expect(order()).toEqual(["projects", "calendar"]));
    expect(tile("projects").style.getPropertyValue("--cols")).toBe("6");
    await waitFor(() => expect(saved[0]).toMatchObject({ id: "projects", cols: 6 }));
  });

  it("lays widgets out at the size they ask for, or a default", async () => {
    render(Dashboard);
    await waitFor(() => expect(order()).toEqual(["calendar", "projects"]));
    expect(tile("calendar").style.getPropertyValue("--cols")).toBe("12");
    expect(tile("calendar").style.getPropertyValue("--rows")).toBe("8");
    expect(tile("projects").style.getPropertyValue("--cols")).toBe("6");
    expect(tile("projects").style.getPropertyValue("--rows")).toBe("4");
  });

  it("uses the saved layout: its order and sizes, with new widgets added at the end", async () => {
    saved = [
      { id: "projects", cols: 4, rows: 3 },
      { id: "gone", cols: 6, rows: 4 },
    ];
    render(Dashboard);
    await waitFor(() => expect(order()).toEqual(["projects", "calendar"]));
    expect(tile("projects").style.getPropertyValue("--cols")).toBe("4");
    // A widget that isn't there any more takes no place.
    expect(tile("gone")).toBeNull();
  });

  it("falls back to the default layout if the saved one can't be read", async () => {
    failLoad = true;
    render(Dashboard);
    await waitFor(() => expect(order()).toEqual(["calendar", "projects"]));
  });

  it("says how to get a widget when there are none", async () => {
    widgets = [];
    render(Dashboard);
    expect(await screen.findByText("Add your first widgets")).toBeTruthy();
    // Editing is still there, to add the Tasks widget.
    expect(screen.getByRole("button", { name: "Edit layout" })).toBeTruthy();
  });

  it("shows the grips and corners only while editing the layout", async () => {
    const user = userEvent.setup();
    render(Dashboard);
    await waitFor(() => expect(order().length).toBe(2));
    expect(screen.queryByRole("button", { name: "Move Calendar" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Edit layout" }));
    expect(screen.getByRole("button", { name: "Move Calendar" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Resize Projects" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("button", { name: "Move Calendar" })).toBeNull();
  });

  it("moves a widget with the arrow keys and keeps the new order", async () => {
    const user = userEvent.setup();
    render(Dashboard);
    await waitFor(() => expect(order().length).toBe(2));
    await user.click(screen.getByRole("button", { name: "Edit layout" }));
    screen.getByRole("button", { name: "Move Calendar" }).focus();
    await user.keyboard("{ArrowRight}");
    await waitFor(() => expect(order()).toEqual(["projects", "calendar"]));
    await waitFor(() => expect(saved.map((t) => t.id)).toEqual(["projects", "calendar"]));
    // Past the end stays put.
    await user.keyboard("{ArrowRight}");
    expect(order()).toEqual(["projects", "calendar"]);
    await user.keyboard("{ArrowLeft}");
    await waitFor(() => expect(order()).toEqual(["calendar", "projects"]));
  });

  it("resizes a widget with the arrow keys, within the grid", async () => {
    const user = userEvent.setup();
    render(Dashboard);
    await waitFor(() => expect(order().length).toBe(2));
    await user.click(screen.getByRole("button", { name: "Edit layout" }));
    screen.getByRole("button", { name: "Resize Projects" }).focus();
    await user.keyboard("{ArrowRight}{ArrowDown}");
    await waitFor(() =>
      expect(saved.find((t) => t.id === "projects")).toMatchObject({ cols: 7, rows: 5 }),
    );
    expect(tile("projects").style.getPropertyValue("--cols")).toBe("7");
    // The calendar is already the full width, so wider does nothing.
    screen.getByRole("button", { name: "Resize Calendar" }).focus();
    await user.keyboard("{ArrowRight}");
    expect(tile("calendar").style.getPropertyValue("--cols")).toBe("12");
  });

  it("says so when the layout can't be saved", async () => {
    failSave = true;
    const user = userEvent.setup();
    render(Dashboard);
    await waitFor(() => expect(order().length).toBe(2));
    await user.click(screen.getByRole("button", { name: "Edit layout" }));
    screen.getByRole("button", { name: "Move Calendar" }).focus();
    await user.keyboard("{ArrowRight}");
    const alert = await screen.findByRole("alert");
    expect(within(alert).getByText(/Couldn't save the layout/)).toBeTruthy();
  });

  it("keeps the saved place of a widget that isn't loading, so fixing it finds its tile", async () => {
    saved = [
      { id: "broken", cols: 8, rows: 6 },
      { id: "projects", cols: 4, rows: 3 },
      { id: "calendar", cols: 12, rows: 8 },
    ];
    const user = userEvent.setup();
    render(Dashboard);
    await waitFor(() => expect(order()).toEqual(["projects", "calendar"]));
    await user.click(screen.getByRole("button", { name: "Edit layout" }));
    screen.getByRole("button", { name: "Move Projects" }).focus();
    await user.keyboard("{ArrowRight}");
    await waitFor(() => expect(calls.some((c) => c.cmd === "set_dashboard_layout")).toBe(true));
    // What was saved still has the widget that wasn't there, at its size.
    expect(saved.find((t) => t.id === "broken")).toEqual({ id: "broken", cols: 8, rows: 6 });
    expect(saved.filter((t) => t.id !== "broken").map((t) => t.id)).toEqual([
      "calendar",
      "projects",
    ]);
    // And it doesn't take a place on the grid.
    expect(order()).toEqual(["calendar", "projects"]);
  });

  it("doesn't write anything just by opening it", async () => {
    render(Dashboard);
    await waitFor(() => expect(order().length).toBe(2));
    expect(calls.some((c) => c.cmd === "set_dashboard_layout")).toBe(false);
  });

  it("removes a widget while editing, and adds it back at the size it had", async () => {
    saved = [{ id: "projects", cols: 4, rows: 3 }];
    const user = userEvent.setup();
    render(Dashboard);
    await waitFor(() => expect(order()).toEqual(["projects", "calendar"]));
    expect(screen.queryByRole("button", { name: "Add widget" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Edit layout" }));

    await user.click(screen.getByRole("button", { name: "Remove Projects" }));

    expect(order()).toEqual(["calendar"]);
    await waitFor(() =>
      expect(saved.find((t) => t.id === "projects")).toEqual({
        id: "projects",
        cols: 4,
        rows: 3,
        hidden: true,
      }),
    );

    await user.click(screen.getByRole("button", { name: "Add widget" }));
    await user.click(screen.getByRole("menuitem", { name: "Projects" }));

    await waitFor(() => expect(order()).toEqual(["calendar", "projects"]));
    expect(tile("projects").style.getPropertyValue("--cols")).toBe("4");
    await waitFor(() => expect(saved.some((t) => t.hidden)).toBe(false));
  });

  it("keeps a removed widget off the grid the next time", async () => {
    saved = [{ id: "projects", cols: 4, rows: 3, hidden: true }];
    render(Dashboard);
    await waitFor(() => expect(order()).toEqual(["calendar"]));
  });

  it("adds a built-in widget you don't have yet, and only that one", async () => {
    widgets = [widget("calendar", "Calendar")];
    let asked: unknown;
    mockIPC((cmd, args) => {
      if (cmd === "list_widgets") return { widgets: structuredClone(widgets), problems: [] };
      if (cmd === "get_dashboard_layout") return [];
      if (cmd === "set_dashboard_layout") return (args as { tiles: DashboardTile[] }).tiles;
      if (cmd === "add_starter_widgets") {
        asked = args;
        widgets = [...widgets, widget("active-projects", "Active projects")];
        return;
      }
      if (cmd === "list_mcp_servers") return [];
      throw new Error(`unexpected ${cmd}`);
    });
    const user = userEvent.setup();
    render(Dashboard, { home: true });
    await waitFor(() => expect(order()).toEqual(["calendar"]));
    await user.click(screen.getByRole("button", { name: "Edit layout" }));

    await user.click(screen.getByRole("button", { name: "Add widget" }));
    await user.click(screen.getByRole("menuitem", { name: "Active projects" }));

    await waitFor(() => expect(order()).toEqual(["calendar", "active-projects"]));
    expect(asked).toEqual({ only: "active-projects" });
  });

  it("adds the Tasks widget with your checklist, and keeps it there", async () => {
    mockIPC((cmd, args) => {
      if (cmd === "list_widgets") return { widgets: [], problems: [] };
      if (cmd === "get_dashboard_layout") return structuredClone(saved);
      if (cmd === "set_dashboard_layout") {
        saved = (args as { tiles: DashboardTile[] }).tiles;
        return structuredClone(saved);
      }
      if (cmd === "get_settings") return { settings: DEFAULT_SETTINGS, warnings: [] };
      if (cmd === "list_mcp_servers") return [];
      return null;
    });
    const user = userEvent.setup();
    render(Dashboard, { home: true });
    await user.click(await screen.findByRole("button", { name: "Edit layout" }));

    await user.click(screen.getByRole("button", { name: "Add widget" }));
    await user.click(screen.getByRole("menuitem", { name: "Tasks" }));

    await waitFor(() => expect(order()).toEqual(["builtin-tasks"]));
    expect(screen.getByRole("button", { name: "New task" })).toBeTruthy();
    await waitFor(() => expect(saved).toEqual([{ id: "builtin-tasks", cols: 4, rows: 6 }]));

    cleanup();
    render(Dashboard, { home: true });
    await waitFor(() => expect(order()).toEqual(["builtin-tasks"]));
  });
});
