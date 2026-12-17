import { describe, expect, it } from "vitest";
import { saveSkillPrompt } from "./skillPrompt";

describe("save as skill", () => {
  it("asks for save_skill in the agent folder's library, without secrets", () => {
    const text = saveSkillPrompt("Agent Vault");
    expect(text).toContain("save_skill");
    expect(text).toContain('library "Agent Vault"');
    expect(text).toContain("secrets");
    expect(text).toContain("say so instead");
  });
});
