// Runs the scheduled tasks while the app is open (docs/decisions.md, "Scheduled tasks"). Every half
// minute it looks at the schedules in the agent folder and starts the one that is due, if no
// other is running. A schedule that was due while the app was closed runs once when it opens, not
// once for every time it missed. The state lives in each schedule's own file (`last-run`,
// `failures`), so nothing is lost when the app quits.
import {
  MAX_FAILURES,
  dueAt,
  parseSchedule,
  updateSchedule,
  validCron,
  type Schedule,
  type ScheduleUpdate,
} from "./schedules";

export interface RunResult {
  ok: boolean;
  /** The run's chat, as `<library id>/<path>`. */
  chat: string | null;
  error: string;
}

export interface SchedulerDeps {
  now(): Date;
  /** The agent folder's schedules, or null when there is no agent folder. */
  list(): Promise<{ library: string; files: { path: string; text: string }[] } | null>;
  /** Writes a schedule's file (a plain slug and the whole text). */
  write(library: string, slug: string, text: string): Promise<void>;
  run(schedule: Schedule, library: string, lateSince: Date | null): Promise<RunResult>;
}

/** A run that starts this long after it was due says it was late. */
const LATE_AFTER_MS = 2 * 60 * 1000;

export class Scheduler {
  private firstSeen = new Map<string, Date>();
  private current: string | null = null;
  /** Set before anything is awaited, so two triggers can't both start a run. */
  private busy = false;
  /** When each schedule last started in this session, so a failed save can't make it run again. */
  private ranAt = new Map<string, Date>();
  /** Why the last run's result couldn't be saved into the schedule's file, if it couldn't. */
  problem: string | null = null;
  private listeners = new Set<() => void>();

  constructor(private deps: SchedulerDeps) {}

  /** The schedule running now, by path. */
  get running(): string | null {
    return this.current;
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private changed() {
    for (const fn of this.listeners) fn();
  }

  /** Starts the earliest schedule that is due, if nothing is running. Returns its path. */
  async tick(): Promise<string | null> {
    if (this.busy) return null;
    this.busy = true;
    try {
      return await this.pickAndRun();
    } finally {
      this.busy = false;
    }
  }

  private async pickAndRun(): Promise<string | null> {
    const found = await this.deps.list();
    if (!found) return null;
    const now = this.deps.now();
    let best: { s: Schedule; due: Date } | null = null;
    for (const file of found.files) {
      const parsed = parseSchedule(file.path, file.text);
      // A start this session counts even if its result couldn't be written to the file.
      const ran = this.ranAt.get(parsed.path);
      const s =
        ran && (!parsed.lastRun || ran > new Date(parsed.lastRun))
          ? { ...parsed, lastRun: ran.toISOString() }
          : parsed;
      if (!s.enabled || s.failures >= MAX_FAILURES || !s.prompt || !validCron(s.cron)) continue;
      // A schedule not seen before starts counting from now, so it doesn't run for the past.
      const since = this.firstSeen.get(s.path) ?? now;
      this.firstSeen.set(s.path, since);
      const due = dueAt(s, since);
      if (due && due <= now && (!best || due < best.due)) best = { s, due };
    }
    if (!best) return null;
    await this.start(best.s, found.library, best.due);
    return best.s.path;
  }

  /** Runs one schedule now, whatever its time; refused while another is running. */
  async runNow(path: string): Promise<RunResult | null> {
    if (this.busy) return null;
    this.busy = true;
    try {
      const found = await this.deps.list();
      const file = found?.files.find((f) => f.path === path);
      if (!found || !file) return null;
      return await this.start(parseSchedule(file.path, file.text), found.library, null);
    } finally {
      this.busy = false;
    }
  }

  private async start(s: Schedule, library: string, due: Date | null): Promise<RunResult> {
    this.current = s.path;
    this.changed();
    const startedAt = this.deps.now();
    this.ranAt.set(s.path, startedAt);
    const late = due && startedAt.getTime() - due.getTime() > LATE_AFTER_MS ? due : null;
    let result: RunResult;
    try {
      result = await this.deps.run(s, library, late);
    } catch (e) {
      result = { ok: false, chat: null, error: e instanceof Error ? e.message : String(e) };
    }
    try {
      await this.record(s, library, startedAt, result);
      this.problem = null;
    } catch (e) {
      this.problem = `The result of "${s.name}" couldn't be saved in its file: ${e instanceof Error ? e.message : String(e)}`;
    } finally {
      this.current = null;
      this.changed();
    }
    return result;
  }

  /** Writes the result into the schedule's file, reading it again first so edits aren't lost. */
  private async record(s: Schedule, library: string, startedAt: Date, result: RunResult) {
    const found = await this.deps.list();
    const file = found?.files.find((f) => f.path === s.path);
    if (!file) return;
    const failures = result.ok ? 0 : parseSchedule(file.path, file.text).failures + 1;
    const patch: ScheduleUpdate = {
      "last-run": startedAt.toISOString(),
      "last-chat": result.chat ?? "",
      "last-error": result.ok ? "" : result.error,
      failures,
      ...(failures >= MAX_FAILURES ? { enabled: false } : {}),
    };
    await this.deps.write(library, s.slug, updateSchedule(file.text, patch));
  }
}
