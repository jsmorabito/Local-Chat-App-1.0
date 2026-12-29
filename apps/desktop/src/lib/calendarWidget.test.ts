// The calendar widget's event reader (examples/widgets/calendar/events.js): what each connector
// returns, turned into calendar entries. The fixtures follow the shapes the connectors' own
// documentation gives (Google's Event, Apple's EventKit server, Linear's issue fields).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

interface Item {
  id: string;
  title: string;
  start: Date;
  end: Date | null;
  allDay: boolean;
  kind: "event" | "due";
  source: string;
  url: string;
  detail: string;
}
interface Api {
  parseDate(v: unknown, dateOnly?: boolean): { date: Date; allDay: boolean } | null;
  toItem(obj: unknown, source: string, options?: { inclusiveEnd?: boolean }): Item | null;
  collect(result: unknown, source: string, options?: { inclusiveEnd?: boolean }): Item[];
  onDay(item: Item, day: Date): boolean;
  sortItems(items: Item[]): Item[];
  monthDays(year: number, month: number): Date[];
  weekDays(day: Date): Date[];
  allDayBars(items: Item[], days: Date[]): { item: Item; from: number; to: number; row: number }[];
  layoutDay(items: Item[], day: Date): { item: Item; top: number; lane: number; lanes: number }[];
  argsFor(source: { connection: string; tool: string }, from: Date, to: Date): unknown;
  optionsFor(source: { tool: string }): { inclusiveEnd: boolean; tasks: boolean };
  nextPage(
    source: { connection: string; tool: string },
    result: unknown,
  ): Record<string, string> | null;
  kindOf(source: { tool: string }): "calendar" | "tasks";
  createArgs(typed: {
    title: string;
    date: string;
    allDay: boolean;
    start: string;
    end: string;
    calendar: string;
  }): Record<string, string>;
}

const code = readFileSync(
  new URL("../../../../examples/widgets/calendar/events.js", import.meta.url),
  "utf8",
);
const api = new Function("window", `${code}; return window.CalendarEvents;`)({}) as Api;

const day = (y: number, m: number, d: number) => new Date(y, m - 1, d);

describe("parseDate", () => {
  it("reads a whole day as a local date, not a moment", () => {
    expect(api.parseDate("2026-12-25")).toEqual({ date: day(2026, 12, 25), allDay: true });
  });

  it("reads times with an offset, and local times written two ways", () => {
    const withOffset = api.parseDate("2026-12-03T09:00:00-05:00")!;
    expect(withOffset.date.getTime()).toBe(Date.parse("2026-12-03T09:00:00-05:00"));
    expect(withOffset.allDay).toBe(false);
    const a = api.parseDate("2026-12-04 14:00:00")!.date;
    const b = api.parseDate("2026-12-04T14:00:00")!.date;
    expect(a.getTime()).toBe(b.getTime());
    expect([a.getHours(), a.getDate()]).toEqual([14, 4]);
  });

  it("reads Google's { date } and { dateTime } objects", () => {
    expect(api.parseDate({ date: "2026-12-25" })!.allDay).toBe(true);
    expect(api.parseDate({ dateTime: "2026-12-03T09:00:00-05:00", timeZone: "x" })!.allDay).toBe(
      false,
    );
  });

  it("takes a midnight in UTC as that calendar date for a due date, wherever you are", () => {
    const due = api.parseDate("2026-12-08T00:00:00.000Z", true)!;
    expect(due.allDay).toBe(true);
    expect([due.date.getFullYear(), due.date.getMonth(), due.date.getDate()]).toEqual([
      2026, 11, 8,
    ]);
    // An event's midnight in UTC is a moment, so it isn't reinterpreted.
    expect(api.parseDate("2026-12-08T00:00:00.000Z", false)!.allDay).toBe(false);
  });

  it("gives nothing for what isn't a date", () => {
    for (const v of [null, undefined, "", "soon", 5, {}, { date: "nope" }]) {
      expect(api.parseDate(v), String(v)).toBeNull();
    }
  });
});

