import { describe, expect, it, vi } from "vitest";

const callTool = vi.fn();
vi.mock("./connectorData", () => ({ callTool: (...a: unknown[]) => callTool(...a) }));

import {
  TRIAGE,
  createIssue,
  detailsFrom,
  issueLink,
  loadTeams,
  teamsIn,
  titleFrom,
} from "./taskCreate";

describe("making a task from a note", () => {
  it("takes the title from the first line, without a list mark or checkbox", () => {
    expect(titleFrom("- candidate image capture?")).toBe("candidate image capture?");
    expect(titleFrom("  * [ ] buy milk\nand eggs")).toBe("buy milk");
    expect(titleFrom("12. step")).toBe("step");
    expect(titleFrom("\n\nplain")).toBe("plain");
    expect(detailsFrom("- one\n  two\n\nthree")).toBe("two\n\nthree");
    expect(detailsFrom("one")).toBe("");
  });

  it("reads the teams from a list or an object, keeping their depth", () => {
    const answer = [
      { key: "SOF", name: "Software", depth: 0 },
      { key: "INT", name: "Interfacer", depth: 1 },
    ];
    expect(teamsIn(answer, "Task App")).toEqual([
      { value: "SOF", name: "Software", depth: 0 },
      { value: "INT", name: "Interfacer", depth: 1 },
    ]);
    // Linear is asked for a team's name.
    expect(teamsIn({ teams: [{ key: "ENG", name: "Engineering" }] }, "Linear")).toEqual([
      { value: "Engineering", name: "Engineering", depth: 0 },
    ]);
  });

  it("makes the issue in the chosen team and returns what the app made", async () => {
    callTool.mockResolvedValue({
      identifier: "INT-5",
      title: "Slash menu",
      state: { name: "Backlog", type: "backlog" },
      url: "https://tasks.example/issue/INT-5",
    });
    const issue = await createIssue("Task App", {
      title: " Slash menu ",
      team: "INT",
      priority: 2,
      description: "",
      assignToMe: true,
      dueDate: "",
    });
    expect(callTool).toHaveBeenCalledWith("Task App", "create_issue", {
      title: "Slash menu",
      priority: 2,
      assignee: "me",
      teamKey: "INT",
    });
    expect(issue.identifier).toBe("INT-5");
    expect(issueLink(issue)).toBe("[INT-5 Slash menu](https://tasks.example/issue/INT-5)");
  });

  it("uses save_issue with a team name for Linear, and complains when no issue comes back", async () => {
    callTool.mockResolvedValue({ ok: true });
    await expect(
      createIssue("Linear", {
        title: "x",
        team: "Engineering",
        priority: 0,
        description: "more",
        assignToMe: false,
        dueDate: "2026-12-20",
      }),
    ).rejects.toThrow(/didn't say which one/);
    expect(callTool).toHaveBeenLastCalledWith("Linear", "save_issue", {
      title: "x",
      description: "more",
      dueDate: "2026-12-20",
      team: "Engineering",
    });
  });

  it("adds Triage to Task App's teams, and asks for no team when it is chosen", async () => {
    callTool.mockResolvedValueOnce([{ key: "INT", name: "Interfacer", depth: 0 }]);
    expect((await loadTeams("Task App")).map((t) => t.value)).toEqual([TRIAGE, "INT"]);
    callTool.mockResolvedValueOnce([{ name: "Engineering" }]);
    expect((await loadTeams("Linear")).map((t) => t.value)).toEqual(["Engineering"]);
    callTool.mockResolvedValue({ identifier: "TRI-1", title: "t" });
    await createIssue("Task App", {
      title: "t",
      team: TRIAGE,
      priority: 0,
      description: "",
      assignToMe: false,
      dueDate: "",
    });
    expect(callTool).toHaveBeenLastCalledWith("Task App", "create_issue", { title: "t" });
  });

  it("keeps brackets out of the link's words", () => {
    expect(issueLink({ identifier: "A-1", title: "fix [x]", url: "https://t/issue/A-1" })).toBe(
      "[A-1 fix x](https://t/issue/A-1)",
    );
  });
});
