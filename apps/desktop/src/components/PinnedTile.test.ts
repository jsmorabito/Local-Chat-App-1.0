// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import { clearMocks } from "@tauri-apps/api/mocks";
import { afterEach, describe, expect, it } from "vitest";
import type { Settings } from "../lib/backend";
import { fakeFs } from "../test-support/fake-fs";
import PinnedTile from "./PinnedTile.svelte";

afterEach(() => {
  cleanup();
  clearMocks();
});

/** An app with no chats yet, keeping what is saved to settings. */
function app(pinned: unknown[] = []) {
  // The fake reads this object on every get_settings, so what is saved is what is read back.
  const settings: Partial<Settings> & { homePins?: unknown } = { homePins: pinned };
  const fs = fakeFs(undefined, {
    settings,
    extra: (cmd, args) => {
      if (cmd === "save_settings") {
        settings.homePins = (args.settings as typeof settings).homePins;
        return args.settings;
      }
      if (cmd === "list_artifacts") return { artifacts: [] };
      if (cmd === "floating_sources" || cmd === "list_mcp_servers") return [];
      return null;
    },
  });
  return Object.assign(() => settings.homePins, { files: fs.files });
}

describe("the Pinned widget", () => {
  it("pins a pasted link with the name you give it, and unpins it", async () => {
    const saved = app();
    render(PinnedTile);

    await fireEvent.click(await screen.findByRole("button", { name: "Choose what to pin" }));
    await fireEvent.input(screen.getByRole("searchbox"), {
      target: { value: "example.com/plan" },
    });
    await fireEvent.input(screen.getByRole("textbox", { name: "Name for the link" }), {
      target: { value: "The plan" },
    });
    await fireEvent.click(screen.getByRole("button", { name: "Pin link" }));

    const card = await screen.findByRole("button", { name: /The plan/ });
    await waitFor(() =>
      expect(saved()).toMatchObject([{ kind: "link", ref: "https://example.com/plan" }]),
    );
    await fireEvent.contextMenu(card);
    await fireEvent.click(await screen.findByRole("menuitem", { name: "Unpin" }));
    await waitFor(() => expect(saved()).toEqual([]));
  });

  it("finds a pinned chat by its id after it is renamed, and links to it", async () => {
    const saved = app([{ kind: "chat", ref: "lib-1/old.md", title: "Old name", id: "c1" }]);
    saved.files.set("lib-1/new.md", "---\ntype: Chat\nid: c1\ntitle: New name\n---\n");
    render(PinnedTile);

    const card = await screen.findByRole("link", { name: /New name/ });
    expect(card.getAttribute("href")).toBe("#/chat/lib-1%2Fnew.md");
  });

  it("renames and reorders a card from its right-click menu", async () => {
    const link = (ref: string, title: string) => ({ kind: "link", ref, title });
    const saved = app([link("https://a.example/", "First"), link("https://b.example/", "Second")]);
    render(PinnedTile);

    await fireEvent.contextMenu(await screen.findByRole("button", { name: "Second" }));
    await fireEvent.click(await screen.findByRole("menuitem", { name: "Move earlier" }));
    await waitFor(() => expect(saved()).toMatchObject([{ title: "Second" }, { title: "First" }]));

    await fireEvent.keyDown(screen.getByRole("button", { name: "First" }), {
      key: "F10",
      shiftKey: true,
    });
    await fireEvent.click(await screen.findByRole("menuitem", { name: "Rename…" }));
    const box = screen.getByRole("textbox", { name: "Name on the card" });
    await fireEvent.input(box, { target: { value: "Docs" } });
    await fireEvent.submit(box.closest("form")!);

    expect(await screen.findByRole("button", { name: "Docs" })).toBeTruthy();
  });
});
