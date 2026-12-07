// Turns what calendars and task apps return into a day's agenda. A TypeScript port of the parts
// of examples/widgets/calendar/events.js the floating window needs. Connectors name their fields
// differently, so it looks for the usual names instead of expecting one shape.

export interface AgendaItem {
  id: string;
  title: string;
  start: Date;
  end: Date | null;
  allDay: boolean;
  /** An event on a calendar, or a task that is due that day. */
  kind: "event" | "due";
  source: string;
  url: string;
  detail: string;
  /** An item of your own checklist, opened in the app rather than at an address. */
  checklist?: boolean;
}

export const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
export const addDays = (d: Date, n: number) =>
  new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const pad = (n: number) => String(n).padStart(2, "0");
export const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** Local time with no offset, which is what the calendar tools take. */
const local = (d: Date) => `${ymd(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}:00`;

type Parsed = { date: Date; allDay: boolean };

/** A date from what a connector gave: a day, a time, a { date } or { dateTime } object. */
export function parseDate(value: unknown, dateOnly = false): Parsed | null {
  if (value == null) return null;
  if (typeof value === "object") {
    const o = value as Record<string, unknown>;
    return parseDate(o.dateTime || o.date || o.dateISO || null, dateOnly);
  }
  if (typeof value !== "string") return null;
  const text = value.trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (m) return { date: new Date(+m[1]!, +m[2]! - 1, +m[3]!), allDay: true };
  // Due dates are often stored as midnight UTC; that is a calendar day, not an evening before.
  if (dateOnly && (m = /^(\d{4})-(\d{2})-(\d{2})T00:00:00(?:\.0+)?Z$/.exec(text))) {
    return { date: new Date(+m[1]!, +m[2]! - 1, +m[3]!), allDay: true };
  }
  const d = new Date(text.replace(/^(\d{4}-\d{2}-\d{2}) (\d)/, "$1T$2"));
  return isNaN(d.getTime()) ? null : { date: d, allDay: false };
}

const START = ["start", "startDateISO", "startDate", "startTime", "start_time", "begin"];
const END = ["end", "endDateISO", "endDate", "endTime", "end_time"];
// Not `targetDate`: the Task App uses it for a month, quarter or year ("2026-12", "2026-Q1"),
// which is not a day.
export const DUE = ["dueDate", "due", "due_date", "dueAt", "deadline"];
const DONE_WORDS = /^(done|completed?|canceled|cancelled|closed|resolved|duplicate)$/i;

export function firstOf(obj: Record<string, unknown>, keys: string[]): unknown {
  for (const k of keys) if (obj[k] != null && obj[k] !== "") return obj[k];
  return null;
}

function statusText(v: unknown): string {
  if (v == null) return "";
  if (typeof v === "string") return v;
  const o = v as Record<string, unknown>;
  return String(o.name || o.type || "");
}

/** Whether a task or issue is finished, however the connector says so. */
export function isDone(obj: Record<string, unknown>): boolean {
  if (obj.completedAt || obj.canceledAt || obj.cancelledAt) return true;
  if (obj.isCompleted === true || obj.completed === true || obj.done === true) return true;
  const status = obj.status as Record<string, unknown> | string | undefined;
  const kinds = [
    obj.statusType,
    obj.stateType,
    typeof status === "object" ? status?.type : undefined,
    typeof obj.state === "object" ? (obj.state as Record<string, unknown> | null)?.type : undefined,
  ];
  if (kinds.some((k) => /^(completed|canceled|cancelled)$/i.test(String(k ?? "")))) return true;
  return [statusText(obj.status), statusText(obj.state)].some((s) => DONE_WORDS.test(s.trim()));
}

interface Options {
  inclusiveEnd?: boolean;
  tasks?: boolean;
}

