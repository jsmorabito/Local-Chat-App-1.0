// @vitest-environment jsdom
// Concurrent edits: the app saves while Obsidian, the plugin or a sync tool changes the file.
import { parseChat } from "@local-chat/chat-format";
import { clearMocks } from "@tauri-apps/api/mocks";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fakeFs, type FakeFs } from "../test-support/fake-fs";
import { appendUserMessage, createChatFile, openChatFile, renameChatFile } from "./chats";

const texts = (text: string) => parseChat(text).chat.body.messages.map((m) => m.text);

describe("saving while the file changes elsewhere", () => {
  let fs: FakeFs;
  beforeEach(() => (fs = fakeFs()));
  afterEach(() => clearMocks());

  it("merges a message added outside with the one added here", async () => {
    const created = await createChatFile("lib-1", { firstMessage: "First" });
    const open = await openChatFile(created.ref);
    fs.beforeNextWrite(() => {
      const key = `lib-1/${created.ref.path}`;
      fs.files.set(
        key,
        fs.files.get(key)!.trimEnd() + "\n\n## Assistant\n\nReply written in Obsidian\n",
      );
    });
    const saved = await appendUserMessage(open, "Second, from the app");
    expect(texts(fs.files.get(`lib-1/${created.ref.path}`)!)).toEqual([
      "First",
      "Reply written in Obsidian",
      "Second, from the app",
    ]);
    expect(saved.notice).toBe("Merged with changes made outside Local Chat.");
    // The next save starts from what is now on disk.
    await appendUserMessage(saved, "Third");
    expect(texts(fs.files.get(`lib-1/${created.ref.path}`)!)).toHaveLength(4);
  });

  it("restores the v1 keys when the old plugin rewrote the file meanwhile", async () => {
    const created = await createChatFile("lib-1", { firstMessage: "Hi" });
    const open = await openChatFile(created.ref);
    const id = open.chat.frontmatter.fields.id;
    fs.beforeNextWrite(() => {
      const key = `lib-1/${created.ref.path}`;
      const pluginSaved = fs.files
        .get(key)!
        .replace(/chat-format: 1\nid: "[^"]+"\npermission-mode: "manual"\n/, "")
        .trimEnd();
      fs.files.set(key, pluginSaved + "\n\n## Assistant\n\nPlugin reply");
    });
    await appendUserMessage(open, "More");
    const { chat } = parseChat(fs.files.get(`lib-1/${created.ref.path}`)!);
    expect(chat.frontmatter.fields).toMatchObject({ chatFormat: 1, id, permissionMode: "manual" });
    expect(chat.body.messages.map((m) => m.text)).toEqual(["Hi", "Plugin reply", "More"]);
  });

  it("keeps a conflict copy when both sides changed the title", async () => {
    const created = await createChatFile("lib-1", { title: "Original" });
    const open = await openChatFile(created.ref);
    fs.beforeNextWrite(() => {
      const key = `lib-1/${created.ref.path}`;
      fs.files.set(
        key,
        fs.files.get(key)!.replace('title: "Original"', 'title: "Renamed in Obsidian"'),
      );
    });
    await renameChatFile(open, "Renamed in the app");
    const titles = [...fs.files.values()]
      .map((t) => parseChat(t).chat.frontmatter.fields.title)
      .sort();
    expect(titles).toEqual(["Renamed in Obsidian", "Renamed in the app (conflict copy)"]);
  });

  it("saves the chat again when it was deleted elsewhere", async () => {
    const created = await createChatFile("lib-1", { firstMessage: "Keep me" });
    const open = await openChatFile(created.ref);
    fs.beforeNextWrite(() => fs.files.delete(`lib-1/${created.ref.path}`));
    const saved = await appendUserMessage(open, "Still here");
    expect(saved.notice).toMatch(/saved again as a new file/);
    expect(texts(fs.files.get(`lib-1/${saved.ref.path}`)!)).toEqual(["Keep me", "Still here"]);
  });

  it("gives up with an error if the file keeps changing", async () => {
    const created = await createChatFile("lib-1", { firstMessage: "x" });
    const open = await openChatFile(created.ref);
    const key = `lib-1/${created.ref.path}`;
    const churn = () => {
      fs.files.set(key, fs.files.get(key)! + "\n\n## User\n\nchurn " + Math.random());
      fs.beforeNextWrite(churn);
    };
    fs.beforeNextWrite(churn);
    await expect(appendUserMessage(open, "y")).rejects.toThrow(/kept changing/);
    expect(texts(fs.files.get(key)!)[0]).toBe("x");
  });
});
