// @vitest-environment jsdom
// Projects in the app (task 8.1b): loading what Rust found, saving with an id added to plugin
// projects, conflicts, and creating new ones. Rust is faked at the IPC boundary.
import { parseProject } from "@local-chat/chat-format";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fixture from "../../../../fixtures/vault/AI/Projects/apollo-research/PROJECT.md?raw";
import { createProject, loadProjects, saveProject } from "./projects";

const PLUGIN = `---
name: Garden plans
description: Beds and seeds
pinned-notes: []
created: 2026-03-01T08:00:00.000Z
---

Be brief.
`;

describe("projects in the app", () => {
  let calls: { cmd: string; args: Record<string, unknown> }[];
  let onDisk: string;
  beforeEach(() => {
    calls = [];
    onDisk = PLUGIN;
    mockIPC((cmd, args) => {
      const a = (args ?? {}) as Record<string, unknown>;
      calls.push({ cmd, args: a });
      switch (cmd) {
        case "list_projects":
          return {
            projects: [
              {
                libraryId: "v",
                libraryLabel: "Vault",
                folder: "AI/Projects/apollo-research",
                slug: "apollo-research",
                path: "AI/Projects/apollo-research/PROJECT.md",
                text: fixture,
                version: "v1",
                modifiedMs: 1,
              },
              {
                libraryId: "v",
                libraryLabel: "Vault",
                folder: "AI/Projects/garden-plans",
                slug: "garden-plans",
                path: "AI/Projects/garden-plans/PROJECT.md",
                text: PLUGIN,
                version: "v2",
                modifiedMs: 1,
              },
              {
                libraryId: "v",
                libraryLabel: "Vault",
                folder: "AI/Projects/broken",
                slug: "broken",
                path: "AI/Projects/broken/PROJECT.md",
                text: "---\nname: [oops\n---\n",
                version: "v3",
                modifiedMs: 1,
              },
            ],
            projectsFolders: [
              { libraryId: "v", folder: "AI/Projects" },
              { libraryId: "own", folder: "Projects" },
            ],
            problems: [],
          };
        case "write_project":
          if (a.expected !== "v2")
            return { status: "conflict", current: { text: onDisk, version: "v9", modifiedMs: 2 } };
          onDisk = a.text as string;
          return { status: "written", version: "v10", modifiedMs: 3 };
        case "create_project":
          return {
            folder: `${a.projectsFolder as string}/${a.slug as string}`,
            path: `${a.projectsFolder as string}/${a.slug as string}/PROJECT.md`,
          };
        default:
          throw new Error(`unexpected ${cmd}`);
      }
    });
  });
  afterEach(() => clearMocks());

  it("loads projects, reporting files it can't read", async () => {
    const { projects, projectsFolders, problems } = await loadProjects();
    expect(projects.map((p) => p.name)).toEqual(["Apollo research", "Garden plans"]);
    expect(projects[0]).toMatchObject({
      id: "8b0f3c52-6d1e-4c8e-9a51-2f7d0c1e9b44",
      pinnedNotes: ["Notes/Apollo Program.md"],
      folder: "AI/Projects/apollo-research",
      libraryLabel: "Vault",
    });
    expect(projectsFolders.get("v")).toBe("AI/Projects");
    expect(projectsFolders.get("own")).toBe("Projects");
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("AI/Projects/broken/PROJECT.md");
  });

  it("gives a plugin project an id the first time it's saved, keeping the rest", async () => {
    const garden = (await loadProjects()).projects[1]!;
    expect(garden.id).toBeUndefined();
    const r = await saveProject(garden, { instructions: "Be brief and kind." });
    expect(r.status).toBe("saved");
    const write = calls.find((c) => c.cmd === "write_project")!;
    expect(write.args).toMatchObject({
      library: "v",
      path: "AI/Projects/garden-plans/PROJECT.md",
      expected: "v2",
    });
    const saved = parseProject(onDisk, "garden-plans").project;
    expect(saved.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(saved).toMatchObject({
      name: "Garden plans",
      description: "Beds and seeds",
      instructions: "Be brief and kind.",
    });
    expect(onDisk).toContain("created: 2026-03-01T08:00:00.000Z\n");
    if (r.status === "saved") {
      expect(r.project.version).toBe("v10");
      expect(r.project.id).toBe(saved.id);
    }
  });

  it("reports a conflict with what's on disk now", async () => {
    const garden = { ...(await loadProjects()).projects[1]!, version: "stale" };
    onDisk = PLUGIN.replace("Be brief.", "Changed in Obsidian.");
    const r = await saveProject(garden, { name: "Mine" });
    expect(r.status).toBe("conflict");
    if (r.status === "conflict") expect(r.current?.instructions).toBe("Changed in Obsidian.");
    expect(onDisk).toContain("Changed in Obsidian.");
  });

  it("creates a project with the plugin's folder name and an id", async () => {
    const made = await createProject("own", "Projects", "  Trip: Kyoto & Osaka ", "Spring");
    expect(made.folder).toBe("Projects/trip-kyoto-osaka");
    const create = calls.find((c) => c.cmd === "create_project")!;
    const written = parseProject(create.args.text as string, "trip-kyoto-osaka").project;
    expect(written).toMatchObject({
      name: "Trip: Kyoto & Osaka",
      description: "Spring",
      pinnedNotes: [],
    });
    expect(written.id).toBe(made.project.id);
    await expect(createProject("own", "Projects", "   ")).rejects.toThrow("needs a name");
  });
});
