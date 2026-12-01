// @vitest-environment jsdom
// Vaults are for the assistant to work in: new chats are never saved in one.
import { clearMocks } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { chatLibraries } from "../lib/backend";
import { NEW_CHAT, clearDraft } from "../lib/drafts";
import { fakeFs } from "../test-support/fake-fs";
import ChatView from "./ChatView.svelte";

const PROVIDER = { id: "p1", label: "Test", preset: "openai", defaultModel: "gpt-4.1" };

describe("vaults", () => {
  afterEach(async () => {
    cleanup();
    clearDraft(NEW_CHAT);
    await new Promise((r) => setTimeout(r, 20));
    clearMocks();
  });

  it("keeps chat folders, in order, and treats older libraries as chat folders", () => {
    expect(
      chatLibraries([
        { id: "v", role: "vault" as const },
        { id: "a", role: "chats" as const },
        { id: "old" },
      ]).map((l) => l.id),
    ).toEqual(["a", "old"]);
  });

  it("saves a new chat in the first chat folder, even with a vault listed before it", async () => {
    const fs = fakeFs(
      [
        { id: "vault-1", label: "Notes", path: "/x/Notes", role: "vault" },
        { id: "lib-1", label: "Chats", path: "/x/Chats", role: "chats" },
      ],
      { settings: { providers: [PROVIDER] as never } },
    );
    const user = userEvent.setup();
    render(ChatView);
    await user.type(await screen.findByRole("textbox", { name: "Message" }), "Hello{Enter}");
    await waitFor(() => expect(fs.calls.some((c) => c.cmd === "create_chat")).toBe(true));
    expect(fs.calls.find((c) => c.cmd === "create_chat")?.args.library).toBe("lib-1");
  });
});
