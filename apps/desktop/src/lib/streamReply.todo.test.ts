// @vitest-environment jsdom
// A reply that ends with its to-do list unfinished is reminded once; a finished list isn't.
import { MockProvider, textReply, toolCallReply, type MockScript } from "@local-chat/providers";
import { clearMocks } from "@tauri-apps/api/mocks";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fakeFs } from "../test-support/fake-fs";
import { createChatFile } from "./chats";
import { OPEN_TODO_NOTE, openTodoItems, streamReply } from "./streamReply";

const list = (...status: string[]) => ({
  items: status.map((s, i) => ({ content: `Step ${i + 1}`, status: s })),
});
const todoCall = (id: string, input: unknown) => toolCallReply([{ id, name: "todo", input }]);

describe("the to-do list in a reply", () => {
  beforeEach(() => void fakeFs());
  afterEach(() => clearMocks());

  const run = async (scripts: MockScript[]) => {
    const open = await createChatFile("lib-1", { firstMessage: "Do three things" });
    const provider = new MockProvider({ scripts });
    await streamReply(
      open,
      { provider, providerId: "p-1", model: "m" },
      {
        saveEveryMs: 0,
        tools: {
          definitions: async () => [
            { name: "todo", description: "x", inputSchema: { type: "object" } },
          ],
          execute: async () => ({ status: "ok" as const, result: "To-do list" }),
        },
      },
    );
    return provider;
  };

  it("counts the items that are not completed", () => {
    expect(openTodoItems(list("completed", "pending", "in_progress"))).toBe(2);
    expect(openTodoItems(list("completed"))).toBe(0);
    expect(openTodoItems({})).toBe(0);
    expect(openTodoItems(null)).toBe(0);
  });

  it("reminds the model once when it stops with items open", async () => {
    const provider = await run([
      todoCall("c1", list("in_progress", "pending")),
      textReply("Step 1 is done."),
      textReply("Still done."),
    ]);
    expect(provider.requests).toHaveLength(3);
    const last = provider.requests[2]!.messages.at(-1)!;
    expect(last.content[0]).toMatchObject({ type: "text", text: OPEN_TODO_NOTE });
  });

  it("lets the model go on to finish the list", async () => {
    const provider = await run([
      todoCall("c1", list("in_progress", "pending")),
      textReply("Step 1 is done."),
      todoCall("c2", list("completed", "completed")),
      textReply("All done."),
    ]);
    expect(provider.requests).toHaveLength(4);
  });

  it("doesn't remind when the model stopped to ask you something", async () => {
    const provider = await run([
      todoCall("c1", list("in_progress", "pending")),
      textReply("Which folder should I use?"),
    ]);
    expect(provider.requests).toHaveLength(2);
  });

  it("doesn't remind when the list is finished or was never written", async () => {
    const finished = await run([todoCall("c1", list("completed")), textReply("Done.")]);
    expect(finished.requests).toHaveLength(2);
    const none = await run([textReply("Hello.")]);
    expect(none.requests).toHaveLength(1);
  });
});
