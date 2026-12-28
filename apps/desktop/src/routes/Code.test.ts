// @vitest-environment jsdom
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, NO_EXPERIMENTS, resetMemoryBackend } from "../lib/backend";
import CodePage from "./Code.svelte";

const APOLLO = "11111111-2222-3333-4444-555555555555";
const GEMINI = "99999999-2222-3333-4444-555555555555";

const summary = (id: string, title: string, project: string) => ({
  id,
  title,
  project,
  folder: `/made/up/${project}`,
  branch: "main",
  updated: "2026-01-02T10:00:00Z",
  fromTerminal: false,
});
const SESSIONS = [
  summary(APOLLO, "Fix the launch timer", "apollo"),
  summary(GEMINI, "Write the docking notes", "gemini"),
];

const text = (role: string, words: string) => ({
  role,
  time: null,
  parts: [{ type: "text", text: words }],
});

describe("code page (mocked IPC)", () => {
  let on: boolean;
  let openFails: string | null;
  const calls: { cmd: string; args: Record<string, unknown> }[] = [];

  beforeEach(() => {
    on = true;
    openFails = null;
    calls.length = 0;
    mockIPC(
      (cmd, args) => {
        const a = (args ?? {}) as Record<string, unknown>;
        calls.push({ cmd, args: a });
        if (cmd === "get_settings")
          return {
            settings: { ...DEFAULT_SETTINGS, experimental: { ...NO_EXPERIMENTS, codeChats: on } },
            warnings: [],
          };
        if (cmd === "code_chats_list") return SESSIONS;
        if (cmd === "code_chats_read") {
          if (a.before === 2)
            return { summary: SESSIONS[0], start: 0, entries: [text("user", "The first ask")] };
          return {
            summary: SESSIONS[0],
            start: 2,
            entries: [
              text("user", "Why is the timer late?"),
              {
                role: "assistant",
                time: null,
                parts: [
                  {
                    type: "tool",
                    name: "Read",
                    meta: { id: "a", status: "ok" },
                    input: { file_path: "/made/up/apollo/timer.ts" },
                    result: "tick",
                  },
                  { type: "text", text: "It waits a **second** too long." },
                ],
              },
            ],
          };
        }
        if (cmd === "code_chats_open") {
          if (openFails) throw openFails;
          return null;
        }
        return null;
      },
      { shouldMockEvents: true },
    );
  });
  afterEach(() => {
    cleanup();
    clearMocks();
    resetMemoryBackend();
  });

  const asked = (cmd: string) => calls.filter((c) => c.cmd === cmd);

  it("lists sessions and filters them by title or project", async () => {
    render(CodePage);
    expect(await screen.findByText("Fix the launch timer")).toBeTruthy();
    await userEvent.type(screen.getByRole("textbox", { name: "Filter" }), "gemini");
    expect(screen.queryByText("Fix the launch timer")).toBeNull();
    expect(screen.getByText("Write the docking notes")).toBeTruthy();
    await userEvent.type(screen.getByRole("textbox", { name: "Filter" }), " nowhere");
    expect(screen.getByText("Nothing matches.")).toBeTruthy();
  });

  it("shows a session with its tool calls folded, and loads earlier messages", async () => {
    render(CodePage, { session: APOLLO });
    expect(await screen.findByText("Why is the timer late?")).toBeTruthy();
    expect(screen.getByText("second")).toBeTruthy();
    const fold = document.querySelector("details.tools") as HTMLDetailsElement;
    expect(fold.open).toBe(false);
    await userEvent.click(screen.getByRole("button", { name: "Load earlier" }));
    expect(await screen.findByText("The first ask")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Load earlier" })).toBeNull();
  });

  it("opens a session in a terminal, and says why it couldn't", async () => {
    render(CodePage, { session: APOLLO });
    const button = await screen.findByRole("button", { name: "Open in Terminal" });
    await userEvent.click(button);
    expect(asked("code_chats_open")[0]?.args).toEqual({ id: APOLLO, target: "terminal" });
    openFails = "The session's folder is gone: /made/up/apollo";
    await userEvent.click(button);
    expect((await screen.findByRole("alert")).textContent).toContain("folder is gone");
  });

  it("reads nothing while it is switched off", async () => {
    on = false;
    render(CodePage, { session: APOLLO });
    expect(await screen.findByText("The Code page is off")).toBeTruthy();
    await waitFor(() => expect(asked("get_settings").length).toBeGreaterThan(0));
    expect(asked("code_chats_list")).toEqual([]);
    expect(asked("code_chats_read")).toEqual([]);
  });
});
