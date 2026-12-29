// What the line under Home's date says: your next event, what is overdue or due today, and the
// task to do first. Read the same way the floating window's Calendar and Tasks views read them.
import {
  addDays,
  CALENDAR_TOOLS,
  eventArgs,
  eventsFrom,
  onDay,
  sortItems,
  startOfDay,
  type AgendaItem,
} from "./agenda";
import { getSettings } from "./backend";
import { parseChecklist, readChecklist } from "./checklist";
import { callTool, mapLimit, MAX_AT_ONCE, sourcesOf } from "./connectorData";
import { groupTasks, isGitHub, loadTasks, LOCAL_TASKS, readers, splitError } from "./taskList";

export interface Due {
  title: string;
  due: Date;
  priority: number;
  /** Where it opens; empty for an item of your own checklist. */
  url: string;
  checklist: boolean;
  /** The connector it came from. */
  source: string;
}

export interface Day {
  /** The day this was read for, as its start. */
  day: number;
  events: AgendaItem[];
  due: Due[];
  /** A calendar is connected, so "no more events" means something. */
  hasCalendar: boolean;
  /** There is somewhere tasks come from. */
  hasTasks: boolean;
  /** A calendar or a task app couldn't be read, so there may be more than is here. */
  eventsFailed: boolean;
  tasksFailed: boolean;
}

/** `previous` is what was shown last: a source that can't be read keeps what it had then. */
export async function loadToday(previous: Day | null = null, now = new Date()): Promise<Day> {
  const from = startOfDay(now);
  const to = addDays(from, 1);
  const [found, saved] = await Promise.all([sourcesOf(), getSettings()]);
  const sources = found ?? [];
  const strings = (v: unknown) => (Array.isArray(v) ? v.map(String) : []);
  // What you hid in the Tasks view isn't counted here either.
  const hidden = strings(saved.settings.taskSourcesHidden);
  const hiddenScopes = strings(saved.settings.taskScopesHidden);
  const before = previous?.day === from.getTime() ? previous : null;
  let eventsFailed = false;
  let tasksFailed = false;

  const calendars = sources.filter((t) => CALENDAR_TOOLS.includes(t.tool));
  const events: AgendaItem[] = [];
  await mapLimit(calendars, MAX_AT_ONCE, async (t) => {
    try {
      const result = await callTool(t.connection, t.tool, eventArgs(t.tool, from, to));
      events.push(...eventsFrom(result, t.connection, t.tool));
    } catch {
      eventsFailed = true;
      events.push(...(before?.events.filter((e) => e.source === t.connection) ?? []));
    }
  });

  const due: Due[] = [];
  // GitHub is left out: its issues have no due date.
  const apps = readers(
    sources.filter((t) => !hidden.includes(t.connection) && !isGitHub(t.connection)),
  );
  if (apps.length > 0) {
    const loaded = await loadTasks(apps);
    const failed = new Set(loaded.errors.map((line) => splitError(line).connection));
    if (failed.size > 0) {
      tasksFailed = true;
      due.push(...(before?.due.filter((d) => failed.has(d.source)) ?? []));
    }
    for (const t of loaded.tasks) {
      if (
        !t.due ||
        failed.has(t.connection) ||
        hiddenScopes.includes(`${t.connection}::${t.scope}`)
      )
        continue;
      due.push({
        title: t.title,
        due: t.due,
        priority: t.priority,
        url: t.url,
        checklist: false,
        source: t.connection,
      });
    }
  }
  let listed = false;
  if (!hidden.includes(LOCAL_TASKS)) {
    try {
      const items = parseChecklist(await readChecklist());
      listed = items.length > 0;
      for (const i of items) {
        if (i.due && !i.done) {
          due.push({
            title: i.text,
            due: i.due,
            priority: 0,
            url: "",
            checklist: true,
            source: LOCAL_TASKS,
          });
        }
      }
    } catch {
      // No chat folder yet, so there is no checklist to count.
    }
  }

  return {
    day: from.getTime(),
    events,
    due,
    hasCalendar: calendars.length > 0,
    hasTasks: apps.length > 0 || listed,
    eventsFailed,
    tasksFailed,
  };
}

/** What to say at this moment. */
export function summaryAt(day: Day, now = new Date()) {
  const today = startOfDay(now);
  const tomorrow = addDays(today, 1);
  const events = sortItems(day.events).filter((e) => e.kind === "event");
  // A timed event still to come; with none left, what is on all day.
  const next =
    events.find((e) => !e.allDay && (e.end ?? e.start) > now && e.start < tomorrow) ??
    events.find((e) => e.allDay && onDay(e, today));
  const groups = groupTasks(day.due, now);
  const overdue = groups.find((g) => g.name === "Overdue")?.tasks ?? [];
  const dueToday = groups.find((g) => g.name === "Today")?.tasks ?? [];
  return {
    next,
    overdue: overdue.length,
    dueToday: dueToday.length,
    first: overdue[0] ?? dueToday[0],
  };
}
