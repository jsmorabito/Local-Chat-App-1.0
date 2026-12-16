// @vitest-environment jsdom
// The import dialog: what it lists, what it copies, and how memory reaches the message box.
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NEW_CHAT, clearDraft, getDraft, setDraft } from "../lib/drafts";
import ImportFromTools from "./ImportFromTools.svelte";

const skill = (over: object = {}) => ({
  id: "0:pdf",
  tool: "Claude Code",
  name: "pdf-tools",
  description: "Works with PDFs",
  path: "~/.claude/skills/pdf",
  files: 3,
  skipped: [],
  scripts: false,
  exists: false,
  ...over,
});

afterEach(() => {
  cleanup();
  clearMocks();
  clearDraft(NEW_CHAT);
  location.hash = "";
});

function setup(scan: unknown) {
  const calls: { cmd: string; args: unknown }[] = [];
  mockIPC((cmd, args) => {
    calls.push({ cmd, args });
    if (cmd === "scan_agent_import") return scan;
    if (cmd === "import_agent_skills")
      return [
        { id: "0:pdf", name: "pdf-tools", status: "copied", message: "3 files into Skills/pdf" },
      ];
    if (cmd === "read_agent_import_memory")
      return { name: "CLAUDE.md", text: "I like short answers.", truncated: false };
    throw new Error(`unexpected ${cmd}`);
  });
  return calls;
}

describe("ImportFromTools", () => {
  it("says so when nothing is found", async () => {
    setup({ skills: [], memory: [] });
    render(ImportFromTools, { onClose: vi.fn() });
    expect(await screen.findByText(/Nothing found/)).toBeTruthy();
  });

  it("copies only the skills you pick", async () => {
    const calls = setup({
      skills: [skill(), skill({ id: "0:old", name: "old", exists: true })],
      memory: [],
    });
    render(ImportFromTools, { onClose: vi.fn() });
    const confirm = await screen.findByRole("button", { name: "Import skills" });
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/Skipped: a skill with this name/)).toBeTruthy();
    const boxes = screen.getAllByRole("checkbox") as HTMLInputElement[];
    expect(boxes[1]!.disabled).toBe(true);
    await userEvent.click(boxes[0]!);
    await userEvent.click(screen.getByRole("button", { name: "Import 1 skill" }));
    expect(await screen.findByText(/copied: 3 files into Skills\/pdf/)).toBeTruthy();
    expect(calls.find((c) => c.cmd === "import_agent_skills")?.args).toEqual({ ids: ["0:pdf"] });
  });

  it("marks a skill that has scripts and says what is left out", async () => {
    setup({ skills: [skill({ scripts: true, skipped: [".env (hidden)"] })], memory: [] });
    render(ImportFromTools, { onClose: vi.fn() });
    expect(await screen.findByText(/Includes scripts/)).toBeTruthy();
    expect(screen.getByText(/Left out: \.env \(hidden\)/)).toBeTruthy();
  });

  it("puts a memory file in the message box of a new chat, quoted, without sending it", async () => {
    const onClose = vi.fn();
    const calls = setup({
      skills: [],
      memory: [
        { id: "0", tool: "Claude Code", name: "CLAUDE.md", path: "~/.claude/CLAUDE.md", bytes: 21 },
      ],
    });
    render(ImportFromTools, { onClose });
    await userEvent.click(await screen.findByRole("button", { name: "Merge into memory…" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const text = getDraft(NEW_CHAT).text;
    expect(text).toContain("CLAUDE.md from Claude Code");
    expect(text).toContain("I like short answers.");
    expect(["#/", "#/chat"]).toContain(location.hash);
    expect(calls.map((c) => c.cmd)).not.toContain("import_agent_skills");
  });

  it("keeps what you already typed in the new chat", async () => {
    setDraft(NEW_CHAT, { text: "Half a message", attachments: [] });
    setup({
      skills: [],
      memory: [
        { id: "0", tool: "Claude Code", name: "CLAUDE.md", path: "~/.claude/CLAUDE.md", bytes: 21 },
      ],
    });
    render(ImportFromTools, { onClose: vi.fn() });
    await userEvent.click(await screen.findByRole("button", { name: "Merge into memory…" }));
    await waitFor(() => expect(getDraft(NEW_CHAT).text).toContain("I like short answers."));
    expect(getDraft(NEW_CHAT).text.startsWith("Half a message\n\n")).toBe(true);
  });
});
