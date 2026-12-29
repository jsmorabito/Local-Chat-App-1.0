import { describe, expect, it } from "vitest";
import type { AgendaItem } from "./agenda";
import { summaryAt, type Day } from "./today";

const at = (day: number, hour = 0) => new Date(2026, 11, day, hour);
const event = (title: string, start: Date, end: Date, allDay = false): AgendaItem => ({
  id: title,
  title,
  start,
  end,
  allDay,
  kind: "event",
  source: "Calendar",
  url: "",
  detail: "",
});
const due = (title: string, day: number, priority = 0) => ({
  title,
  due: at(day),
  priority,
  url: "",
  checklist: false,
  source: "Task App",
});

const day: Day = {
  day: at(28).getTime(),
  events: [
    event("Holiday", at(28), at(29), true),
    event("Review", at(28, 15), at(28, 16)),
    event("Standup", at(28, 9), at(28, 10)),
  ],
  due: [due("Later", 30), due("Today low", 28, 4), due("Today high", 28, 2), due("Late", 26)],
  hasCalendar: true,
  hasTasks: true,
  eventsFailed: false,
  tasksFailed: false,
};

describe("the Today line", () => {
  it("names the next event that hasn't ended, and counts what is due", () => {
    const summary = summaryAt(day, at(28, 11));
    expect(summary.next?.title).toBe("Review");
    expect(summary).toMatchObject({ overdue: 1, dueToday: 2 });
    expect(summary.first?.title).toBe("Late");
  });

  it("names an all-day event once no timed one is left", () => {
    expect(summaryAt(day, at(28, 17)).next?.title).toBe("Holiday");
  });

  it("keeps an event while it is on, and drops it when it ends", () => {
    expect(summaryAt(day, at(28, 9)).next?.title).toBe("Standup");
    const timed = { ...day, events: day.events.filter((e) => !e.allDay) };
    expect(summaryAt(timed, at(28, 17)).next).toBeUndefined();
  });
});
