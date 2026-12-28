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
  let asked: unknown[];
  let issuesDown: boolean;
  let holdTeams: Promise<void> | null;

  beforeEach(() => {
    location.hash = "";
    connected = true;
    alsoLinear = false;
    asked = [];
    issuesDown = false;
    holdTeams = null;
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
        case "list_artifacts": {
          const page = (folder: string, title: string) => ({
            libraryId: "v",
            libraryLabel: "Vault",
            path: `${folder}/Artifacts/${title}.html`,
            title,
            project: folder,
            modifiedMs: 1,
          });
          return {
            artifacts: [page("Projects/Launcher", "Mock-up"), page("Projects/Fielder", "Other")],
          };
        }
        case "list_reports": {
          const report = (title: string, names: string[], group: string | null = null) => ({
            libraryId: "v",
            libraryLabel: "Vault",
            path: `Reports/${title}.md`,
            title,
            names,
            group,
            modifiedMs: 1,
          });
          return {
            libraryLabel: "Vault",
            folder: "Reports",
            reports: [
              report("Tagged", ["launcher"]),
              report("Filed", [], "Launcher"),
              report("Elsewhere", ["Fielder"]),
            ],
          };
        }
        case "floating_sources":
          return connected
            ? [
                { connection: "Task App", tool: "list_projects", granted: true, available: true },
                { connection: "Task App", tool: "list_teams", granted: true, available: true },
                { connection: "GitHub", tool: "search_issues", granted: true, available: true },
                { connection: "Linear", tool: "list_issues", granted: true, available: true },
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
          if (a.tool === "list_issues" && issuesDown)
            return { status: "error", reason: "Signed out" };
          if (a.tool === "list_teams" && holdTeams)
            return holdTeams.then(() => ({
              status: "ok",
              result: JSON.stringify([{ id: "i", name: "Interfacer" }]),
            }));
          if (a.tool === "list_teams")
            return {
              status: "ok",
              result: JSON.stringify([
                { id: "s", name: "Software", parentId: null },
                { id: "i", name: "Interfacer", parentId: "s" },
              ]),
            };
          if (a.tool === "search_issues") {
            asked.push(a.input);
            const found = [{ number: 7, title: "A repo bug", state: "open" }];
            return { status: "ok", result: JSON.stringify({ total_count: 240, items: found }) };
          }
          if (a.tool === "list_issues" && a.connection === "Linear") {
            const input = a.input as { state: string };
            asked.push(input);
            const found =
              input.state === "unstarted"
                ? [{ id: "PRO-1", title: "A workspace issue", statusType: "unstarted" }]
                : [];
            return { status: "ok", result: JSON.stringify({ issues: found }) };
          }
          if (a.tool === "list_issues") {
            const input = a.input as { teamId?: string; projectId?: string; stateType: string };
            asked.push(input);
            const issue = (identifier: string, title: string) => ({ identifier, title });
            // INT-1 is in both the team and the project.
            const found =
              input.stateType === "backlog"
                ? [issue("INT-1", "Fix the text")]
                : input.stateType === "started" && input.teamId
                  ? [issue("INT-2", "Build tabs")]
                  : [];
            return { status: "ok", result: JSON.stringify(found) };
          }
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

  it("links a team, and lists its issues and the project's once each", async () => {
    const user = userEvent.setup();
    render(Projects, { project: "v/Projects/Interfacer" });
    const select = (await screen.findByLabelText("Linked team")) as HTMLSelectElement;
    await waitFor(() => expect(select.options.length).toBeGreaterThan(1));
    expect([...select.options].map((o) => o.textContent)).toContain("Software / Interfacer");
    await user.selectOptions(select, "i");
    await waitFor(() =>
      expect(files.get("Projects/Interfacer/Interfacer.md")!.text).toContain("task-app-team: i"),
    );
    await user.click(screen.getByRole("tab", { name: "Issues" }));
    const started = await screen.findByRole("region", { name: "In progress" });
    expect(within(started).getByText("Build tabs")).toBeTruthy();
    expect(screen.getAllByText("Fix the text")).toHaveLength(1);
    expect(asked).toContainEqual({ teamId: "i", stateType: "backlog", limit: 200 });
    expect(asked).toContainEqual({ projectId: "t-1", stateType: "backlog", limit: 200 });
  });

  it("links a GitHub repository and a Linear workspace, and lists their issues", async () => {
    const user = userEvent.setup();
    render(Projects, { project: "v/Projects/Launcher" });
    const note = () => files.get("Projects/Launcher/Launcher.md")!.text;
    await user.click(await screen.findByRole("button", { name: "Link a repository" }));
    const box = screen.getByLabelText("GitHub repository");
    await user.type(box, "not a repo{Enter}");
    expect(screen.getByText(/as owner\/name/)).toBeTruthy();
    await user.clear(box);
    await user.type(box, "https://github.com/me/launcher.git{Enter}");
    await waitFor(() => expect(note()).toContain("github-repo: me/launcher"));
    expect(screen.getByRole("button", { name: "Change repository me/launcher" })).toBeTruthy();
    await user.selectOptions(await screen.findByLabelText("Linear workspace"), "Linear");
    await waitFor(() => expect(note()).toContain("linear-workspace: Linear"));
    await user.click(screen.getByRole("tab", { name: "Issues" }));
    expect(await screen.findByText("A repo bug")).toBeTruthy();
    expect(screen.getByText("A workspace issue")).toBeTruthy();
    expect(screen.getByText("There are more in GitHub than are listed here.")).toBeTruthy();
    expect(asked).toContainEqual({ query: "repo:me/launcher is:issue is:open", perPage: 100 });
    // The whole workspace: no team or project is named.
    expect(asked).toContainEqual(expect.objectContaining({ state: "started", limit: 100 }));
    expect(asked).not.toContainEqual(expect.objectContaining({ team: expect.anything() }));
  });

  it("shows the project's pages and the reports that name it", async () => {
    render(Projects, { project: "v/Projects/Launcher" });
    await userEvent.click(await screen.findByRole("tab", { name: "Artifacts" }));
    const reports = await screen.findByRole("region", { name: "Reports" });
    expect(within(reports).getByText("Tagged")).toBeTruthy();
    expect(within(reports).getByText("Filed")).toBeTruthy();
    expect(screen.getByText("Mock-up")).toBeTruthy();
    expect(screen.queryByText("Elsewhere")).toBeNull();
    expect(screen.queryByText("Other")).toBeNull();
  });

  it("says once that a task app failed for both its links", async () => {
    issuesDown = true;
    files.get("Projects/Interfacer/Interfacer.md")!.text = NOTE(
      "task-app-project: t-1\ntask-app-team: i\n",
    );
    render(Projects, { project: "v/Projects/Interfacer" });
    await userEvent.click(await screen.findByRole("tab", { name: "Issues" }));
    expect(await screen.findAllByText(/Signed out/)).toHaveLength(1);
  });

  it("doesn't call a link missing while it is still being looked up", async () => {
    let release = () => {};
    holdTeams = new Promise((resolve) => (release = resolve));
    files.get("Projects/Launcher/Launcher.md")!.text = NOTE("task-app-team: i\n");
    render(Projects, { project: "v/Projects/Launcher" });
    await userEvent.click(await screen.findByRole("tab", { name: "Issues" }));
    expect(screen.queryByText(/linked team/)).toBeNull();
    release();
    expect(await screen.findByRole("heading", { name: "Open issues" })).toBeTruthy();
    expect(screen.queryByText(/linked team/)).toBeNull();
  });

  it("saves the repository as you leave it, without clashing with the next save", async () => {
    const user = userEvent.setup();
    render(Projects, { project: "v/Projects/Launcher" });
    const note = () => files.get("Projects/Launcher/Launcher.md")!.text;
    await user.click(await screen.findByRole("button", { name: "Link a repository" }));
    await user.type(screen.getByLabelText("GitHub repository"), "me/half");
    await user.selectOptions(await screen.findByLabelText("Linear workspace"), "Linear");
    await waitFor(() => expect(note()).toContain("linear-workspace"));
    expect(note()).toContain("github-repo: me/half");
    expect(screen.queryByText(/changed outside Interfacer/)).toBeNull();
  });

  it("says to link something before there are issues to show", async () => {
    render(Projects, { project: "v/Projects/Launcher" });
    await userEvent.click(await screen.findByRole("tab", { name: "Issues" }));
    expect(await screen.findByText(/on the Overview tab/)).toBeTruthy();
  });

  it("links a vault project to a task app project and writes only that key", async () => {
    const user = userEvent.setup();
    location.hash = `#/projects/${encodeURIComponent("v/Projects/Launcher")}`;
    render(Projects, { project: "v/Projects/Launcher" });
    const select = (await screen.findByLabelText("Linked project")) as HTMLSelectElement;
    await waitFor(() => expect(select.options.length).toBeGreaterThan(1));
    // The one already linked to another project isn't offered.
    expect([...select.options].map((o) => o.textContent)).toEqual([
      "Link a Task App project",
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
