import { describe, expect, it } from "vitest";
import {
  SLASH_LIMIT,
  commandLength,
  expandCommand,
  filterCommands,
  skillCommands,
  skillSlug,
  slashQuery,
  type SlashCommand,
} from "./slashCommands";

const cmd = (name: string, description = ""): SlashCommand => ({ name, description });

describe("slash commands", () => {
  it("opens only when the whole box is a slash and a word", () => {
    expect(slashQuery("/")).toBe("");
    expect(slashQuery("/Rem")).toBe("rem");
    expect(slashQuery("/save-skill")).toBe("save-skill");
    for (const no of ["", "hello", " /x", "/x ", "/x y", "a/b", "/a\nb", "//"]) {
      expect(slashQuery(no), no).toBeNull();
    }
  });

  it("lists names that start with the query first, then ones that contain it", () => {
    const all = [
      cmd("search", "Look through past chats"),
      cmd("remember"),
      cmd("research"),
      cmd("prompt", "Open the system prompt"),
    ];
    expect(filterCommands(all, "").map((c) => c.name)).toEqual([
      "search",
      "remember",
      "research",
      "prompt",
    ]);
    expect(filterCommands(all, "se").map((c) => c.name)).toEqual(["search", "research"]);
    expect(filterCommands(all, "ear").map((c) => c.name)).toEqual(["search", "research"]);
    // The description counts too.
    expect(filterCommands(all, "system").map((c) => c.name)).toEqual(["prompt"]);
    expect(filterCommands(all, "zzz")).toEqual([]);
  });

  it("finds the command at the start of the text to draw in the accent colour", () => {
    const all = [cmd("remember"), cmd("save-skill")];
    // While the menu is open, whatever is being typed counts.
    expect(commandLength("/", all, true)).toBe(1);
    expect(commandLength("/rem", all, true)).toBe(4);
    // Otherwise only a whole command name, up to the space after it.
    expect(commandLength("/remember", all, false)).toBe(9);
    expect(commandLength("/Remember that", all, false)).toBe(9);
    expect(commandLength("/save-skill now", all, false)).toBe(11);
    for (const no of ["/rem", "/", "/etc/hosts", "hello /remember", " /remember", "//x"]) {
      expect(commandLength(no, all, false), no).toBe(0);
    }
    expect(commandLength("/etc/hosts", all, true)).toBe(0);
  });

  it("turns a command and your words into what is sent", () => {
    const all: SlashCommand[] = [
      { name: "remember", description: "", insert: "Remember that " },
      { name: "prompt", description: "", run: () => {} },
    ];
    expect(expandCommand("/remember I like tea", all)).toEqual({
      kind: "expanded",
      text: "Remember that I like tea",
    });
    // Line breaks in your words are kept; spaces around them are trimmed.
    expect(expandCommand("/Remember   a\nb  ", all)).toEqual({
      kind: "expanded",
      text: "Remember that a\nb",
    });
    expect(expandCommand("/remember", all)).toEqual({ kind: "incomplete", name: "remember" });
    expect(expandCommand("/remember   ", all)).toEqual({ kind: "incomplete", name: "remember" });
    // Not a command with words to add: sent as written.
    for (const no of [
      "hello",
      "/prompt now",
      "/etc/hosts",
      "/nope x",
      " /remember x",
      "x /remember y",
    ]) {
      expect(expandCommand(no, all), no).toEqual({ kind: "none" });
    }
  });

  it("shows at most a handful", () => {
    const many = Array.from({ length: 20 }, (_, i) => cmd(`c${i}`));
    expect(filterCommands(many, "")).toHaveLength(SLASH_LIMIT);
  });

  it("turns skills into commands, leaving out names that are taken", () => {
    expect(skillSlug("Weekly report!")).toBe("weekly-report");
    expect(skillSlug("  --  ")).toBe("");
    const skills = [
      { name: "Weekly report", description: "Write the\nweekly report.", folder: "Skills/a" },
      { name: "Remember", description: "clashes", folder: "Skills/b" },
      { name: "weekly-report", description: "same slug", folder: "Skills/c" },
      { name: "!!!", description: "no name", folder: "Skills/d" },
      { name: "Plain", description: "", folder: "Skills/e" },
    ];
    const out = skillCommands(skills, [cmd("remember")]);
    expect(out.map((c) => c.name)).toEqual(["weekly-report", "plain"]);
    expect(out[0]?.description).toBe("Write the weekly report.");
    expect(out[0]?.insert).toBe('Use the "Weekly report" skill to ');
    expect(out[1]?.description).toBe("Use this skill");
  });
});
