import { parseChat, serializeChat } from "@local-chat/chat-format";
import { describe, expect, it } from "vitest";
import type { AttachmentData, AttachmentInfo } from "./backend";
import { buildProviderMessages, MAX_IMAGE_SEND_BYTES } from "./attachmentContent";
import { messageText, userMessageParts } from "./messageParts";

const PNG_B64 = "iVBORw0KGgo=";
const textB64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));

const info = (name: string, type: string, size = 10): AttachmentInfo => ({
  name,
  type,
  size,
  link: `attachments/chat-1/${encodeURIComponent(name)}`,
});

/** A chat file with one user message carrying these attachments, read back from disk form. */
function chatWith(files: AttachmentInfo[], text = "Look at these", fields = 'id: "chat-1"') {
  const base = parseChat(`---\ntype: Chat\nchat-format: 1\n${fields}\n---\n`).chat;
  base.body.messages.push({
    role: "user",
    meta: { id: "m_00000001" },
    text,
    parts: userMessageParts(text, files),
  });
  return parseChat(serializeChat(base)).chat;
}

function loader(files: Record<string, AttachmentData>) {
  const calls: { link: string; folder: string }[] = [];
  return {
    calls,
    load: async (link: string, folder: string) => {
      calls.push({ link, folder });
      const f = files[link];
      if (!f) throw new Error("No such file");
      return f;
    },
  };
}

describe("attachments in requests", () => {
  it("writes the callout after the text and keeps the text separate", () => {
    const chat = chatWith([info("photo.png", "image/png"), info("notes.txt", "text/plain")]);
    const text = serializeChat(chat);
    expect(text).toContain("Look at these\n\n> [!attachment]- 2 attachments");
    expect(text).toContain("> ![photo.png](attachments/chat-1/photo.png)");
    expect(text).toContain("> [notes.txt](attachments/chat-1/notes.txt)");
    expect(messageText(chat.body.messages[0]!)).toBe("Look at these");
  });

  it("sends images to models that take them and text files as text", async () => {
    const chat = chatWith([info("photo.png", "image/png"), info("notes.txt", "text/plain")]);
    const l = loader({
      "attachments/chat-1/photo.png": { type: "image/png", size: 8, base64: PNG_B64 },
      "attachments/chat-1/notes.txt": { type: "text/plain", size: 5, base64: textB64("héllo") },
    });
    const r = await buildProviderMessages(chat, { images: true, model: "m", load: l.load });
    expect(r.notices).toEqual([]);
    expect(r.messages[0]!.content).toEqual([
      { type: "text", text: "Look at these" },
      { type: "image", mediaType: "image/png", data: PNG_B64 },
      { type: "text", text: "Attached file “notes.txt”:\n\n```\nhéllo\n```" },
    ]);
    expect(l.calls.map((c) => c.folder)).toEqual(["chat-1", "chat-1"]);
  });

  it("leaves images out for models that can't see them, and says so", async () => {
    const chat = chatWith([info("photo.png", "image/png")]);
    const l = loader({});
    const r = await buildProviderMessages(chat, { images: false, model: "llama3.3", load: l.load });
    expect(r.messages[0]!.content).toEqual([{ type: "text", text: "Look at these" }]);
    expect(r.notices).toEqual(["llama3.3 can't take images, so “photo.png” wasn't sent."]);
    expect(l.calls).toEqual([]);
  });

  it("reports files it can't send: other types, too large, unreadable, changed", async () => {
    const chat = chatWith([
      info("report.pdf", "application/pdf"),
      info("huge.png", "image/png", MAX_IMAGE_SEND_BYTES + 1),
      info("gone.txt", "text/plain"),
      info("swapped.png", "image/png"),
    ]);
    const l = loader({
      "attachments/chat-1/swapped.png": {
        type: "application/octet-stream",
        size: 4,
        base64: "AAAA",
      },
    });
    const r = await buildProviderMessages(chat, { images: true, model: "m", load: l.load });
    expect(r.messages[0]!.content).toEqual([{ type: "text", text: "Look at these" }]);
    expect(r.notices).toHaveLength(4);
    expect(r.notices[0]).toContain("report.pdf");
    expect(r.notices[1]).toContain("too large");
    expect(r.notices[2]).toContain("couldn't be read");
    expect(r.notices[3]).toContain("changed on disk");
  });

  it("sends a message that is only an attachment", async () => {
    const chat = chatWith([info("photo.png", "image/png")], "");
    const l = loader({
      "attachments/chat-1/photo.png": { type: "image/png", size: 8, base64: PNG_B64 },
    });
    const r = await buildProviderMessages(chat, { images: true, model: "m", load: l.load });
    expect(r.messages[0]!.content).toEqual([
      { type: "image", mediaType: "image/png", data: PNG_B64 },
    ]);
  });

  it("finds a branch's attachments in its root chat's folder", async () => {
    const chat = chatWith(
      [info("notes.txt", "text/plain")],
      "Hi",
      'id: "branch-1"\nbranch:\n  root: "chat-1"\n  parent: "chat-1"\n  at: "m_00000001"',
    );
    const l = loader({
      "attachments/chat-1/notes.txt": { type: "text/plain", size: 2, base64: textB64("ok") },
    });
    await buildProviderMessages(chat, { images: true, model: "m", load: l.load });
    expect(chat.frontmatter.fields.branch?.root).toBe("chat-1");
    expect(l.calls[0]?.folder).toBe("chat-1");
  });

  it("says which chat message each sent message came from", async () => {
    const chat = chatWith([], "first");
    chat.body.messages.push({ role: "assistant", meta: { id: "m_00000002" }, text: "reply" });
    chat.body.messages.push({
      role: "assistant",
      meta: { id: "m_00000003", status: "error" },
      text: "broken",
    });
    chat.body.messages.push({ role: "user", meta: { id: "m_00000004" }, text: "again" });
    const out = await buildProviderMessages(chat, {
      images: true,
      model: "m",
      load: loader({}).load,
    });
    expect(out.messages).toHaveLength(3);
    expect(out.owners).toEqual([0, 1, 3]);
  });
});
