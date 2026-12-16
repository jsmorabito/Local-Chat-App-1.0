import { describe, expect, it, vi } from "vitest";
import {
  DELEGATE,
  HELPER_RESULT_LIMIT,
  delegateDefinition,
  helperMode,
  subagentTools,
  type HelperResult,
} from "./subagent";
import type { ToolHost } from "./tools";

const inner = (): ToolHost & { calls: string[] } => {
  const calls: string[] = [];
  return {
    calls,
    definitions: () => [{ name: "read_note", description: "", inputSchema: {} }],
    execute: async (call) => {
      calls.push(call.name);
      return { status: "ok", result: "inner" };
    },
  };
};

describe("the permission a helper gets", () => {
  it("is never wider than the chat's and never asks", () => {
    expect(helperMode("manual")).toBe("unattended:plan");
    expect(helperMode("plan")).toBe("unattended:plan");
    expect(helperMode("accept-edits")).toBe("unattended:accept-edits");
    // Auto's rules engine, reviewer and result screening don't reach a helper, so it only reads.
    expect(helperMode("auto")).toBe("unattended:plan");
    expect(helperMode("bypass")).toBe("unattended:accept-edits");
    // A scheduled run's helpers stay inside the schedule's mode.
    expect(helperMode("unattended:plan")).toBe("unattended:plan");
    expect(helperMode("unattended:accept-edits")).toBe("unattended:accept-edits");
    // Anything unknown is read only.
    expect(helperMode("whatever")).toBe("unattended:plan");
    expect(helperMode("")).toBe("unattended:plan");
  });
});

describe("the delegate tool", () => {
  it("is offered beside the host's tools and passes other calls through", async () => {
    const host = inner();
    const tools = subagentTools(host, vi.fn());
    expect((await tools.definitions()).map((d) => d.name)).toEqual(["read_note", DELEGATE]);
    expect(await tools.execute({ id: "1", name: "read_note", input: {} })).toEqual({
      status: "ok",
      result: "inner",
    });
    expect(host.calls).toEqual(["read_note"]);
  });

  it("is not offered when the host has no tools", async () => {
    const empty: ToolHost = { definitions: () => [], execute: async () => ({ status: "ok" }) };
    expect(await subagentTools(empty, vi.fn()).definitions()).toEqual([]);
  });

  it("gives back only the helper's answer, with where its chat is", async () => {
    const run = vi.fn(async (): Promise<HelperResult> => ({
      ok: true,
      text: "Three open questions.",
      chat: "a/Helper.md",
    }));
    const out = await subagentTools(inner(), run).execute({
      id: "1",
      name: DELEGATE,
      input: { task: " Read the notes " },
    });
    expect(run).toHaveBeenCalledWith("Read the notes", undefined);
    expect(out).toEqual({
      status: "ok",
      result: "Three open questions.\n\n(The helper's chat: a/Helper.md)",
    });
  });

  it("reports a failed helper as an error and cuts a long answer", async () => {
    const failed = await subagentTools(inner(), async () => ({
      ok: false,
      text: "The helper failed.",
      chat: null,
    })).execute({
      id: "1",
      name: DELEGATE,
      input: { task: "x" },
    });
    expect(failed).toMatchObject({ status: "error", result: "The helper failed." });
    const long = await subagentTools(inner(), async () => ({
      ok: true,
      text: "x".repeat(HELPER_RESULT_LIMIT + 50),
      chat: null,
    })).execute({
      id: "1",
      name: DELEGATE,
      input: { task: "x" },
    });
    expect(long.result).toContain("was cut to its first 8,000 characters");
    expect(long.result!.length).toBeLessThan(HELPER_RESULT_LIMIT + 200);
  });

  it("needs a task, takes one helper at a time, and turns a thrown error into a result", async () => {
    let release!: () => void;
    const run = vi.fn(
      () =>
        new Promise<HelperResult>(
          (r) => (release = () => r({ ok: true, text: "done", chat: null })),
        ),
    );
    const tools = subagentTools(inner(), run);
    expect((await tools.execute({ id: "1", name: DELEGATE, input: {} })).status).toBe("error");
    expect((await tools.execute({ id: "1", name: DELEGATE, input: { task: "  " } })).status).toBe(
      "error",
    );
    const first = tools.execute({ id: "2", name: DELEGATE, input: { task: "a" } });
    const second = await tools.execute({ id: "3", name: DELEGATE, input: { task: "b" } });
    expect(second.result).toContain("already working");
    release();
    expect((await first).status).toBe("ok");
    run.mockRejectedValueOnce(new Error("boom"));
    const thrown = await tools.execute({ id: "4", name: DELEGATE, input: { task: "c" } });
    expect(thrown).toMatchObject({ status: "error" });
    expect(thrown.result).toContain("boom");
    // It is free again after a failure.
    run.mockResolvedValueOnce({ ok: true, text: "again", chat: null });
    expect((await tools.execute({ id: "5", name: DELEGATE, input: { task: "d" } })).status).toBe(
      "ok",
    );
  });

  it("does not start a helper for a reply that was already stopped", async () => {
    const run = vi.fn();
    const c = new AbortController();
    c.abort();
    const out = await subagentTools(inner(), run).execute(
      { id: "1", name: DELEGATE, input: { task: "x" } },
      c.signal,
    );
    expect(out.status).toBe("cancelled");
    expect(run).not.toHaveBeenCalled();
  });

  it("tells the model the helper may be weaker when a helper model is set", async () => {
    const host = inner();
    const plain = (await subagentTools(host, vi.fn()).definitions()).at(-1)!;
    const withModel = (await subagentTools(host, vi.fn(), { helperModel: true }).definitions()).at(
      -1,
    )!;
    expect(plain.description).not.toContain("smaller model");
    expect(withModel.description).toContain("usually smaller model");
    expect(withModel.description).toContain("doesn't see this conversation");
  });

  it("has a description that tells the model the helper can't see the chat", () => {
    expect(delegateDefinition.description).toContain("doesn't see this conversation");
  });
});
