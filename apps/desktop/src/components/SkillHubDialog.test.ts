// @vitest-environment jsdom
// Add skills from GitHub: the listing, the preview, picking, and what is sent to install.
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { cleanup, render, screen } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import SkillHubDialog from "./SkillHubDialog.svelte";

const skill = (over: object = {}) => ({
  path: "skills/pdf",
  folder: "pdf",
  name: "pdf-tools",
  description: "Works with PDFs",
  files: 3,
  bytes: 2048,
  skipped: [],
  scripts: false,
  exists: false,
  ...over,
});

const found = (skills: object[]) => ({
  repository: "acme/skills",
  gitRef: "main",
  commit: "a".repeat(40),
  skills,
  more: 0,
  unread: 0,
});

afterEach(() => {
  cleanup();
  clearMocks();
});

function setup(listing: unknown) {
  const calls: { cmd: string; args: Record<string, unknown> }[] = [];
  mockIPC((cmd, args) => {
    calls.push({ cmd, args: args as Record<string, unknown> });
    if (cmd === "skill_hub_find") {
      if (typeof listing === "string") throw new Error(listing);
      return listing;
    }
    if (cmd === "skill_hub_text") return "# pdf-tools\n\nSteps";
    if (cmd === "skill_hub_install")
      return [{ id: "skills/pdf", name: "pdf-tools", status: "copied", message: "3 files" }];
    throw new Error(`unexpected ${cmd}`);
  });
  return calls;
}

async function look(url = "github.com/acme/skills") {
  await userEvent.type(screen.getByPlaceholderText(/github.com/), url);
  await userEvent.click(screen.getByRole("button", { name: "Look" }));
}

describe("SkillHubDialog", () => {
  it("lists what it finds, and says who sees the request", async () => {
    setup(found([skill()]));
    render(SkillHubDialog, { onClose: vi.fn() });
    expect(screen.getByText(/GitHub sees your IP address/)).toBeTruthy();
    await look();
    expect(await screen.findByText("pdf-tools")).toBeTruthy();
    expect(screen.getByText(/at commit aaaaaaa/)).toBeTruthy();
    expect(screen.getByText(/Copies 3 files, 2 KB/)).toBeTruthy();
  });

  it("says when some skills couldn't be read", async () => {
    setup({ ...found([skill()]), unread: 2 });
    render(SkillHubDialog, { onClose: vi.fn() });
    await look();
    expect(await screen.findByText(/couldn't be read from GitHub/)).toBeTruthy();
  });

  it("still reports an install that worked when looking again fails", async () => {
    let lookups = 0;
    mockIPC((cmd) => {
      if (cmd === "skill_hub_find") {
        if (++lookups > 1) throw new Error("rate limit");
        return found([skill()]);
      }
      if (cmd === "skill_hub_install")
        return [{ id: "skills/pdf", name: "pdf-tools", status: "copied", message: "3 files" }];
      throw new Error(`unexpected ${cmd}`);
    });
    render(SkillHubDialog, { onClose: vi.fn() });
    await look();
    await userEvent.click(await screen.findByRole("checkbox"));
    await userEvent.click(screen.getByRole("button", { name: "Install 1 skill" }));
    expect(await screen.findByText(/copied: 3 files/)).toBeTruthy();
    expect(screen.queryByText(/Couldn't install/)).toBeNull();
  });

  it("shows the error when nothing is found", async () => {
    setup("No skills found there.");
    render(SkillHubDialog, { onClose: vi.fn() });
    await look();
    expect(await screen.findByText(/No skills found there/)).toBeTruthy();
  });

  it("shows a skill's SKILL.md on request, at the listed commit", async () => {
    const calls = setup(found([skill()]));
    render(SkillHubDialog, { onClose: vi.fn() });
    await look();
    await userEvent.click(await screen.findByRole("button", { name: "Show SKILL.md" }));
    expect(await screen.findByLabelText("SKILL.md of pdf-tools")).toBeTruthy();
    expect(calls.find((c) => c.cmd === "skill_hub_text")?.args).toEqual({
      repository: "acme/skills",
      commit: "a".repeat(40),
      path: "skills/pdf",
    });
  });

  it("installs only the picked skills, and a bundle can be selected all at once", async () => {
    const calls = setup(
      found([
        skill(),
        skill({ path: "skills/notes", folder: "notes", name: "notes" }),
        skill({ path: "skills/old", folder: "old", name: "old", exists: true }),
      ]),
    );
    render(SkillHubDialog, { onClose: vi.fn() });
    await look();
    const confirm = await screen.findByRole("button", { name: "Install" });
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/already there/)).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Select all" }));
    await userEvent.click(screen.getByRole("button", { name: "Install 2 skills" }));
    expect(await screen.findByText(/copied: 3 files/)).toBeTruthy();
    expect(calls.find((c) => c.cmd === "skill_hub_install")?.args).toEqual({
      repository: "acme/skills",
      gitRef: "main",
      commit: "a".repeat(40),
      paths: ["skills/pdf", "skills/notes"],
    });
  });

  it("marks a skill that has scripts and what is left out", async () => {
    setup(found([skill({ scripts: true, skipped: [".env (hidden)"] })]));
    render(SkillHubDialog, { onClose: vi.fn() });
    await look();
    expect(await screen.findByText(/Includes scripts/)).toBeTruthy();
    expect(screen.getByText(/Left out: \.env \(hidden\)/)).toBeTruthy();
  });
});
