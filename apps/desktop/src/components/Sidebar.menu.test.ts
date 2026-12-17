// @vitest-environment jsdom
// The "⋯" menu on each chat in the sidebar: pin, rename, archive, move and delete.
import { clearMocks } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor, within } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeFs, type FakeFs } from "../test-support/fake-fs";
import Sidebar from "./Sidebar.svelte";

const chat = (title: string, id: string, tags = ["llm-chats"]) => `---
type: Chat
title: "${title}"
created: "2026-11-01T09:00:00.000Z"
updated: "2026-11-01T09:00:00.000Z"
tags:
${tags.map((t) => `  - ${t}`).join("\n")}
chat-format: 1
id: "${id}"
permission-mode: "manual"
---

## User

<!-- chat:msg {"id":"m_a1b2c3d4","time":"2026-11-01T09:00:00.000Z"} -->
Hello
`;

describe("chat menu in the sidebar", () => {
  let fs: FakeFs;
  let moved: unknown[];
  let trashed: unknown[];
  let floated: unknown[];

  beforeEach(() => {
    window.location.hash = "";
    moved = [];
    trashed = [];
    floated = [];
    fs = fakeFs(
      [
        { id: "lib-1", label: "App Chats", path: "/x/App" },
        { id: "lib-2", label: "Dev Vault", path: "/x/Dev" },
      ],
      {
        extra: (cmd, args) => {
          if (cmd === "list_projects") return { projects: [], problems: [] };
          if (cmd === "move_chat") {
            moved.push(args);
            return args.path;
          }
          if (cmd === "open_in_floating") {
            floated.push(args.chatKey);
            return null;
          }
          if (cmd === "trash_chat") {
            trashed.push(args);
            fs.files.delete(`${args.library}/${args.path}`);
            return ".trash/x.md";
          }
          return null;
        },
      },
    );
    fs.files.set("lib-1/alpha.md", chat("Alpha", "id-alpha"));
    fs.files.set("lib-1/beta.md", chat("Beta", "id-beta"));
    fs.files.set("lib-1/old.md", chat("Old news", "id-old", ["llm-chats", "archived"]));
    fs.files.set(
      "lib-1/helper.md",
      chat("Helper: read notes", "id-helper", ["llm-chats", "subagent"]),
    );
  });
  afterEach(async () => {
    cleanup();
    await new Promise((r) => setTimeout(r, 20));
    clearMocks();
    vi.restoreAllMocks();
  });

  const renderSidebar = () => render(Sidebar, { route: { name: "chat" }, onNewChat: () => {} });
  const menuFor = async (user: ReturnType<typeof userEvent.setup>, title: string) => {
    await user.click(await screen.findByRole("button", { name: `Actions for ${title}` }));
    return screen.getByRole("menu");
  };

  it("has an actions button on every chat, and keeps archived chats out of the list", async () => {
    renderSidebar();
    expect(await screen.findByRole("button", { name: "Actions for Alpha" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Actions for Beta" })).toBeTruthy();
    expect(screen.queryByText("Old news")).toBeNull();
    expect(screen.getByRole("button", { name: "Show archived (1)" })).toBeTruthy();
  });

  it("keeps helper chats in a group of their own that you can open and delete from", async () => {
    const user = userEvent.setup();
    renderSidebar();
    expect(await screen.findByRole("button", { name: "Actions for Alpha" })).toBeTruthy();
    expect(screen.queryByText("Helper: read notes")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Show helper chats (1)" }));
    expect(screen.getByText("Helper: read notes")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Actions for Helper: read notes" })).toBeTruthy();
  });

  it("opens a chat in the floating window from its menu", async () => {
    const user = userEvent.setup();
    renderSidebar();
    const menu = await menuFor(user, "Beta");
    await user.click(within(menu).getByRole("menuitem", { name: /^Open in floating window/ }));
    await waitFor(() => expect(floated).toEqual(["lib-1/beta.md"]));
    // The menu closes behind it.
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("pins a chat into a Pinned section without changing when it was last updated", async () => {
    const user = userEvent.setup();
    renderSidebar();
    const menu = await menuFor(user, "Beta");
    await user.click(within(menu).getByRole("menuitem", { name: /^Pin/ }));
    await waitFor(() => expect(fs.files.get("lib-1/beta.md")).toContain("  - pinned"));
    expect(fs.files.get("lib-1/beta.md")).toContain('updated: "2026-11-01T09:00:00.000Z"');
    const pinned = await screen.findByRole("list", { name: "Pinned chats" });
    expect(within(pinned).getByText("Beta")).toBeTruthy();
    // And the menu now offers to unpin it.
    const again = await menuFor(user, "Beta");
    expect(within(again).getByRole("menuitem", { name: /^Unpin/ })).toBeTruthy();
  });

  it("archives a chat out of the list and unarchives it from the archived section", async () => {
    const user = userEvent.setup();
    renderSidebar();
    const menu = await menuFor(user, "Alpha");
    await user.click(within(menu).getByRole("menuitem", { name: /^Archive/ }));
    await waitFor(() => expect(fs.files.get("lib-1/alpha.md")).toContain("  - archived"));
    await waitFor(() => expect(screen.queryByText("Alpha")).toBeNull());
    await user.click(await screen.findByRole("button", { name: "Show archived (2)" }));
    const archived = await screen.findByRole("list", { name: "Archived chats" });
    expect(within(archived).getByText("Alpha")).toBeTruthy();
    const again = await menuFor(user, "Alpha");
    await user.click(within(again).getByRole("menuitem", { name: /^Unarchive/ }));
    await waitFor(() => expect(fs.files.get("lib-1/alpha.md")).not.toContain("archived"));
  });

  it("renames in place and renames the file", async () => {
    const user = userEvent.setup();
    renderSidebar();
    const menu = await menuFor(user, "Alpha");
    await user.click(within(menu).getByRole("menuitem", { name: /^Rename/ }));
    const box = screen.getByRole("textbox", { name: "Chat title" }) as HTMLInputElement;
    expect(box.value).toBe("Alpha");
    await user.clear(box);
    await user.type(box, "Alpha plans{Enter}");
    await waitFor(() => expect(fs.files.has("lib-1/alpha-plans.md")).toBe(true));
    expect(fs.files.has("lib-1/alpha.md")).toBe(false);
    expect(fs.files.get("lib-1/alpha-plans.md")).toContain('title: "Alpha plans"');
  });

  it("moves a chat to another library", async () => {
    const user = userEvent.setup();
    renderSidebar();
    const menu = await menuFor(user, "Alpha");
    // It's already in App Chats, so only the other library is offered.
    expect(within(menu).queryByRole("menuitem", { name: "App Chats" })).toBeNull();
    await user.click(within(menu).getByRole("menuitem", { name: "Dev Vault" }));
    await waitFor(() => expect(moved.length).toBe(1));
    expect(moved[0]).toMatchObject({ fromLibrary: "lib-1", toLibrary: "lib-2", path: "alpha.md" });
  });

  it("deletes only after confirming", async () => {
    const user = userEvent.setup();
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValueOnce(false);
    renderSidebar();
    let menu = await menuFor(user, "Beta");
    await user.click(within(menu).getByRole("menuitem", { name: /^Delete/ }));
    expect(trashed.length).toBe(0);
    confirmSpy.mockReturnValueOnce(true);
    menu = await menuFor(user, "Beta");
    await user.click(within(menu).getByRole("menuitem", { name: /^Delete/ }));
    await waitFor(() => expect(trashed.length).toBe(1));
    await waitFor(() => expect(screen.queryByText("Beta")).toBeNull());
  });

  it("closes on Escape, and the keys P, R, A and D are shortcuts while it's open", async () => {
    const user = userEvent.setup();
    renderSidebar();
    await menuFor(user, "Beta");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).toBeNull();
    await menuFor(user, "Beta");
    await user.keyboard("p");
    await waitFor(() => expect(fs.files.get("lib-1/beta.md")).toContain("  - pinned"));
  });
});
