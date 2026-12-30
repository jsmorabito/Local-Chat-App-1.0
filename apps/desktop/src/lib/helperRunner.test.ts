// @vitest-environment jsdom
import { clearMocks } from "@tauri-apps/api/mocks";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeFs } from "../test-support/fake-fs";
import { getSettings } from "./backend";
import { createChatFile, type OpenChat } from "./chats";
import { helperNote, helperRunnerFor } from "./helperRunner";
import { HELPER_TIMEOUT_MS } from "./subagent";
import type { ReplyTarget, StreamOptions } from "./streamReply";

afterEach(() => clearMocks());

const provider = {
  id: "p",
  label: "Local",
  preset: "generic",
  baseUrl: "http://localhost:1",
  defaultModel: "small",
  useTools: true,
};

async function setup(limited = false, codeFolder?: string) {
  const toolCalls: { mode: string; chatKey: string }[] = [];
  const shared: Record<string, unknown>[] = [];
  const fs = fakeFs([{ id: "c", label: "Chats", path: "/c" }], {
    settings: { providers: [provider] } as never,
    extra: (cmd, args) => {
      if (cmd === "list_skills") return [];
      if (cmd === "code_folder_info") return null;
      if (cmd === "share_approvals") {
        shared.push(args);
        return null;
      }
      if (cmd === "tool_call") {
        toolCalls.push(args.request as never);
        return { status: "ok", result: "fine" };
      }
      return undefined;
    },
  });
  const { settings } = await getSettings();
  // The chat that delegates: its folder limits are read from its file.
  const made = await createChatFile("c", {
    title: "Main",
    folder: "Notes/Project",
    ...(limited ? { folders: ["c"] } : {}),
    ...(codeFolder !== undefined ? { codeFolder } : {}),
  });
  return { fs, toolCalls, shared, settings, config: settings.providers[0]!, parent: made.ref };
}

const streamOf = (status: string, text = "The answer.", error?: string) => {
  const seen: { key: string; target: ReplyTarget; options: StreamOptions; open: OpenChat }[] = [];
  const stream = (async (
    key: string,
    open: OpenChat,
    target: ReplyTarget,
    options: StreamOptions,
  ) => {
    seen.push({ key, target, options, open });
    open.chat.body.messages.push({
      role: "assistant",
      meta: { status, ...(error ? { error } : {}) },
      text,
    });
    return open;
  }) as never;
  return { seen, deps: { makeProvider: (() => ({})) as never, stream } };
};

