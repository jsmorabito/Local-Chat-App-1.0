import { describe, expect, it } from "vitest";
import { beforeEach, vi } from "vitest";
import {
  groupTasks,
  loadTasks,
  needsSignIn,
  troubles,
  splitError,
  tasksIn,
  writers,
  readers,
} from "./taskList";
import * as data from "./connectorData";
import type { WidgetTool } from "./backend";

const issue = (identifier: string, extra: Record<string, unknown> = {}) => ({
  identifier,
  title: `Task ${identifier}`,
  status: { name: "Todo", type: "unstarted" },
  ...extra,
});

describe("tasksIn", () => {
  it("finds open issues wherever they sit and drops finished ones", () => {
    const result = {
      issues: [
        issue("TSK-1", { dueDate: "2026-12-03", priority: 2 }),
        issue("TSK-2", { status: { name: "Done", type: "completed" } }),
        issue("TSK-3", { statusType: "canceled" }),
      ],
    };
    const tasks = tasksIn(result, "Task App");
    expect(tasks.map((t) => t.identifier)).toEqual(["TSK-1"]);
    expect(tasks[0]?.priority).toBe(2);
    expect(tasks[0]?.due?.getDate()).toBe(3);
  });

  it("reads a midnight-UTC due date as that calendar day", () => {
    const [t] = tasksIn([issue("ENG-5", { dueDate: "2026-12-25T00:00:00.000Z" })], "Linear");
    expect(t?.due?.getDate()).toBe(25);
  });

  it("ignores objects that aren't issues", () => {
    expect(tasksIn([{ title: "A project", id: "x" }], "Task App")).toEqual([]);
  });
});

describe("groupTasks", () => {
  it("splits by day, urgent first, and leaves empty groups out", () => {
    const now = new Date(2026, 11, 3, 10);
    const tasks = tasksIn(
      [
        issue("A-1", { dueDate: "2026-12-01" }),
        issue("A-2", { dueDate: "2026-12-03", priority: 4 }),
        issue("A-3", { dueDate: "2026-12-03", priority: 1 }),
        issue("A-4", { dueDate: "2026-12-09" }),
        issue("A-5"),
      ],
      "Task App",
    );
    const groups = groupTasks(tasks, now);
    expect(groups.map((g) => g.name)).toEqual(["Overdue", "Today", "Upcoming", "No date"]);
    expect(groups[1]?.tasks.map((t) => t.identifier)).toEqual(["A-3", "A-2"]);
    expect(groupTasks([], now)).toEqual([]);
  });
});

describe("which connectors can read and write", () => {
  const tool = (connection: string, name: string, over: Partial<WidgetTool> = {}): WidgetTool => ({
    connection,
    tool: name,
    granted: true,
    available: true,
    ...over,
  });
  it("needs a tool that is allowed and connected, and the right add tool for each app", () => {
    const tools = [
      tool("Task App", "list_issues"),
      tool("Task App", "create_issue"),
      tool("Linear", "list_issues", { granted: false }),
      tool("Linear", "save_issue"),
      tool("Other", "create_issue", { available: false }),
    ];
    expect(readers(tools).map((t) => t.connection)).toEqual(["Task App"]);
    expect(writers(tools).map((t) => t.connection)).toEqual(["Task App", "Linear"]);
  });
});

describe("a target period is not a due date", () => {
  it("leaves a task with only a target month undated", () => {
    const [t] = tasksIn([issue("TSK-7", { targetDate: "2026-12" })], "Task App");
    expect(t?.due).toBeNull();
  });
});

