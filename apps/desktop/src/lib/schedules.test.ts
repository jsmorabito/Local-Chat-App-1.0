import { describe, expect, it } from "vitest";
import {
  describeCron,
  dueAt,
  newScheduleText,
  nextRun,
  parseSchedule,
  slugOf,
  updateSchedule,
  validCron,
} from "./schedules";

// Dates are built from local parts so the tests pass in any time zone.
const at = (y: number, mo: number, d: number, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi);

describe("cron", () => {
  it("accepts five fields and nothing else", () => {
    for (const ok of ["0 9 * * 1", "*/15 * * * *", "0 9,17 1-15 * 1-5", "30 6 * * 7", "0 0 1 1 *"])
      expect(validCron(ok), ok).toBe(true);
    for (const bad of [
      "",
      "0 9 * *",
      "60 * * * *",
      "* 24 * * *",
      "0 0 0 * *",
      "*/0 * * * *",
      "5-1 * * * *",
      "a * * * *",
      "0 9 * * * *",
    ])
      expect(validCron(bad), bad).toBe(false);
  });

  it("finds the next time after a moment, never the moment itself", () => {
    expect(nextRun("0 9 * * *", at(2026, 12, 15, 8, 30))).toEqual(at(2026, 12, 15, 9, 0));
    expect(nextRun("0 9 * * *", at(2026, 12, 15, 9, 0))).toEqual(at(2026, 12, 16, 9, 0));
    expect(nextRun("*/15 * * * *", at(2026, 12, 15, 9, 7))).toEqual(at(2026, 12, 15, 9, 15));
  });

  it("handles weekdays, 7 as Sunday, month ends and years", () => {
    // 2026-12-15 is a Tuesday.
    expect(nextRun("0 9 * * 1", at(2026, 12, 15, 10))).toEqual(at(2026, 12, 21, 9));
    expect(nextRun("0 9 * * 7", at(2026, 12, 15, 10))).toEqual(at(2026, 12, 20, 9));
    expect(nextRun("0 9 * * 1-5", at(2026, 12, 18, 10))).toEqual(at(2026, 12, 21, 9));
    expect(nextRun("0 0 1 * *", at(2026, 12, 15))).toEqual(at(2027, 1, 1));
    expect(nextRun("0 0 29 2 *", at(2026, 12, 15))).toEqual(at(2028, 2, 29));
  });

  it("matches either the day of the month or the day of the week when both are set", () => {
    // The 20th, or any Monday: the Monday 21st comes after the 20th (a Sunday).
    expect(nextRun("0 9 20 * 1", at(2026, 12, 15, 10))).toEqual(at(2026, 12, 20, 9));
    expect(nextRun("0 9 20 * 1", at(2026, 12, 20, 10))).toEqual(at(2026, 12, 21, 9));
  });

  it("returns null for a line that never matches or isn't valid", () => {
    expect(nextRun("0 0 31 2 *", at(2026, 1, 1))).toBeNull();
    expect(nextRun("nonsense", at(2026, 1, 1))).toBeNull();
  });

  it("says common lines in words", () => {
    expect(describeCron("0 9 * * *")).toBe("Every day at 09:00");
    expect(describeCron("30 8 * * 1")).toBe("Every Monday at 08:30");
    expect(describeCron("0 9 * * 1-5")).toBe("Weekdays at 09:00");
    expect(describeCron("*/10 * * * *")).toBe("Every 10 minutes");
    expect(describeCron("5 4 1 * *")).toBe("5 4 1 * *");
  });
});

describe("a schedule file", () => {
  const file = `---
name: "Monday summary"
cron: "0 9 * * 1"
mode: accept-edits
enabled: true
custom: keep me
---

Summarize last week's chats.

Be brief.
`;

  it("reads its settings and prompt", () => {
    expect(parseSchedule("Schedules/monday-summary.md", file)).toMatchObject({
      slug: "monday-summary",
      name: "Monday summary",
      cron: "0 9 * * 1",
      mode: "accept-edits",
      enabled: true,
      lastRun: null,
      failures: 0,
      prompt: "Summarize last week's chats.\n\nBe brief.",
    });
  });

  it("falls back safely: Plan mode, on, named by its file", () => {
    const s = parseSchedule("Schedules/x.md", "---\ncron: 0 9 * * *\nmode: bypass\n---\nGo");
    expect(s).toMatchObject({
      name: "x",
      mode: "plan",
      enabled: true,
      cron: "0 9 * * *",
      prompt: "Go",
    });
    expect(parseSchedule("Schedules/y.md", "just words").prompt).toBe("just words");
    expect(parseSchedule("Schedules/z.md", "---\nenabled: false\n---\n").enabled).toBe(false);
  });

  it("updates only the keys it is given and keeps the rest", () => {
    const out = updateSchedule(file, { "last-run": "2026-12-14T14:00:00.000Z", failures: 0 });
    expect(out).toContain('last-run: "2026-12-14T14:00:00.000Z"');
    expect(out).toContain("failures: 0");
    expect(out).toContain("custom: keep me");
    expect(out).toContain("Summarize last week's chats.\n\nBe brief.");
    const again = updateSchedule(out, { "last-run": "2026-12-21T14:00:00.000Z", enabled: false });
    expect(again.match(/last-run:/g)).toHaveLength(1);
    expect(again).toContain("enabled: false");
    expect(parseSchedule("Schedules/a.md", again)).toMatchObject({
      lastRun: "2026-12-21T14:00:00.000Z",
      enabled: false,
      mode: "accept-edits",
    });
  });

  it("adds frontmatter to a file that has none, and keeps quotes and newlines out of values", () => {
    const out = updateSchedule("Just a prompt", { "last-error": 'It said "no"\nand stopped' });
    expect(out).toBe("---\nlast-error: \"It said 'no' and stopped\"\n---\n\nJust a prompt\n");
  });

  it("writes a new file that reads back", () => {
    const text = newScheduleText({
      name: 'A "big" one',
      cron: "0 9 * * *",
      mode: "plan",
      prompt: " Do it ",
    });
    expect(parseSchedule("Schedules/a.md", text)).toMatchObject({
      name: "A 'big' one",
      cron: "0 9 * * *",
      mode: "plan",
      prompt: "Do it",
    });
    expect(slugOf("Monday Summary!")).toBe("monday-summary");
  });

  it("is due after its last run, or after it was first seen", () => {
    const s = parseSchedule("Schedules/a.md", file);
    expect(dueAt(s, at(2026, 12, 15, 10))).toEqual(at(2026, 12, 21, 9));
    const ran = { ...s, lastRun: at(2026, 12, 14, 8).toISOString() };
    // 2026-12-14 is a Monday, so the run after 8:00 that day is 9:00 the same day.
    expect(dueAt(ran, at(2026, 12, 15, 10))).toEqual(at(2026, 12, 14, 9));
  });
});