describe("Google Calendar", () => {
  const result = {
    summary: "me@example.com",
    timeZone: "America/New_York",
    events: [
      {
        id: "e1",
        summary: "Standup",
        location: "Zoom",
        status: "confirmed",
        htmlLink: "https://calendar.google.com/e1",
        start: { dateTime: "2026-12-03T09:00:00-05:00", timeZone: "America/New_York" },
        end: { dateTime: "2026-12-03T09:30:00-05:00" },
      },
      { id: "e2", summary: "Holiday", start: { date: "2026-12-25" }, end: { date: "2026-12-26" } },
      { id: "e3", summary: "Dropped", status: "cancelled", start: { date: "2026-12-07" } },
    ],
    nextPageToken: "abc",
  };

  it("reads timed and all-day events, and skips cancelled ones", () => {
    const items = api.collect(JSON.stringify(result), "Google Calendar");
    expect(items.map((i) => i.title)).toEqual(["Standup", "Holiday"]);
    expect(items[0]).toMatchObject({
      kind: "event",
      allDay: false,
      detail: "Zoom",
      url: "https://calendar.google.com/e1",
      source: "Google Calendar",
    });
    expect(items[1]).toMatchObject({ allDay: true, kind: "event" });
  });

  it("puts an all-day event on its own day only, as Google's end is the day after", () => {
    const holiday = api.collect(result, "G")[1]!;
    expect(api.onDay(holiday, day(2026, 12, 25))).toBe(true);
    expect(api.onDay(holiday, day(2026, 12, 26))).toBe(false);
    expect(api.onDay(holiday, day(2026, 12, 24))).toBe(false);
  });
});

describe("Apple Calendar", () => {
  const result = {
    provenance: { source: "apple-events", untrusted: true },
    records: [
      {
        id: "a1",
        title: "Dentist",
        startDate: "2026-12-04 14:00:00",
        endDate: "2026-12-04 15:00:00",
        startDateISO: "2026-12-04T19:00:00Z",
        endDateISO: "2026-12-04T20:00:00Z",
        timeZone: "America/New_York",
      },
      { id: "a2", title: "Retreat", startDate: "2026-12-05", endDate: "2026-12-06" },
    ],
  };

  it("reads timed and all-day events from the records", () => {
    const items = api.collect(
      result,
      "Apple Calendar",
      api.optionsFor({ tool: "calendar_events" }),
    );
    expect(items.map((i) => [i.title, i.allDay])).toEqual([
      ["Dentist", false],
      ["Retreat", true],
    ]);
    // A moment in UTC, shown as the same moment.
    expect(items[0]!.start.getTime()).toBe(Date.parse("2026-12-04T19:00:00Z"));
  });

  it("counts an all-day event's last day when Apple gives the last day, not the day after", () => {
    const [, retreat] = api.collect(result, "A", { inclusiveEnd: true });
    expect(api.onDay(retreat!, day(2026, 12, 5))).toBe(true);
    expect(api.onDay(retreat!, day(2026, 12, 6))).toBe(true);
    expect(api.onDay(retreat!, day(2026, 12, 7))).toBe(false);
  });
});

describe("issues from Linear and the Task App", () => {
  const linear = {
    issues: [
      {
        id: "LIN-1",
        title: "Ship the beta",
        dueDate: "2026-12-10",
        status: "In Progress",
        statusType: "started",
        url: "https://linear.app/x/issue/LIN-1",
      },
      { id: "LIN-2", title: "Old thing", dueDate: "2026-12-02", statusType: "completed" },
      { id: "LIN-3", title: "Cancelled thing", dueDate: "2026-12-03", status: "Canceled" },
      { id: "LIN-4", title: "No date yet", status: "Todo" },
    ],
    hasNextPage: false,
  };

  it("lists open issues that have a due date, as due dates on that day", () => {
    const items = api.collect(JSON.stringify(linear), "Linear (Fielder)");
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      title: "Ship the beta",
      kind: "due",
      allDay: true,
      url: "https://linear.app/x/issue/LIN-1",
    });
    expect(api.onDay(items[0]!, day(2026, 12, 10))).toBe(true);
    expect(api.onDay(items[0]!, day(2026, 12, 11))).toBe(false);
  });

  it("reads a task app's list with due dates stored as midnight UTC, and its other names", () => {
    const tasks = [
      {
        identifier: "TSK-46",
        title: "Update dictation",
        dueDate: "2026-12-08T00:00:00.000Z",
        status: "Backlog",
      },
      {
        identifier: "TSK-47",
        title: "Pay invoice",
        due: "2026-12-09",
        state: { name: "Todo", type: "unstarted" },
      },
      { identifier: "TSK-48", title: "Finished", dueDate: "2026-12-09", isCompleted: true },
      { identifier: "TSK-49", title: "Target date only", targetDate: "2026-12-12" },
    ];
    const items = api.collect(tasks, "Task App");
    expect(items.map((i) => [i.title, i.start.getDate()])).toEqual([
      ["Update dictation", 8],
      ["Pay invoice", 9],
      ["Target date only", 12],
    ]);
    expect(items[0]!.detail).toBe("TSK-46");
  });
});

