import { describe, expect, it } from "vitest";
import type { Issue } from "./projectIssues";
import { issueLinksFor, nextIssue, taskTarget } from "./projectSummary";
import type { LoadedProject } from "./projects";

const issue = (title: string, state: Issue["state"], priority = 0, due?: number) =>
  ({ title, state, priority, due: due ? new Date(2026, 11, due) : null }) as Issue;

describe("the next task", () => {
  it("is one in progress, then the most urgent, then the one due soonest", () => {
    const todo = issue("todo urgent", "unstarted", 1);
    expect(nextIssue([todo, issue("doing", "started", 4)])?.title).toBe("doing");
    expect(nextIssue([issue("none", "unstarted"), issue("low", "unstarted", 4)])?.title).toBe(
      "low",
    );
    expect(
      nextIssue([issue("later", "backlog", 2, 30), issue("sooner", "backlog", 2, 29)])?.title,
    ).toBe("sooner");
    expect(nextIssue([])).toBeUndefined();
  });
});

describe("where a new task goes", () => {
  const project = { taskAppTeam: "t1", taskAppProject: "p1" } as LoadedProject;
  const found = {
    teams: [{ id: "t1", name: "Team", connection: "Task App" }],
    projects: [{ id: "p1", name: "P", status: "started" as const, connection: "Task App" }],
    sources: { github: [], linear: [] },
  };

  it("is the linked project before the team, and nowhere without either", () => {
    expect(taskTarget(issueLinksFor(project, found))).toMatchObject({ kind: "project", id: "p1" });
    expect(taskTarget(issueLinksFor({ taskAppTeam: "t1" } as LoadedProject, found))?.kind).toBe(
      "team",
    );
    expect(taskTarget(issueLinksFor({} as LoadedProject, found))).toBeUndefined();
  });
});
