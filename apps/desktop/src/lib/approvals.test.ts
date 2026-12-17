// @vitest-environment jsdom
// The approval store: a prompt goes away when Rust says the call ended without the user (a stopped
// reply, a dropped Claude Code connection), and an answer for a call that is gone drops it too.
import { emit } from "@tauri-apps/api/event";
import { clearMocks } from "@tauri-apps/api/mocks";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fakeFs } from "../test-support/fake-fs";
import { answer, ensureListening, resetApprovals, watchApprovals } from "./approvals";
import type { ApprovalRequest } from "./backend";

const request = (): ApprovalRequest => ({
  invocationId: "cc-1-0",
  chatKey: "lib-1/a.md",
  tool: "update_artifact",
  action: { kind: "write", summary: "Replace a page", details: "", targets: [] },
});

const tick = () => new Promise((r) => setTimeout(r, 20));

describe("approval prompts that outlive their call", () => {
  let shown: ApprovalRequest[];
  let answerFails: string | null;

  beforeEach(async () => {
    shown = [];
    answerFails = null;
    fakeFs(undefined, {
      extra: (cmd) => {
        if (cmd === "answer_tool_approval") {
          if (answerFails) throw new Error(answerFails);
          return null;
        }
        throw new Error(`unexpected ${cmd}`);
      },
    });
    await ensureListening();
    watchApprovals("lib-1/a.md", (list) => (shown = list));
    await emit("tool-approval-requested", request());
    await tick();
    expect(shown).toHaveLength(1);
  });

  afterEach(() => {
    clearMocks();
    resetApprovals();
  });

  it("drops the prompt when Rust says the call is no longer waiting", async () => {
    await emit("tool-approval-settled", "cc-1-0");
    await tick();
    expect(shown).toHaveLength(0);
  });

  it("keeps the prompt when an answer fails for another reason", async () => {
    answerFails = "Couldn't save the choice";
    await expect(answer("cc-1-0", true)).rejects.toThrow();
    expect(shown).toHaveLength(1);
  });

  it("does not bring the prompt back when the call is gone", async () => {
    answerFails = "That call isn't waiting for approval any more";
    await expect(answer("cc-1-0", true)).rejects.toThrow();
    expect(shown).toHaveLength(0);
  });
});
