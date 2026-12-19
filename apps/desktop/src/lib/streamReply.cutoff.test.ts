// @vitest-environment jsdom
// A reply that hit the length limit is continued, and an empty one is retried, instead of being
// saved as a finished answer.
import { parseChat } from "@local-chat/chat-format";
import { MockProvider, textReply, type ChatRequest, type MockScript } from "@local-chat/providers";
import { clearMocks } from "@tauri-apps/api/mocks";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fakeFs, type FakeFs } from "../test-support/fake-fs";
import { createChatFile } from "./chats";
import { CUT_OFF_ERROR, EMPTY_REPLY_ERROR, streamReply } from "./streamReply";

const cut = (text: string) => [
  { type: "text" as const, text },
  { type: "done" as const, stopReason: "max_tokens" as const },
];
const empty = [{ type: "done" as const, stopReason: "end" as const }];

describe("cut-off and empty replies", () => {
  let fs: FakeFs;
  beforeEach(() => (fs = fakeFs()));
  afterEach(() => clearMocks());
  const run = async (scripts: MockScript[]) => {
    const open = await createChatFile("lib-1", { firstMessage: "Write it" });
    const provider = new MockProvider({ scripts });
    await streamReply(open, { provider, providerId: "p-1", model: "m" }, { saveEveryMs: 0 });
    const last = parseChat(
      fs.files.get(`${open.ref.libraryId}/${open.ref.path}`)!,
    ).chat.body.messages.at(-1)!;
    return { last, provider };
  };

  it("asks the model to carry on and joins the text", async () => {
    const seen: ChatRequest[] = [];
    const { last } = await run([
      (r) => (seen.push(r), cut("Once upon a ")),
      (r) => (seen.push(r), textReply("time.")),
    ]);
    expect(last).toMatchObject({ meta: { status: "complete" }, text: "Once upon a time." });
    const second = seen[1]!.messages;
    expect(second.at(-2)).toMatchObject({ role: "assistant" });
    expect(JSON.stringify(second.at(-1))).toContain("cut off");
  });

  it("gives up with an error after three continues, keeping the text", async () => {
    const { last } = await run([cut("a"), cut("b"), cut("c"), cut("d")]);
    expect(last).toMatchObject({ meta: { status: "error", error: CUT_OFF_ERROR }, text: "abcd" });
  });

  it("retries an empty reply", async () => {
    const { last } = await run([empty, textReply("Here you go.")]);
    expect(last).toMatchObject({ meta: { status: "complete" }, text: "Here you go." });
  });

  it("reports an empty reply that stays empty", async () => {
    const { last } = await run([empty, empty, empty]);
    expect(last).toMatchObject({ meta: { status: "error", error: EMPTY_REPLY_ERROR } });
  });
});

describe("a provider that ran its own tools", () => {
  it("is not asked again when its step had no text", async () => {
    const fs = fakeFs();
    void fs;
    const open = await createChatFile("lib-1", { firstMessage: "Add a task" });
    let calls = 0;
    const provider = new MockProvider({
      scripts: [
        () => (
          calls++,
          [
            { type: "tool_started", id: "t1", name: "add_task", input: { title: "x" } },
            { type: "tool_finished", id: "t1", status: "ok", result: "done" },
            { type: "done", stopReason: "end" },
          ]
        ),
      ],
    });
    await streamReply(open, { provider, providerId: "p-1", model: "m" }, { saveEveryMs: 0 });
    expect(calls).toBe(1);
  });
});