describe("loadTasks", () => {
  const tool = (connection: string): WidgetTool => ({
    connection,
    tool: "list_issues",
    granted: true,
    available: true,
  });
  beforeEach(() => vi.restoreAllMocks());

  it("asks the Task App for each open state so finished issues can't fill the limit", async () => {
    const calls: Record<string, unknown>[] = [];
    vi.spyOn(data, "callTool").mockImplementation(async (_c, _t, args) => {
      calls.push(args as Record<string, unknown>);
      const a = args as { stateType: string };
      return { issues: [issue(`TSK-${calls.length}`, { title: a.stateType })] };
    });
    const { tasks, errors } = await loadTasks([tool("Task App")]);
    expect(calls.map((c) => c.stateType)).toEqual(["unstarted", "started", "backlog"]);
    expect(tasks).toHaveLength(3);
    expect(errors).toEqual([]);
  });

  it("follows Linear's pages", async () => {
    const seen: unknown[] = [];
    vi.spyOn(data, "callTool").mockImplementation(async (_c, _t, args) => {
      const cursor = (args as { cursor?: string }).cursor;
      seen.push(cursor);
      return cursor
        ? { issues: [issue("ENG-2")], hasNextPage: false }
        : { issues: [issue("ENG-1")], hasNextPage: true, cursor: "c1" };
    });
    const { tasks } = await loadTasks([tool("Linear")]);
    expect(seen).toEqual([undefined, "c1"]);
    expect(tasks.map((t) => t.identifier).sort()).toEqual(["ENG-1", "ENG-2"]);
  });

  it("never has more than three calls running at once", async () => {
    let running = 0;
    let peak = 0;
    vi.spyOn(data, "callTool").mockImplementation(async () => {
      running++;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, 5));
      running--;
      return {};
    });
    await loadTasks(["A Linear", "B Linear", "C Linear", "D Linear", "E Linear"].map(tool));
    expect(peak).toBeLessThanOrEqual(3);
    expect(peak).toBeGreaterThan(1);
  });

  it("reports a connector that failed and keeps the others", async () => {
    vi.spyOn(data, "callTool").mockImplementation(async (c) => {
      if (c === "Linear") throw new Error("Sign in again");
      return { issues: [issue("TSK-1")] };
    });
    const { tasks, errors } = await loadTasks([tool("Task App"), tool("Linear")]);
    expect(tasks).toHaveLength(1);
    expect(errors).toEqual(["Linear: Sign in again"]);
  });
});

describe("GitHub issues", () => {
  const item = { number: 7, title: "Fix it", html_url: "https://github.com/acme/web/issues/7" };

  it("takes an issue with no state as the kind that was asked for", () => {
    expect(tasksIn({ items: [item] }, "GitHub")).toHaveLength(1);
    expect(tasksIn({ items: [item] }, "GitHub", true)).toHaveLength(1);
  });

  it("goes by the state when the answer gives one", () => {
    const closed = { ...item, state: "closed", closed_at: "2026-12-05T10:00:00Z" };
    expect(tasksIn({ items: [closed] }, "GitHub")).toHaveLength(0);
    const found = tasksIn({ items: [closed] }, "GitHub", true);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ identifier: "web#7", scope: "acme/web" });
  });
});

describe("Linear's list", () => {
  it("names each issue by `id`, with its team, priority and a link built from it", () => {
    const answer = {
      issues: [
        {
          id: "PRO-268",
          title: "Change node type prefix",
          status: "Backlog",
          statusType: "backlog",
          priority: { value: 2, name: "High" },
          dueDate: "2026-12-09",
          team: "Product",
        },
      ],
      hasNextPage: false,
    };
    const [task] = tasksIn(answer, "Linear (Discourse Graphs)");
    expect(task).toMatchObject({
      identifier: "PRO-268",
      scope: "Product",
      priority: 2,
      url: "https://linear.app/issue/PRO-268",
    });
    expect(task!.due).toEqual(new Date(2026, 11, 9));
  });
});

describe("sign-in errors", () => {
  it("splits a line into connector and message", () => {
    expect(splitError("Task App: The MCP server failed: Auth required")).toEqual({
      connection: "Task App",
      message: "The MCP server failed: Auth required",
    });
  });

  it("spots errors that a sign-in fixes", () => {
    expect(needsSignIn("The MCP server failed: Transport send error: Auth required")).toBe(true);
    expect(needsSignIn("Timed out")).toBe(false);
  });
});

describe("troubles", () => {
  const refresh =
    "The MCP server failed: Transport send error: Transport [..] error: Auth error: OAuth token refresh failed: Request failed";

  it("shows one card for a connector that both calls and the sync failed on", () => {
    const cards = troubles(
      [`Task App: ${refresh}`],
      [`Couldn't sync with Task App: ${refresh}`],
      "Task App",
    );
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({ kind: "unreachable", title: "Can't reach Task App" });
    expect(cards[0]!.hint).toContain("saved here");
    expect(cards[0]!.details).toHaveLength(2);
  });

  it("asks you to sign in only when the sign-in itself was refused", () => {
    const rejected = "The MCP server failed: OAuth refresh token was rejected: invalid_grant";
    expect(troubles([`Task App: ${rejected}`], [], "Task App")[0]!.kind).toBe("sign-in");
    expect(troubles(["Task App: something odd"], [], "Task App")[0]!.kind).toBe("other");
  });
});
