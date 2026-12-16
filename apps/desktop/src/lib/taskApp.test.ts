// A task app's projects as the Projects page reads them: statuses, loose reply shapes, dates.
import { describe, expect, it } from "vitest";
import { parseTaskProjects, showTargetDate, statusOf, vaultStatus } from "./taskApp";

describe("task app projects", () => {
  it("reads statuses from a word or an object, and a vault note's own words", () => {
    expect(statusOf("started")).toBe("started");
    expect(statusOf({ name: "In Progress", type: "started" })).toBe("started");
    expect(statusOf("In progress")).toBe("started");
    expect(statusOf("On hold")).toBe("paused");
    expect(statusOf("Cancelled")).toBe("canceled");
    expect(statusOf("backlog")).toBe("planned");
    expect(statusOf("mystery")).toBeUndefined();
    expect(vaultStatus("---\ntype: index\nstatus: active\n---\n# X\n")).toBe("started");
    expect(vaultStatus("---\nstatus: 'done'  # shipped\n---\n")).toBe("completed");
    expect(vaultStatus("# No frontmatter\nstatus: paused\n")).toBeUndefined();
  });

  it("reads a list, or an object holding one, and skips what has no id or name", () => {
    const item = {
      id: "p1",
      name: "Fielder",
      status: "planned",
      goal: " Find out ",
      targetDate: "2026-12-31",
      progress: 0.4,
    };
    for (const reply of [[item], { projects: [item] }, { items: [item, { name: "no id" }] }]) {
      expect(parseTaskProjects(reply)).toEqual([
        {
          id: "p1",
          name: "Fielder",
          status: "planned",
          goal: "Find out",
          targetDate: "2026-12-31",
          progress: 40,
        },
      ]);
    }
    expect(parseTaskProjects("nope")).toEqual([]);
    expect(
      parseTaskProjects({ projects: [{ id: "a", name: "A", progress: 75 }] })[0]!.progress,
    ).toBe(75);
    expect(parseTaskProjects([{ id: "a", name: "A" }])[0]!.progress).toBeUndefined();
  });

  it("tells percents from fractions over the whole reply, so 1 is not always 100%", () => {
    const at = (progress: number[]) =>
      parseTaskProjects(progress.map((p, i) => ({ id: `p${i}`, name: `P${i}`, progress: p }))).map(
        (p) => p.progress,
      );
    // Whole percents: 1 is 1%.
    expect(at([1, 40, 100])).toEqual([1, 40, 100]);
    // Fractions: 1 is done.
    expect(at([0.25, 1, 0])).toEqual([25, 100, 0]);
    // Only 0s and 1s: read as fractions.
    expect(at([0, 1])).toEqual([0, 100]);
  });

  it("shows a day as a date and anything else as given", () => {
    expect(showTargetDate("2026-12-31")).toMatch(/2026/);
    expect(showTargetDate("Q2 2026")).toBe("Q2 2026");
    expect(showTargetDate(undefined)).toBeUndefined();
  });
});
