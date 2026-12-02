// @vitest-environment jsdom
// The floating window's Tasks and Calendar views, with the connectors answered by a stand-in.
import { clearMocks } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fakeFs } from "../test-support/fake-fs";
import CalendarPad from "./CalendarPad.svelte";
import TasksPad from "./TasksPad.svelte";

type Tool = { connection: string; tool: string; granted: boolean; available: boolean };
let widgets: { id: string; name: string; version: string; entry: string; tools: Tool[] }[];
let calls: { widgetId: string; tool: string; input: Record<string, unknown> }[];
let answers: Record<string, unknown>;

const tool = (connection: string, name: string, over: Partial<Tool> = {}): Tool => ({
  connection,
  tool: name,
  granted: true,
  available: true,
  ...over,
});
const widget = (id: string, tools: Tool[]) => ({
  id,
  name: id,
  version: "1",
  entry: "index.html",
  tools,
});
const today = () => {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

beforeEach(() => {
  calls = [];
  answers = {};
  widgets = [];
  fakeFs(undefined, {
    extra: (cmd, args) => {
      if (cmd === "list_widgets") return { widgets, problems: [] };
      if (cmd === "widget_tool_call") {
        calls.push({
          widgetId: args.widgetId as string,
          tool: args.tool as string,
          input: args.input as Record<string, unknown>,
        });
        return { status: "ok", result: JSON.stringify(answers[args.tool as string] ?? {}) };
      }
      return null;
    },
  });
});
afterEach(async () => {
  cleanup();
  await new Promise((r) => setTimeout(r, 20));
  clearMocks();
});

describe("Tasks", () => {
  it("says what to set up when the widget isn't installed", async () => {
    render(TasksPad);
    expect(await screen.findByText(/Copy examples\/widgets\/tasks/)).toBeTruthy();
  });

  it("shows open tasks by day, adds one, and ticks one off", async () => {
    widgets = [
      widget("tasks", [
        tool("Task App", "list_issues"),
        tool("Task App", "create_issue"),
        tool("Task App", "update_issue"),
      ]),
    ];
    answers.list_issues = {
      issues: [
        { identifier: "TSK-1", title: "Pay rent", dueDate: today(), status: { type: "unstarted" } },
        { identifier: "TSK-2", title: "Someday", status: { type: "backlog" } },
      ],
    };
    const user = userEvent.setup();
    render(TasksPad);
    expect(await screen.findByText("Pay rent")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Today" })).toBeTruthy();
    expect(screen.getByText("No date")).toBeTruthy();

    await user.type(screen.getByRole("textbox", { name: "Add a task" }), "Call mum{Enter}");
    await waitFor(() =>
      expect(calls.find((c) => c.tool === "create_issue")?.input).toMatchObject({
        title: "Call mum",
        assignee: "me",
        dueDate: today(),
      }),
    );

    await user.click(screen.getByRole("button", { name: "Mark TSK-1 done" }));
    await waitFor(() =>
      expect(calls.find((c) => c.tool === "update_issue")?.input).toEqual({
        ref: "TSK-1",
        state: "Done",
      }),
    );
    await waitFor(() => expect(screen.queryByText("Pay rent")).toBeNull());
  });

  it("is read-only without an add tool", async () => {
    widgets = [widget("tasks", [tool("Task App", "list_issues")])];
    render(TasksPad);
    await screen.findByText("Nothing open. Add a task above.");
    expect(screen.queryByRole("textbox", { name: "Add a task" })).toBeNull();
  });

  it("points at Settings when the tools aren't allowed", async () => {
    widgets = [widget("tasks", [tool("Task App", "list_issues", { granted: false })])];
    render(TasksPad);
    expect(await screen.findByText(/Allow its tools in Settings/)).toBeTruthy();
    expect(calls).toEqual([]);
  });
});

describe("Calendar", () => {
  it("shows today's events and due dates, and the next event", async () => {
    widgets = [
      widget("calendar", [tool("Google Calendar", "list_events"), tool("Task App", "list_issues")]),
    ];
    const soon = new Date(Date.now() + 3 * 3600_000);
    const sameDay = soon.getDate() === new Date().getDate();
    answers.list_events = {
      items: [
        {
          id: "e1",
          summary: "Design review",
          start: { dateTime: sameDay ? soon.toISOString() : `${today()}T23:59:00` },
          end: { dateTime: `${today()}T23:59:59` },
        },
      ],
    };
    answers.list_issues = {
      issues: [{ identifier: "TSK-9", title: "File taxes", dueDate: today() }],
    };
    render(CalendarPad);
    expect((await screen.findAllByText("Design review")).length).toBeGreaterThan(0);
    expect(screen.getByText("File taxes")).toBeTruthy();
    expect(screen.getByText(/Next:/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Today" }).getAttribute("aria-pressed")).toBe("true");
    // Asked for a week, in the calendar's own words.
    expect(calls.find((c) => c.tool === "list_events")?.input).toHaveProperty("startTime");
  });

  it("says when nothing is on", async () => {
    widgets = [widget("calendar", [tool("Google Calendar", "list_events")])];
    render(CalendarPad);
    expect(await screen.findByText("Nothing on this day.")).toBeTruthy();
  });
});