describe("collect", () => {
  it("gives nothing for text that isn't JSON, or a result with no entries", () => {
    expect(api.collect("Not connected", "x")).toEqual([]);
    expect(api.collect("[]", "x")).toEqual([]);
    expect(api.collect({ ok: true, count: 0 }, "x")).toEqual([]);
    expect(api.collect(null, "x")).toEqual([]);
  });

  it("counts an entry once if a result repeats it", () => {
    const one = { id: "1", summary: "Once", start: { date: "2026-12-01" } };
    expect(api.collect({ a: [one], b: [one] }, "x")).toHaveLength(1);
  });

  it("finds entries however deep the connector nests them, but not forever", () => {
    const deep = { data: { calendars: [{ events: [{ summary: "Deep", start: "2026-12-01" }] }] } };
    expect(api.collect(deep, "x")).toHaveLength(1);
    let tooDeep: unknown = { summary: "Too deep", start: "2026-12-01" };
    for (let i = 0; i < 9; i++) tooDeep = { next: tooDeep };
    expect(api.collect(tooDeep, "x")).toEqual([]);
  });

  it("ignores items with no title, and items with no readable date", () => {
    expect(api.toItem({ start: "2026-12-01" }, "x")).toBeNull();
    expect(api.toItem({ summary: "No date" }, "x")).toBeNull();
    expect(api.toItem({ summary: "Bad", start: "tomorrow-ish" }, "x")).toBeNull();
    expect(api.toItem({ summary: "  ", start: "2026-12-01" }, "x")).toBeNull();
  });
});

describe("days and ordering", () => {
  it("builds whole weeks starting on Sunday", () => {
    // December 2026 starts on a Tuesday: the grid starts on Sunday 29 November, five weeks.
    const dec = api.monthDays(2026, 11);
    expect(dec).toHaveLength(35);
    expect(dec[0]).toEqual(day(2026, 11, 29));
    expect(dec[34]).toEqual(day(2027, 1, 2));
    // February 2026 starts on a Sunday and has 28 days: exactly four weeks.
    const feb = api.monthDays(2026, 1);
    expect(feb).toHaveLength(28);
    expect(feb[0]).toEqual(day(2026, 2, 1));
  });

  it("puts all-day entries first, then by time, then by title", () => {
    const mk = (title: string, hour: number | null) =>
      api.toItem(
        {
          summary: title,
          start: hour === null ? "2026-12-03" : `2026-12-03T${String(hour).padStart(2, "0")}:00:00`,
        },
        "x",
      )!;
    const sorted = api.sortItems([
      mk("Lunch", 12),
      mk("B all-day", null),
      mk("Breakfast", 8),
      mk("A all-day", null),
    ]);
    expect(sorted.map((i) => i.title)).toEqual(["A all-day", "B all-day", "Breakfast", "Lunch"]);
  });

  it("puts a multi-day timed event on each day it covers", () => {
    const trip = api.toItem(
      { summary: "Trip", start: "2026-12-03T22:00:00", end: "2026-12-05T08:00:00" },
      "x",
    )!;
    expect([2, 3, 4, 5, 6].map((d) => api.onDay(trip, day(2026, 12, d)))).toEqual([
      false,
      true,
      true,
      true,
      false,
    ]);
  });
});

