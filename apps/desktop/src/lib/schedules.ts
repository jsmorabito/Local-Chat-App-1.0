// Scheduled tasks (docs/decisions.md, "Scheduled tasks"). A schedule is a Markdown file in the agent
// folder's `Schedules` folder: a few settings in the frontmatter and the prompt as the body. This
// file reads and writes that text and works out when a schedule is next due; `scheduler.ts` runs
// them.

export const SCHEDULES_FOLDER = "Schedules";
/** A schedule that fails this many runs in a row turns itself off. */
export const MAX_FAILURES = 3;

export type ScheduleMode = "plan" | "accept-edits";

export interface Schedule {
  /** `Schedules/<slug>.md` in the agent folder. */
  path: string;
  /** The file's name without `.md`; what `writeSchedule` and `deleteSchedule` take. */
  slug: string;
  name: string;
  cron: string;
  mode: ScheduleMode;
  enabled: boolean;
  provider: string | null;
  model: string | null;
  /** When the last run started (an ISO time), if it has run. */
  lastRun: string | null;
  /** The chat file of the last run, as `<library id>/<path>`. */
  lastChat: string | null;
  /** Why the last run failed; empty when it didn't. */
  lastError: string;
  /** Failed runs in a row. */
  failures: number;
  prompt: string;
}

const unquote = (v: string) => {
  const t = v.trim();
  const q = t[0];
  return (q === '"' || q === "'") && t.length >= 2 && t.endsWith(q) ? t.slice(1, -1) : t;
};

/** The frontmatter lines (`key: value`) and the text after them. */
function split(text: string): { fields: Map<string, string>; body: string } {
  const clean = text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  const fields = new Map<string, string>();
  if (!clean.startsWith("---\n")) return { fields, body: clean.trim() };
  const end = clean.indexOf("\n---", 4);
  if (end < 0) return { fields, body: clean.trim() };
  for (const line of clean.slice(4, end).split("\n")) {
    const m = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line);
    if (m) fields.set(m[1]!, unquote(m[2]!));
  }
  const rest = clean.slice(end + 4);
  return { fields, body: rest.replace(/^[^\n]*\n?/, "").trim() };
}

/** Reads a schedule file. A schedule with no readable cron line is kept, and never runs. */
export function parseSchedule(path: string, text: string): Schedule {
  const { fields, body } = split(text);
  const slug = path.split("/").at(-1)?.replace(/\.md$/i, "") ?? path;
  const mode = fields.get("mode") === "accept-edits" ? "accept-edits" : "plan";
  const failures = Number.parseInt(fields.get("failures") ?? "0", 10);
  return {
    path,
    slug,
    name: fields.get("name")?.trim() || slug,
    cron: (fields.get("cron") ?? "").trim().replace(/\s+/g, " "),
    mode,
    enabled: (fields.get("enabled") ?? "true").toLowerCase() !== "false",
    provider: fields.get("provider")?.trim() || null,
    model: fields.get("model")?.trim() || null,
    lastRun: fields.get("last-run")?.trim() || null,
    lastChat: fields.get("last-chat")?.trim() || null,
    lastError: fields.get("last-error")?.trim() ?? "",
    failures: Number.isFinite(failures) && failures > 0 ? failures : 0,
    prompt: body,
  };
}

/** A value on one line, safe inside double quotes. */
const oneLine = (v: string) => v.replace(/\s+/g, " ").replace(/"/g, "'").trim();

/** The settings a run changes, as frontmatter keys. Anything else in the file is left alone. */
export type ScheduleUpdate = Partial<{
  enabled: boolean;
  "last-run": string;
  "last-chat": string;
  "last-error": string;
  failures: number;
}>;

/**
 * The file's text with some frontmatter keys changed or added. Other keys, their order and the
 * prompt stay as they were, so a schedule edited in Obsidian keeps what was written there.
 */
export function updateSchedule(text: string, patch: ScheduleUpdate): string {
  const clean = text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  const lines = clean.startsWith("---\n") && clean.indexOf("\n---", 4) > 0 ? null : [];
  const end = lines ? -1 : clean.indexOf("\n---", 4);
  const head = lines ? [] : clean.slice(4, end).split("\n");
  const tail = lines ? clean : clean.slice(end);
  const render = (key: string, value: string | number | boolean) =>
    typeof value === "string" ? `${key}: "${oneLine(value)}"` : `${key}: ${value}`;
  const pending = new Map<string, string | number | boolean>(Object.entries(patch));
  const out = head.map((line) => {
    const key = /^([A-Za-z][\w-]*):/.exec(line)?.[1];
    if (key && pending.has(key)) {
      const next = render(key, pending.get(key)!);
      pending.delete(key);
      return next;
    }
    return line;
  });
  for (const [key, value] of pending) out.push(render(key, value));
  return lines
    ? `---\n${out.join("\n")}\n---\n\n${tail.trim()}\n`
    : `---\n${out.join("\n")}${tail}`;
}

/** The text of a new schedule. */
export function newScheduleText(s: {
  name: string;
  cron: string;
  mode: ScheduleMode;
  prompt: string;
}): string {
  return `---\nname: "${oneLine(s.name)}"\ncron: "${oneLine(s.cron)}"\nmode: ${s.mode}\nenabled: true\n---\n\n${s.prompt.trim()}\n`;
}

/** A file name for a schedule, the same way the backend makes one. */
export function slugOf(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/, "");
}

