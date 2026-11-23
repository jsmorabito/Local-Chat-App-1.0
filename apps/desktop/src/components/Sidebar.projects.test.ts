// @vitest-environment jsdom
// The sidebar grouped by project, and search filtered by project (task 8.3).
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor, within } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fixtureProject from "../../../../fixtures/vault/AI/Projects/apollo-research/PROJECT.md?raw";
import type { SearchQuery } from "../lib/backend";
import Sidebar from "./Sidebar.svelte";

const fm = (title: string, extra = "") =>
  `type: Chat\ntitle: "${title}"\nupdated: "2026-10-16T09:00:00.000Z"\n${extra}`;

describe("projects in the sidebar", () => {
  let queries: SearchQuery[];
  let withProjects: boolean;
  beforeEach(() => {
    queries = [];
    withProjects = true;
    mockIPC(
      (cmd, args) => {
        switch (cmd) {
          case "list_chats":
            return {
              chats: [
                {
                  libraryId: "v",
                  libraryLabel: "Vault",
                  path: "AI/Projects/apollo-research/chats/old.md",
                  frontmatter: fm("Mission list", 'project: "Apollo research"\n'),
                  modifiedMs: 1,
                },
                {
                  libraryId: "own",
                  libraryLabel: "App",
                  path: "linked.md",
                  frontmatter: fm("Linked", 'project-id: "8b0f3c52-6d1e-4c8e-9a51-2f7d0c1e9b44"\n'),
                  modifiedMs: 1,
                },
                {
                  libraryId: "v",
                  libraryLabel: "Vault",
                  path: "LLM Chats/loose.md",
                  frontmatter: fm("Loose"),
                  modifiedMs: 1,
                },
              ],
              problems: [],
            };
          case "list_projects":
            return {
              projects: withProjects
                ? [
                    {
                      libraryId: "v",
                      libraryLabel: "Vault",
                      folder: "AI/Projects/apollo-research",
                      slug: "apollo-research",
                      path: "AI/Projects/apollo-research/PROJECT.md",
                      text: fixtureProject,
                      version: "1",
                      modifiedMs: 1,
                    },
                  ]
                : [],
              projectsFolders: [],
              problems: [],
            };
          case "search_chats":
            queries.push((args as { query: SearchQuery }).query);
            return { hits: [], total: 0 };
          default:
            throw new Error(`unexpected ${cmd}`);
        }
      },
      { shouldMockEvents: true },
    );
  });
  afterEach(() => {
    cleanup();
    clearMocks();
  });

  const show = () => render(Sidebar, { route: { name: "chat" }, onNewChat: () => {} });

  it("groups chats under their project, the rest under Other chats", async () => {
    show();
    const group = await screen.findByRole("list", { name: "Chats in Apollo research" });
    // Both have the same update time, so compare without order.
    const titles = within(group)
      .getAllByRole("link")
      .map((a) => a.querySelector(".title")?.textContent);
    expect(titles.sort()).toEqual(["Linked", "Mission list"]);
    const rest = screen.getByRole("list", { name: "Chat list" });
    expect(within(rest).getAllByRole("link")).toHaveLength(1);
    expect(within(rest).getByText("Loose")).toBeTruthy();
    expect(screen.getByText("Other chats")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Project" }).getAttribute("href")).toBe(
      `#/projects/${encodeURIComponent("v/AI/Projects/apollo-research")}`,
    );
  });

  it("shows a plain list without projects", async () => {
    withProjects = false;
    show();
    const rest = await screen.findByRole("list", { name: "Chat list" });
    await waitFor(() => expect(within(rest).getAllByRole("link")).toHaveLength(3));
    expect(screen.queryByText("Other chats")).toBeNull();
  });

  it("filters search by project, by name", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "Search" }));
    await screen.findByRole("list", { name: "Chats in Apollo research" });
    await user.click(screen.getByRole("button", { name: "Filters" }));
    await user.selectOptions(screen.getByLabelText("Project"), "Apollo research");
    await waitFor(() =>
      expect(queries.at(-1)?.project).toEqual({
        id: "8b0f3c52-6d1e-4c8e-9a51-2f7d0c1e9b44",
        libraryId: "v",
        folder: "AI/Projects/apollo-research",
        name: "Apollo research",
      }),
    );
    expect(queries.at(-1)?.projectId).toBeUndefined();
  });
});
