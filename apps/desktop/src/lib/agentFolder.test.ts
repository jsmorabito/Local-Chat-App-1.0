import { describe, expect, it } from "vitest";
import type { Library } from "./backend";
import { AGENT_FILE, AGENT_FILE_LIMIT, agentContext, agentLibrary } from "./agentFolder";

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
    expect(asked).toEqual([`lib-v/${AGENT_FILE}`]);
    expect(text).toContain('library "Agent Vault"');
    expect(text).toContain("Reports/");
    expect(text).toContain("create_note");
    expect(text).toContain("Be brief. Write in plain English.");
    expect(notices).toEqual([]);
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
      async () => ({ text: "x".repeat(AGENT_FILE_LIMIT + 500), truncated: false }),
    );
    expect(text.length).toBeLessThan(AGENT_FILE_LIMIT + 1000);
    expect(notices.join(" ")).toMatch(/only its first/);
  });
});
