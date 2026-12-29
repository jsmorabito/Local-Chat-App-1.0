// @vitest-environment jsdom
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS, NO_EXPERIMENTS, resetMemoryBackend } from "../lib/backend";
import { codeChats, finishedAt, resetCodeChats } from "../lib/codeChats.svelte";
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
  let startFails: string | null;
  let statuses: Record<string, string>;
  let finished: Record<string, number>;
  const calls: { cmd: string; args: Record<string, unknown> }[] = [];

  beforeEach(() => {
    on = true;
    openFails = null;
    startFails = null;
    statuses = {};
    finished = {};
    localStorage.clear();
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
        if (cmd === "code_chats_status") return statuses;
        if (cmd === "code_chats_finished") return finished;
        if (cmd === "pick_connection_folder") return "/made/up/mercury";
        if (cmd === "code_chats_new") {
          if (startFails) throw startFails;
          return null;
        }
        if (cmd === "code_chats_read") {
          if (a.before === 2)
            return {
              summary: SESSIONS[0],
              start: 0,
              entries: [text("user", "The first ask"), text("assistant", "The first answer")],
            };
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
    resetCodeChats();
  });

  const asked = (cmd: string) => calls.filter((c) => c.cmd === cmd);

  it("starts a new session in a folder you have worked in", async () => {
    render(CodePage);
    await userEvent.click(await screen.findByRole("button", { name: "/made/up/gemini" }));
    await userEvent.click(screen.getByRole("button", { name: "Start in Terminal" }));
    expect(asked("code_chats_new")[0]?.args).toEqual({
      folder: "/made/up/gemini",
      target: "terminal",
    });
    expect(asked("code_chats_open")).toEqual([]);
  });

  it("starts one in a folder you choose, and says why it couldn't", async () => {
    render(CodePage);
    await userEvent.click(await screen.findByRole("button", { name: "Choose a folder…" }));
    expect(await screen.findByText("/made/up/mercury")).toBeTruthy();
    startFails = "Claude Code isn't installed or couldn't be found.";
    await userEvent.click(screen.getByRole("button", { name: "Start in Terminal" }));
    expect((await screen.findByRole("alert")).textContent).toContain("isn't installed");
  });

  it("says when the session you are reading is waiting for you", async () => {
    statuses = { [APOLLO]: "waiting" };
    render(CodePage, { session: APOLLO });
    expect(await screen.findByText(/Waiting for you/)).toBeTruthy();
  });

  it("counts a finished session as seen while you read it", async () => {
    statuses = { [APOLLO]: "idle" };
    finished = { [APOLLO]: Date.now() - 1000 };
    render(CodePage, { session: APOLLO });
    await waitFor(() => expect(codeChats.finished[APOLLO]).toBeDefined());
    await waitFor(() => expect(finishedAt(APOLLO)).toBeUndefined());
  });

  it("waits until you come back to the window to count it as seen", async () => {
    statuses = { [APOLLO]: "idle" };
    finished = { [APOLLO]: Date.now() - 1000 };
    vi.spyOn(document, "hasFocus").mockReturnValue(false);
    window.dispatchEvent(new Event("blur"));
    render(CodePage, { session: APOLLO });
    await waitFor(() => expect(finishedAt(APOLLO)).toBeDefined());
    window.dispatchEvent(new Event("focus"));
    expect(finishedAt(APOLLO)).toBeUndefined();
    vi.restoreAllMocks();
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

  it("keeps the earlier messages you loaded when it reads the session again", async () => {
    render(CodePage, { session: APOLLO });
    await userEvent.click(await screen.findByRole("button", { name: "Load earlier" }));
    await screen.findByText("The first ask");
    const before = asked("code_chats_read").length;
    window.dispatchEvent(new Event("focus"));
    await waitFor(() => expect(asked("code_chats_read").length).toBeGreaterThan(before));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.getByText("The first ask")).toBeTruthy();
    expect(screen.getAllByText("Why is the timer late?")).toHaveLength(1);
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