describe("running a helper", () => {
  it("makes a tagged chat next to its parent that starts from the task alone", async () => {
    const { settings, config, parent } = await setup();
    const { seen, deps } = streamOf("complete");
    const run = helperRunnerFor({ parent, mode: "manual", config, model: "small", settings }, deps);
    const result = await run("Read the Apollo notes and list open questions");
    expect(result).toMatchObject({ ok: true, text: "The answer." });
    expect(result.chat).toMatch(/^c\/Notes\/Project\//);
    const { open, options, target } = seen[0]!;
    const chat = open.chat;
    expect(chat.frontmatter.fields.tags).toContain("subagent");
    expect(chat.body.messages[0]).toMatchObject({
      role: "user",
      text: "Read the Apollo notes and list open questions",
    });
    expect(chat.frontmatter.fields.permissionMode).toBe("plan");
    expect(target.model).toBe("small");
    expect(options.maxToolSteps).toBe(10);
    expect((await options.projectContext!()).text).toContain("You are a helper");
  });

  it("sends its tool calls to the gate in an unattended mode no wider than the parent's", async () => {
    const { settings, config, toolCalls, parent } = await setup();
    for (const [parentMode, expected] of [
      ["manual", "unattended:plan"],
      ["accept-edits", "unattended:accept-edits"],
      ["bypass", "unattended:accept-edits"],
    ] as const) {
      const { seen, deps } = streamOf("complete");
      await helperRunnerFor(
        { parent, mode: parentMode, config, model: "small", settings },
        deps,
      )("task");
      await seen[0]!.options.tools!.execute({ id: "1", name: "read_note", input: {} });
      expect(toolCalls.at(-1)!.mode).toBe(expected);
      expect(toolCalls.at(-1)!.chatKey).toBe(seen[0]!.key);
      // A helper can't hand its own work on.
      const names = (await seen[0]!.options.tools!.definitions()).map((d) => d.name);
      expect(names).not.toContain("delegate");
    }
  });

  it("fails with the reason, keeping what the helper had written", async () => {
    const { settings, config, parent } = await setup();
    const run = (status: string, error?: string) =>
      helperRunnerFor(
        { parent, mode: "manual", config, model: "small", settings },
        streamOf(status, "Half an answer", error).deps,
      )("task");
    const stopped = await run("stopped");
    expect(stopped.ok).toBe(false);
    expect(stopped.text).toContain("took too long");
    expect(stopped.text).toContain("Half an answer");
    expect(await run("failed", "No answer")).toMatchObject({ ok: false });
    expect((await run("failed", "No answer")).text).toContain("No answer");
  });

  it("says so when the helper finishes without writing anything", async () => {
    const { settings, config, parent } = await setup();
    const result = await helperRunnerFor(
      { parent, mode: "manual", config, model: "small", settings },
      streamOf("complete", "").deps,
    )("task");
    expect(result).toMatchObject({
      ok: true,
      text: "The helper finished without writing an answer.",
    });
  });

  it("gives the helper the folder limits of the chat that started it", async () => {
    const { settings, config, parent } = await setup(true);
    const { seen, deps } = streamOf("complete");
    await helperRunnerFor(
      { parent, mode: "manual", config, model: "small", settings },
      deps,
    )("task");
    expect(seen[0]!.open.chat.frontmatter.fields.folders).toEqual(["c"]);
    const open = await setup();
    const free = streamOf("complete");
    await helperRunnerFor(
      { parent: open.parent, mode: "manual", config, model: "small", settings },
      free.deps,
    )("task");
    expect(free.seen[0]!.open.chat.frontmatter.fields.folders).toBeUndefined();
  });

  it("keeps a helper of a coding chat with no folder away from your notes", async () => {
    const { settings, config, parent } = await setup(false, "");
    const { seen, deps } = streamOf("complete");
    const ctx = { parent, mode: "accept-edits" as const, config, model: "small", settings };
    await helperRunnerFor(ctx, deps)("task");
    expect(seen[0]!.open.chat.frontmatter.fields.codeFolder).toBe("");
    expect(seen[0]!.open.baseText).toContain('code-folder: ""');
    expect((await seen[0]!.options.projectContext!()).text).toContain("code folder can't be found");
  });

  it("does not start a helper when the chat's code folder can't be read", async () => {
    const { fs, settings, config, parent } = await setup(false, "code-1");
    const key = [...fs.files.keys()].find((k) => k.endsWith(parent.path))!;
    fs.files.set(key, fs.files.get(key)!.replace('code-folder: "code-1"', "code-folder: [1]"));
    expect(fs.files.get(key)).toContain("code-folder: [1]");
    const before = fs.files.size;
    const { seen, deps } = streamOf("complete");
    const ctx = { parent, mode: "manual" as const, config, model: "small", settings };
    const result = await helperRunnerFor(ctx, deps)("task");
    expect(result).toMatchObject({ ok: false, chat: null });
    expect(result.text).toContain("code-folder");
    expect(seen).toHaveLength(0);
    expect(fs.files.size).toBe(before);
  });

  it("does not start when the reply was stopped while it was being set up", async () => {
    const { settings, config, parent } = await setup();
    const { seen, deps } = streamOf("complete");
    const c = new AbortController();
    c.abort();
    const result = await helperRunnerFor(
      { parent, mode: "manual", config, model: "small", settings },
      deps,
    )("task", c.signal);
    expect(result.ok).toBe(false);
    expect(result.text).toContain("stopped before it started");
    expect(seen).toEqual([]);
  });

  it("reports a helper whose reply was stopped while it ran", async () => {
    const { settings, config, parent } = await setup();
    const c = new AbortController();
    const deps = {
      makeProvider: (() => ({})) as never,
      stream: (async (_key: string, open: OpenChat) => {
        c.abort();
        open.chat.body.messages.push({
          role: "assistant",
          meta: { status: "cancelled" },
          text: "",
        });
        return open;
      }) as never,
    };
    const result = await helperRunnerFor(
      { parent, mode: "manual", config, model: "small", settings },
      deps,
    )("task", c.signal);
    expect(result.ok).toBe(false);
    expect(result.text).toContain("It was stopped");
  });

  it("fails when the helper runs out of steps", async () => {
    const { settings, config, parent } = await setup();
    const stream = (async (_k: string, open: OpenChat, _t: ReplyTarget, options: StreamOptions) => {
      options.onNotice?.([
        "The reply stopped after 10 tool steps. Send a message to let it continue.",
      ]);
      open.chat.body.messages.push({
        role: "assistant",
        meta: { status: "complete" },
        text: "Partial",
      });
      return open;
    }) as never;
    const result = await helperRunnerFor(
      { parent, mode: "manual", config, model: "small", settings },
      { makeProvider: (() => ({})) as never, stream },
    )("task");
    expect(result.ok).toBe(false);
    expect(result.text).toContain("ran out of steps");
    expect(result.text).toContain("Partial");
  });

  it("takes on what its parent chat approved for internet tools", async () => {
    const { settings, config, parent, shared } = await setup();
    const { seen, deps } = streamOf("complete");
    await helperRunnerFor(
      { parent, mode: "manual", config, model: "small", settings },
      deps,
    )("task");
    expect(shared).toEqual([{ from: `${parent.libraryId}/${parent.path}`, to: seen[0]!.key }]);
  });

  it("loads tools on demand for the helper when the provider does", async () => {
    const { settings, config, parent } = await setup();
    const { seen, deps } = streamOf("complete");
    await helperRunnerFor(
      { parent, mode: "manual", config: { ...config, lazyTools: true }, model: "small", settings },
      deps,
    )("task");
    const names = (await seen[0]!.options.tools!.definitions()).map((d) => d.name);
    expect(names).toContain("load_tools");
  });

  it("stops the helper when its time is up, and when the reply is stopped", async () => {
    const { settings, config, parent } = await setup();
    vi.useFakeTimers();
    try {
      const stops: string[] = [];
      const hang = (): { deps: never; release: () => void } => {
        let release!: () => void;
        const stream = (async (_k: string, open: OpenChat) => {
          await new Promise<void>((r) => (release = r));
          open.chat.body.messages.push({
            role: "assistant",
            meta: { status: "stopped" },
            text: "",
          });
          return open;
        }) as never;
        return {
          deps: {
            makeProvider: (() => ({})) as never,
            stream,
            stop: (k: string) => stops.push(k),
          } as never,
          release: () => release(),
        };
      };
      const timed = hang();
      const run = helperRunnerFor(
        { parent, mode: "manual", config, model: "small", settings },
        timed.deps,
      )("task");
      await vi.advanceTimersByTimeAsync(HELPER_TIMEOUT_MS - 1);
      expect(stops).toEqual([]);
      await vi.advanceTimersByTimeAsync(1);
      expect(stops.length).toBe(1);
      timed.release();
      expect((await run).text).toContain("took too long");

      const c = new AbortController();
      const user = hang();
      const run2 = helperRunnerFor(
        { parent, mode: "manual", config, model: "small", settings },
        user.deps,
      )("task", c.signal);
      await vi.advanceTimersByTimeAsync(10);
      c.abort();
      expect(stops.length).toBe(2);
      user.release();
      await run2;
    } finally {
      vi.useRealTimers();
    }
  });

  it("leaves no chat file when the reply was already stopped", async () => {
    const { settings, config, parent, fs } = await setup();
    const before = fs.files.size;
    const c = new AbortController();
    c.abort();
    const { deps } = streamOf("complete");
    const result = await helperRunnerFor(
      { parent, mode: "manual", config, model: "small", settings },
      deps,
    )("task", c.signal);
    expect(result.chat).toBeNull();
    expect(fs.files.size).toBe(before);
  });

  it("uses the helper model from Settings, with its own tool rules", async () => {
    const { settings, config, parent } = await setup();
    const cheap = { id: "h", label: "Cheap", preset: "openai", defaultModel: "tiny" };
    const withHelper = {
      ...settings,
      providers: [...settings.providers, cheap],
      helperModel: { providerId: "h", model: "tiny" },
    };
    const { seen, deps } = streamOf("complete");
    const made: string[] = [];
    const purposes: string[] = [];
    const tracked = {
      ...deps,
      makeProvider: ((
        c: { id: string },
        _d: unknown,
        _r: unknown,
        extras: { purpose?: string },
      ) => (made.push(c.id), purposes.push(extras.purpose ?? ""), {})) as never,
    };
    await helperRunnerFor(
      { parent, mode: "manual", config, model: "small", settings: withHelper },
      tracked,
    )("task");
    expect(seen[0]!.target).toMatchObject({ providerId: "h", model: "tiny" });
    expect(made).toContain("h");
    // A helper's calls are counted as subagent calls in the usage log.
    expect(purposes).toContain("subagent");
    // Its own summaries use it too.
    expect(seen[0]!.options.helper?.model).toBe("tiny");
    // A provider set to send no tools gets none, and the helper is told.
    const noTools = {
      ...withHelper,
      providers: [...settings.providers, { ...cheap, useTools: false }],
    };
    const s2 = streamOf("complete");
    await helperRunnerFor(
      { parent, mode: "manual", config, model: "small", settings: noTools },
      s2.deps,
    )("task");
    expect(s2.seen[0]!.options.tools).toBeUndefined();
    expect((await s2.seen[0]!.options.projectContext!()).text).toContain("You have no tools");
  });

  it("uses the chat's own model when the helper model can't be built", async () => {
    const { settings, config, parent } = await setup();
    const broken = {
      ...settings,
      providers: [
        ...settings.providers,
        { id: "h", label: "Cheap", preset: "openai", defaultModel: "tiny" },
      ],
      helperModel: { providerId: "h", model: "tiny" },
    };
    const { seen, deps } = streamOf("complete");
    const failing = {
      ...deps,
      makeProvider: ((c: { id: string }) => {
        if (c.id === "h") throw new Error("no key");
        return {};
      }) as never,
    };
    await helperRunnerFor(
      { parent, mode: "manual", config, model: "small", settings: broken },
      failing,
    )("task");
    expect(seen[0]!.target).toMatchObject({ providerId: config.id, model: "small" });
  });

  it("tells the helper what it can do", () => {
    expect(helperNote("unattended:plan")).toContain("only read");
    expect(helperNote("unattended:accept-edits")).toContain("write notes");
  });
});
