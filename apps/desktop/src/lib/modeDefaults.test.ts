// @vitest-environment jsdom
// Security review (task 9.4): Manual is the default everywhere a mode comes from, and nothing
// but the user's own choice this session turns on Bypass or Auto.
import { parseChat } from "@local-chat/chat-format";
import { clearMocks } from "@tauri-apps/api/mocks";
import { afterEach, describe, expect, it } from "vitest";
import { fakeFs } from "../test-support/fake-fs";
import { DEFAULT_SETTINGS } from "./backend";
import { createChatFile } from "./chats";
import { modeFromFile } from "./modes";

describe("Manual by default", () => {
  afterEach(() => clearMocks());

  it("is the default in settings", () => {
    expect(DEFAULT_SETTINGS.defaultPermissionMode).toBe("manual");
  });

  it("has no separate quick chat mode until one is picked", () => {
    expect(DEFAULT_SETTINGS.voice.quickPermissionMode).toBeNull();
  });

  it("is what a new chat file gets, and Bypass or Auto can't be asked for", async () => {
    const fs = fakeFs();
    for (const asked of [undefined, "bypass", "auto", "nonsense"]) {
      const o = await createChatFile("lib-1", {
        title: `t ${asked}`,
        ...(asked ? { permissionMode: asked } : {}),
      });
      const text = fs.files.get(`lib-1/${o.ref.path}`)!;
      expect(parseChat(text).chat.frontmatter.fields.permissionMode, String(asked)).toBe("manual");
    }
    const plan = await createChatFile("lib-1", { title: "p", permissionMode: "plan" });
    expect(plan.chat.frontmatter.fields.permissionMode).toBe("plan");
  });

  it("is what a chat file's Auto or unknown mode opens as", () => {
    // A file's Bypass is only a request: it applies after Rust's confirmation dialog this
    // session (ChatView.modes.test, gate.rs bypass_needs_confirming_for_that_chat_this_session).
    for (const v of ["auto", "anything", "", undefined])
      expect(modeFromFile(v), String(v)).toBe("manual");
    expect(modeFromFile("accept-edits")).toBe("accept-edits");
  });
});
