// @vitest-environment jsdom
// A new message sent while a reply is running: the reply wraps up at the next safe point and is
// kept as complete, so the model sees what it did. Stop still keeps nothing.
import { parseChat, type ToolPart } from "@local-chat/chat-format";
import { MockProvider, textReply, toolCallReply } from "@local-chat/providers";
import { clearMocks } from "@tauri-apps/api/mocks";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fakeFs, type FakeFs } from "../test-support/fake-fs";
import { createChatFile, type OpenChat } from "./chats";
import { SKIPPED_FOR_NEW_MESSAGE, streamReply } from "./streamReply";
import { redirectStream, startStream } from "./streams";
import type { ToolHost } from "./tools";

const LOOKUP = {
  name: "lookup",
  description: "Look something up",
  inputSchema: { type: "object", properties: { q: { type: "string" } } },
};
const target = (provider: MockProvider) => ({ provider, providerId: "p-1", model: "m" });
const last = (fs: FakeFs, o: OpenChat) =>
  parseChat(fs.files.get(`${o.ref.libraryId}/${o.ref.path}`)!).chat.body.messages.at(-1)!;
const toolsOf = (fs: FakeFs, o: OpenChat) =>
  (last(fs, o).parts ?? []).filter((p): p is ToolPart => p.type === "tool");

function gate() {
  let open: () => void = () => {};
  const until = new Promise<void>((r) => (open = r));
  return { until, open: () => open() };
}

describe("a reply asked to wrap up", () => {
  let fs: FakeFs;
  beforeEach(() => (fs = fakeFs()));
  afterEach(() => clearMocks());

  it("keeps the text written so far as a complete reply", async () => {
    const open = await createChatFile("lib-1", { firstMessage: "How many stages?" });
    const hold = gate();
    let redirect = false;
    const provider = new MockProvider({
      scripts: [
        [
          { type: "text", text: "Three " },
          { type: "wait", until: hold.until },
          ...textReply("stages, and more words."),
        ],
      ],
    });
    const done = streamReply(open, target(provider), {
      saveEveryMs: 0,
      shouldYield: () => redirect,
    });
    await new Promise((r) => setTimeout(r, 10));
    redirect = true;
    hold.open();
    await done;
    expect(last(fs, open)).toMatchObject({ meta: { status: "complete" }, text: "Three " });
  });

  it("is cancelled, not kept, when nothing was written before the new message", async () => {
    const open = await createChatFile("lib-1", { firstMessage: "Hello" });
    const provider = new MockProvider({ scripts: [textReply("Hi there")] });
    await streamReply(open, target(provider), { shouldYield: () => true });
    expect(last(fs, open).meta?.status).toBe("cancelled");
  });

  it("lets the running tool finish, skips the rest and does not call the model again", async () => {
    const open = await createChatFile("lib-1", { firstMessage: "Look up two things" });
    let redirect = false;
    const ran: string[] = [];
    const host: ToolHost = {
      definitions: () => [LOOKUP],
      execute: async (call) => {
        ran.push(call.id);
        redirect = true; // the user sends a message while the first call runs
        return { status: "ok", result: `result ${call.id}` };
      },
    };
    const provider = new MockProvider({
      scripts: [
        toolCallReply(
          [
            { id: "c1", name: "lookup", input: { q: "a" } },
            { id: "c2", name: "lookup", input: { q: "b" } },
          ],
          "Looking.",
        ),
        textReply("This must not be asked for."),
      ],
    });
    await streamReply(open, target(provider), { tools: host, shouldYield: () => redirect });

    expect(ran).toEqual(["c1"]);
    expect(provider.requests).toHaveLength(1);
    const parts = toolsOf(fs, open);
    expect(parts.map((p) => p.meta.status)).toEqual(["ok", "cancelled"]);
    expect(parts[1]!.meta.reason).toBe(SKIPPED_FOR_NEW_MESSAGE);
    expect(last(fs, open).meta?.status).toBe("complete");
  });

  it("tells the model why a skipped call didn't run when the chat goes on", async () => {
    const open = await createChatFile("lib-1", { firstMessage: "Look up two things" });
    let redirect = false;
    const host: ToolHost = {
      definitions: () => [LOOKUP],
      execute: async () => {
        redirect = true;
        return { status: "ok", result: "done" };
      },
    };
    const first = new MockProvider({
      scripts: [
        toolCallReply([
          { id: "c1", name: "lookup", input: {} },
          { id: "c2", name: "lookup", input: {} },
        ]),
      ],
    });
    const after = await streamReply(open, target(first), {
      tools: host,
      shouldYield: () => redirect,
    });
    const { appendUserMessage } = await import("./chats");
    const next = await appendUserMessage(after, "Actually, never mind that.");
    const second = new MockProvider({ scripts: [textReply("Okay.")] });
    await streamReply(next, target(second), { tools: host });
    const sent = JSON.stringify(second.requests[0]!.messages);
    expect(sent).toContain(SKIPPED_FOR_NEW_MESSAGE);
    expect(sent).toContain("Actually, never mind that.");
  });

  it("is asked through the stream that is running, and says if there is none", async () => {
    const open = await createChatFile("lib-1", { firstMessage: "Hi" });
    const hold = gate();
    const provider = new MockProvider({
      scripts: [
        [{ type: "text", text: "One " }, { type: "wait", until: hold.until }, ...textReply("two")],
      ],
    });
    const done = startStream("chat-a", open, target(provider), { saveEveryMs: 0 });
    await new Promise((r) => setTimeout(r, 10));
    expect(redirectStream("chat-a")).toBe(true);
    hold.open();
    await done;
    expect(last(fs, open)).toMatchObject({ meta: { status: "complete" }, text: "One " });
    expect(redirectStream("chat-a")).toBe(false);
  });
});
