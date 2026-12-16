import { describe, expect, it, vi } from "vitest";
import { Scheduler, type RunResult, type SchedulerDeps } from "./scheduler";
import { parseSchedule } from "./schedules";

const at = (d: number, h = 0, mi = 0) => new Date(2026, 11, d, h, mi);
const file = (cron: string, extra = "") =>
  `---\nname: "Job"\ncron: "${cron}"\n${extra}---\n\nDo the job\n`;

function setup(
  files: Record<string, string>,
  ok: RunResult = { ok: true, chat: "a/Reports/job.md", error: "" },
) {
  let clock = at(15, 8, 0);
  const store = { ...files };
  const run = vi.fn(async () => ok);
  const write = vi.fn(async (_lib: string, slug: string, text: string) => {
    store[`Schedules/${slug}.md`] = text;
  });
  const deps: SchedulerDeps = {
    now: () => clock,
    list: async () => ({
      library: "a",
      files: Object.entries(store).map(([path, text]) => ({ path, text })),
    }),
    write,
    run,
  };
  return {
    scheduler: new Scheduler(deps),
    store,
    run,
    write,
    setClock: (d: Date) => (clock = d),
  };
}

describe("the scheduler", () => {
  it("does not run a new schedule for times before it was seen, then runs it when due", async () => {
    const t = setup({ "Schedules/job.md": file("0 9 * * *") });
    expect(await t.scheduler.tick()).toBeNull();
    t.setClock(at(15, 9, 0));
    expect(await t.scheduler.tick()).toBe("Schedules/job.md");
    expect(t.run).toHaveBeenCalledTimes(1);
    const saved = parseSchedule("Schedules/job.md", t.store["Schedules/job.md"]!);
    expect(saved).toMatchObject({
      lastRun: at(15, 9, 0).toISOString(),
      lastChat: "a/Reports/job.md",
      failures: 0,
    });
    // Not again until tomorrow.
    t.setClock(at(15, 12, 0));
    expect(await t.scheduler.tick()).toBeNull();
    t.setClock(at(16, 9, 0));
    expect(await t.scheduler.tick()).toBe("Schedules/job.md");
  });

  it("runs a missed schedule once, saying how late it is", async () => {
    // Last ran Monday the 7th; the app was closed for a week of 9:00s.
    const t = setup({
      "Schedules/job.md": file("0 9 * * *", `last-run: "${at(7, 9, 0).toISOString()}"\n`),
    });
    expect(await t.scheduler.tick()).toBe("Schedules/job.md");
    expect(t.run).toHaveBeenCalledTimes(1);
    const late = (t.run.mock.calls[0] as unknown as [unknown, string, Date | null])[2];
    expect(late).toEqual(at(8, 9, 0));
    // The saved last run is now, so the missed days are not run again today.
    expect(await t.scheduler.tick()).toBeNull();
  });

  it("skips schedules that are off, invalid, empty or out of failures", async () => {
    const t = setup({
      "Schedules/off.md": file("* * * * *", "enabled: false\n"),
      "Schedules/bad.md": file("every day"),
      "Schedules/empty.md": '---\ncron: "* * * * *"\n---\n',
      "Schedules/broken.md": file("* * * * *", "failures: 3\n"),
    });
    t.setClock(at(15, 8, 0));
    await t.scheduler.tick();
    t.setClock(at(15, 8, 5));
    expect(await t.scheduler.tick()).toBeNull();
    expect(t.run).not.toHaveBeenCalled();
  });

  it("runs one at a time", async () => {
    let release!: () => void;
    const t = setup({
      "Schedules/job.md": file("* * * * *"),
      "Schedules/two.md": file("* * * * *"),
    });
    t.run.mockImplementationOnce(
      () => new Promise((r) => (release = () => r({ ok: true, chat: null, error: "" }))),
    );
    await t.scheduler.tick();
    t.setClock(at(15, 8, 1));
    const first = t.scheduler.tick();
    await vi.waitFor(() => expect(t.scheduler.running).not.toBeNull());
    expect(await t.scheduler.tick()).toBeNull();
    expect(await t.scheduler.runNow("Schedules/two.md")).toBeNull();
    release();
    await first;
    expect(t.scheduler.running).toBeNull();
  });

  it("counts failures and turns the schedule off after three in a row", async () => {
    const t = setup(
      { "Schedules/job.md": file("* * * * *") },
      { ok: false, chat: "a/x.md", error: "No answer" },
    );
    await t.scheduler.tick();
    for (let i = 1; i <= 3; i++) {
      t.setClock(at(15, 8, i));
      await t.scheduler.tick();
    }
    const s = parseSchedule("Schedules/job.md", t.store["Schedules/job.md"]!);
    expect(s).toMatchObject({ failures: 3, enabled: false, lastError: "No answer" });
    t.setClock(at(15, 8, 10));
    expect(await t.scheduler.tick()).toBeNull();
    expect(t.run).toHaveBeenCalledTimes(3);
  });

  it("treats a run that throws as a failure and keeps edits made while it ran", async () => {
    const t = setup({ "Schedules/job.md": file("* * * * *") });
    t.run.mockImplementationOnce(async () => {
      t.store["Schedules/job.md"] = t.store["Schedules/job.md"]!.replace(
        "Do the job",
        "Do the new job",
      );
      throw new Error("boom");
    });
    await t.scheduler.tick();
    t.setClock(at(15, 8, 1));
    await t.scheduler.tick();
    const s = parseSchedule("Schedules/job.md", t.store["Schedules/job.md"]!);
    expect(s).toMatchObject({ failures: 1, lastError: "boom", prompt: "Do the new job" });
  });

  it("runs a schedule now, off its time", async () => {
    const t = setup({ "Schedules/job.md": file("0 9 * * *") });
    const result = await t.scheduler.runNow("Schedules/job.md");
    expect(result?.ok).toBe(true);
    expect(t.run).toHaveBeenCalledTimes(1);
    expect(await t.scheduler.runNow("Schedules/none.md")).toBeNull();
  });

  it("starts only one run when a tick and Run now arrive together", async () => {
    const t = setup({ "Schedules/job.md": file("* * * * *") });
    await t.scheduler.tick();
    t.setClock(at(15, 8, 1));
    const [a, b] = await Promise.all([t.scheduler.tick(), t.scheduler.runNow("Schedules/job.md")]);
    expect([a, b].filter((x) => x !== null && x !== undefined)).toHaveLength(1);
    expect(t.run).toHaveBeenCalledTimes(1);
  });

  it("does not run again this session when the result could not be saved, and says why", async () => {
    const t = setup({ "Schedules/job.md": file("* * * * *") });
    t.write.mockRejectedValue(new Error("Read-only folder"));
    await t.scheduler.tick();
    t.setClock(at(15, 8, 1));
    expect(await t.scheduler.tick()).toBe("Schedules/job.md");
    t.setClock(at(15, 8, 1));
    expect(await t.scheduler.tick()).toBeNull();
    expect(t.run).toHaveBeenCalledTimes(1);
    expect(t.scheduler.problem).toContain("Read-only folder");
    // Saving works again: the note clears.
    t.write.mockResolvedValue(undefined);
    t.setClock(at(15, 8, 3));
    await t.scheduler.tick();
    expect(t.scheduler.problem).toBeNull();
  });

  it("does nothing without an agent folder", async () => {
    const scheduler = new Scheduler({
      now: () => at(15),
      list: async () => null,
      write: vi.fn(),
      run: vi.fn(),
    });
    expect(await scheduler.tick()).toBeNull();
  });
});
