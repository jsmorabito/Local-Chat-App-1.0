// @vitest-environment jsdom
// Answering Rust's review requests (task 7.2c): the registered reviewer runs; anything else
// (nobody registered, a reviewer that throws, one unregistered) answers ask.
import { emit } from "@tauri-apps/api/event";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ensureReviewListening, registerReviewer, resetReviews } from "./reviews";

const request = (invocationId: string) => ({
  invocationId,
  chatKey: "lib-1/a.md",
  tool: "write_note",
  action: { kind: "write", summary: "s", details: "", targets: [] },
  why: "It changes files",
});

describe("review requests", () => {
  let answers: Record<string, unknown>[];
  beforeEach(() => {
    answers = [];
    mockIPC(
      (cmd, args) => {
        if (cmd === "answer_tool_review") {
          answers.push(args as never);
          return null;
        }
        throw new Error(`unexpected ${cmd}`);
      },
      { shouldMockEvents: true },
    );
  });
  afterEach(() => {
    resetReviews();
    clearMocks();
  });

  const until = async (n: number) => {
    for (let i = 0; i < 50 && answers.length < n; i++) await new Promise((r) => setTimeout(r, 2));
  };

  it("runs the reviewer registered for the call", async () => {
    await ensureReviewListening();
    const seen: string[] = [];
    registerReviewer("call-1", async (r) => {
      seen.push(r.why);
      return { decision: "deny", reason: "No" };
    });
    await emit("tool-review-requested", request("call-1"));
    await until(1);
    expect(seen).toEqual(["It changes files"]);
    expect(answers).toEqual([{ invocationId: "call-1", decision: "deny", reason: "No" }]);
  });

  it("asks for a call nobody registered, or after unregistering", async () => {
    await ensureReviewListening();
    await emit("tool-review-requested", request("call-x"));
    const stop = registerReviewer("call-2", async () => ({ decision: "allow", reason: "ok" }));
    stop();
    await emit("tool-review-requested", request("call-2"));
    await until(2);
    expect(answers.map((a) => a.decision)).toEqual(["ask", "ask"]);
  });

  it("asks when the reviewer throws, and aborts it when unregistered", async () => {
    await ensureReviewListening();
    registerReviewer("call-3", async () => {
      throw new Error("boom");
    });
    await emit("tool-review-requested", request("call-3"));
    await until(1);
    expect(answers[0]).toMatchObject({
      decision: "ask",
      reason: "The reviewer couldn't be reached",
    });
    let aborted = false;
    const stop = registerReviewer("call-4", async (_r, signal) => {
      signal.addEventListener("abort", () => (aborted = true));
      return { decision: "allow", reason: "ok" };
    });
    await emit("tool-review-requested", request("call-4"));
    await until(2);
    stop();
    expect(aborted).toBe(true);
  });
});
