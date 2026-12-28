// @vitest-environment jsdom
import { clearMocks } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor, within } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { NO_EXPERIMENTS, resetMemoryBackend } from "../lib/backend";
import { resetCodeChats } from "../lib/codeChats.svelte";
import { projectMenu } from "../lib/projectMenu";
import type { LoadedProject } from "../lib/projects";
import { folderProject } from "../lib/sidebarGroups";
import { fakeFs } from "../test-support/fake-fs";
import Projects from "../routes/Projects.svelte";
import Sidebar from "./Sidebar.svelte";

const session = (n: number, title: string) => ({
  id: `${String(n).padStart(8, "0")}-2222-3333-4444-555555555555`,
  title,
  project: "apollo",
  folder: "/made/up/apollo",
  branch: "main",
  updated: new Date(Date.UTC(2026, 0, n)).toISOString(),
  fromTerminal: false,
});

const chat = (title: string, day: string) =>
  `---\ntype: Chat\nid: ${title}\ntitle: ${title}\nupdated: 2026-01-${day}T00:00:00Z\n---\n`;

describe("code chats in the sidebar (mocked IPC)", () => {
  afterEach(() => {
    cleanup();
    clearMocks();
    resetMemoryBackend();
    resetCodeChats();
    localStorage.clear();
  });

  const titles = (list: HTMLElement, order: string[]) =>
    within(list)
      .getAllByRole("link")
      .map((a) => order.find((o) => a.textContent?.trim().startsWith(o)));

  const ONE = "00000001-2222-3333-4444-555555555555";

  function setup(sessions: unknown[], on = true) {
    const marks: Record<string, unknown> = {};
    const fs = fakeFs(undefined, {
      projects: {
        projects: [
          {
            libraryId: "lib-1",
            libraryLabel: "App Chats",
            folder: "Projects/apollo",
            slug: "apollo",
            path: "Projects/apollo/PROJECT.md",
            text: "---\nname: Apollo\nid: apollo-1\n---\n",
            version: "1",
            modifiedMs: null,
          },
        ],
        projectsFolders: [],
        problems: [],
      },
      settings: { experimental: { ...NO_EXPERIMENTS, codeChats: on } },
      extra: (cmd, args) => {
        if (cmd === "list_library_notes") return [];
        if (cmd === "code_chats_marks") return { ...marks };
        if (cmd === "code_chats_mark") {
          const { id, mark } = args as { id: string; mark: unknown };
          marks[id] = mark;
          return null;
        }
        if (cmd === "code_chats_list") return sessions;
        if (cmd === "code_chats_status") return { "00000003-2222-3333-4444-555555555555": "busy" };
        if (cmd === "code_chats_search")
          return [{ id: "00000001-2222-3333-4444-555555555555", snippet: "the heat shield" }];
        throw new Error(`unexpected ${cmd}`);
      },
    });
    fs.files.set("lib-1/Older.md", chat("Older", "02"));
    fs.files.set("lib-1/Newer.md", chat("Newer", "04"));
    render(Sidebar, { route: { name: "chat" }, onNewChat: () => {} });
    return fs;
  }

  it("groups them by the folder they ran in, and shows which is working", async () => {
    setup([session(3, "Fix the timer"), session(1, "Dock the ship")]);
    const folder = await screen.findByRole("list", { name: "Code chats in apollo" });
    expect(titles(folder, ["Fix the timer", "Dock the ship"])).toEqual([
      "Fix the timer",
      "Dock the ship",
    ]);
    expect(await within(folder).findByRole("img", { name: "Working" })).toBeTruthy();
    const mine = screen.getByRole("list", { name: "Chat list" });
    expect(titles(mine, ["Newer", "Older"])).toEqual(["Newer", "Older"]);
  });

  it("pins a code chat", async () => {
    const fs = setup([session(3, "Fix the timer"), session(1, "Dock the ship")]);
    await userEvent.click(await screen.findByRole("button", { name: "Actions for Dock the ship" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Pin" }));
    const pinned = await screen.findByRole("list", { name: "Pinned chats" });
    expect(within(pinned).getByText("Dock the ship")).toBeTruthy();
    expect(fs.calls.find((c) => c.cmd === "code_chats_mark")?.args).toEqual({
      id: ONE,
      mark: { pinned: true },
    });
  });

  it("adds a code chat and one of your chats to a project", async () => {
    const fs = setup([session(1, "Dock the ship")]);
    for (const title of ["Dock the ship", "Older"]) {
      await userEvent.click(await screen.findByRole("button", { name: `Actions for ${title}` }));
      await userEvent.click(screen.getByRole("menuitem", { name: /Add to project/ }));
      await userEvent.click(screen.getByRole("menuitemradio", { name: "Apollo" }));
      const project = await screen.findByRole("list", { name: "Chats in Apollo" });
      expect(await within(project).findByText(title)).toBeTruthy();
    }
    expect(fs.files.get("lib-1/Older.md")).toContain('project-id: "apollo-1"');
    expect(screen.queryByRole("list", { name: "Code chats in apollo" })).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "Actions for Older" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Remove from project" }));
    await waitFor(() => expect(fs.files.get("lib-1/Older.md")).not.toContain("project"));
  });

  it("groups, sorts and filters as you choose, and remembers it", async () => {
    setup([session(3, "Fix the timer"), session(1, "Dock the ship")]);
    const pick = async (menu: RegExp, choice: string) => {
      await userEvent.click(screen.getByRole("button", { name: "Group and sort chats" }));
      await userEvent.click(screen.getByRole("menuitem", { name: menu }));
      await userEvent.click(screen.getByRole("menuitemradio", { name: choice }));
    };
    await screen.findByText("Newer");
    await screen.findByText("Fix the timer");
    await pick(/Group by/, "None");
    await pick(/Sort by/, "Name");
    const all = ["Dock the ship", "Fix the timer", "Newer", "Older"];
    const list = screen.getByRole("list", { name: "Chat list" });
    expect(titles(list, all)).toEqual(all);

    await pick(/Show/, "Your chats");
    expect(screen.queryByText("Fix the timer")).toBeNull();
    expect(JSON.parse(localStorage.getItem("sidebar-view")!)).toMatchObject({
      group: "none",
      sort: "name",
      show: "chats",
    });

    await userEvent.click(screen.getByRole("button", { name: "Group and sort chats" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Reset to defaults" }));
    expect(await screen.findByRole("list", { name: "Code chats in apollo" })).toBeTruthy();
  });

  it("lists a project's recent chats and code chats on its page", async () => {
    const fs = setup([session(3, "Fix the timer")]);
    fs.files.set(
      "lib-1/Older.md",
      `${chat("Older", "02").slice(0, -4)}project-id: apollo-1\n---\n`,
    );
    await userEvent.click(await screen.findByRole("button", { name: "Actions for Fix the timer" }));
    await userEvent.click(screen.getByRole("menuitem", { name: /Add to project/ }));
    await userEvent.click(screen.getByRole("menuitemradio", { name: "Apollo" }));
    render(Projects, { project: "lib-1/Projects/apollo" });
    await userEvent.click(await screen.findByRole("tab", { name: "Chats" }));
    const list = await screen.findByRole("list", { name: "Chats in this project" });
    const crumbs = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(within(crumbs).getByRole("link", { name: "Projects" }).getAttribute("href")).toBe(
      "#/projects",
    );
    // The overview's list isn't beside it: the project has the page to itself.
    expect(screen.queryByRole("region", { name: "All projects" })).toBeNull();
    await within(list).findByText("Fix the timer");
    expect(titles(list, ["Fix the timer", "Older"])).toEqual(["Fix the timer", "Older"]);
  });

  it("links a folder to a project, and lets one chat leave it", async () => {
    const fs = setup([session(3, "Fix the timer"), session(1, "Dock the ship")]);
    await userEvent.click(
      await screen.findByRole("button", { name: "Actions for the apollo folder" }),
    );
    await userEvent.click(screen.getByRole("menuitem", { name: /Add to project/ }));
    await userEvent.click(screen.getByRole("menuitemradio", { name: "Apollo" }));
    const project = await screen.findByRole("list", { name: "Chats in Apollo" });
    await within(project).findByText("Fix the timer");
    expect(titles(project, ["Fix the timer", "Dock the ship"])).toEqual([
      "Fix the timer",
      "Dock the ship",
    ]);
    expect(fs.calls.find((c) => c.cmd === "code_chats_mark")?.args).toEqual({
      id: "folder:/made/up/apollo",
      mark: { pinned: false, project: "apollo-1" },
    });

    await userEvent.click(screen.getByRole("button", { name: "Actions for Dock the ship" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Remove from project" }));
    const loose = await screen.findByRole("list", { name: "Code chats in apollo" });
    expect(within(loose).getByText("Dock the ship")).toBeTruthy();

    // The project's page lists the folder, and can let it go.
    render(Projects, { project: "lib-1/Projects/apollo" });
    const folders = await screen.findByRole("list", { name: "Code chat folders" });
    await userEvent.click(within(folders).getByRole("button", { name: "Remove" }));
    await waitFor(() =>
      expect(screen.queryByRole("list", { name: "Code chat folders" })).toBeNull(),
    );
  });

  it("doesn't let a home folder's link reach the folders inside it", () => {
    const marks = {
      "folder:/Users/me": { pinned: false, project: "home" },
      "folder:/Users/me/code/app": { pinned: false, project: "app" },
    };
    expect(folderProject("/Users/me", marks)).toBe("home");
    expect(folderProject("/Users/me/other", marks)).toBeUndefined();
    expect(folderProject("/Users/me/code/app/packages/x", marks)).toBe("app");
    expect(folderProject("/Users/me/code/app/.claude/worktrees/w", marks)).toBe("app");
  });

  it("gives same-named projects different menu labels", () => {
    const web = (folder: string) =>
      ({ name: "Web", libraryLabel: "Vault", folder, path: folder }) as LoadedProject;
    const [menu] = projectMenu([web("Projects/a"), web("Projects/b")], undefined, () => {});
    const labels = menu?.type === "submenu" ? menu.items.map((i) => i.label) : [];
    expect(labels).toEqual(["Web (Projects/a)", "Web (Projects/b)"]);
  });

  it("ignores a remembered code-only filter while code chats are off", async () => {
    localStorage.setItem("sidebar-view", JSON.stringify({ show: "code" }));
    setup([], false);
    expect(await screen.findByText("Newer")).toBeTruthy();
    expect(screen.queryByText(/No chats match/)).toBeNull();
  });

  it("shows only the latest until you ask for more", async () => {
    setup(Array.from({ length: 11 }, (_, i) => session(11 - i, `Session ${11 - i}`)));
    const more = await screen.findByRole("button", { name: "Show more code chats (1)" });
    expect(screen.queryByText("Session 1")).toBeNull();
    await userEvent.click(more);
    expect(screen.getByText("Session 1")).toBeTruthy();
  });

  it("searches their titles and what was said", async () => {
    setup([session(3, "Fix the timer"), session(1, "Dock the ship")]);
    await userEvent.click(await screen.findByRole("button", { name: "Search" }));
    await userEvent.type(screen.getByRole("searchbox", { name: "Search chats" }), "shield");
    const results = await screen.findByRole("list", { name: "Code chat results" });
    expect(await within(results).findByText("the heat shield")).toBeTruthy();
    expect(within(results).getByText("Dock the ship")).toBeTruthy();
    expect(within(results).queryByText("Fix the timer")).toBeNull();
  });

  it("shows none while the switch is off", async () => {
    const fs = setup([session(3, "Fix the timer")], false);
    await screen.findByText("Newer");
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByText("Fix the timer")).toBeNull();
    expect(fs.calls.some((c) => c.cmd.startsWith("code_chats"))).toBe(false);
  });
});