// ── Cron ────────────────────────────────────────────────────────────────────────────────

interface Field {
  /** Allowed values. */
  has: boolean[];
  // The field was a plain star, which matters for day-of-month and day-of-week.
  any: boolean;
}

function parseField(text: string, lo: number, hi: number): Field | null {
  const has = new Array<boolean>(hi + 1).fill(false);
  let any = false;
  for (const part of text.split(",")) {
    const [range = "", stepText] = part.split("/");
    const step = stepText === undefined ? 1 : Number(stepText);
    if (!Number.isInteger(step) || step < 1) return null;
    let from: number;
    let to: number;
    if (range === "*") {
      from = lo;
      to = hi;
      if (stepText === undefined || step === 1) any = true;
    } else {
      const [a, b] = range.split("-");
      from = Number(a);
      to = b === undefined ? (stepText === undefined ? from : hi) : Number(b);
      if (!/^\d+$/.test(a ?? "") || (b !== undefined && !/^\d+$/.test(b))) return null;
    }
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < lo || to > hi || from > to)
      return null;
    for (let v = from; v <= to; v += step) has[v] = true;
  }
  return { has, any };
}

interface Cron {
  minute: Field;
  hour: Field;
  dom: Field;
  month: Field;
  dow: Field;
}

/** Five fields: minute hour day-of-month month day-of-week (0 or 7 is Sunday). Null if invalid. */
export function parseCron(text: string): Cron | null {
  const f = text.trim().split(/\s+/);
  if (f.length !== 5) return null;
  const minute = parseField(f[0]!, 0, 59);
  const hour = parseField(f[1]!, 0, 23);
  const dom = parseField(f[2]!, 1, 31);
  const month = parseField(f[3]!, 1, 12);
  const dow = parseField(f[4]!, 0, 7);
  if (!minute || !hour || !dom || !month || !dow) return null;
  // 7 is Sunday too.
  if (dow.has[7]) dow.has[0] = true;
  return { minute, hour, dom, month, dow };
}

export const validCron = (text: string) => parseCron(text) !== null;

/**
 * The first time after `after` that the schedule matches, in this computer's time, or null for a
 * line that never matches (such as 31 February) or isn't valid. As in cron, when both the day of
 * the month and the day of the week are restricted, either one matching is enough.
 */
export function nextRun(cronText: string, after: Date): Date | null {
  const cron = parseCron(cronText);
  if (!cron) return null;
  const t = new Date(after.getTime());
  t.setSeconds(0, 0);
  t.setMinutes(t.getMinutes() + 1);
  const limit = after.getTime() + 5 * 366 * 24 * 60 * 60 * 1000;
  while (t.getTime() <= limit) {
    if (!cron.month.has[t.getMonth() + 1]) {
      // Skip to the first of next month.
      t.setMonth(t.getMonth() + 1, 1);
      t.setHours(0, 0, 0, 0);
      continue;
    }
    const domOk = cron.dom.has[t.getDate()];
    const dowOk = cron.dow.has[t.getDay()];
    const dayOk =
      !cron.dom.any && !cron.dow.any
        ? domOk || dowOk
        : !cron.dom.any
          ? domOk
          : !cron.dow.any
            ? dowOk
            : true;
    if (!dayOk) {
      t.setDate(t.getDate() + 1);
      t.setHours(0, 0, 0, 0);
      continue;
    }
    if (!cron.hour.has[t.getHours()]) {
      t.setHours(t.getHours() + 1, 0, 0, 0);
      continue;
    }
    if (!cron.minute.has[t.getMinutes()]) {
      t.setMinutes(t.getMinutes() + 1);
      continue;
    }
    return t;
  }
  return null;
}

/** When a schedule is due next: after its last run, or after `since` if it hasn't run. */
export function dueAt(s: Schedule, since: Date): Date | null {
  const last = s.lastRun ? new Date(s.lastRun) : null;
  return nextRun(s.cron, last && !Number.isNaN(last.getTime()) ? last : since);
}

/** A cron line in words for the common shapes, otherwise the line itself. */
export function describeCron(cron: string): string {
  const f = cron.trim().split(/\s+/);
  if (f.length !== 5 || !validCron(cron)) return cron;
  const [m, h, dom, mon, dow] = f as [string, string, string, string, string];
  const time =
    /^\d+$/.test(m) && /^\d+$/.test(h) ? `${h.padStart(2, "0")}:${m.padStart(2, "0")}` : null;
  if (/^\*\/\d+$/.test(m) && h === "*" && dom === "*" && mon === "*" && dow === "*")
    return `Every ${m.slice(2)} minutes`;
  if (time && dom === "*" && mon === "*" && dow === "*") return `Every day at ${time}`;
  const names = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  if (time && dom === "*" && mon === "*" && /^[0-7]$/.test(dow))
    return `Every ${names[Number(dow) % 7]} at ${time}`;
  if (time && dom === "*" && mon === "*" && dow === "1-5") return `Weekdays at ${time}`;
  return cron;
}
