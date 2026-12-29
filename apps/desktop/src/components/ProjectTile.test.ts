// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { afterEach, describe, expect, it } from "vitest";
import { fakeFs } from "../test-support/fake-fs";
import ProjectTile from "./ProjectTile.svelte";

afterEach(() => {
  cleanup();
  clearMocks();
});

const listing = (slug: string, name: string) => ({
  libraryId: "lib-1",
  libraryLabel: "App Chats",
  folder: `AI/Projects/${slug}`,
  slug,
  path: `AI/Projects/${slug}/PROJECT.md`,
  text: `---\nname: ${name}\nid: ${slug}\ntask-app-team: t1\n---\n`,
  version: "v",
  modifiedMs: 1,
});

describe("the Project widget", () => {
  it("shows on Home what it showed last, before anything answers", async () => {
    location.hash = "#/home";
    try {
      const options = {
        projects: { projects: [listing("apollo", "Apollo")], projectsFolders: [], problems: [] },
        extra: (cmd: string, args: Record<string, unknown>) => {
          if (cmd === "floating_sources") {
            return ["list_teams", "list_issues"].map((tool) => ({
              connection: "Task App",
              tool,
              available: true,
            }));
          }
          if (cmd !== "floating_tool_call") return null;
          const list =
            args.tool === "list_teams"
              ? [{ id: "t1", name: "Core" }]
              : [{ id: "i1", identifier: "TSK-1", title: "Ship it" }];
          return { status: "ok", result: JSON.stringify(list) };
        },
      };
      fakeFs(undefined, options);
      render(ProjectTile);
      await screen.findByText("Ship it");
      await waitFor(() => expect(localStorage.getItem("home-cache:project")).toContain("Ship it"));
      cleanup();
      clearMocks();

      // Nothing answers this time.
      mockIPC(() => new Promise(() => {}));
      render(ProjectTile);
      expect(screen.getByText("Ship it")).toBeTruthy();
    } finally {
      location.hash = "";
      localStorage.clear();
    }
  });

  it("shows the next task and recent chats, and adds a task to the linked team", async () => {
    const calls: { tool: string; args: Record<string, unknown> }[] = [];
    const tools = ["list_teams", "list_issues"].map((tool) => ({
      connection: "Task App",
      tool,
      available: true,
    }));
    const fs = fakeFs(undefined, {
      projects: { projects: [listing("apollo", "Apollo")], projectsFolders: [], problems: [] },
      extra: (cmd, args) => {
        if (cmd === "floating_sources") return tools;
        if (cmd === "floating_tool_call") {
          calls.push({ tool: args.tool as string, args: args.input as Record<string, unknown> });
          const list =
            args.tool === "list_teams"
              ? [{ id: "t1", name: "Core" }]
              : (args.input as { stateType?: string }).stateType === "started"
                ? [{ id: "i1", identifier: "TSK-1", title: "Ship it" }]
                : [];
          return { status: "ok", result: JSON.stringify(list) };
        }
        return null;
      },
    });
    fs.files.set("lib-1/AI/Projects/apollo/chats/a.md", "---\ntype: Chat\ntitle: Kickoff\n---\n");
    render(ProjectTile);

    await screen.findByText("Ship it");
    expect(screen.getByRole("link", { name: "Kickoff" })).toBeTruthy();

    await fireEvent.click(screen.getByRole("button", { name: "New task" }));
    const box = screen.getByRole("textbox", { name: "New task" });
    await fireEvent.input(box, { target: { value: "Write docs" } });
    await fireEvent.submit(box.closest("form")!);

    await waitFor(() =>
      expect(calls.find((c) => c.tool === "create_issue")?.args).toEqual({
        title: "Write docs",
        assignee: "me",
        teamId: "t1",
      }),
    );
  });

  it("says it couldn't load your projects, not that you have none", async () => {
    mockIPC((cmd) => {
      if (cmd === "list_projects") throw new Error("disk is away");
      return null;
    });
    render(ProjectTile);
    expect((await screen.findByRole("alert")).textContent).toContain("disk is away");
    expect(screen.queryByText(/no projects yet/)).toBeNull();
  });

  it("says why when no project can be read", async () => {
    fakeFs(undefined, {
      projects: { projects: [], projectsFolders: [], problems: [{ message: "no access" }] },
    });
    render(ProjectTile);
    expect((await screen.findByRole("alert")).textContent).toContain("no access");
    expect(screen.queryByText(/no projects yet/)).toBeNull();
  });
});
