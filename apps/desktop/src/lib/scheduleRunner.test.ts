// @vitest-environment jsdom
import { clearMocks } from "@tauri-apps/api/mocks";
import { afterEach, describe, expect, it } from "vitest";
import { fakeFs } from "../test-support/fake-fs";
import { DEFAULT_SETTINGS, getSettings } from "./backend";
import type { OpenChat } from "./chats";
import type { ReplyTarget, StreamOptions } from "./streamReply";
import { runScheduled, scheduler, unattendedNote } from "./scheduleRunner";
import { parseSchedule } from "./schedules";

const schedule = parseSchedule(
  "Schedules/job.md",
  '---\nname: "Job"\ncron: "0 9 * * *"\nmode: plan\n---\n\nDo it\n',
);
const settings = {
  ...DEFAULT_SETTINGS,
  libraries: [{ id: "a", label: "Agent", path: "/a", role: "vault" as const }],
  agentLibrary: "a",
};

afterEach(() => clearMocks());

describe("running a schedule", () => {
  it("tells the model nobody is there, what it may do, and when it was late", () => {
    const plan = unattendedNote({ name: "Job", mode: "plan" }, null);
    expect(plan).toContain("No one is here");
    expect(plan).toContain("only read");
    expect(plan).not.toContain("late");
    const edits = unattendedNote({ name: "Job", mode: "accept-edits" }, new Date(2026, 11, 14, 9));
    expect(edits).toContain("read and write notes");
    expect(edits).toContain("started late because the app was closed");
  });

  it("fails with a reason, without making a chat, when there is no agent folder or provider", async () => {
    const noAgent = await runScheduled(schedule, "a", null, {
      ...settings,
      agentLibrary: undefined,
    } as never);
    expect(noAgent).toMatchObject({ ok: false, chat: null });
    expect(noAgent.error).toContain("agent folder");
    const noProvider = await runScheduled(schedule, "a", null, settings as never);
    expect(noProvider).toMatchObject({ ok: false, chat: null });
    expect(noProvider.error).toContain("provider");
  });
});

describe("a whole run", () => {
  const provider = {
    id: "p",
    label: "Local",
    preset: "generic",
    baseUrl: "http://localhost:1",
    defaultModel: "small",
    useTools: true,
  };
  const libs = [
    { id: "c", label: "Chats", path: "/c" },
    { id: "a", label: "Agent", path: "/a", role: "vault" as const },
  ];
  const prep = (extra: Record<string, unknown> = {}) => {
    const toolCalls: unknown[] = [];
    const fs = fakeFs(libs, {
      settings: { providers: [provider], agentLibrary: "a", ...extra } as never,
      tools: [
        {
          name: "get_weather",
          description: "Weather",
          inputSchema: { type: "object" },
          kind: "read",
        },
      ],
      extra: (cmd, args) => {
        if (cmd === "list_skills") return [];
        if (cmd === "tool_call") {
          toolCalls.push(args.request);
          return { status: "ok", result: "fine" };
        }
        return undefined;
      },
    });
    return { fs, toolCalls };
  };
  const streamOf = (status: string, error?: string) => {
    const seen: { key: string; target: ReplyTarget; options: StreamOptions }[] = [];
    const stream = (async (
      key: string,
      open: OpenChat,
      target: ReplyTarget,
      options: StreamOptions,
    ) => {
      seen.push({ key, target, options });
      open.chat.body.messages.push({
        role: "assistant",
        meta: { status, ...(error ? { error } : {}) },
        text: "ok",
      });
      return open;
    }) as never;
    const extras: unknown[] = [];
    const makeProvider = ((...args: unknown[]) => (extras.push(args[3]), {})) as never;
    return { seen, extras, deps: { makeProvider, stream } };
  };

  it("makes a tagged chat in the chat folder and runs it with the unattended tools and limits", async () => {
    const { toolCalls } = prep();
    const { seen, deps, extras } = streamOf("complete");
    const sched = parseSchedule(
      "Schedules/job.md",
      '---\nname: "Job"\nmode: accept-edits\nmodel: big\n---\nDo it',
    );
    const { settings } = await getSettings();
    const result = await runScheduled(sched, "a", null, settings, deps);
    expect(result.ok).toBe(true);
    expect(result.chat).toMatch(/^c\//);
    const run = seen[0]!;
    expect(run.key).toBe(result.chat);
    expect(run.target.model).toBe("big");
    expect(run.options.maxToolSteps).toBe(15);
    // Its model calls are counted as scheduled ones in the usage log.
    expect(extras[0]).toMatchObject({ purpose: "scheduled" });
    // No helper model is set here, so summaries stay with the run's own model.
    expect(run.options.helper).toBeNull();
    const context = await run.options.projectContext!();
    expect(context.text).toContain("scheduled run");
    expect(context.text).toContain("read and write notes");
    // The tools go through the gate in the unattended mode, never one the chat could ask in.
    await run.options.tools!.execute({ id: "1", name: "create_note", input: {} });
    expect((toolCalls[0] as { mode: string; chatKey: string }).mode).toBe(
      "unattended:accept-edits",
    );
    expect((toolCalls[0] as { chatKey: string }).chatKey).toBe(run.key);
  });

  it("hands the run the delegate tool and compaction only when those are turned on", async () => {
    const sched = parseSchedule("Schedules/job.md", '---\nname: "Job"\n---\nDo it');
    const names = async (run: { options: StreamOptions }) =>
      (await run.options.tools!.definitions()).map((t) => t.name);
    for (const [experimental, delegate, compaction] of [
      [{}, false, false],
      [{ subagents: true, compaction: true }, true, true],
    ] as const) {
      prep({ experimental });
      const { seen, deps } = streamOf("complete");
      const { settings } = await getSettings();
      await runScheduled(sched, "a", null, settings, deps);
      const run = seen[0]!;
      expect(run.options.compaction === true).toBe(compaction);
      expect((await names(run)).includes("delegate")).toBe(delegate);
    }
  });

  it("is a failure when the reply was stopped or did not finish, with the reason", async () => {
    prep();
    const sched = parseSchedule("Schedules/job.md", '---\nname: "Job"\n---\nDo it');
    const { settings } = await getSettings();
    const stopped = await runScheduled(sched, "a", null, settings, streamOf("stopped").deps);
    expect(stopped).toMatchObject({ ok: false });
    expect(stopped.error).toContain("too long");
    const failed = await runScheduled(
      sched,
      "a",
      null,
      settings,
      streamOf("failed", "No answer").deps,
    );
    expect(failed).toMatchObject({ ok: false, error: "No answer" });
  });

  it("fails clearly for a provider the schedule names that no longer exists", async () => {
    prep();
    const sched = parseSchedule("Schedules/job.md", "---\nprovider: gone\n---\nDo it");
    const { settings } = await getSettings();
    const result = await runScheduled(sched, "a", null, settings, streamOf("complete").deps);
    expect(result).toMatchObject({ ok: false, chat: null });
    expect(result.error).toContain('"gone"');
  });
});

describe("the scheduler", () => {
  it("doesn't even read the schedules until scheduled tasks are turned on", async () => {
    for (const on of [false, true]) {
      const asked: string[] = [];
      fakeFs([{ id: "a", label: "Agent", path: "/a", role: "vault" }], {
        settings: { agentLibrary: "a", experimental: { schedules: on } } as never,
        extra: (cmd) => {
          asked.push(cmd);
          return cmd === "list_schedules" ? [] : undefined;
        },
      });
      await scheduler.tick();
      expect(asked.includes("list_schedules"), `schedules ${on}`).toBe(on);
    }
  });
});
