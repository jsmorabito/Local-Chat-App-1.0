// @vitest-environment jsdom
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, resetMemoryBackend } from "../lib/backend";
import SkillsPage from "./Skills.svelte";

const AGENT = { id: "lib-a", label: "Agent Vault", path: "/a", role: "vault" };
const OTHER = { id: "lib-o", label: "Other Vault", path: "/o", role: "vault" };

describe("skills page (mocked IPC)", () => {
  beforeEach(() => {
    mockIPC(
      (cmd, args) => {
        const a = args as { library?: string; folder?: string; path?: string };
        if (cmd === "get_settings")
          return {
            settings: { ...DEFAULT_SETTINGS, libraries: [OTHER, AGENT], agentLibrary: "lib-a" },
            warnings: [],
          };
        if (cmd === "list_skills") {
          if (a.library === "lib-a")
            return [
              {
                name: "icm-architect",
                description: "Design a workspace.",
                folder: ".claude/skills/icm-architect",
              },
            ];
          return [{ name: "aardvark", description: "", folder: ".claude/skills/aardvark" }];
        }
        if (cmd === "read_skill")
          return { text: "# ICM\n\nBuild it.", truncated: false, files: ["references/core.md"] };
        if (cmd === "read_skill_file") return { text: "core rules", truncated: false };
        throw new Error(`unexpected command ${cmd}`);
      },
      { shouldMockEvents: true },
    );
  });
  afterEach(() => {
    cleanup();
    clearMocks();
    resetMemoryBackend();
  });

  it("lists the agent folder's skills first, with where each one is", async () => {
    render(SkillsPage, {});
    const links = await screen.findAllByRole("link");
    expect(links.map((l) => l.querySelector(".name")?.textContent)).toEqual([
      "icm-architect",
      "aardvark",
    ]);
    expect(screen.getByText("Design a workspace.")).toBeTruthy();
    expect(screen.getByText("Agent Vault")).toBeTruthy();
  });

  it("shows a skill and lets you open its other files", async () => {
    const user = userEvent.setup();
    render(SkillsPage, { skill: "lib-a/.claude/skills/icm-architect" });
    expect(await screen.findByText("Build it.")).toBeTruthy();
    await user.click(await screen.findByRole("button", { name: "references/core.md" }));
    await waitFor(() => expect(screen.getByText("core rules")).toBeTruthy());
    await user.click(screen.getByRole("button", { name: "SKILL.md" }));
    expect(await screen.findByText("Build it.")).toBeTruthy();
  });

  it("says so when the open skill is gone", async () => {
    render(SkillsPage, { skill: "lib-a/.claude/skills/removed" });
    expect(await screen.findByText(/isn't in your libraries any more/)).toBeTruthy();
  });
});
