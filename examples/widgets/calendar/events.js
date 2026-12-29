// Turns what each connector returns into entries for the calendar, and works out which days they
// fall on. It reads defensively: calendars and task apps name their fields differently, and some
// field names aren't documented, so it looks for the usual ones instead of expecting one shape.
//
// Two kinds of entry: an event (it has a start, maybe an end) and a due date (a task or issue that
// is due on a day). Loaded as a plain script in the widget and, for its tests, on its own.
(function (root) {
  "use strict";

  const DAY = 86400000;
  const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  const pad = (n) => String(n).padStart(2, "0");
  const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  /** Local time with no offset, which is what the calendar tools take: 2026-12-03T09:00:00. */
  const local = (d) =>
    `${ymd(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;

  /**
   * A date from what a connector gave: "2026-12-25" (a whole day), a time with or without an
   * offset, a { date } or { dateTime } object, or a Date. `dateOnly` says a midnight in UTC is a
   * calendar date (due dates are often stored that way), not a moment that falls on the evening
   * before in the Americas.
   */
  function parseDate(value, dateOnly) {
    if (value == null) return null;
    if (value instanceof Date) return isNaN(value) ? null : { date: value, allDay: false };
    if (typeof value === "object") {
      return parseDate(value.dateTime || value.date || value.dateISO || null, dateOnly);
    }
    if (typeof value !== "string") return null;
    const text = value.trim();
    let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
    if (m) return { date: new Date(+m[1], +m[2] - 1, +m[3]), allDay: true };
    if (dateOnly && (m = /^(\d{4})-(\d{2})-(\d{2})T00:00:00(?:\.0+)?Z$/.exec(text))) {
      return { date: new Date(+m[1], +m[2] - 1, +m[3]), allDay: true };
    }
    // "2026-12-03 09:00:00" is local time; the T form with no offset is too.
    const d = new Date(text.replace(/^(\d{4}-\d{2}-\d{2}) (\d)/, "$1T$2"));
    return isNaN(d) ? null : { date: d, allDay: false };
  }

  const START = ["start", "startDateISO", "startDate", "startTime", "start_time", "begin"];
  const END = ["end", "endDateISO", "endDate", "endTime", "end_time"];
  const DUE = ["dueDate", "due", "due_date", "dueAt", "targetDate", "deadline"];
  const DONE_WORDS = /^(done|completed?|canceled|cancelled|closed|resolved|duplicate)$/i;

  const firstOf = (obj, keys) => {
    for (const k of keys) if (obj[k] != null && obj[k] !== "") return obj[k];
    return null;
  };

  /** The name of a status that may be text or { name, type }. */
  function statusText(v) {
    if (v == null) return "";
    if (typeof v === "string") return v;
    return String(v.name || v.type || "");
  }

  /** Whether a task or issue is finished, however the connector says so. */
  function isDone(obj) {
    if (obj.completedAt || obj.canceledAt || obj.cancelledAt) return true;
    if (obj.isCompleted === true || obj.completed === true || obj.done === true) return true;
    const kinds = [obj.statusType, obj.stateType, statusText(obj.status && obj.status.type)];
    if (kinds.some((k) => /^(completed|canceled|cancelled)$/i.test(k || ""))) return true;
    return [statusText(obj.status), statusText(obj.state)].some((s) => DONE_WORDS.test(s.trim()));
  }

  /** An entry for the calendar from one object a connector returned, or null if it isn't one. */
  function toItem(obj, source, options) {
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return null;
    const title = obj.summary || obj.title || obj.name;
    if (typeof title !== "string" || !title.trim()) return null;
    // A task list's items are on the day they're due, even if they also have a start date.
    const startRaw = options && options.tasks ? null : firstOf(obj, START);
    const dueRaw = startRaw == null ? firstOf(obj, DUE) : null;
    const begin = parseDate(startRaw != null ? startRaw : dueRaw, startRaw == null);
    if (!begin) return null;
    const kind = startRaw != null ? "event" : "due";
    if (kind === "event" && /^cancel/i.test(String(obj.status || ""))) return null;
    if (kind === "due" && isDone(obj)) return null;
    let end = null;
    if (kind === "event") {
      const endParsed = parseDate(firstOf(obj, END), false);
      if (endParsed) {
        end = endParsed.date;
        // Some connectors give the last day of an all-day event, not the day after it.
        if (options && options.inclusiveEnd && endParsed.allDay) end = addDays(end, 1);
      }
    }
    const allDay =
      begin.allDay || obj.allDay === true || obj.isAllDay === true || obj.all_day === true;
    const detail = [obj.identifier, obj.location]
      .filter((x) => typeof x === "string" && x)
      .join(" · ");
    return {
      id: String(obj.id || obj.identifier || title) + "|" + begin.date.getTime(),
      title: title.trim(),
      start: begin.date,
      end,
      allDay,
      kind,
      source,
      url: typeof (obj.url || obj.htmlLink) === "string" ? obj.url || obj.htmlLink : "",
      detail,
      // Which calendar it is in, when the connector says (Apple Calendar does).
      calendar: typeof obj.calendar === "string" ? obj.calendar : "",
    };
  }

  /**
   * Every entry in a connector's result (JSON text or already parsed), found wherever it sits:
   * in a top-level list, under "events", "issues", "records" and so on.
   */
  function collect(result, source, options) {
    let json = result;
    if (typeof result === "string") {
      try {
        json = JSON.parse(result);
      } catch {
        return [];
      }
    }
    const out = [];
    const seen = new Set();
    (function walk(value, depth) {
      if (depth > 5 || value == null || typeof value !== "object") return;
      if (Array.isArray(value)) {
        for (const v of value) walk(v, depth + 1);
        return;
      }
      const item = toItem(value, source, options);
      if (item) {
        if (!seen.has(item.id)) {
          seen.add(item.id);
          out.push(item);
        }
        return;
      }
      // An object with a title is an item or a container (a calendar with its events). Its
      // lists are looked into; its other fields (a project, a milestone) are part of it, not
      // entries of their own.
      const titled = typeof (value.summary || value.title || value.name) === "string";
      for (const v of Object.values(value)) {
        if (titled && !Array.isArray(v)) continue;
        walk(v, depth + 1);
      }
    })(json, 0);
    return out;
  }

  /** Whether an entry falls on a day. A spanning event's end is the first moment it's over. */
  function onDay(item, day) {
    const from = startOfDay(day);
    const to = addDays(from, 1);
    if (item.end && item.end > item.start) return item.start < to && item.end > from;
    return item.start >= from && item.start < to;
  }

  /** Entries in the order a day reads: all-day first, then by time, then by title. */
  function sortItems(items) {
    return items.slice().sort((a, b) => {
      if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
      return a.start - b.start || a.title.localeCompare(b.title);
    });
  }

  /** The days of a month's grid: whole weeks from the first Sunday on or before the 1st. */
  function monthDays(year, month) {
    const first = new Date(year, month, 1);
    const from = addDays(first, -first.getDay());
    const last = new Date(year, month + 1, 0);
    const weeks = Math.ceil((first.getDay() + last.getDate()) / 7);
    return Array.from({ length: weeks * 7 }, (_, i) => addDays(from, i));
  }

  /**
   * Where a day's timed entries sit on an hour grid: minutes from midnight, and which of how many
   * side-by-side lanes, so ones at the same time don't cover each other.
   */
  function layoutDay(items, day) {
    const from = startOfDay(day);
    const minutes = (d) => (d < from ? 0 : Math.min(1440, (d - from) / 60000));
    const timed = sortItems(items.filter((it) => !it.allDay && onDay(it, day))).map((it) => {
      const top = ymd(it.start) === ymd(day) ? it.start.getHours() * 60 + it.start.getMinutes() : 0;
      const ends = it.end && it.end > it.start ? minutes(it.end) : top + 30;
      // Short ones are drawn half an hour tall, so their title can be read.
      return { item: it, top, bottom: Math.min(1440, Math.max(ends, top + 30)), lane: 0, lanes: 1 };
    });
    // Entries that overlap, directly or through others, share the width between them.
    let group = [];
    let groupEnd = 0;
    const close = () => {
      const lanes = Math.max(0, ...group.map((g) => g.lane)) + 1;
      for (const g of group) g.lanes = lanes;
      group = [];
    };
    for (const entry of timed) {
      if (entry.top >= groupEnd) close();
      const taken = new Set(group.filter((g) => g.bottom > entry.top).map((g) => g.lane));
      while (taken.has(entry.lane)) entry.lane++;
      group.push(entry);
      groupEnd = Math.max(groupEnd, entry.bottom);
    }
    close();
    return timed;
  }

  /**
   * The all-day entries of a run of days as bars: the first and last day column each one covers,
   * and the row it sits in, so an entry lasting several days is drawn once across them.
   */
  function allDayBars(items, days) {
    const rows = [];
    return sortItems(items.filter((it) => it.allDay))
      .map((item) => {
        const on = days.map((d) => onDay(item, d));
        return { item, from: on.indexOf(true), to: on.lastIndexOf(true), row: 0 };
      })
      .filter((bar) => bar.from >= 0)
      .sort((a, b) => a.from - b.from || b.to - b.from - (a.to - a.from))
      .map((bar) => {
        while (rows[bar.row] >= bar.from) bar.row++;
        rows[bar.row] = bar.to;
        return bar;
      });
  }

  /** The seven days of a day's week, from Sunday. */
  function weekDays(day) {
    const from = addDays(day, -day.getDay());
    return Array.from({ length: 7 }, (_, i) => addDays(from, i));
  }

  /** The arguments to ask a connector's tool for the entries between two days (end exclusive). */
  function argsFor(source, from, to) {
    const tool = source.tool;
    if (tool === "list_events") {
      // Google's own server: local times, soonest first.
      return { startTime: local(from), endTime: local(to), orderBy: "startTime", pageSize: 250 };
    }
    if (tool === "list-events") {
      // The community Google Calendar server.
      return { calendarId: "primary", timeMin: local(from), timeMax: local(to) };
    }
    if (tool === "calendar_events") {
      // Apple Calendar through EventKit.
      return { action: "read", startDate: ymd(from), endDate: ymd(to) };
    }
    if (/linear/i.test(source.connection)) {
      return {
        assignee: "me",
        limit: 250,
        fields: ["id", "title", "dueDate", "status", "statusType", "url", "project"],
      };
    }
    return { limit: 500 };
  }

  /** What to pass to `collect` for a source, so its entries are read the way it writes them. */
  function optionsFor(source) {
    return { inclusiveEnd: source.tool === "calendar_events", tasks: kindOf(source) === "tasks" };
  }

  /**
   * What to add to the arguments to ask for the next page of a source's answer, or null when it
   * was the last (or the connector doesn't say). Google's own server gives a token; Linear a cursor.
   */
  function nextPage(source, result) {
    let json = result;
    if (typeof result === "string") {
      try {
        json = JSON.parse(result);
      } catch {
        return null;
      }
    }
    if (!json || typeof json !== "object") return null;
    if (
      source.tool === "list_events" &&
      typeof json.nextPageToken === "string" &&
      json.nextPageToken
    ) {
      return { pageToken: json.nextPageToken };
    }
    if (
      /linear/i.test(source.connection) &&
      json.hasNextPage === true &&
      typeof json.cursor === "string"
    ) {
      return { cursor: json.cursor };
    }
    return null;
  }

  /** Whether a source can supply entries: calendars by their tools, the rest by their issues. */
  function kindOf(source) {
    return ["list_events", "list-events", "calendar_events"].includes(source.tool)
      ? "calendar"
      : "tasks";
  }

  /**
   * The arguments that make an event with Apple Calendar, from what was typed: `date` is
   * YYYY-MM-DD, `start` and `end` are HH:MM (not used for an all-day event), and `calendar` is a
   * calendar's name, or empty for your default one. Throws with what to fix.
   */
  function createArgs({ title, date, allDay, start, end, calendar }) {
    if (!title.trim()) throw new Error("Give the event a title.");
    if (!date) throw new Error("Choose a date.");
    if (!allDay) {
      if (!start || !end) throw new Error("Choose a start and an end time.");
      if (end <= start) throw new Error("The end needs to be after the start.");
    }
    return {
      action: "create",
      title: title.trim(),
      // A date with no time makes an all-day event.
      startDate: allDay ? date : `${date} ${start}:00`,
      endDate: allDay ? date : `${date} ${end}:00`,
      ...(calendar ? { targetCalendar: calendar } : {}),
    };
  }

  root.CalendarEvents = {
    createArgs,
    parseDate,
    toItem,
    collect,
    onDay,
    sortItems,
    monthDays,
    weekDays,
    layoutDay,
    allDayBars,
    argsFor,
    optionsFor,
    nextPage,
    kindOf,
    startOfDay,
    addDays,
    ymd,
    DAY,
  };
})(typeof window !== "undefined" ? window : globalThis);
