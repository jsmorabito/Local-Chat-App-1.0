// @vitest-environment jsdom
// The source line of a skill installed from GitHub, and checking for and applying an update.
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { cleanup, render, screen } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import SkillSource from "./SkillSource.svelte";

afterEach(() => {
  cleanup();
  clearMocks();
});

const source = { repository: "acme/skills", commit: "a".repeat(40) };

function setup(check: object, src: object | null = source) {
  const calls: string[] = [];
  mockIPC((cmd) => {
    calls.push(cmd);
    if (cmd === "skill_hub_source") return src;
    if (cmd === "skill_hub_check") return check;
    if (cmd === "skill_hub_text") return "# new instructions";
    if (cmd === "skill_hub_update") return "b".repeat(40);
    throw new Error(`unexpected ${cmd}`);
  });
  return calls;
}

const status = (over: object = {}) => ({
  repository: "acme/skills",
  commit: "a".repeat(40),
  latest: "b".repeat(40),
  status: "available",
  modified: [],
  path: "skills/pdf",
  scripts: false,
  ...over,
});

describe("SkillSource", () => {
  it("shows nothing for a skill that wasn't installed from GitHub", async () => {
    const calls = setup(status(), null);
    render(SkillSource, { library: "lib", folder: "pdf" });
    await new Promise((r) => setTimeout(r, 20));
    expect(calls).toContain("skill_hub_source");
    expect(screen.queryByText(/From github.com/)).toBeNull();
  });

  it("checks only when asked, and offers the update only after the new SKILL.md is shown", async () => {
    const calls = setup(status({ scripts: true }));
    render(SkillSource, { library: "lib", folder: "pdf" });
    expect(await screen.findByText(/From github.com\/acme\/skills at aaaaaaa/)).toBeTruthy();
    expect(calls).not.toContain("skill_hub_check");
    await userEvent.click(screen.getByRole("button", { name: "Check for updates" }));
    expect(await screen.findByText("It includes scripts.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Update" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Show new SKILL.md" }));
    expect(await screen.findByLabelText("New SKILL.md")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Update" }));
    expect(await screen.findByText("Updated to bbbbbbb.")).toBeTruthy();
    expect(calls).toContain("skill_hub_update");
  });

  it("says the newest version is installed", async () => {
    setup(status({ status: "current", latest: "a".repeat(40) }));
    render(SkillSource, { library: "lib", folder: "pdf" });
    await userEvent.click(await screen.findByRole("button", { name: "Check for updates" }));
    expect(await screen.findByText("This is the newest version.")).toBeTruthy();
  });

  it("names the files you changed and offers no update", async () => {
    setup(status({ modified: ["SKILL.md (changed)"] }));
    render(SkillSource, { library: "lib", folder: "pdf" });
    await userEvent.click(await screen.findByRole("button", { name: "Check for updates" }));
    expect(await screen.findByText(/SKILL\.md \(changed\)/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Update" })).toBeNull();
  });
});
