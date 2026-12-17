// @vitest-environment jsdom
// The Projects page with a task app connected: status groups, the board, and linking a vault
// project to a task app project.
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor, within } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "../lib/backend";
import Projects from "./Projects.svelte";

const NOTE = (extra: string) => `---\ntype: index\n${extra}---\n# Home\n`;
const TASK_PROJECTS = [
  { id: "t-1", name: "Interfacer", status: "started", goal: "Ship it", targetDate: "2026-12-31" },
  { id: "t-2", name: "Fielder", status: "planned", goal: "Discovery", progress: 0.25 },
  { id: "t-3", name: "Spare", status: "planned" },
];

describe("the Projects page with a task app", () => {
  let files: Map<string, { text: string; version: number }>;
  let connected: boolean;
  let alsoLinear: boolean;

  beforeEach(() => {
    location.hash = "";
    connected = true;
    alsoLinear = false;
    files = new Map([
      [
        "Projects/Interfacer/Interfacer.md",
        { text: NOTE("status: paused\ntask-app-project: t-1\n"), version: 1 },
      ],
      ["Projects/Launcher/Launcher.md", { text: NOTE("status: paused\n"), version: 1 }],
      ["Projects/Fielder/Fielder.md", { text: NOTE(""), version: 1 }],
    ]);
    mockIPC((cmd, args) => {
      const a = (args ?? {}) as Record<string, unknown>;
      switch (cmd) {
        case "get_settings":
          return {
            settings: { ...DEFAULT_SETTINGS, libraries: [{ id: "v", label: "Vault", path: "/v" }] },
            warnings: [],
          };
        case "list_projects":
          return {
            projects: [...files.entries()].map(([path, f]) => ({
              libraryId: "v",
              libraryLabel: "Vault",
              folder: path.split("/").slice(0, -1).join("/"),
              slug: path.split("/").at(-2),
              path,
              text: f.text,
              version: String(f.version),
              modifiedMs: 1,
            })),
            projectsFolders: [{ libraryId: "v", folder: "Projects" }],
            problems: [],
          };
        case "list_chats":
          return { chats: [], problems: [] };
        case "list_library_notes":
          return [];
        case "floating_sources":
          return connected
            ? [
                { connection: "Task App", tool: "list_projects", granted: true, available: true },
                ...(alsoLinear
                  ? [
                      {
                        connection: "Linear",
                        tool: "list_projects",
                        granted: true,
                        available: true,
                      },
                    ]
                  : []),
              ]
            : [];
        case "floating_tool_call":
          return {
            status: "ok",
            result: JSON.stringify({
              projects:
                a.connection === "Linear"
                  ? [{ id: "l-1", name: "Roadmap", status: "started" }]
                  : TASK_PROJECTS,
            }),
          };
        case "write_project": {
          const f = files.get(a.path as string)!;
          f.text = a.text as string;
          f.version++;
          return { status: "written", version: String(f.version), modifiedMs: 2 };
        }
        default:
          throw new Error(`unexpected ${cmd}`);
      }
    });
  });
  afterEach(() => {
    cleanup();
    clearMocks();
    localStorage.clear();
  });

  it("groups by status: the task app's for a linked project, the note's otherwise", async () => {
    render(Projects, {});
    // The vault's projects show first; the task app's follow.
    await screen.findByText("Spare");
    const started = await screen.findByRole("region", { name: "In progress" });
    expect(within(started).getByText("Interfacer")).toBeTruthy();
    expect(within(started).getByText("Ship it")).toBeTruthy();
    // The note says paused, the task app says started: the task app wins.
    const paused = screen.getByRole("region", { name: "Paused" });
    expect(within(paused).getByText("Launcher")).toBeTruthy();
    expect(within(paused).queryByText("Interfacer")).toBeNull();
    // An unlinked project with no status of its own counts as in progress.
    expect(within(started).getByText("Fielder")).toBeTruthy();
    // A task app project with no vault folder shows, marked.
    const planned = screen.getByRole("region", { name: "Planned" });
    expect(within(planned).getByText("Spare")).toBeTruthy();
    // Fielder in the task app isn't linked to the vault's Fielder, so it shows on its own too.
    expect(within(planned).getAllByText("Task App only")).toHaveLength(2);
  });

  it("filters to what isn't in the vault, and switches to the board", async () => {
    const user = userEvent.setup();
    render(Projects, {});
    await screen.findByText("Spare");
    await user.click(screen.getByRole("button", { name: "Not in your vault" }));
    expect(screen.queryByRole("region", { name: "In progress" })).toBeNull();
    expect(screen.getByText("Spare")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "All projects" }));
    await user.click(screen.getByRole("radio", { name: "Board" }));
    // Every status has a column, empty or not.
    for (const name of ["Planned", "In progress", "Paused", "Completed", "Canceled"])
      expect(screen.getByRole("region", { name })).toBeTruthy();
    expect(
      within(screen.getByRole("region", { name: "Completed" })).queryByRole("link"),
    ).toBeNull();
    expect(localStorage.getItem("projects-view")).toBe("board");
  });

  it("reads every connected task app, not just the first", async () => {
    alsoLinear = true;
    render(Projects, {});
    // Linear's project shows next to the Task App's, and one link choice names its source.
    await screen.findByText("Roadmap");
    await screen.findByText("Spare");
    const started = screen.getByRole("region", { name: "In progress" });
    expect(within(started).getByText("Roadmap")).toBeTruthy();
  });

  it("says how to connect when no task app is", async () => {
    connected = false;
    render(Projects, {});
    expect(await screen.findByText(/Connect the Task App/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Not in your vault" })).toBeNull();
  });

  it("links a vault project to a task app project and writes only that key", async () => {
    const user = userEvent.setup();
    location.hash = `#/projects/${encodeURIComponent("v/Projects/Launcher")}`;
    render(Projects, { project: "v/Projects/Launcher" });
    const select = (await screen.findByLabelText("Linked project")) as HTMLSelectElement;
    await waitFor(() => expect(select.options.length).toBeGreaterThan(1));
    // The one already linked to another project isn't offered.
    expect([...select.options].map((o) => o.textContent)).toEqual([
      "Not linked",
      "Fielder",
      "Spare",
    ]);
    await user.selectOptions(select, "t-3");
    await waitFor(() =>
      expect(files.get("Projects/Launcher/Launcher.md")!.text).toContain("task-app-project: t-3"),
    );
    const text = files.get("Projects/Launcher/Launcher.md")!.text;
    expect(text).toContain("status: paused");
    expect(text).not.toMatch(/^name:/m);
    expect(text).not.toMatch(/^pinned-notes:/m);
  });
});