describe("what to ask each connector", () => {
  const from = new Date(2026, 10, 29);
  const to = new Date(2027, 0, 3);

  it("asks Google's own server with local times and soonest first", () => {
    expect(api.argsFor({ connection: "Google Calendar", tool: "list_events" }, from, to)).toEqual({
      startTime: "2026-11-29T00:00:00",
      endTime: "2027-01-03T00:00:00",
      orderBy: "startTime",
      pageSize: 250,
    });
  });

  it("asks the community Google server with timeMin and timeMax", () => {
    expect(api.argsFor({ connection: "Google Calendar", tool: "list-events" }, from, to)).toEqual({
      calendarId: "primary",
      timeMin: "2026-11-29T00:00:00",
      timeMax: "2027-01-03T00:00:00",
    });
  });

  it("asks Apple Calendar for a read of the range", () => {
    expect(
      api.argsFor({ connection: "Apple Calendar", tool: "calendar_events" }, from, to),
    ).toEqual({
      action: "read",
      startDate: "2026-11-29",
      endDate: "2027-01-03",
    });
  });

  it("asks a connector named Linear for the user's issues with due dates, and others for a list", () => {
    const linear = api.argsFor(
      { connection: "Linear (Fielder)", tool: "list_issues" },
      from,
      to,
    ) as {
      assignee: string;
      fields: string[];
    };
    expect(linear.assignee).toBe("me");
    expect(linear.fields).toContain("dueDate");
    expect(api.argsFor({ connection: "Task App", tool: "list_issues" }, from, to)).toEqual({
      limit: 500,
    });
  });

  it("tells calendars from task lists", () => {
    expect(api.kindOf({ tool: "calendar_events" })).toBe("calendar");
    expect(api.kindOf({ tool: "list-events" })).toBe("calendar");
    expect(api.kindOf({ tool: "list_issues" })).toBe("tasks");
    expect(api.optionsFor({ tool: "calendar_events" })).toEqual({
      inclusiveEnd: true,
      tasks: false,
    });
    expect(api.optionsFor({ tool: "list_events" })).toEqual({ inclusiveEnd: false, tasks: false });
    expect(api.optionsFor({ tool: "list_issues" })).toEqual({ inclusiveEnd: false, tasks: true });
  });
});

describe("a task list is read by due date", () => {
  const tasks = { tool: "list_issues" };

  it("puts an issue on the day it is due even if it also has a start date", () => {
    const issue = {
      identifier: "TSK-1",
      title: "Write the report",
      startDate: "2026-12-01",
      dueDate: "2026-12-20",
    };
    const [item] = api.collect([issue], "Task App", api.optionsFor(tasks));
    expect(item).toMatchObject({ kind: "due", title: "Write the report" });
    expect([item!.start.getMonth(), item!.start.getDate()]).toEqual([11, 20]);
    // A calendar's items still start where they start.
    const [event] = api.collect([{ summary: "Trip", start: "2026-12-01", end: "2026-12-03" }], "G");
    expect(event!.kind).toBe("event");
  });

  it("shows nothing for an issue with a start date but no due date", () => {
    const issue = { identifier: "TSK-2", title: "Someday", startDate: "2026-12-01" };
    expect(api.collect([issue], "Task App", api.optionsFor(tasks))).toEqual([]);
  });
});

describe("what sits inside an item is not an item", () => {
  it("doesn't turn an issue's project or milestone into an entry when the issue has no date", () => {
    const issue = {
      id: "LIN-5",
      title: "No due date",
      project: { name: "Launch", startDate: "2026-12-15", targetDate: "2026-12-31" },
      milestone: { name: "Beta", targetDate: "2026-12-20" },
    };
    expect(api.collect({ issues: [issue] }, "Linear", api.optionsFor(tasks()))).toEqual([]);
    function tasks() {
      return { tool: "list_issues" };
    }
  });

  it("still looks inside a calendar's own list of events", () => {
    const result = {
      summary: "me@example.com",
      timeZone: "Europe/Zurich",
      events: [{ id: "e", summary: "Standup", start: { dateTime: "2026-12-03T09:00:00+01:00" } }],
    };
    expect(api.collect(result, "Google Calendar")).toHaveLength(1);
  });
});

