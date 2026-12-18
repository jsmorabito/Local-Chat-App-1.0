// @vitest-environment jsdom
// The floating window's Tasks and Calendar views, with the connectors answered by a stand-in.
import { clearMocks } from "@tauri-apps/api/mocks";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fakeFs, type FakeFs } from "../test-support/fake-fs";
import CalendarPad from "./CalendarPad.svelte";
import TasksPad from "./TasksPad.svelte";

type Tool = { connection: string; tool: string; granted: boolean; available: boolean };
let sources: Tool[];
let fs: FakeFs;
let failing: boolean | string;
/** How many calls are told to slow down before one is answered. */
let throttled: number;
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

const extra = (cmd: string, args: Record<string, unknown>) => {
  if (cmd === "floating_sources") return sources;
  if (cmd === "floating_tool_call") {
    calls.push({
      tool: args.tool as string,
      input: args.input as Record<string, unknown>,
    });
    if (throttled > 0) {
      throttled--;
      return { status: "error", reason: "This widget is asking for data too fast. Wait a moment." };
    }
    if (failing) {
      return { status: "error", reason: typeof failing === "string" ? failing : "Sign in again" };
    }
    return { status: "ok", result: JSON.stringify(answers[args.tool as string] ?? {}) };
  }
  return null;
};

beforeEach(() => {
  localStorage.clear();
  calls = [];
  failing = false;
  throttled = 0;
  answers = {};
  sources = [];
  fs = fakeFs(undefined, { extra });
});
/** Starts over with settings, for a test that needs one (where new tasks go). */
const withSettings = (settings: Record<string, unknown>) => {
  clearMocks();
  fs = fakeFs(undefined, { extra, settings });
};
afterEach(async () => {
  cleanup();
  await new Promise((r) => setTimeout(r, 20));
  clearMocks();
});

/** Opens a new line the way the window's + does, types into it and presses Enter. */
let tasksView: { rerender: (props: Record<string, unknown>) => Promise<void> } | null = null;
let addRequests = 0;
function showTasks() {
  addRequests = 0;
  tasksView = render(TasksPad, { addRequest: 0 });
}
async function addTask(user: ReturnType<typeof userEvent.setup>, text: string) {
  await tasksView!.rerender({ addRequest: ++addRequests });
  await user.type(await screen.findByRole("textbox", { name: "Add a task" }), `${text}{Enter}`);
}

