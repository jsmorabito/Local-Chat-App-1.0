// @vitest-environment jsdom
// The Projects page (task 8.2b): list, create, edit, and reference files. Rust is faked at the
// IPC boundary; PROJECT.md text is checked with the shared parser.
import { parseProject } from "@local-chat/chat-format";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor, within } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fixture from "../../../../fixtures/vault/AI/Projects/apollo-research/PROJECT.md?raw";
import v0Member from "../../../../fixtures/vault/AI/Projects/apollo-research/chats/mission-list.md?raw";
import v1Member from "../../../../fixtures/vault/AI/Projects/apollo-research/chats/summarise-apollo-notes.md?raw";
import { parseChat } from "@local-chat/chat-format";
import { DEFAULT_SETTINGS } from "../lib/backend";
import { parseRoute } from "../lib/router";
import Projects from "./Projects.svelte";

const KEY = "v/AI/Projects/apollo-research";
const PATH = "AI/Projects/apollo-research/PROJECT.md";

describe("the Projects page", () => {
  let files: Map<string, { text: string; version: number }>;
  let created: Record<string, unknown>[];
  let conflictNext: boolean;
  let opened: Record<string, unknown>[];
  let openError: string | null;
  let savedWhenOpened: string;
  let chatFiles: Map<string, string>;
  const fm = (t: string) => /^---\n([\s\S]*?\n)---/.exec(t)![1];

  beforeEach(() => {
    location.hash = "";
    files = new Map([[PATH, { text: fixture, version: 1 }]]);
    created = [];
    conflictNext = false;
    opened = [];
    openError = null;
    savedWhenOpened = "";
    chatFiles = new Map([
      ["v/AI/Projects/apollo-research/chats/mission-list.md", v0Member],
      ["v/AI/Projects/apollo-research/chats/summarise-apollo-notes.md", v1Member],
      ["v/LLM Chats/other.md", '---\ntype: Chat\ntitle: "Other"\n---\n'],
      [
        "own/moved.md",
        '---\ntype: Chat\ntitle: "Moved here"\nproject-id: "8b0f3c52-6d1e-4c8e-9a51-2f7d0c1e9b44"\n---\n',
      ],
    ]);
    mockIPC((cmd, args) => {
      const a = (args ?? {}) as Record<string, unknown>;
      switch (cmd) {
        case "get_settings":
          return {
            settings: {
              ...DEFAULT_SETTINGS,
              libraries: [
                { id: "v", label: "Dev Vault", path: "/v" },
                { id: "own", label: "App", path: "/own" },
              ],
            },
            warnings: [],
          };
        case "list_projects":
          return {
            projects: [...files.entries()].map(([path, f]) => {
              const folder = path.replace(/\/PROJECT\.md$/, "");
              const lib = folder.startsWith("AI/") ? "v" : "own";
              return {
                libraryId: lib,
                libraryLabel: lib === "v" ? "Dev Vault" : "App",
                folder,
                slug: folder.split("/").at(-1),
                path,
                text: f.text,
                version: String(f.version),
                modifiedMs: 1,
              };
            }),
            projectsFolders: [
              { libraryId: "v", folder: "AI/Projects" },
              { libraryId: "own", folder: "Projects" },
            ],
            problems: [],
          };
        case "list_chats":
          return {
            chats: [...chatFiles.entries()].map(([key, text]) => {
              const [lib, ...rest] = key.split("/");
              return {
                libraryId: lib,
                libraryLabel: lib === "v" ? "Dev Vault" : "App",
                path: rest.join("/"),
                frontmatter: fm(text),
                modifiedMs: 1,
              };
            }),
            problems: [],
          };
        case "create_chat": {
          const path = `${a.folder as string}/${a.slug as string}.md`;
          chatFiles.set(`${a.library as string}/${path}`, a.text as string);
          return path;
        }
        case "read_chat":
          return {
            text: chatFiles.get(`${a.library as string}/${a.path as string}`),
            modifiedMs: 1,
            version: "c1",
          };
        case "list_library_notes":
          return ["Notes/Apollo Program.md", "Notes/Saturn V.md"];
        case "write_project": {
          const f = files.get(a.path as string)!;
          if (conflictNext || a.expected !== String(f.version)) {
            conflictNext = false;
            f.text = f.text.replace("careful space historian", "edited in Obsidian");
            f.version++;
            return {
              status: "conflict",
              current: { text: f.text, version: String(f.version), modifiedMs: 2 },
            };
          }
          f.text = a.text as string;
          f.version++;
          return { status: "written", version: String(f.version), modifiedMs: 2 };
        }
        case "open_project_file":
          if (openError) throw openError;
          opened.push(a);
          savedWhenOpened = files.get(a.path as string)!.text;
          return null;
        case "create_project": {
          created.push(a);
          const folder = `${a.projectsFolder as string}/${a.slug as string}`;
          files.set(`${folder}/PROJECT.md`, { text: a.text as string, version: 1 });
          return { folder, path: `${folder}/PROJECT.md` };
        }
        default:
          throw new Error(`unexpected ${cmd}`);
      }
    });
  });
  afterEach(() => {
    cleanup();
    clearMocks();
  });

  const project = () => parseProject(files.get(PATH)!.text, "apollo-research").project;

  it("lists projects with their library", async () => {
    render(Projects, {});
    const list = await screen.findByRole("region", { name: "All projects" });
    const link = await within(list).findByRole("link", { name: /Apollo research/ });
    expect(link.textContent).toContain("Dev Vault");
    expect(link.getAttribute("href")).toBe(`#/projects/${encodeURIComponent(KEY)}`);
    expect(parseRoute(link.getAttribute("href")!)).toEqual({ name: "projects", project: KEY });
  });

  it("opens a project's file, once what you typed is saved", async () => {
    const user = userEvent.setup();
    render(Projects, { project: KEY });
    await user.type(await screen.findByLabelText("Description"), " soon");
    await user.click(screen.getByRole("button", { name: "Open file" }));
    await waitFor(() => expect(opened).toEqual([{ library: "v", path: PATH }]));
    expect(savedWhenOpened).toContain("soon");
    openError = "Couldn't open the file";
    await user.click(screen.getByRole("button", { name: "Open file" }));
    // Beside the button, not at the top of the page, which is out of sight from there.
    const failure = await screen.findByText(/Couldn't open the project's file/);
    const row = screen.getByRole("button", { name: "Open file" }).closest(".stored")!;
    expect(row.nextElementSibling).toBe(failure);
  });

  it("opens the file of a project in any library", async () => {
    const user = userEvent.setup();
    const path = "Projects/garden/PROJECT.md";
    files.set(path, { text: "---\nname: Garden\n---\n", version: 1 });
    render(Projects, { project: "own/Projects/garden" });
    await user.click(await screen.findByRole("button", { name: "Open file" }));
    await waitFor(() => expect(opened).toEqual([{ library: "own", path }]));
  });

  it("creates a project in the chosen library's projects folder and opens it", async () => {
    const user = userEvent.setup();
    render(Projects, {});
    await user.click(await screen.findByRole("button", { name: "New project" }));
    const form = await screen.findByRole("form", { name: "New project" });
    await user.type(within(form).getByLabelText("Name"), "Trip: Kyoto & Osaka");
    await user.type(within(form).getByLabelText("Description"), "Spring");
    await user.selectOptions(within(form).getByLabelText("Library"), "own");
    await user.click(within(form).getByRole("button", { name: "Create project" }));
    await waitFor(() => expect(created).toHaveLength(1));
    expect(created[0]).toMatchObject({
      library: "own",
      projectsFolder: "Projects",
      slug: "trip-kyoto-osaka",
    });
    expect(parseProject(created[0]!.text as string, "x").project).toMatchObject({
      name: "Trip: Kyoto & Osaka",
      description: "Spring",
    });
    await waitFor(() =>
      expect(location.hash).toBe(
        `#/projects/${encodeURIComponent("own/Projects/trip-kyoto-osaka")}`,
      ),
    );
  });

  it("saves the name, description and shared instructions as you leave each", async () => {
    const user = userEvent.setup();
    render(Projects, { project: KEY });
    const detail = await screen.findByRole("region", { name: "Project Apollo research" });
    const instructions = within(detail).getByLabelText(
      "Shared instructions",
    ) as HTMLTextAreaElement;
    expect(instructions.value).toContain("careful space historian");
    await user.clear(instructions);
    await user.type(instructions, "Be a patient teacher.");
    // Moving to the next box saves the last one.
    await user.clear(within(detail).getByLabelText("Description"));
    await user.type(within(detail).getByLabelText("Description"), "Moon landings{Enter}");
    await waitFor(() =>
      expect(project()).toMatchObject({
        name: "Apollo research",
        description: "Moon landings",
        instructions: "Be a patient teacher.",
        id: "8b0f3c52-6d1e-4c8e-9a51-2f7d0c1e9b44",
        pinnedNotes: ["Notes/Apollo Program.md"],
      }),
    );
    expect(screen.queryByText(/changed outside Interfacer/)).toBeNull();
  });

  it("saves after a pause, so quitting loses little", async () => {
    const user = userEvent.setup();
    render(Projects, { project: KEY });
    const box = (await screen.findByLabelText("Description")) as HTMLTextAreaElement;
    await user.clear(box);
    await user.type(box, "Still typing ");
    await waitFor(() => expect(project().description).toBe("Still typing"), { timeout: 3000 });
    // The box keeps what you typed, space and all.
    expect(box.value).toBe("Still typing ");
    expect(document.activeElement).toBe(box);
  });

  it("puts a pasted description on one line", async () => {
    const user = userEvent.setup();
    render(Projects, { project: KEY });
    const box = await screen.findByLabelText("Description");
    await user.clear(box);
    await user.paste("One\n\nTwo");
    await user.tab();
    await waitFor(() => expect(project().description).toBe("One Two"));
  });

  it("saves what is in a box when you go back to the list", async () => {
    const user = userEvent.setup();
    const view = render(Projects, { project: KEY });
    await user.type(await screen.findByLabelText("Description"), " soon");
    await view.rerender({ project: undefined });
    await waitFor(() => expect(project().description).toContain("soon"));
  });

  it("won't leave a project without a name", async () => {
    const user = userEvent.setup();
    render(Projects, { project: KEY });
    const name = (await screen.findByLabelText("Name")) as HTMLInputElement;
    await user.clear(name);
    await user.tab();
    expect(name.value).toBe("Apollo research");
    expect(await screen.findByText("A project needs a name.")).toBeTruthy();
    expect(project().name).toBe("Apollo research");
  });

  it("reloads and says so when the file changed outside the app", async () => {
    const user = userEvent.setup();
    render(Projects, { project: KEY });
    const detail = await screen.findByRole("region", { name: "Project Apollo research" });
    conflictNext = true;
    await user.type(within(detail).getByLabelText("Description"), "!{Enter}");
    expect(await screen.findByText(/changed outside Interfacer/)).toBeTruthy();
    expect(project().instructions).toContain("edited in Obsidian");
    await waitFor(() =>
      expect((screen.getByLabelText("Shared instructions") as HTMLTextAreaElement).value).toContain(
        "edited in Obsidian",
      ),
    );
  });

  it("adds and removes reference files from the project's library", async () => {
    const user = userEvent.setup();
    render(Projects, { project: KEY });
    const detail = await screen.findByRole("region", { name: "Project Apollo research" });
    const input = within(detail).getByLabelText("Note to add");
    await user.type(input, "Notes/Missing.md");
    await user.click(within(detail).getByRole("button", { name: "Add" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(project().pinnedNotes).toEqual(["Notes/Apollo Program.md"]);
    await user.clear(input);
    await user.type(input, "Notes/Saturn V.md");
    await user.click(within(detail).getByRole("button", { name: "Add" }));
    await waitFor(() =>
      expect(project().pinnedNotes).toEqual(["Notes/Apollo Program.md", "Notes/Saturn V.md"]),
    );
    const refs = await within(detail).findByRole("list", { name: "Reference files" });
    await waitFor(() => expect(within(refs).getAllByRole("listitem")).toHaveLength(2));
    await user.click(within(refs).getAllByRole("button", { name: "Remove" })[0]!);
    await waitFor(() => expect(project().pinnedNotes).toEqual(["Notes/Saturn V.md"]));
  });

  it("lists the project's chats, by id in any library and by folder", async () => {
    render(Projects, { project: KEY });
    await userEvent.click(await screen.findByRole("tab", { name: "Chats" }));
    const list = await screen.findByRole("list", { name: "Chats in this project" });
    const titles = within(list)
      .getAllByRole("link")
      .map((a) => a.textContent);
    expect(titles.sort()).toEqual(["Mission list", "Moved here", "Summarise Apollo notes"]);
    expect(within(list).getByText("App")).toBeTruthy();
    expect(within(list).queryByText("Other")).toBeNull();
  });

  it("starts a new chat in the project's chats folder, joined by id", async () => {
    const user = userEvent.setup();
    render(Projects, { project: KEY });
    await user.click(await screen.findByRole("tab", { name: "Chats" }));
    await user.click(await screen.findByRole("button", { name: "New chat in this project" }));
    await waitFor(() => expect(location.hash).toMatch(/^#\/chat\//));
    const key = decodeURIComponent(location.hash.replace("#/chat/", ""));
    expect(key).toBe("v/AI/Projects/apollo-research/chats/new-chat.md");
    const fields = parseChat(chatFiles.get(key)!).chat.frontmatter.fields;
    expect(fields).toMatchObject({
      projectId: "8b0f3c52-6d1e-4c8e-9a51-2f7d0c1e9b44",
      project: "Apollo research",
    });
  });

  it("gives a plugin project an id before starting a chat in it", async () => {
    files.set("AI/Projects/garden/PROJECT.md", {
      text: "---\nname: Garden\ndescription: x\npinned-notes: []\n---\n",
      version: 1,
    });
    const user = userEvent.setup();
    render(Projects, { project: "v/AI/Projects/garden" });
    await user.click(await screen.findByRole("tab", { name: "Chats" }));
    await user.click(await screen.findByRole("button", { name: "New chat in this project" }));
    await waitFor(() => expect(location.hash).toMatch(/^#\/chat\//));
    const id = parseProject(files.get("AI/Projects/garden/PROJECT.md")!.text, "garden").project.id;
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    const key = decodeURIComponent(location.hash.replace("#/chat/", ""));
    expect(parseChat(chatFiles.get(key)!).chat.frontmatter.fields.projectId).toBe(id);
  });

  it("adds a link to the project and takes it off again", async () => {
    const user = userEvent.setup();
    render(Projects, { project: KEY });
    const section = await screen.findByRole("region", { name: "Resources" });
    await user.click(within(section).getByRole("button", { name: "Add link" }));
    const dialog = screen.getByRole("dialog");
    await user.type(within(dialog).getByLabelText("URL"), "design.penpot.app/#/files");
    await user.type(within(dialog).getByLabelText("Title (optional)"), "Screens");
    await user.click(within(dialog).getByRole("button", { name: "Add link" }));
    await within(section).findByRole("button", { name: "Screens" });
    expect(files.get(PATH)!.text).toContain("[Screens](https://design.penpot.app/#/files)");
    await user.click(within(section).getByRole("button", { name: "Actions for Screens" }));
    await user.click(screen.getByRole("menuitem", { name: "Remove" }));
    await waitFor(() => expect(files.get(PATH)!.text).not.toContain("resources"));
  });

  it("says when a project isn't found", async () => {
    render(Projects, { project: "v/AI/Projects/gone" });
    expect(await screen.findByText(/wasn't found/)).toBeTruthy();
  });
});
