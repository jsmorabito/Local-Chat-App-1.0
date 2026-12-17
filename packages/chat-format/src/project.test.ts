// Projects (chat-format.md §7, task 8.1a): reading and writing PROJECT.md the way the plugin
// does, keeping what we don't know, and matching chats to projects.
import { describe, expect, it } from "vitest";
import fixture from "../../../fixtures/vault/AI/Projects/apollo-research/PROJECT.md?raw";
import v0Member from "../../../fixtures/vault/AI/Projects/apollo-research/chats/mission-list.md?raw";
import v1Member from "../../../fixtures/vault/AI/Projects/apollo-research/chats/summarise-apollo-notes.md?raw";
import { parseChat } from "./chat.js";
import {
  newProject,
  parseProject,
  projectFolderOf,
  projectForChat,
  projectSlug,
  serializeProject,
  type ProjectRef,
} from "./project.js";

/** The plugin's own PROJECT.md template (ProjectManager.createProject). */
const PLUGIN_TEMPLATE = `---
name: Garden plans
description: Beds, seeds and the watering rota
pinned-notes: []
created: 2026-03-01T08:00:00.000Z
---

Describe what this project is about and how the AI should help.
`;

/** How the plugin reads these files (ProjectManager.yamlString / yamlStringList), copied. */
function pluginRead(raw: string) {
  const fm = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(raw)!;
  const yamlString = (key: string) => {
    const m = new RegExp(`^${key}:\\s*(.+)$`, "m").exec(fm[1]!);
    return m ? m[1]!.trim().replace(/^["']|["']$/g, "") : null;
  };
  const list = () => {
    const m = /^pinned-notes:[ \t]*\r?\n((?:[ \t]+-[ \t]+.+\r?\n?)+)/m.exec(fm[1]!);
    return m
      ? m[1]!
          .split(/\r?\n/)
          .map((l) =>
            l
              .replace(/^\s*-\s*/, "")
              .trim()
              .replace(/^["']|["']$/g, ""),
          )
          .filter(Boolean)
      : [];
  };
  return {
    name: yamlString("name"),
    description: yamlString("description"),
    pinned: list(),
    body: fm[2]!.trim(),
  };
}

describe("a vault home note used as a project", () => {
  const HOME =
    "---\ntype: index\ntags: [project, interfacer]\nstatus: active\n---\n# Interfacer\n\nStart here.\n";
  it("takes its name from the folder, keeps its own keys and gets an id when saved", () => {
    const { project } = parseProject(HOME, "Interfacer");
    expect(project.name).toBe("Interfacer");
    expect(project.instructions).toContain("Start here.");
    const out = serializeProject({ ...project, id: "abc" }, HOME);
    expect(out).toContain("type: index");
    expect(out).toMatch(/tags: \[ ?project, interfacer ?\]/);
    expect(out).toContain("id: abc");
  });

  it("adds only the keys that changed, and links and unlinks a task app project", () => {
    const { project } = parseProject(HOME, "Interfacer");
    const same = serializeProject({ ...project, id: "abc" }, HOME, "Interfacer");
    expect(same).not.toMatch(/^name:/m);
    expect(same).not.toMatch(/^description:/m);
    expect(same).not.toMatch(/^pinned-notes:/m);
    const linked = serializeProject({ ...project, taskAppProject: "t-1" }, HOME, "Interfacer");
    expect(linked).toContain("task-app-project: t-1");
    expect(parseProject(linked, "Interfacer").project.taskAppProject).toBe("t-1");
    const { taskAppProject: _gone, ...rest } = parseProject(linked, "Interfacer").project;
    expect(serializeProject(rest, linked, "Interfacer")).not.toContain("task-app-project");
    // Renaming it does write a name.
    expect(serializeProject({ ...project, name: "Other" }, HOME, "Interfacer")).toContain(
      "name: Other",
    );
  });
});

describe("reading PROJECT.md", () => {
  it("reads the fixture project", () => {
    const { project, warnings } = parseProject(fixture, "apollo-research");
    expect(warnings).toEqual([]);
    expect(project).toEqual({
      name: "Apollo research",
      description: "Notes and chats about the Apollo program",
      id: "8b0f3c52-6d1e-4c8e-9a51-2f7d0c1e9b44",
      pinnedNotes: ["Notes/Apollo Program.md"],
      created: "2026-01-05T09:00:00.000Z",
      instructions: "Answer as a careful space historian. Cite note names when you use them.",
    });
  });

  it("reads a plugin-made project, which has no id", () => {
    const { project } = parseProject(PLUGIN_TEMPLATE, "garden-plans");
    expect(project.id).toBeUndefined();
    expect(project.name).toBe("Garden plans");
    expect(project.pinnedNotes).toEqual([]);
  });

  it("falls back like the plugin: no name means the slug, no frontmatter means all instructions", () => {
    expect(parseProject("---\ndescription: x\n---\nHi", "my-proj").project.name).toBe("my-proj");
    expect(parseProject("Just instructions\r\n", "p").project).toEqual({
      name: "p",
      description: "",
      pinnedNotes: [],
      instructions: "Just instructions",
    });
  });

  it("accepts a single pinned note, an inline list and CRLF", () => {
    const text = "---\r\nname: A\r\npinned-notes: Notes/One.md\r\n---\r\nBody\r\n";
    expect(parseProject(text, "a").project.pinnedNotes).toEqual(["Notes/One.md"]);
    expect(
      parseProject("---\nname: A\npinned-notes: [a.md, b.md]\n---\n", "a").project.pinnedNotes,
    ).toEqual(["a.md", "b.md"]);
  });

  it("warns about values it can't use, and rejects broken YAML", () => {
    const { project, warnings } = parseProject("---\nname: A\npinned-notes: {a: 1}\n---\n", "a");
    expect(project.pinnedNotes).toEqual([]);
    expect(warnings.map((w) => w.key)).toEqual(["pinned-notes"]);
    expect(() => parseProject("---\nname: [unclosed\n---\n", "a")).toThrow();
    expect(() => parseProject("---\nname: A\nname: B\n---\n", "a")).toThrow();
  });
});

describe("writing PROJECT.md", () => {
  it("writes back an unchanged project byte for byte", () => {
    const { project } = parseProject(fixture, "apollo-research");
    expect(serializeProject(project, fixture)).toBe(fixture);
    const plugin = parseProject(PLUGIN_TEMPLATE, "garden-plans").project;
    expect(serializeProject(plugin, PLUGIN_TEMPLATE)).toBe(PLUGIN_TEMPLATE);
  });

  it("changes only what changed, keeping unknown keys and comments", () => {
    const text = `---
# my comment
name: Apollo research
default-assistant: historian
description: Old
pinned-notes:
  - Notes/Apollo Program.md
created: 2026-01-05T09:00:00.000Z
---

Old instructions.
`;
    const { project } = parseProject(text, "apollo");
    const out = serializeProject(
      {
        ...project,
        description: "New\nlines",
        pinnedNotes: [...project.pinnedNotes, "Notes/Saturn V.md"],
        instructions: "New instructions.",
      },
      text,
    );
    expect(out).toContain("# my comment\n");
    expect(out).toContain("default-assistant: historian\n");
    expect(out).toContain("name: Apollo research\n");
    expect(out).toContain("description: New lines\n");
    expect(out).toContain("pinned-notes:\n  - Notes/Apollo Program.md\n  - Notes/Saturn V.md\n");
    expect(out.endsWith("---\n\nNew instructions.\n")).toBe(true);
    expect(parseProject(out, "apollo").project).toMatchObject({
      description: "New lines",
      pinnedNotes: ["Notes/Apollo Program.md", "Notes/Saturn V.md"],
      instructions: "New instructions.",
    });
  });

  it("adds an id to a plugin project the first time the app changes it", () => {
    const { project } = parseProject(PLUGIN_TEMPLATE, "garden-plans");
    const out = serializeProject(
      { ...project, id: "11111111-2222-4333-8444-555555555555" },
      PLUGIN_TEMPLATE,
    );
    expect(parseProject(out, "garden-plans").project.id).toBe(
      "11111111-2222-4333-8444-555555555555",
    );
    expect(out).toContain("pinned-notes: []\n");
  });

  it("writes files the plugin reads correctly", () => {
    const p = {
      ...newProject("Trip: Kyoto & Osaka", "id-1", "2026-10-18T09:00:00.000Z", "Spring 2027"),
      pinnedNotes: ["Notes/Kyoto.md", "Notes/With: colon.md"],
      instructions: "Plan day by day.\n\nKeep it cheap.",
    };
    const out = serializeProject(p);
    expect(pluginRead(out)).toEqual({
      name: "Trip: Kyoto & Osaka",
      description: "Spring 2027",
      pinned: ["Notes/Kyoto.md", "Notes/With: colon.md"],
      body: "Plan day by day.\n\nKeep it cheap.",
    });
    expect(parseProject(out, "trip-kyoto-osaka").project).toEqual(p);
  });

  it("keeps names on one line", () => {
    const out = serializeProject(newProject("Two\nlines", "id", "2026-10-18T09:00:00.000Z"));
    expect(pluginRead(out).name).toBe("Two lines");
  });
});

describe("folders and membership", () => {
  it("makes folder names like the plugin", () => {
    expect(projectSlug("Apollo research")).toBe("apollo-research");
    expect(projectSlug("  Trip: Kyoto & Osaka!  ")).toBe("trip-kyoto-osaka");
    expect(projectSlug("Café ☕")).toBe("caf");
    expect(projectSlug("!!!")).toBe("project");
    expect(projectSlug("x".repeat(100))).toHaveLength(60);
  });

  it("finds the project folder of a chat or PROJECT.md", () => {
    expect(projectFolderOf("AI/Projects/apollo-research/chats/mission-list.md")).toEqual({
      folder: "AI/Projects/apollo-research",
      slug: "apollo-research",
    });
    expect(projectFolderOf("Projects/p/PROJECT.md")).toEqual({ folder: "Projects/p", slug: "p" });
    expect(projectFolderOf("Projects/p/PROJECT.md.md")?.slug).toBe("p");
    expect(projectFolderOf("AI/Projects/p/notes/x.md")).toBeNull();
    expect(projectFolderOf("LLM Chats/x.md")).toBeNull();
    expect(projectFolderOf("Projects/PROJECT.md")).toBeNull();
  });

  const projects: ProjectRef[] = [
    {
      folder: "AI/Projects/apollo-research",
      id: "8b0f3c52-6d1e-4c8e-9a51-2f7d0c1e9b44",
      name: "Apollo research",
    },
    { folder: "AI/Projects/garden", name: "Garden" },
    { folder: "AI/Projects/twin-a", id: "a", name: "Twin" },
    { folder: "AI/Projects/twin-b", id: "b", name: "Twin" },
  ];
  const fields = (text: string) => parseChat(text).chat.frontmatter.fields;

  it("matches the fixture's members: version 1 by id, version 0 by folder", () => {
    const v1 = fields(v1Member);
    expect(v1.projectId).toBe("8b0f3c52-6d1e-4c8e-9a51-2f7d0c1e9b44");
    expect(projectForChat(v1, "anywhere/else.md", projects)?.folder).toBe(
      "AI/Projects/apollo-research",
    );
    const v0 = fields(v0Member);
    expect(v0.projectId).toBeUndefined();
    expect(
      projectForChat(v0, "AI/Projects/apollo-research/chats/mission-list.md", projects)?.name,
    ).toBe("Apollo research");
  });

  it("falls back to the name for a version 0 chat elsewhere, unless it's ambiguous", () => {
    expect(projectForChat({ project: "garden" }, "LLM Chats/x.md", projects)?.folder).toBe(
      "AI/Projects/garden",
    );
    expect(projectForChat({ project: "Twin" }, "LLM Chats/x.md", projects)).toBeUndefined();
    expect(projectForChat({}, "LLM Chats/x.md", projects)).toBeUndefined();
  });

  it("trusts the id over folder and name", () => {
    expect(
      projectForChat(
        { projectId: "b", project: "Garden" },
        "AI/Projects/garden/chats/x.md",
        projects,
      )?.folder,
    ).toBe("AI/Projects/twin-b");
    // An id that matches no project means no project, not a guess.
    expect(
      projectForChat(
        { projectId: "gone", project: "Garden" },
        "AI/Projects/garden/chats/x.md",
        projects,
      ),
    ).toBeUndefined();
  });
});
