import { describe, expect, it } from "vitest";
import { suggestFrom } from "./suggestion";
import type { Task } from "./taskList";

const NOW = new Date(2026, 11, 7, 10);
const task = (identifier: string, due: Date | null): Task => ({
  key: identifier,
  identifier,
  title: `Title ${identifier}`,
  due,
  scope: "",
  description: "",
  completedAt: null,
  priority: 0,
  statusType: "started",
  url: "",
  connection: "linear",
});

describe("suggestFrom", () => {
  it("suggests going through overdue issues, naming the oldest", () => {
    const s = suggestFrom(
      [task("DG-2", new Date(2026, 10, 30)), task("DG-1", new Date(2026, 10, 24))],
      NOW,
    );
    expect(s?.title).toBe("Go through the 2 issues that are overdue");
    expect(s?.detail).toContain("DG-1 Title DG-1, due Nov 24");
  });

  it("suggests planning today when nothing is overdue", () => {
    const s = suggestFrom(
      [task("DG-3", new Date(2026, 11, 7)), task("DG-4", new Date(2026, 11, 7))],
      NOW,
    );
    expect(s?.title).toBe("Plan today around the 2 issues due");
    expect(s?.detail).toContain("and 1 more");
  });

  it("has nothing to suggest otherwise", () => {
    expect(suggestFrom([task("DG-5", null), task("DG-6", new Date(2026, 11, 20))], NOW)).toBeNull();
  });
});
