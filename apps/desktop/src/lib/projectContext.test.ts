// What a project adds to every chat in it (task 8.2a).
import { describe, expect, it } from "vitest";
import { chatProject, combineSystem, projectContext, type ReferenceReader } from "./projectContext";
import type { LoadedProject } from "./projects";

const base = { description: "", text: "", version: "v", libraryLabel: "Vault" };
const APOLLO: LoadedProject = {
  ...base,
  name: "Apollo research",
  id: "p-apollo",
  pinnedNotes: ["Notes/Apollo Program.md", "Notes/Gone.md", "Notes/Long.md"],
  instructions: "Answer as a historian.",
  libraryId: "v",
  folder: "AI/Projects/apollo-research",
  path: "AI/Projects/apollo-research/PROJECT.md",
};
const OTHER: LoadedProject = {
  ...base,
  name: "Garden",
  pinnedNotes: [],
  instructions: "",
  libraryId: "own",
  folder: "Projects/garden",
  path: "Projects/garden/PROJECT.md",
};

const reader: ReferenceReader = async (lib, path) => {
  if (lib !== "v") throw new Error("wrong library");
  if (path === "Notes/Gone.md") throw new Error("not found");
  return {
    text: path === "Notes/Long.md" ? "long…" : "The Apollo program.",
    truncated: path === "Notes/Long.md",
  };
};

describe("project context", () => {
  it("builds the plugin's blocks from the project's library", async () => {
    const { text, notices } = await projectContext(APOLLO, reader);
    expect(text).toBe(
      [
        "# Project Instructions: Apollo research\n\nAnswer as a historian.",
        "# Pinned Project Notes\n\n### Apollo Program\nPath: `Notes/Apollo Program.md`\n\nThe Apollo program.\n\n---\n\n### Long\nPath: `Notes/Long.md`\n\nlong…\n\n[cut: the file is longer than 100 KB]",
      ].join("\n\n---\n\n"),
    );
    expect(notices).toEqual([
      "The project's reference file Notes/Gone.md couldn't be read: not found",
      "Only the first 100 KB of Notes/Long.md was sent.",
    ]);
  });

  it("adds nothing for a project without instructions or files", async () => {
    expect(await projectContext(OTHER, reader)).toEqual({ text: "", notices: [] });
  });

  it("puts the project before the chat's own prompt", () => {
    expect(combineSystem("P", "Chat")).toBe("P\n\n---\n\nChat");
    expect(combineSystem("", "Chat")).toBe("Chat");
    expect(combineSystem("P", undefined)).toBe("P");
    expect(combineSystem("  ", " ")).toBeUndefined();
  });

  it("finds a chat's project by id in any library, and by folder or name only in its own", () => {
    const all = [APOLLO, OTHER];
    expect(chatProject({ projectId: "p-apollo" }, "own", "x.md", all)).toBe(APOLLO);
    expect(chatProject({}, "v", "AI/Projects/apollo-research/chats/a.md", all)).toBe(APOLLO);
    expect(chatProject({ project: "Garden" }, "own", "x.md", all)).toBe(OTHER);
    expect(chatProject({ project: "Garden" }, "v", "x.md", all)).toBeUndefined();
    expect(
      chatProject({ projectId: "missing" }, "v", "AI/Projects/apollo-research/chats/a.md", all),
    ).toBeUndefined();
  });
});
