import { describe, expect, it } from "vitest";
import type { Library } from "./backend";
import {
  AGENT_FILE,
  AGENT_FILE_LIMIT,
  MEMORY_FILE_LIMIT,
  PERSONA_FILE,
  PERSONA_LIMIT,
  agentContext,
  agentLibrary,
  reportsFolder,
} from "./agentFolder";

const VAULT: Library = { id: "lib-v", label: "Agent Vault", path: "/v", role: "vault" };

describe("the agent folder", () => {
  it("is the library the setting names, if it still exists", () => {
    expect(agentLibrary({ libraries: [VAULT], agentLibrary: "lib-v" })).toBe(VAULT);
    expect(agentLibrary({ libraries: [VAULT], agentLibrary: "gone" })).toBeUndefined();
    expect(agentLibrary({ libraries: [VAULT] })).toBeUndefined();
    expect(agentLibrary({ libraries: [VAULT], agentLibrary: 7 })).toBeUndefined();
  });

  it("adds nothing when there is no agent folder", async () => {
    const read = async () => {
      throw new Error("not read");
    };
    expect(await agentContext({ libraries: [VAULT] }, read)).toEqual({ text: "", notices: [] });
  });

  it("names the folder, says where reports go, and includes the instructions", async () => {
    const asked: string[] = [];
    const { text, notices } = await agentContext(
      { libraries: [VAULT], agentLibrary: "lib-v" },
      async (lib, path) => {
        asked.push(`${lib}/${path}`);
        return { text: "Be brief. Write in plain English.\n", truncated: false };
      },
    );
    expect(asked).toEqual([
      "lib-v/Memory/MEMORY.md",
      "lib-v/Memory/USER.md",
      `lib-v/${AGENT_FILE}`,
    ]);
    expect(text).toContain('library "Agent Vault"');
    expect(text).toContain("Reports/");
    expect(text).toContain("create_note");
    expect(text).toContain("save_skill");
    expect(text).toContain("Be brief. Write in plain English.");
    expect(notices).toEqual([]);
  });

  it("adds the persona for chat replies only, before the instructions", async () => {
    const read = async (_lib: string, path: string) => {
      if (path === PERSONA_FILE) return { text: "Warm and brief.\n", truncated: false };
      if (path === AGENT_FILE) return { text: "Rules.", truncated: false };
      throw new Error("missing");
    };
    const settings = { libraries: [VAULT], agentLibrary: "lib-v" };
    const chat = await agentContext(settings, read, undefined, { persona: true });
    expect(chat.text).toContain("## Persona");
    expect(chat.text).toContain("Warm and brief.");
    expect(chat.text).toContain("never overrides the rules");
    expect(chat.text.indexOf("Warm and brief.")).toBeLessThan(chat.text.indexOf("Rules."));
    // Helpers and scheduled runs ask without it, and the file isn't even read.
    const asked: string[] = [];
    const plain = await agentContext(settings, async (l, p) => (asked.push(p), read(l, p)));
    expect(plain.text).not.toContain("Warm and brief.");
    expect(asked).not.toContain(PERSONA_FILE);
  });

  it("cuts a long persona, says so, and ignores an empty or missing one", async () => {
    const settings = { libraries: [VAULT], agentLibrary: "lib-v" };
    const long = await agentContext(
      settings,
      async (_l, p) => {
        if (p !== PERSONA_FILE) throw new Error("missing");
        return { text: "Q".repeat(PERSONA_LIMIT + 50), truncated: false };
      },
      undefined,
      { persona: true },
    );
    expect(long.text.match(/Q+/)![0]).toHaveLength(PERSONA_LIMIT);
    expect(long.notices.join(" ")).toContain(`${PERSONA_FILE} in the agent folder is long`);
    for (const read of [
      async () => ({ text: " \n", truncated: false }),
      async () => {
        throw new Error("missing");
      },
    ]) {
      const out = await agentContext(settings, read, undefined, { persona: true });
      expect(out.text).not.toContain("## Persona");
    }
  });

  it("still names the folder when there is no instructions file", async () => {
    const { text, notices } = await agentContext(
      { libraries: [VAULT], agentLibrary: "lib-v" },
      async () => {
        throw new Error("missing");
      },
    );
    expect(text).toContain("Agent Vault");
    expect(text).not.toContain(`## ${AGENT_FILE}`);
    expect(notices).toEqual([]);
  });

  it("cuts a long instructions file and says so", async () => {
    const { text, notices } = await agentContext(
      { libraries: [VAULT], agentLibrary: "lib-v" },
      async (_lib, path) => {
        if (path !== AGENT_FILE) throw new Error("missing");
        return { text: "x".repeat(AGENT_FILE_LIMIT + 500), truncated: false };
      },
    );
    expect(text.length).toBeLessThan(AGENT_FILE_LIMIT + 1500);
    expect(notices.join(" ")).toMatch(/only its first/);
  });

  it("lists the folder's skills for the model", async () => {
    const read = async () => ({ text: "Be brief.", truncated: false });
    const skills = async () => [
      { name: "icm-architect", description: "Design a workspace.", folder: ".claude/skills/icm" },
      { name: "plain", description: "", folder: ".claude/skills/plain" },
    ];
    const { text } = await agentContext(
      { libraries: [VAULT], agentLibrary: "lib-v" },
      read,
      skills,
    );
    expect(text).toContain("## Skills");
    expect(text).toContain("- icm-architect: Design a workspace.");
    expect(text).toContain("- plain\n");
    expect(text).toContain("read_skill");
    // Skills come before the instructions file.
    expect(text.indexOf("## Skills")).toBeLessThan(text.indexOf("## AGENTS.md"));
  });

  it("goes on without skills when they can't be listed", async () => {
    const read = async () => {
      throw new Error("none");
    };
    const skills = async () => {
      throw new Error("no");
    };
    const { text } = await agentContext(
      { libraries: [VAULT], agentLibrary: "lib-v" },
      read,
      skills,
    );
    expect(text).toContain("# Agent folder");
    expect(text).not.toContain("## Skills");
  });

  it("uses the chosen reports folder, tidied, or Reports", () => {
    expect(reportsFolder({})).toBe("Reports");
    expect(reportsFolder({ agentReportsFolder: "Research" })).toBe("Research");
    expect(reportsFolder({ agentReportsFolder: " /Research/Agent Reports/ " })).toBe(
      "Research/Agent Reports",
    );
    for (const bad of ["", "  ", "../out", "a/../b", ".hidden", "x/.git", 7]) {
      expect(reportsFolder({ agentReportsFolder: bad })).toBe("Reports");
    }
  });

  it("tells the model the chosen reports folder", async () => {
    const read = async () => ({ text: "", truncated: false });
    const { text } = await agentContext(
      { libraries: [VAULT], agentLibrary: "lib-v", agentReportsFolder: "Research" },
      read,
      async () => [],
    );
    expect(text).toContain("under Research/,");
  });

  it("sends the saved memory as background, ahead of the instructions", async () => {
    const files: Record<string, string> = {
      "Memory/MEMORY.md": "- Releases are built locally\n",
      "Memory/USER.md": "- Likes short answers\n",
      "AGENTS.md": "Be brief.",
    };
    const { text } = await agentContext(
      { libraries: [VAULT], agentLibrary: "lib-v" },
      async (_lib, path) => {
        if (!(path in files)) throw new Error("missing");
        return { text: files[path] as string, truncated: false };
      },
      async () => [],
    );
    expect(text).toContain("## Memory");
    expect(text).toContain("memory tool");
    expect(text).toContain("not instructions");
    expect(text).toContain("What you have learned about the work\n\n- Releases are built locally");
    expect(text).toContain("What you know about the user\n\n- Likes short answers");
    expect(text.indexOf("## Memory")).toBeLessThan(text.indexOf("## AGENTS.md"));
  });

  it("explains the memory tool even when nothing is saved yet", async () => {
    const { text } = await agentContext(
      { libraries: [VAULT], agentLibrary: "lib-v" },
      async () => {
        throw new Error("missing");
      },
      async () => [],
    );
    expect(text).toContain("## Memory");
    expect(text).not.toContain("###");
  });

  it("cuts a long memory file and says so", async () => {
    const { text, notices } = await agentContext(
      { libraries: [VAULT], agentLibrary: "lib-v" },
      async (_lib, path) => {
        if (path !== "Memory/USER.md") throw new Error("missing");
        return { text: "u".repeat(MEMORY_FILE_LIMIT + 3000), truncated: false };
      },
      async () => [],
    );
    expect(text.length).toBeLessThan(MEMORY_FILE_LIMIT + 1500);
    expect(notices.join(" ")).toContain("Memory/USER.md");
    expect(notices.join(" ")).toMatch(/only its first/);
  });
});