describe("Tasks without a task app", () => {
  it("is a checklist saved as a Markdown file, with ticks, removal and Clear", async () => {
    const user = userEvent.setup();
    showTasks();
    expect(await screen.findByText(/Your checklist is empty/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Connect Linear/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Connect GitHub/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Connect Task App/ })).toBeTruthy();
    await addTask(user, "Buy milk");
    await waitFor(() => expect(fs.files.get("lib-1/Notes/Checklist.md")).toBe("- [ ] Buy milk\n"));
    await addTask(user, "Call mum");
    await waitFor(() =>
      expect(fs.files.get("lib-1/Notes/Checklist.md")).toBe("- [ ] Buy milk\n- [ ] Call mum\n"),
    );
    await user.click(screen.getByRole("button", { name: "Tick off Buy milk" }));
    await waitFor(() =>
      expect(fs.files.get("lib-1/Notes/Checklist.md")).toBe("- [x] Buy milk\n- [ ] Call mum\n"),
    );
    await user.click(await screen.findByRole("button", { name: "Clear" }));
    await waitFor(() => expect(fs.files.get("lib-1/Notes/Checklist.md")).toBe("- [ ] Call mum\n"));
    await user.click(screen.getByRole("button", { name: "Actions for Call mum" }));
    await user.click(screen.getByRole("menuitem", { name: "Remove from checklist" }));
    await waitFor(() => expect(fs.files.get("lib-1/Notes/Checklist.md")).toBe(""));
    expect(calls).toEqual([]);
  });

  it("puts a checklist item due today under Today, beside issues due today", async () => {
    sources = [tool("Task App", "list_issues")];
    answers.list_issues = {
      issues: [
        { identifier: "TSK-1", title: "Pay rent", dueDate: today(), status: { type: "unstarted" } },
      ],
    };
    fs.files.set("lib-1/Notes/Checklist.md", `- [ ] Buy milk 📅 ${today()}\n- [ ] Someday\n`);
    showTasks();
    await screen.findByText("Buy milk");
    await screen.findByText("Pay rent");
    const heading = screen.getByRole("heading", { name: "Today" });
    const list = heading.parentElement!;
    expect(list.textContent).toContain("Pay rent");
    expect(list.textContent).toContain("Buy milk");
    expect(list.textContent).not.toContain("Someday");
    expect(screen.queryByRole("heading", { name: "Checklist" })).toBeNull();
  });

  it("has the same menu on checklist items, keeping the due day in the Markdown", async () => {
    fs.files.set("lib-1/Notes/Checklist.md", "- [ ] Buy milk\n");
    const user = userEvent.setup();
    showTasks();
    await screen.findByText("Buy milk");
    await user.click(screen.getByRole("button", { name: "Actions for Buy milk" }));
    expect(screen.getByRole("menuitem", { name: "Open in Interfacer" })).toBeTruthy();
    await user.click(screen.getByRole("menuitem", { name: "Today" }));
    await waitFor(() =>
      expect(fs.files.get("lib-1/Notes/Checklist.md")).toBe(`- [ ] Buy milk 📅 ${today()}\n`),
    );
    // The due day is shown beside the item, not in its text.
    expect(await screen.findByText("Buy milk")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Actions for Buy milk" }));
    await user.click(screen.getByRole("menuitem", { name: "Remove due date" }));
    await waitFor(() => expect(fs.files.get("lib-1/Notes/Checklist.md")).toBe("- [ ] Buy milk\n"));
  });

  it("shows a checklist you already have, including ticked items", async () => {
    fs.files.set("lib-1/Notes/Checklist.md", "- [ ] one\n- [x] two\nnotes\n");
    showTasks();
    expect(await screen.findByText("one")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Untick two" })).toBeTruthy();
  });
});

describe("Tasks when the task app can't be used", () => {
  it("shows the checklist when the connector only offers a write tool", async () => {
    sources = [tool("Task App", "create_issue")];
    showTasks();
    expect(await screen.findByText(/Your checklist is empty/)).toBeTruthy();
  });

  it("shows the checklist, with the error, when every task app fails", async () => {
    fs.files.set("lib-1/Notes/Checklist.md", "- [ ] still here\n");
    sources = [tool("Task App", "list_issues")];
    failing = true;
    showTasks();
    expect(await screen.findByText("still here")).toBeTruthy();
    expect(await screen.findByText(/Task App needs you to sign in again/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sign in" })).toBeTruthy();
  });
});

describe("Tasks with a task app", () => {
  it("shows open tasks by day, adds one, and ticks one off", async () => {
    sources = [
      tool("Task App", "list_issues"),
      tool("Task App", "create_issue"),
      tool("Task App", "update_issue"),
    ];
    withSettings({ taskAddTo: "Task App" });
    answers.list_issues = {
      issues: [
        { identifier: "TSK-1", title: "Pay rent", dueDate: today(), status: { type: "unstarted" } },
        { identifier: "TSK-2", title: "Someday", status: { type: "backlog" } },
      ],
    };
    const user = userEvent.setup();
    showTasks();
    expect(await screen.findByText("Pay rent")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Today" })).toBeTruthy();
    expect(screen.getByText("No date")).toBeTruthy();

    await addTask(user, "Call mum");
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
    // Out of Today, and into Recently completed.
    await waitFor(() => expect(screen.queryByRole("heading", { name: "Today" })).toBeNull());
    expect(screen.getByRole("button", { name: "TSK-1 is done" })).toBeTruthy();
    // A task app is connected, so there is no local checklist file.
    expect(fs.files.has("lib-1/Notes/Checklist.md")).toBe(false);
  });

  it("lists issues finished in the last week, and a task ticked off joins them", async () => {
    sources = [tool("Task App", "list_issues"), tool("Task App", "update_issue")];
    const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
    answers.list_issues = {
      issues: [
        { identifier: "TSK-1", title: "Pay rent", status: { type: "unstarted" } },
        {
          identifier: "TSK-5",
          title: "Sent invoice",
          completedAt: ago(1),
          status: { type: "completed" },
        },
        {
          identifier: "TSK-6",
          title: "Long ago",
          completedAt: ago(30),
          status: { type: "completed" },
        },
        {
          identifier: "TSK-7",
          title: "Dropped",
          canceledAt: ago(1),
          status: { type: "canceled" },
        },
      ],
    };
    fs.files.set("lib-1/Notes/Checklist.md", "- [x] Called mum\n");
    const user = userEvent.setup();
    showTasks();
    expect(await screen.findByRole("heading", { name: /Recently completed/ })).toBeTruthy();
    expect(await screen.findByText("Sent invoice")).toBeTruthy();
    expect(screen.getByText("Called mum")).toBeTruthy();
    expect(screen.queryByText("Long ago")).toBeNull();
    expect(screen.queryByText("Dropped")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Mark TSK-1 done" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "TSK-1 is done" })).toBeTruthy());
  });

  it("shows GitHub issues assigned to you, which can't be ticked off or given a due date", async () => {
    sources = [tool("GitHub", "search_issues"), tool("Task App", "list_issues")];
    answers.search_issues = {
      items: [
        {
          number: 12,
          title: "Fix the crash",
          state: "open",
          html_url: "https://github.com/acme/widget/issues/12",
          repository_url: "https://api.github.com/repos/acme/widget",
        },
      ],
    };
    const user = userEvent.setup();
    showTasks();
    expect(await screen.findByText("Fix the crash")).toBeTruthy();
    expect(screen.getByText("widget#12")).toBeTruthy();
    expect(calls.find((c) => c.tool === "search_issues")?.input).toMatchObject({
      query: expect.stringContaining("assignee:@me"),
    });
    expect(
      (screen.getByRole("button", { name: "Mark widget#12 done" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    await user.click(screen.getByRole("button", { name: "Actions for widget#12" }));
    expect(screen.getByRole("menuitem", { name: "Open in GitHub" })).toBeTruthy();
    expect(screen.queryByText("Due date")).toBeNull();
  });

  it("hides a source you switch off, and remembers it", async () => {
    sources = [tool("GitHub", "search_issues"), tool("Task App", "list_issues")];
    answers.search_issues = {
      items: [
        {
          number: 1,
          title: "From GitHub",
          state: "open",
          html_url: "https://github.com/a/b/issues/1",
        },
      ],
    };
    answers.list_issues = {
      issues: [{ identifier: "TSK-1", title: "From Task App", status: { type: "unstarted" } }],
    };
    const user = userEvent.setup();
    showTasks();
    expect(await screen.findByText("From Task App")).toBeTruthy();
    expect(await screen.findByText("From GitHub")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Filter tasks" }));
    await user.click(screen.getByRole("menuitemcheckbox", { name: "Task App" }));
    await waitFor(() => expect(screen.queryByText("From Task App")).toBeNull());
    expect(screen.getByText("From GitHub")).toBeTruthy();
    const saved = fs.calls.filter((c) => c.cmd === "save_task_view").at(-1);
    expect(saved?.args.hiddenSources).toEqual(["Task App"]);
  });

  it("filters one task app by team, and a GitHub repository", async () => {
    sources = [tool("GitHub", "search_issues"), tool("Task App", "list_issues")];
    answers.list_issues = {
      issues: [
        {
          identifier: "TSK-1",
          title: "Alpha",
          team: { name: "Design" },
          status: { type: "started" },
        },
        { identifier: "ENG-2", title: "Beta", team: "Eng", status: { type: "started" } },
      ],
    };
    answers.search_issues = {
      items: [
        {
          number: 1,
          title: "Gamma",
          state: "open",
          html_url: "https://github.com/acme/web/issues/1",
        },
        {
          number: 2,
          title: "Delta",
          state: "open",
          html_url: "https://github.com/acme/api/issues/2",
        },
      ],
    };
    const user = userEvent.setup();
    showTasks();
    expect(await screen.findByText("Alpha")).toBeTruthy();
    await screen.findByText("Gamma");
    await user.click(screen.getByRole("button", { name: "Filter tasks" }));
    await user.click(screen.getByRole("menuitemcheckbox", { name: "Design" }));
    await user.click(screen.getByRole("menuitemcheckbox", { name: "acme/api" }));
    await waitFor(() => expect(screen.queryByText("Alpha")).toBeNull());
    expect(screen.queryByText("Delta")).toBeNull();
    expect(screen.getByText("Beta")).toBeTruthy();
    expect(screen.getByText("Gamma")).toBeTruthy();
    const saved = fs.calls.filter((c) => c.cmd === "save_task_view").at(-1);
    expect((saved?.args.hiddenScopes as string[]).sort()).toEqual([
      "GitHub::acme/api",
      "Task App::Design",
    ]);
    await user.click(screen.getByRole("menuitem", { name: "Show all" }));
    expect(await screen.findByText("Alpha")).toBeTruthy();
  });

  it("says so, with a way back, when filters hide everything", async () => {
    sources = [tool("Task App", "list_issues")];
    withSettings({ taskSourcesHidden: ["Task App", "local"] });
    answers.list_issues = {
      issues: [{ identifier: "TSK-1", title: "Pay rent", status: { type: "unstarted" } }],
    };
    const user = userEvent.setup();
    showTasks();
    expect(await screen.findByText(/Your filters are hiding everything/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Show all" }));
    expect(await screen.findByText("Pay rent")).toBeTruthy();
  });

  it("clears the box once the issue exists, even if the app doesn't name it", async () => {
    sources = [tool("Task App", "list_issues"), tool("Task App", "create_issue")];
    withSettings({ taskAddTo: "Task App" });
    answers.list_issues = { issues: [] };
    const user = userEvent.setup();
    showTasks();
    await addTask(user, "Call mum");
    expect(await screen.findByText(/didn't say which issue it made/)).toBeTruthy();
    // The line is gone once the issue exists, so Enter can't make a second one.
    expect(screen.queryByRole("textbox", { name: "Add a task" })).toBeNull();
    expect(calls.filter((c) => c.tool === "create_issue")).toHaveLength(1);
  });

  it("leaves out finished issues that don't say when, except from apps asked for a week", async () => {
    sources = [tool("Task App", "list_issues")];
    answers.list_issues = {
      issues: [{ identifier: "TSK-9", title: "Ancient", status: { type: "completed" } }],
    };
    showTasks();
    await screen.findByText("Nothing open.");
    expect(screen.queryByText("Ancient")).toBeNull();
  });

  it("drags a task from No date to Today by its row, and sets its due date", async () => {
    sources = [tool("Task App", "list_issues"), tool("Task App", "update_issue")];
    answers.list_issues = {
      issues: [{ identifier: "TSK-2", title: "Someday", status: { type: "backlog" } }],
    };
    showTasks();
    await screen.findByText("Someday");
    expect(screen.queryByRole("heading", { name: "Today" })).toBeNull();
    // jsdom has no layout, so say which section is under the pointer.
    const under = () => document.querySelector('[data-group="Today"]');
    (document as unknown as { elementFromPoint: () => Element | null }).elementFromPoint = under;
    const pointer = (type: string, x: number, y: number) =>
      window.dispatchEvent(new MouseEvent(type, { clientX: x, clientY: y, bubbles: true }));
    fireEvent(
      screen.getByRole("button", { name: "Someday" }),
      new MouseEvent("pointerdown", { clientX: 10, clientY: 10, button: 0, bubbles: true }),
    );
    pointer("pointermove", 40, 60);
    // Every day you can drop on appears, including the empty Today.
    expect(await screen.findByRole("heading", { name: "Today" })).toBeTruthy();
    pointer("pointermove", 42, 62);
    pointer("pointerup", 42, 62);
    await waitFor(() =>
      expect(calls.find((c) => c.tool === "update_issue")?.input).toEqual({
        ref: "TSK-2",
        dueDate: today(),
      }),
    );
    await waitFor(() => expect(screen.getByRole("heading", { name: "Today" })).toBeTruthy());
  });

  it("doesn't move a GitHub issue to another day, since it has no due date", async () => {
    sources = [tool("GitHub", "search_issues")];
    answers.search_issues = {
      items: [
        {
          number: 1,
          title: "From GitHub",
          state: "open",
          html_url: "https://github.com/a/b/issues/1",
        },
      ],
    };
    showTasks();
    await screen.findByText("From GitHub");
    const under = () => document.querySelector('[data-group="Today"]');
    (document as unknown as { elementFromPoint: () => Element | null }).elementFromPoint = under;
    const pointer = (type: string, x: number, y: number) =>
      window.dispatchEvent(new MouseEvent(type, { clientX: x, clientY: y, bubbles: true }));
    fireEvent(
      screen.getByRole("button", { name: "From GitHub" }),
      new MouseEvent("pointerdown", { clientX: 10, clientY: 10, button: 0, bubbles: true }),
    );
    pointer("pointermove", 40, 60);
    pointer("pointerup", 40, 60);
    expect(calls.some((c) => c.tool !== "search_issues")).toBe(false);
  });

  it("drags a row above another in its section and keeps that order", async () => {
    sources = [tool("Task App", "list_issues")];
    answers.list_issues = {
      issues: [
        { identifier: "TSK-1", title: "Apple", status: { type: "backlog" } },
        { identifier: "TSK-2", title: "Banana", status: { type: "backlog" } },
      ],
    };
    showTasks();
    await screen.findByText("Banana");
    const titles = () =>
      [...document.querySelectorAll("li[data-order] .title")].map((n) => n.textContent?.trim());
    expect(titles()).toEqual(["Apple", "Banana"]);
    const under = () => document.querySelector('[data-group="No date"]');
    (document as unknown as { elementFromPoint: () => Element | null }).elementFromPoint = under;
    const pointer = (type: string, x: number, y: number) =>
      window.dispatchEvent(new MouseEvent(type, { clientX: x, clientY: y, bubbles: true }));
    fireEvent(
      screen.getByRole("button", { name: "Banana" }),
      new MouseEvent("pointerdown", { clientX: 10, clientY: 10, button: 0, bubbles: true }),
    );
    // jsdom has no layout, so every row's middle is at 0: above it is above them all.
    pointer("pointermove", 10, -20);
    pointer("pointerup", 10, -20);
    await waitFor(() => expect(titles()).toEqual(["Banana", "Apple"]));
    expect(localStorage.getItem("local-chat.task-order")).toContain("Task App/TSK-2");
  });

  it("opens an issue on its own page, where its title, details, priority and due date can be changed", async () => {
    sources = [tool("Task App", "list_issues"), tool("Task App", "update_issue")];
    answers.list_issues = {
      issues: [
        {
          identifier: "TSK-1",
          title: "Pay rent",
          description: "Via the portal",
          status: { type: "unstarted" },
        },
      ],
    };
    const user = userEvent.setup();
    showTasks();
    await user.click(await screen.findByRole("button", { name: "Pay rent" }));
    const title = screen.getByRole("textbox", { name: "Title" }) as HTMLInputElement;
    const details = screen.getByRole("textbox", { name: "Details" }) as HTMLTextAreaElement;
    expect(title.value).toBe("Pay rent");
    expect(details.value).toBe("Via the portal");
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    await user.clear(title);
    await user.type(title, "Pay the rent");
    await user.clear(details);
    await user.type(details, "Bank transfer");
    await user.selectOptions(screen.getByRole("combobox"), "High");
    fireEvent.input(screen.getByLabelText("Due date"), { target: { value: "2026-12-31" } });
    // Leaving saves what is waiting.
    await user.click(screen.getByRole("button", { name: "‹ Tasks" }));
    await waitFor(() =>
      expect(calls.find((c) => c.tool === "update_issue")?.input).toEqual({
        ref: "TSK-1",
        title: "Pay the rent",
        description: "Bank transfer",
        priority: 2,
        dueDate: "2026-12-31",
      }),
    );
    // Back on the list with the new title.
    expect(await screen.findByRole("button", { name: "Pay the rent" })).toBeTruthy();
  });

  it("saves a checklist item's edits by itself, one after another, without a Save button", async () => {
    fs.files.set("lib-1/Notes/Checklist.md", "- [ ] Buy milk\n");
    const user = userEvent.setup();
    showTasks();
    await user.click(await screen.findByRole("button", { name: "Buy milk" }));
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    fireEvent.input(screen.getByLabelText("Due date"), { target: { value: "2026-12-31" } });
    await waitFor(
      () => expect(fs.files.get("lib-1/Notes/Checklist.md")).toBe("- [ ] Buy milk 📅 2026-12-31\n"),
      { timeout: 3000 },
    );
    // A second edit still matches the line the first one wrote.
    await user.type(screen.getByRole("textbox", { name: "Details" }), "soon");
    await waitFor(
      () =>
        expect(fs.files.get("lib-1/Notes/Checklist.md")).toBe(
          "- [ ] Buy milk 📅 2026-12-31\n  soon\n",
        ),
      { timeout: 3000 },
    );
  });

  it("keeps details on a checklist item, written under it in the Markdown", async () => {
    fs.files.set("lib-1/Notes/Checklist.md", "- [ ] Buy milk\n- [ ] Other\n");
    const user = userEvent.setup();
    showTasks();
    await user.click(await screen.findByRole("button", { name: "Buy milk" }));
    await user.type(screen.getByRole("textbox", { name: "Details" }), "oat, not soy");
    await user.click(screen.getByRole("button", { name: "‹ Tasks" }));
    await waitFor(() =>
      expect(fs.files.get("lib-1/Notes/Checklist.md")).toBe(
        "- [ ] Buy milk\n  oat, not soy\n- [ ] Other\n",
      ),
    );
    await user.click(await screen.findByRole("button", { name: "Buy milk" }));
    expect((screen.getByRole("textbox", { name: "Details" }) as HTMLTextAreaElement).value).toBe(
      "oat, not soy",
    );
  });

  it("links a checklist item to a Linear issue, saved as a 🔗 line and shown on the row", async () => {
    fs.files.set("lib-1/Notes/Checklist.md", "- [ ] Buy milk\n");
    const user = userEvent.setup();
    showTasks();
    await user.click(await screen.findByRole("button", { name: "Buy milk" }));
    await user.type(
      screen.getByRole("textbox", { name: "Link address" }),
      "linear.app/acme/issue/PRO-268/fix",
    );
    await user.click(screen.getByRole("button", { name: "Add link" }));
    expect(screen.getByText("PRO-268")).toBeTruthy();
    // Saved as soon as it is added, with no Save.
    await waitFor(() =>
      expect(fs.files.get("lib-1/Notes/Checklist.md")).toBe(
        "- [ ] Buy milk\n  🔗 https://linear.app/acme/issue/PRO-268/fix\n",
      ),
    );
    await user.type(screen.getByRole("textbox", { name: "Link address" }), "nonsense words");
    await user.click(screen.getByRole("button", { name: "Add link" }));
    expect(screen.getByRole("alert").textContent).toMatch(/isn't a web address/);
    await user.click(screen.getByRole("button", { name: "‹ Tasks" }));
    expect(await screen.findByRole("button", { name: "Open PRO-268" })).toBeTruthy();
  });

  it("opens a checklist item's page when two issues share an address", async () => {
    sources = [tool("Task App", "list_issues")];
    const same = { title: "Twin", statusType: "unstarted", url: "https://x.io/i/1" };
    answers.list_issues = {
      issues: [
        { identifier: "T-1", ...same },
        { identifier: "T-2", ...same },
      ],
    };
    fs.files.set("lib-1/Notes/Checklist.md", "- [ ] Buy milk\n");
    const user = userEvent.setup();
    showTasks();
    await screen.findAllByText("Twin");
    await user.click(await screen.findByRole("button", { name: "Buy milk" }));
    expect(await screen.findByRole("textbox", { name: "Link address" })).toBeTruthy();
  });

  it("shows a quiet loading indicator while your apps are asked, beside the checklist", async () => {
    sources = [tool("Task App", "list_issues")];
    answers.list_issues = { issues: [] };
    fs.files.set("lib-1/Notes/Checklist.md", "- [ ] Buy milk\n");
    showTasks();
    await screen.findByRole("button", { name: "Buy milk" });
    expect(screen.queryByRole("status", { name: "Loading tasks from your apps" })).not.toBeNull();
    await waitFor(() =>
      expect(screen.queryByRole("status", { name: "Loading tasks from your apps" })).toBeNull(),
    );
  });

  it("shows a GitHub issue read-only, with a way to open it", async () => {
    sources = [tool("GitHub", "search_issues")];
    answers.search_issues = {
      items: [
        {
          number: 3,
          title: "Crash on start",
          body: "Steps to reproduce",
          state: "open",
          html_url: "https://github.com/acme/web/issues/3",
        },
      ],
    };
    const user = userEvent.setup();
    showTasks();
    await user.click(await screen.findByRole("button", { name: "Crash on start" }));
    expect(screen.getByText("Steps to reproduce")).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: "Title" })).toBeNull();
    expect(screen.getByRole("button", { name: "Open in GitHub" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  });

  it("doesn't ask a hidden task app for anything", async () => {
    sources = [tool("GitHub", "search_issues"), tool("Task App", "list_issues")];
    withSettings({ taskSourcesHidden: ["Task App"] });
    answers.search_issues = {
      items: [
        {
          number: 1,
          title: "From GitHub",
          state: "open",
          html_url: "https://github.com/a/b/issues/1",
        },
      ],
    };
    showTasks();
    expect(await screen.findByText("From GitHub")).toBeTruthy();
    expect(calls.some((c) => c.tool === "list_issues")).toBe(false);
  });

  it("waits and asks again when the app says calls are coming too fast", async () => {
    sources = [tool("Task App", "list_issues")];
    answers.list_issues = {
      issues: [{ identifier: "TSK-1", title: "Pay rent", status: { type: "unstarted" } }],
    };
    throttled = 2;
    showTasks();
    expect(await screen.findByText("Pay rent", {}, { timeout: 4000 })).toBeTruthy();
    expect(screen.queryByText(/too fast/)).toBeNull();
  });

  it("has a menu per task to open it in its app and to change or clear its due date", async () => {
    sources = [tool("Task App", "list_issues"), tool("Task App", "update_issue")];
    answers.list_issues = {
      issues: [
        {
          identifier: "TSK-1",
          title: "Pay rent",
          dueDate: today(),
          url: "https://tasks.example/TSK-1",
          status: { type: "unstarted" },
        },
      ],
    };
    const user = userEvent.setup();
    showTasks();
    await screen.findByText("Pay rent");
    await user.click(screen.getByRole("button", { name: "Actions for TSK-1" }));
    expect(screen.getByRole("menuitem", { name: "Open in Task App" })).toBeTruthy();
    await user.click(screen.getByRole("menuitem", { name: "Tomorrow" }));
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    const p = (n: number) => String(n).padStart(2, "0");
    await waitFor(() =>
      expect(calls.find((c) => c.tool === "update_issue")?.input).toEqual({
        ref: "TSK-1",
        dueDate: `${tomorrow.getFullYear()}-${p(tomorrow.getMonth() + 1)}-${p(tomorrow.getDate())}`,
      }),
    );
    // Moved out of Today at once.
    await waitFor(() => expect(screen.queryByRole("heading", { name: "Today" })).toBeNull());
    await user.click(screen.getByRole("button", { name: "Actions for TSK-1" }));
    await user.click(screen.getByRole("menuitem", { name: "Remove due date" }));
    await waitFor(() =>
      expect(calls.filter((c) => c.tool === "update_issue").at(-1)?.input).toEqual({
        ref: "TSK-1",
        dueDate: null,
      }),
    );
  });

  it("adds to the local checklist by default, shown beside the task app's issues", async () => {
    sources = [tool("Task App", "list_issues"), tool("Task App", "create_issue")];
    answers.list_issues = {
      issues: [{ identifier: "TSK-1", title: "Pay rent", status: { type: "unstarted" } }],
    };
    const user = userEvent.setup();
    showTasks();
    await screen.findByText("Pay rent");
    await addTask(user, "Buy milk");
    await waitFor(() => expect(fs.files.get("lib-1/Notes/Checklist.md")).toBe("- [ ] Buy milk\n"));
    expect(await screen.findByText("Buy milk")).toBeTruthy();
    expect(screen.getByText("Pay rent")).toBeTruthy();
    expect(calls.find((c) => c.tool === "create_issue")).toBeUndefined();
  });

  it("falls back to the checklist when the chosen task app can only read", async () => {
    sources = [tool("Task App", "list_issues")];
    withSettings({ taskAddTo: "Task App" });
    const user = userEvent.setup();
    showTasks();
    await screen.findByText("Nothing open.");
    await addTask(user, "Buy milk");
    await waitFor(() => expect(fs.files.get("lib-1/Notes/Checklist.md")).toBe("- [ ] Buy milk\n"));
  });
});

describe("Tasks view choices", () => {
  const checklistFile = "lib-1/Notes/Checklist.md";

  it("shows the checklist, a task app or both, by the choice made", async () => {
    sources = [tool("Task App", "list_issues")];
    answers.list_issues = {
      issues: [{ identifier: "TSK-1", title: "Pay rent", status: { type: "unstarted" } }],
    };
    fs.files.set(checklistFile, "- [ ] Buy milk\n");
    const offered: string[][] = [];
    const pad = render(TasksPad, {
      view: "checklist",
      onchoices: (choices: { label: string }[]) => offered.push(choices.map((c) => c.label)),
    });
    await screen.findByText("Buy milk");
    await waitFor(() => expect(offered.at(-1)).toEqual(["Checklist", "Task App", "All Tasks"]));
    expect(screen.queryByText("Pay rent")).toBeNull();
    // Only the combined list needs an icon to tell your items from an app's.
    expect(screen.queryByTitle("Interfacer checklist")).toBeNull();
    await pad.rerender({ view: "Task App" });
    await screen.findByText("Pay rent");
    expect(screen.queryByText("Buy milk")).toBeNull();
    await pad.rerender({ view: "all" });
    await screen.findByText("Buy milk");
    expect(screen.getByText("Pay rent")).toBeTruthy();
    expect(screen.getByTitle("Interfacer checklist")).toBeTruthy();
  });

  it("offers only the checklist when no task app is connected", async () => {
    const offered: string[][] = [];
    render(TasksPad, {
      onchoices: (choices: { label: string }[]) => offered.push(choices.map((c) => c.label)),
    });
    await screen.findByText(/Your checklist is empty/);
    expect(offered.at(-1)).toEqual(["Checklist"]);
  });

  it("closes a new line with Escape, and when it is empty and you click away", async () => {
    const user = userEvent.setup();
    showTasks();
    await screen.findByText(/Your checklist is empty/);
    await tasksView!.rerender({ addRequest: ++addRequests });
    await screen.findByRole("textbox", { name: "Add a task" });
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("textbox", { name: "Add a task" })).toBeNull();
    await tasksView!.rerender({ addRequest: ++addRequests });
    await screen.findByRole("textbox", { name: "Add a task" });
    // jsdom's window never has focus, which would read as the window being away.
    document.hasFocus = () => true;
    await user.click(document.body);
    await waitFor(() => expect(screen.queryByRole("textbox", { name: "Add a task" })).toBeNull());
    // With the window away, the line stays for when you come back.
    document.hasFocus = () => false;
    await tasksView!.rerender({ addRequest: ++addRequests });
    const box = await screen.findByRole("textbox", { name: "Add a task" });
    box.blur();
    expect(screen.getByRole("textbox", { name: "Add a task" })).toBe(box);
  });

  it("doesn't open a new line in a task app that can't make issues", async () => {
    sources = [tool("GitHub", "search_issues")];
    answers.search_issues = {
      items: [
        {
          number: 1,
          title: "From GitHub",
          state: "open",
          html_url: "https://github.com/a/b/issues/1",
        },
      ],
    };
    const pad = render(TasksPad, { view: "GitHub" });
    await screen.findByText("From GitHub");
    await pad.rerender({ view: "GitHub", addRequest: 1 });
    expect(await screen.findByText(/can't add tasks from here/)).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: "Add a task" })).toBeNull();
  });

  it("keeps two checklist items with the same words apart in the order", async () => {
    fs.files.set(checklistFile, "- [ ] Call mum\n- [ ] Call mum\n");
    showTasks();
    await screen.findAllByText("Call mum");
    const keys = [...document.querySelectorAll<HTMLElement>("li[data-order]")].map(
      (li) => li.dataset.order,
    );
    expect(keys).toHaveLength(2);
    expect(new Set(keys).size).toBe(2);
  });

  it("remembers no order when a row is dropped where it was", async () => {
    sources = [tool("Task App", "list_issues")];
    answers.list_issues = {
      issues: [{ identifier: "TSK-2", title: "Someday", status: { type: "backlog" } }],
    };
    showTasks();
    await screen.findByText("Someday");
    const under = () => document.querySelector('[data-group="No date"]');
    (document as unknown as { elementFromPoint: () => Element | null }).elementFromPoint = under;
    const pointer = (type: string, x: number, y: number) =>
      window.dispatchEvent(new MouseEvent(type, { clientX: x, clientY: y, bubbles: true }));
    fireEvent(
      screen.getByRole("button", { name: "Someday" }),
      new MouseEvent("pointerdown", { clientX: 10, clientY: 10, button: 0, bubbles: true }),
    );
    pointer("pointermove", 10, 40);
    pointer("pointerup", 10, 40);
    expect(localStorage.getItem("local-chat.task-order")).toBeNull();
  });
});

describe("Calendar", () => {
  it("asks you to connect a calendar, and asks task apps only for their issues", async () => {
    sources = [tool("Task App", "list_issues")];
    render(CalendarPad);
    expect(await screen.findByText(/Connect Google Calendar or Apple Calendar/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open Integrations" })).toBeTruthy();
    expect(calls.every((c) => c.tool === "list_issues")).toBe(true);
  });

  it("explains a refused calendar permission and offers the way to fix it, not the raw error", async () => {
    sources = [tool("Apple Calendar", "calendar_events")];
    failing =
      "Failed to read calendar events: Permission denied: Calendar access was denied. Please grant access in System Settings.";
    render(CalendarPad);
    expect(await screen.findByText("Apple Calendar can't be read yet")).toBeTruthy();
    expect(screen.queryByText(/Failed to read calendar events/)).toBeNull();
    expect(screen.getByRole("button", { name: "Open System Settings" })).toBeTruthy();
    expect(screen.queryByText("Nothing on this day.")).toBeNull();
  });

  it("shows everything with a due date, checklist items too, even with no calendar connected", async () => {
    sources = [tool("Task App", "list_issues")];
    answers.list_issues = {
      issues: [{ identifier: "TSK-9", title: "File taxes", dueDate: today() }],
    };
    fs.files.set(
      "lib-1/Notes/Checklist.md",
      `- [ ] Buy milk 📅 ${today()}\n- [ ] No date\n- [x] Finished 📅 ${today()}\n`,
    );
    render(CalendarPad);
    expect(await screen.findByText("File taxes")).toBeTruthy();
    expect(await screen.findByText("Buy milk")).toBeTruthy();
    expect(screen.getByText("Checklist")).toBeTruthy();
    expect(screen.queryByText("No date")).toBeNull();
    expect(screen.queryByText("Finished")).toBeNull();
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