function toItem(obj: unknown, source: string, options: Options): AgendaItem | null {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return null;
  const o = obj as Record<string, unknown>;
  const title = o.summary || o.title || o.name;
  if (typeof title !== "string" || !title.trim()) return null;
  const startRaw = options.tasks ? null : firstOf(o, START);
  const dueRaw = startRaw == null ? firstOf(o, DUE) : null;
  const begin = parseDate(startRaw ?? dueRaw, startRaw == null);
  if (!begin) return null;
  const kind = startRaw != null ? "event" : "due";
  if (kind === "event" && /^cancel/i.test(String(o.status ?? ""))) return null;
  if (kind === "due" && isDone(o)) return null;
  let end: Date | null = null;
  if (kind === "event") {
    const parsed = parseDate(firstOf(o, END));
    if (parsed) {
      end = parsed.date;
      if (options.inclusiveEnd && parsed.allDay) end = addDays(end, 1);
    }
  }
  const allDay = begin.allDay || o.allDay === true || o.isAllDay === true || o.all_day === true;
  const link = o.url || o.htmlLink;
  return {
    id: `${String(o.id || o.identifier || title)}|${begin.date.getTime()}`,
    title: title.trim(),
    start: begin.date,
    end,
    allDay,
    kind,
    source,
    url: typeof link === "string" ? link : "",
    detail: [o.identifier, o.location].filter((x) => typeof x === "string" && x).join(" · "),
  };
}

/** Every entry in a connector's result (parsed JSON), wherever it sits in the answer. */
export function collect(result: unknown, source: string, options: Options = {}): AgendaItem[] {
  const out: AgendaItem[] = [];
  const seen = new Set<string>();
  const walk = (value: unknown, depth: number) => {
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
    const o = value as Record<string, unknown>;
    const titled = typeof (o.summary || o.title || o.name) === "string";
    for (const v of Object.values(o)) {
      if (titled && !Array.isArray(v)) continue;
      walk(v, depth + 1);
    }
  };
  walk(result, 0);
  return out;
}

/** Whether an entry falls on a day. A spanning event's end is the first moment it's over. */
export function onDay(item: AgendaItem, day: Date): boolean {
  const from = startOfDay(day);
  const to = addDays(from, 1);
  if (item.end && item.end > item.start) return item.start < to && item.end > from;
  return item.start >= from && item.start < to;
}

/** All-day first, then by time, then by title. */
export function sortItems(items: AgendaItem[]): AgendaItem[] {
  return items.slice().sort((a, b) => {
    if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
    return a.start.getTime() - b.start.getTime() || a.title.localeCompare(b.title);
  });
}

/** Google Calendar's new-event page for a whole day (the end date is the day after). */
export function newEventUrl(day: Date): string {
  const compact = (d: Date) => ymd(d).replaceAll("-", "");
  return `https://calendar.google.com/calendar/render?action=TEMPLATE&dates=${compact(day)}/${compact(addDays(day, 1))}`;
}

export const CALENDAR_TOOLS = ["list_events", "list-events", "calendar_events"];

/** The arguments to ask a calendar tool for the entries between two days (end exclusive). */
export function eventArgs(tool: string, from: Date, to: Date): Record<string, unknown> {
  if (tool === "list_events") {
    return { startTime: local(from), endTime: local(to), orderBy: "startTime", pageSize: 250 };
  }
  if (tool === "list-events")
    return { calendarId: "primary", timeMin: local(from), timeMax: local(to) };
  return { action: "read", startDate: ymd(from), endDate: ymd(to) };
}

/** Events for the days from `from` up to `to`, from one calendar source. */
export function eventsFrom(result: unknown, source: string, tool: string): AgendaItem[] {
  return collect(result, source, { inclusiveEnd: tool === "calendar_events" });
}

/** Whether `when` is today, tomorrow, or another day, as a short label. */
export function dayLabel(day: Date, now: Date = new Date()): string {
  const diff = Math.round((startOfDay(day).getTime() - startOfDay(now).getTime()) / 86400000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Tomorrow";
  return day.toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" });
}

export function timeText(item: AgendaItem): string {
  if (item.allDay) return "All day";
  const fmt = (d: Date) => d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  return item.end && item.end > item.start
    ? `${fmt(item.start)} – ${fmt(item.end)}`
    : fmt(item.start);
}
