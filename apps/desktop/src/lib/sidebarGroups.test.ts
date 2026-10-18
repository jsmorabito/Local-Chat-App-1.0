// Sidebar grouping and the search filter's projects (task 8.3).
import { describe, expect, it } from "vitest";
import type { SidebarItem } from "./chatList";
import type { LoadedProject } from "./projects";
import { groupByProject, projectOptions } from "./sidebarGroups";

const project = (over: Partial<LoadedProject>): LoadedProject => ({
  name: "P",
  description: "",
  pinnedNotes: [],
  instructions: "",
  libraryId: "v",
  libraryLabel: "Vault",
  folder: "AI/Projects/p",
  path: "AI/Projects/p/PROJECT.md",
  text: "",
  version: "1",
  ...over,
});
const item = (over: Partial<SidebarItem>): SidebarItem => ({
  key: `${over.libraryId ?? "v"}/${over.path ?? "x.md"}`,
  libraryId: "v",
  libraryLabel: "Vault",
  path: "x.md",
  title: "x",
  updated: 0,
  thread: "t",
  branchCount: 1,
  unreadable: false,
  ...over,
});

const APOLLO = project({ name: "Apollo", id: "a", folder: "AI/Projects/apollo" });
const GARDEN = project({ name: "Garden", folder: "AI/Projects/garden" });

describe("grouping the sidebar by project", () => {
  it("puts chats under their projects, newest project first, keeping order inside", () => {
    const items = [
      item({ path: "new.md", projectId: "a", updated: 30 }),
      item({ path: "AI/Projects/garden/chats/g.md", updated: 20 }),
      item({ path: "loose.md", updated: 15 }),
      item({ path: "old.md", projectName: "apollo", updated: 10 }),
      item({ libraryId: "own", path: "gone.md", projectId: "missing", updated: 5 }),
    ];
    const { groups, rest } = groupByProject(items, [GARDEN, APOLLO]);
    expect(groups.map((g) => [g.project.name, g.items.map((i) => i.path)])).toEqual([
      ["Apollo", ["new.md", "old.md"]],
      ["Garden", ["AI/Projects/garden/chats/g.md"]],
    ]);
    expect(rest.map((i) => i.path)).toEqual(["loose.md", "gone.md"]);
  });

  it("has no groups without projects", () => {
    const { groups, rest } = groupByProject([item({ projectId: "a" })], []);
    expect(groups).toEqual([]);
    expect(rest).toHaveLength(1);
  });
});

describe("the search filter's projects", () => {
  it("lists projects by name, with the library when names repeat, then unknown ids", () => {
    const twin = project({
      name: "Apollo",
      id: "b",
      libraryId: "own",
      libraryLabel: "App",
      folder: "Projects/apollo",
    });
    const options = projectOptions(
      [GARDEN, APOLLO, twin],
      [item({ projectId: "a" }), item({ projectId: "zzz" }), item({ projectId: "zzz" })],
    );
    expect(options.map((o) => o.label)).toEqual([
      "Apollo (Vault)",
      "Apollo (App)",
      "Garden",
      "Unknown project (zzz)",
    ]);
    expect(options[2]!.query).toEqual({
      project: { id: null, libraryId: "v", folder: "AI/Projects/garden", name: "Garden" },
    });
    expect(options[3]!.query).toEqual({ projectId: "zzz" });
  });
});
