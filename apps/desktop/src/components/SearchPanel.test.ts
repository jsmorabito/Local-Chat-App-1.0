// @vitest-environment jsdom
// Search in the sidebar (task 4.4b).
import { emit } from "@tauri-apps/api/event";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor, within } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SearchQuery } from "../lib/backend";
import Sidebar from "./Sidebar.svelte";

const fm = (title: string, extra = "") =>
  `type: Chat\ntitle: "${title}"\nupdated: "2026-10-16T09:00:00.000Z"\n${extra}`;

describe("searching chats from the sidebar", () => {
  let queries: SearchQuery[];
  let index: { libraryId: string; path: string; title: string; snippet: string }[];

  beforeEach(() => {
    queries = [];
    index = [
      {
        libraryId: "lib-1",
        path: "saturn.md",
        title: "Saturn V",
        snippet: "…had three stages: S-IC…",
      },
      {
        libraryId: "lib-2",
        path: "pasta.md",
        title: "Dinner",
        snippet: "pasta with three cheeses",
      },
    ];
    mockIPC(
      (cmd, args) => {
        if (cmd === "list_chats")
          return {
            chats: [
              {
                libraryId: "lib-1",
                libraryLabel: "App Chats",
                path: "saturn.md",
                frontmatter: fm("Saturn V", 'project-id: "proj-1"\n'),
                modifiedMs: 1,
              },
              {
                libraryId: "lib-2",
                libraryLabel: "Dev Vault",
                path: "pasta.md",
                frontmatter: fm("Dinner"),
                modifiedMs: 1,
              },
            ],
            problems: [],
          };
        if (cmd === "search_chats") {
          const q = (args as { query: SearchQuery }).query;
          queries.push(q);
          const words = q.text.toLowerCase().split(/\s+/).filter(Boolean);
          const hits = index
            .filter((h) => !q.libraryIds?.length || q.libraryIds.includes(h.libraryId))
            .filter((h) => words.every((w) => `${h.title} ${h.snippet}`.toLowerCase().includes(w)))
            .map((h) => ({ ...h, updatedMs: Date.UTC(2026, 9, 16), score: 1 }));
          return { hits, total: hits.length };
        }
        throw new Error(`unexpected ${cmd}`);
      },
      { shouldMockEvents: true },
    );
  });
  afterEach(() => {
    cleanup();
    clearMocks();
  });

  const show = () => render(Sidebar, { route: { name: "chat" }, onNewChat: () => {} });

  it("shows results with highlighted snippets in place of the chat list", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "Search" }));
    const list = await screen.findByRole("list", { name: "Chat list" });
    await waitFor(() => expect(list.textContent).toContain("Saturn V"));
    await user.type(screen.getByLabelText("Search chats"), "three stages");
    const results = await screen.findByRole("list", { name: "Search results" });
    await waitFor(() => expect(within(results).getAllByRole("link")).toHaveLength(1));
    const link = within(results).getByRole("link");
    expect(link.getAttribute("href")).toBe(`#/chat/${encodeURIComponent("lib-1/saturn.md")}`);
    expect([...link.querySelectorAll("mark")].map((m) => m.textContent)).toEqual([
      "three",
      "stages",
    ]);
    expect(link.textContent).toContain("App Chats");
    expect(screen.getByText("1 chat")).toBeTruthy();
    // The normal list is hidden while searching.
    expect(list.closest("[hidden]")).not.toBeNull();
    expect(queries.at(-1)).toEqual({ text: "three stages" });
  });

  it("filters by library and project, and clears back to the chat list", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "Search" }));
    await screen.findByText("Saturn V");
    await user.type(screen.getByLabelText("Search chats"), "three");
    await waitFor(() => expect(screen.getByText("2 chats")).toBeTruthy());
    await user.click(screen.getByRole("button", { name: "Filters" }));
    await user.selectOptions(screen.getByLabelText("Library"), "lib-2");
    await waitFor(() => expect(screen.getByText("1 chat")).toBeTruthy());
    expect(queries.at(-1)?.libraryIds).toEqual(["lib-2"]);
    // A project id the chats use, with no project found for it, is still offered.
    await user.selectOptions(screen.getByLabelText("Project"), "Unknown project (proj-1)");
    await waitFor(() => expect(queries.at(-1)?.projectId).toBe("proj-1"));
    await user.click(screen.getByRole("button", { name: "Clear" }));
    expect(screen.queryByRole("list", { name: "Search results" })).toBeNull();
    expect((screen.getByLabelText("Search chats") as HTMLInputElement).value).toBe("");
    expect(screen.getByRole("list", { name: "Chat list" }).closest("[hidden]")).toBeNull();
  });

  it("says when nothing matches, and searches again when chats change", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "Search" }));
    await screen.findByText("Saturn V");
    await user.type(screen.getByLabelText("Search chats"), "gnocchi");
    expect(await screen.findByText("No chats match.")).toBeTruthy();
    // A chat edited in Obsidian now mentions it.
    index.push({
      libraryId: "lib-1",
      path: "new.md",
      title: "Lunch",
      snippet: "gnocchi with sage",
    });
    await emit("chat-file-changed", { libraryId: "lib-1", path: "new.md", kind: "changed" });
    expect(await screen.findByText("1 chat")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Lunch/ })).toBeTruthy();
  });

  it("closes the search with Escape", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "Search" }));
    await screen.findByText("Saturn V");
    const box = screen.getByLabelText("Search chats");
    await user.type(box, "saturn");
    await screen.findByRole("list", { name: "Search results" });
    await user.type(box, "{Escape}");
    await waitFor(() => expect(screen.queryByRole("list", { name: "Search results" })).toBeNull());
  });
});
