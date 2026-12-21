// @vitest-environment jsdom
// While the provider asks the request to be tried again, the app can say so; the reply is
// unchanged by it.
import { parseChat } from "@local-chat/chat-format";
import { MockProvider, textReply } from "@local-chat/providers";
import { clearMocks } from "@tauri-apps/api/mocks";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fakeFs, type FakeFs } from "../test-support/fake-fs";
import { createChatFile } from "./chats";
import { retryNote, streamReply } from "./streamReply";

describe("retry notes", () => {
  let fs: FakeFs;
  beforeEach(() => (fs = fakeFs()));
  afterEach(() => clearMocks());

  it("words each kind of wait", () => {
    expect(retryNote({ kind: "rate_limit", delayMs: 4000, attempt: 1, max: 3 })).toBe(
      "Rate limited, trying again in 4s (1 of 3)",
    );
    expect(retryNote({ kind: "server", delayMs: 200, attempt: 2, max: 3 })).toBe(
      "The provider is busy, trying again in 1s (2 of 3)",
    );
    expect(retryNote({ kind: "network", delayMs: 8000, attempt: 3, max: 3 })).toContain(
      "Can't reach the provider",
    );
  });

  it("shows the wait, clears it when text arrives, and saves a normal reply", async () => {
    const open = await createChatFile("lib-1", { firstMessage: "Hello" });
    const provider = new MockProvider({
      scripts: [
        [
          {
            type: "retry",
            kind: "rate_limit",
            reason: "slow down",
            attempt: 1,
            max: 3,
            delayMs: 2000,
          },
          ...textReply("Hi there."),
        ],
      ],
    });
    const notes: (string | null)[] = [];
    await streamReply(
      open,
      { provider, providerId: "p-1", model: "m" },
      { saveEveryMs: 0, onWaiting: (n) => notes.push(n) },
    );
    expect(notes[0]).toBe("Rate limited, trying again in 2s (1 of 3)");
    expect(notes.at(-1)).toBeNull();
    const saved = parseChat(fs.files.get(`${open.ref.libraryId}/${open.ref.path}`)!).chat.body
      .messages;
    expect(saved.at(-1)).toMatchObject({ meta: { status: "complete" }, text: "Hi there." });
  });
});
