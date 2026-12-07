import { describe, expect, it } from "vitest";
import {
  collect,
  dayLabel,
  eventArgs,
  eventsFrom,
  newEventUrl,
  onDay,
  sortItems,
  timeText,
} from "./agenda";

describe("events", () => {
  it("reads Google-style and Apple-style events and drops cancelled ones", () => {
    const google = {
      items: [
        {
          id: "1",
          summary: "Standup",
          start: { dateTime: "2026-12-03T09:00:00" },
          end: { dateTime: "2026-12-03T09:15:00" },
        },
        {
          id: "2",
          summary: "Off",
          status: "cancelled",
          start: { dateTime: "2026-12-03T10:00:00" },
        },
      ],
    };
    const events = eventsFrom(google, "Google Calendar", "list_events");
    expect(events.map((e) => e.title)).toEqual(["Standup"]);
    const apple = eventsFrom(
      [{ title: "Holiday", startDate: "2026-12-24", endDate: "2026-12-24" }],
      "Apple Calendar",
      "calendar_events",
    );
    // Apple gives the last day; it covers that whole day.
    expect(onDay(apple[0]!, new Date(2026, 11, 24))).toBe(true);
    expect(onDay(apple[0]!, new Date(2026, 11, 25))).toBe(false);
  });

  it("puts all-day first and shows a due date for a task list", () => {
    const events = [
      ...eventsFrom([{ summary: "Lunch", start: "2026-12-03T12:00:00" }], "G", "list_events"),
      ...eventsFrom([{ summary: "Trip", start: "2026-12-03" }], "G", "list_events"),
    ];
    expect(sortItems(events).map((e) => e.title)).toEqual(["Trip", "Lunch"]);
    const due = collect(
      [{ title: "File taxes", identifier: "T-1", dueDate: "2026-12-03" }],
      "Task App",
      {
        tasks: true,
      },
    );
    expect(due[0]?.kind).toBe("due");
    expect(timeText(due[0]!)).toBe("All day");
  });
});

describe("asking a calendar", () => {
  it("uses each tool's own arguments", () => {
    const from = new Date(2026, 11, 3);
    const to = new Date(2026, 11, 10);
    expect(eventArgs("list_events", from, to)).toMatchObject({ startTime: "2026-12-03T00:00:00" });
    expect(eventArgs("calendar_events", from, to)).toEqual({
      action: "read",
      startDate: "2026-12-03",
      endDate: "2026-12-10",
    });
  });
  it("labels today and tomorrow", () => {
    const now = new Date(2026, 11, 3, 15);
    expect(dayLabel(new Date(2026, 11, 3), now)).toBe("Today");
    expect(dayLabel(new Date(2026, 11, 4), now)).toBe("Tomorrow");
  });
});

describe("target periods", () => {
  it("are not shown as due dates", () => {
    const items = collect(
      [{ title: "Ship it", identifier: "T-2", targetDate: "2026-12" }],
      "Task App",
      { tasks: true },
    );
    expect(items).toEqual([]);
  });
});

describe("a new event", () => {
  it("opens Google Calendar's new-event page for the day, ending the day after", () => {
    expect(newEventUrl(new Date(2026, 11, 31))).toBe(
      "https://calendar.google.com/calendar/render?action=TEMPLATE&dates=20261231/20270101",
    );
  });
});
