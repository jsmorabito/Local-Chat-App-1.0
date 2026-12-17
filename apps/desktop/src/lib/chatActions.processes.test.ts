// @vitest-environment jsdom
// Renaming or moving a chat changes its key, so what the app keeps per key follows it: the
// commands the assistant started in the background must not be left under the old key.
import { clearMocks } from "@tauri-apps/api/mocks";
import { afterEach, describe, expect, it } from "vitest";
import { fakeFs } from "../test-support/fake-fs";
import { chatKeyChanged, renameChat } from "./chatActions";

const CHAT = `---
type: Chat
title: "Old title"
created: "2026-10-16T09:00:00.000Z"
updated: "2026-10-16T09:00:00.000Z"
model: ""
provider: ""
tags:
  - llm-chats
chat-format: 1
id: "11111111-2222-4333-8444-555555555555"
permission-mode: "manual"
---

## User

<!-- chat:msg {"id":"m_00000001","time":"2026-10-16T09:00:00.000Z"} -->
Hello
`;

afterEach(() => clearMocks());

describe("a chat's key changing", () => {
  it("tells the app, so its background commands follow", async () => {
    const moves: Record<string, unknown>[] = [];
    fakeFs(undefined, {
      extra: (cmd, args) => {
        if (cmd === "move_chat_processes") {
          moves.push(args);
          return null;
        }
        throw new Error(`unexpected ${cmd}`);
      },
    });
    await chatKeyChanged("lib-1/a.md", "lib-1/b.md");
    expect(moves).toEqual([{ from: "lib-1/a.md", to: "lib-1/b.md" }]);
  });

  it("happens when a chat is renamed", async () => {
    const moves: Record<string, unknown>[] = [];
    const fs = fakeFs(undefined, {
      extra: (cmd, args) => {
        if (cmd === "move_chat_processes") {
          moves.push(args);
          return null;
        }
        throw new Error(`unexpected ${cmd}`);
      },
    });
    fs.files.set("lib-1/old-title.md", CHAT);
    const now = await renameChat({ libraryId: "lib-1", path: "old-title.md" }, "New title");
    expect(moves).toHaveLength(1);
    expect(moves[0]).toMatchObject({ from: "lib-1/old-title.md", to: `lib-1/${now.path}` });
    expect(now.path).not.toBe("old-title.md");
  });

  it("still goes on if the app can't be told", async () => {
    fakeFs(undefined, {
      extra: () => {
        throw new Error("no backend");
      },
    });
    await expect(chatKeyChanged("lib-1/a.md", "lib-1/b.md")).resolves.toBeUndefined();
  });
});
