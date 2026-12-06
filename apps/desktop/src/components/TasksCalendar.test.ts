// @vitest-environment jsdom
// The floating window's Tasks and Calendar views, with the connectors answered by a stand-in.
import { clearMocks } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fakeFs, type FakeFs } from "../test-support/fake-fs";
import CalendarPad from "./CalendarPad.svelte";
import TasksPad from "./TasksPad.svelte";

type Tool = { connection: string; tool: string; granted: boolean; available: boolean };
let sources: Tool[];
let fs: FakeFs;
let failing: boolean;
let calls: { tool: string; input: Record<string, unknown> }[];
let answers: Record<string, unknown>;

const tool = (connection: string, name: string, over: Partial<Tool> = {}): Tool => ({
  connection,
  tool: name,
  granted: true,
  available: true,
  ...over,
});
const today = () => {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

beforeEach(() => {
  calls = [];
  failing = false;
  answers = {};
  sources = [];
  fs = fakeFs(undefined, {
    extra: (cmd, args) => {
      if (cmd === "floating_sources") return sources;
      if (cmd === "floating_tool_call") {
        calls.push({
          tool: args.tool as string,
          input: args.input as Record<string, unknown>,
        });
        if (failing) return { status: "error", reason: "Sign in again" };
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

describe("Tasks without a task app", () => {
  it("is a checklist saved as a Markdown file, with ticks, removal and Clear", async () => {
    const user = userEvent.setup();
    render(TasksPad);
    expect(await screen.findByText(/Your checklist is empty/)).toBeTruthy();
    await user.type(screen.getByRole("textbox", { name: "Add a task" }), "Buy milk{Enter}");
    await waitFor(() => expect(fs.files.get("lib-1/Notes/Checklist.md")).toBe("- [ ] Buy milk\n"));
    await user.type(screen.getByRole("textbox", { name: "Add a task" }), "Call mum{Enter}");
    await waitFor(() =>
      expect(fs.files.get("lib-1/Notes/Checklist.md")).toBe("- [ ] Buy milk\n- [ ] Call mum\n"),
    );
    await user.click(screen.getByRole("button", { name: "Tick off Buy milk" }));
    await waitFor(() =>
      expect(fs.files.get("lib-1/Notes/Checklist.md")).toBe("- [x] Buy milk\n- [ ] Call mum\n"),
    );
    await user.click(await screen.findByRole("button", { name: "Clear" }));
    await waitFor(() => expect(fs.files.get("lib-1/Notes/Checklist.md")).toBe("- [ ] Call mum\n"));
    await user.click(screen.getByRole("button", { name: "Remove Call mum" }));
    await waitFor(() => expect(fs.files.get("lib-1/Notes/Checklist.md")).toBe(""));
    expect(calls).toEqual([]);
  });

  it("shows a checklist you already have, including ticked items", async () => {
    fs.files.set("lib-1/Notes/Checklist.md", "- [ ] one\n- [x] two\nnotes\n");
    render(TasksPad);
    expect(await screen.findByText("one")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Untick two" })).toBeTruthy();
  });
});

describe("Tasks when the task app can't be used", () => {
  it("shows the checklist when the connector only offers a write tool", async () => {
    sources = [tool("Task App", "create_issue")];
    render(TasksPad);
    expect(await screen.findByText(/Your checklist is empty/)).toBeTruthy();
  });

  it("shows the checklist, with the error, when every task app fails", async () => {
    fs.files.set("lib-1/Notes/Checklist.md", "- [ ] still here\n");
    sources = [tool("Task App", "list_issues")];
    failing = true;
    render(TasksPad);
    expect(await screen.findByText("still here")).toBeTruthy();
    expect(screen.getByText(/Showing your checklist instead/)).toBeTruthy();
  });
});

describe("Tasks with a task app", () => {
  it("shows open tasks by day, adds one, and ticks one off", async () => {
    sources = [
      tool("Task App", "list_issues"),
      tool("Task App", "create_issue"),
      tool("Task App", "update_issue"),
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
    // A task app is connected, so there is no local checklist file.
    expect(fs.files.has("lib-1/Notes/Checklist.md")).toBe(false);
  });

  it("has no add field when the connector can only read", async () => {
    sources = [tool("Task App", "list_issues")];
    render(TasksPad);
    await screen.findByText("Nothing open.");
    expect(screen.queryByRole("textbox", { name: "Add a task" })).toBeNull();
  });
});

describe("Calendar", () => {
  it("asks you to connect a calendar, without asking any connector for anything", async () => {
    sources = [tool("Task App", "list_issues")];
    render(CalendarPad);
    expect(await screen.findByText(/Connect Google Calendar or Apple Calendar/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open Integrations" })).toBeTruthy();
    expect(calls).toEqual([]);
  });

  it("shows today's events and due dates, and the next event", async () => {
    sources = [tool("Google Calendar", "list_events"), tool("Task App", "list_issues")];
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
    sources = [tool("Google Calendar", "list_events")];
    render(CalendarPad);
    expect(await screen.findByText("Nothing on this day.")).toBeTruthy();
  });
});