describe("pages of an answer", () => {
  it("asks Google's server for the next page by its token, and stops at the last", () => {
    const g = { connection: "Google Calendar", tool: "list_events" };
    expect(api.nextPage(g, JSON.stringify({ events: [], nextPageToken: "abc" }))).toEqual({
      pageToken: "abc",
    });
    expect(api.nextPage(g, { events: [] })).toBeNull();
    expect(api.nextPage(g, { nextPageToken: "" })).toBeNull();
  });

  it("asks Linear for the next page by its cursor, only when there is one", () => {
    const l = { connection: "Linear (Fielder)", tool: "list_issues" };
    expect(api.nextPage(l, { issues: [], hasNextPage: true, cursor: "c1" })).toEqual({
      cursor: "c1",
    });
    expect(api.nextPage(l, { issues: [], hasNextPage: false, cursor: "c1" })).toBeNull();
    expect(api.nextPage(l, { issues: [], hasNextPage: true })).toBeNull();
  });

  it("doesn't page a source that doesn't say, or an answer that isn't JSON", () => {
    expect(
      api.nextPage(
        { connection: "Task App", tool: "list_issues" },
        { hasNextPage: true, cursor: "x" },
      ),
    ).toBeNull();
    expect(
      api.nextPage({ connection: "Apple Calendar", tool: "calendar_events" }, { records: [] }),
    ).toBeNull();
    expect(
      api.nextPage({ connection: "Google Calendar", tool: "list_events" }, "Not connected"),
    ).toBeNull();
    expect(api.nextPage({ connection: "Google Calendar", tool: "list_events" }, null)).toBeNull();
  });
});

describe("the week and day views", () => {
  const at = (title: string, start: string, end: string) => ({
    title,
    startDate: start,
    endDate: end,
    calendar: "Work",
  });

  it("starts a week on Sunday, across months", () => {
    const days = api.weekDays(new Date(2026, 11, 31));
    expect([days[0]!.getDate(), days[6]!.getMonth()]).toEqual([27, 0]);
  });

  it("puts entries at the same time side by side, and later ones back at full width", () => {
    const events = api;
    const items = events.collect(
      {
        records: [
          at("A", "2026-12-28T09:00:00", "2026-12-28T10:00:00"),
          at("B", "2026-12-28T09:30:00", "2026-12-28T10:30:00"),
          at("C", "2026-12-28T13:00:00", "2026-12-28T13:05:00"),
        ],
      },
      "Apple Calendar",
    );
    const laid = events.layoutDay(items, new Date(2026, 11, 28));
    expect(laid.map((e) => [e.item.title, e.top, e.lane, e.lanes])).toEqual([
      ["A", 540, 0, 2],
      ["B", 570, 1, 2],
      ["C", 780, 0, 1],
    ]);
    expect((items[0] as unknown as { calendar: string }).calendar).toBe("Work");
  });
});

describe("all-day entries in the week view", () => {
  const allDay = (title: string, startDate: string, endDate: string) => ({
    title,
    startDate,
    endDate,
    isAllDay: true,
  });

  it("draws one bar across its days, and stacks the ones that share a day", () => {
    const items = api.collect(
      {
        records: [
          allDay("Visit", "2026-12-27", "2027-01-02"),
          allDay("Holiday", "2026-12-31", "2026-12-31"),
          allDay("Later", "2027-01-02", "2027-01-02"),
        ],
      },
      "Apple Calendar",
    );
    const bars = api.allDayBars(items, api.weekDays(new Date(2026, 11, 28)));
    expect(bars.map((b) => [b.item.title, b.from, b.to, b.row])).toEqual([
      ["Visit", 0, 5, 0],
      ["Holiday", 4, 4, 1],
      ["Later", 6, 6, 0],
    ]);
  });
});

describe("making an event in Apple Calendar", () => {
  const typed = {
    title: " Dentist ",
    date: "2026-12-30",
    allDay: false,
    start: "14:00",
    end: "15:00",
    calendar: "",
  };

  it("asks for a timed event in local time, on your default calendar", () => {
    expect(api.createArgs(typed)).toEqual({
      action: "create",
      title: "Dentist",
      startDate: "2026-12-30 14:00:00",
      endDate: "2026-12-30 15:00:00",
    });
  });

  it("asks for an all-day event with dates alone, on the calendar you chose", () => {
    expect(api.createArgs({ ...typed, allDay: true, calendar: "Work" })).toEqual({
      action: "create",
      title: "Dentist",
      startDate: "2026-12-30",
      endDate: "2026-12-30",
      targetCalendar: "Work",
    });
  });

  it("says what to fix instead of asking", () => {
    expect(() => api.createArgs({ ...typed, title: "  " })).toThrow("title");
    expect(() => api.createArgs({ ...typed, date: "" })).toThrow("date");
    expect(() => api.createArgs({ ...typed, start: "" })).toThrow("start and an end");
    expect(() => api.createArgs({ ...typed, end: "14:00" })).toThrow("after the start");
  });
});
