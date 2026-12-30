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
      widget("calendar", "Calendar", { cols: 12, rows: 3 }),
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
  const cell = (e: HTMLElement, name: string) => Number(e.style.getPropertyValue(name));
  /** The widgets as they are read: by page, then row, then column. */
  const order = () =>
    Array.from(document.querySelectorAll<HTMLElement>("[data-tile]"))
      .sort(
        (x, y) =>
          Number(x.dataset.page) - Number(y.dataset.page) ||
          cell(x, "--row") - cell(y, "--row") ||
          cell(x, "--col") - cell(y, "--col"),
      )
      .map((e) => e.dataset.tile);
  /** The widgets on the page being shown. */
  const shown = () => order().filter((id) => !tile(id!).inert);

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
    await userEvent.click(screen.getByRole("button", { name: "Edit layout" }));
    expect(tile("calendar").style.getPropertyValue("--cols")).toBe("12");
    expect(tile("calendar").style.getPropertyValue("--rows")).toBe("3");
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
    await userEvent.click(screen.getByRole("button", { name: "Edit layout" }));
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
      { id: "calendar", cols: 12, rows: 3 },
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
    await waitFor(() =>
      expect(saved).toEqual([{ id: "builtin-tasks", cols: 4, rows: 6, page: 0 }]),
    );

    cleanup();
    render(Dashboard, { home: true });
    await waitFor(() => expect(order()).toEqual(["builtin-tasks"]));
  });

  describe("pages", () => {
    const start = async (tiles: DashboardTile[], first: string[]) => {
      saved = tiles;
      widgets = tiles.map((t) => widget(t.id, t.id.toUpperCase()));
      render(Dashboard);
      await waitFor(() => expect(shown()).toEqual(first));
    };
    const dot = (name: string) => screen.getByRole("button", { name });
    const half = (id: string, page?: number): DashboardTile => ({
      id,
      cols: 12,
      rows: 4,
      ...(page === undefined ? {} : { page }),
    });

    it("stretches widgets over the empty space, but not while arranging", async () => {
      await start([{ id: "a", cols: 4, rows: 3 }], ["a"]);
      expect([cell(tile("a"), "--cols"), cell(tile("a"), "--rows")]).toEqual([12, 8]);
      expect(screen.queryByRole("navigation", { name: "Pages" })).toBeNull();
      await userEvent.click(dot("Edit layout"));
      expect([cell(tile("a"), "--cols"), cell(tile("a"), "--rows")]).toEqual([4, 3]);
    });

    it("puts what doesn't fit from an older layout on more pages, and turns them", async () => {
      await start([half("a"), half("b"), half("c")], ["a", "b"]);
      await userEvent.click(dot("Page 2"));
      expect(shown()).toEqual(["c"]);
      expect(dot("Page 2").getAttribute("aria-current")).toBe("page");
      await userEvent.keyboard("{PageUp}");
      expect(shown()).toEqual(["a", "b"]);
      await userEvent.keyboard("{PageDown}{PageDown}");
      expect(shown()).toEqual(["c"]);
      expect(calls.some((c) => c.cmd === "set_dashboard_layout")).toBe(false);
    });

    it("turns one page for a sideways swipe, however far it goes", async () => {
      await start([half("a", 0), half("b", 1), half("c", 2)], ["a"]);
      const main = document.querySelector("main")!;
      await fireEvent.wheel(main, { deltaX: 5, deltaY: 200 });
      expect(shown()).toEqual(["a"]);
      for (let i = 0; i < 5; i++) await fireEvent.wheel(main, { deltaX: 50 });
      expect(shown()).toEqual(["b"]);
    });

    it("moves a widget to the next page with the arrow keys, and follows it", async () => {
      await start([half("a", 0), half("b", 0), half("c", 1)], ["a", "b"]);
      await userEvent.click(dot("Edit layout"));
      dot("Move B").focus();
      await userEvent.keyboard("{ArrowRight}");
      expect(shown()).toEqual(["b", "c"]);
      await waitFor(() => expect(saved.map((t) => t.page)).toEqual([0, 1, 1]));
    });

    it("goes to the next page, or says why not, when the rest of the page doesn't fit", async () => {
      const wide = (id: string, cols: number, page = 0) => ({ id, cols, rows: 4, page });
      const four = [wide("a", 7), wide("b", 5), wide("c", 5), wide("d", 7)];
      await start([...four, wide("e", 4, 1)], ["a", "b", "c", "d"]);
      await userEvent.click(dot("Edit layout"));
      dot("Move A").focus();
      await userEvent.keyboard("{ArrowRight}");
      expect(shown()).toEqual(["b", "a", "c", "d"]);
      await userEvent.keyboard("{ArrowRight}");
      expect(shown()).toEqual(["a", "e"]);
      cleanup();

      await start(four, ["a", "b", "c", "d"]);
      await userEvent.click(dot("Edit layout"));
      dot("Move A").focus();
      await userEvent.keyboard("{ArrowRight}");
      expect(screen.queryByText(/doesn't fit further/)).toBeNull();
      await userEvent.keyboard("{ArrowRight}");
      expect(screen.getByText(/A doesn't fit further that way/)).toBeTruthy();
    });

    it("leaves Page Up and Page Down to lists, the side panel, and a single page", async () => {
      const press = (el: Element) => fireEvent.keyDown(el, { key: "PageDown" });
      await start([half("a", 0), half("b", 1)], ["a"]);
      const main = document.querySelector("main")!;
      const list = main.appendChild(document.createElement("div"));
      list.style.overflowY = "auto";
      const row = list.appendChild(document.createElement("button"));
      const panel = document.body.appendChild(document.createElement("button"));
      Object.defineProperty(list, "scrollHeight", { value: 500, configurable: true });
      // fireEvent gives false when the key was taken.
      expect(await press(row)).toBe(true);
      expect(await press(panel)).toBe(true);
      expect(shown()).toEqual(["a"]);
      // A list that all fits has nothing to scroll.
      Object.defineProperty(list, "scrollHeight", { value: 0, configurable: true });
      expect(await press(row)).toBe(false);
      expect(shown()).toEqual(["b"]);
      panel.remove();
      cleanup();

      await start([half("a", 0)], ["a"]);
      expect(await press(document.body)).toBe(true);
    });

    it("adds a page while arranging, and drops it again if it stays empty", async () => {
      await start([half("a")], ["a"]);
      await userEvent.click(dot("Edit layout"));
      await userEvent.click(dot("New page"));
      expect(shown()).toEqual([]);
      expect(screen.getByText(/This page is empty/)).toBeTruthy();
      await userEvent.click(dot("Done"));
      expect(shown()).toEqual(["a"]);
      expect(screen.queryByRole("button", { name: "Page 2" })).toBeNull();
    });

    it("sends a widget to a page when dragged onto its dot, unless it is full", async () => {
      await start([half("a", 0), half("b", 1), half("c", 1)], ["a"]);
      await userEvent.click(dot("Edit layout"));
      const at = (el: Element, left: number) => {
        el.getBoundingClientRect = () => new DOMRect(left, 500, 20, 20);
      };
      at(dot("Page 1"), 300);
      at(dot("Page 2"), 330);
      at(dot("New page"), 360);
      const grip = dot("Move A");
      grip.setPointerCapture = () => {};
      await fireEvent.pointerDown(grip, { pointerId: 1 });
      await fireEvent.pointerMove(grip, { pointerId: 1, clientX: 340, clientY: 510 });
      expect(shown()).toEqual(["a"]);
      expect(screen.getByText(/Page 2 has no room for A/)).toBeTruthy();
      await fireEvent.pointerMove(grip, { pointerId: 1, clientX: 340, clientY: 300 });
      await fireEvent.pointerMove(grip, { pointerId: 1, clientX: 370, clientY: 510 });
      expect(shown()).toEqual(["a"]);
      expect(dot("Page 3").getAttribute("aria-current")).toBe("page");
      await fireEvent.pointerUp(grip, { pointerId: 1 });
      // Page 1 is empty now, so the others move up when you are done.
      await userEvent.click(dot("Done"));
      expect(shown()).toEqual(["a"]);
      await waitFor(() =>
        expect(saved.map((t) => [t.id, t.page])).toEqual([
          ["b", 0],
          ["c", 0],
          ["a", 1],
        ]),
      );
    });

    it("adds a widget to a new page when none has room, and shows it", async () => {
      await start([half("a", 0), half("b", 0)], ["a", "b"]);
      await userEvent.click(dot("Edit layout"));
      await userEvent.click(dot("Add widget"));
      await userEvent.click(screen.getByRole("menuitem", { name: "Needs you" }));
      await waitFor(() => expect(shown()).toEqual(["builtin-needs"]));
      expect(dot("Page 2").getAttribute("aria-current")).toBe("page");
    });
  });
});
