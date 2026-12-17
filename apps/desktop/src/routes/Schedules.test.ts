// @vitest-environment jsdom
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor, within } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, NO_EXPERIMENTS, resetMemoryBackend } from "../lib/backend";
import SchedulesPage from "./Schedules.svelte";

const AGENT = { id: "lib-a", label: "Agent Vault", path: "/a", role: "vault" };

const monday = `---\nname: "Monday summary"\ncron: "0 9 * * 1"\nmode: plan\nenabled: true\nlast-run: "2026-12-14T14:00:00.000Z"\nlast-chat: "lib-a/Reports/monday.md"\n---\n\nSummarize last week.\n`;

describe("schedules page (mocked IPC)", () => {
  let files: Record<string, string>;
  let withAgent: boolean;
  let schedulesOn: boolean;
  const calls: { cmd: string; args: Record<string, unknown> }[] = [];

  beforeEach(() => {
    files = { "monday-summary": monday };
    withAgent = true;
    schedulesOn = true;
    calls.length = 0;
    mockIPC(
      (cmd, args) => {
        const a = (args ?? {}) as Record<string, string>;
        calls.push({ cmd, args: a });
        if (cmd === "get_settings")
          return {
            settings: {
              ...DEFAULT_SETTINGS,
              libraries: [AGENT],
              experimental: { ...NO_EXPERIMENTS, schedules: schedulesOn },
              ...(withAgent ? { agentLibrary: "lib-a" } : {}),
            },
            warnings: [],
          };
        if (cmd === "list_schedules")
          return Object.entries(files).map(([slug, text]) => ({
            path: `Schedules/${slug}.md`,
            text,
          }));
        if (cmd === "write_schedule") {
          files[a.name!] = a.text!;
          return `Schedules/${a.name}.md`;
        }
        if (cmd === "delete_schedule") {
          delete files[a.name!];
          return null;
        }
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

  it("says scheduled tasks are off, and can't run one, until they are turned on", async () => {
    schedulesOn = false;
    render(SchedulesPage, {});
    expect(await screen.findByText(/Scheduled tasks are off/)).toBeTruthy();
    expect(screen.getByRole("link", { name: /Experimental/ })).toBeTruthy();
    // The list still shows, so a schedule can be read or edited, but Run now does nothing.
    expect(screen.getByText("Monday summary")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Run now" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it("lists a schedule in words, with its prompt and last run", async () => {
    render(SchedulesPage, {});
    expect(await screen.findByText("Monday summary")).toBeTruthy();
    expect(screen.getByText(/Every Monday at 09:00/)).toBeTruthy();
    expect(screen.getByText("Summarize last week.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open the chat" }).getAttribute("href")).toBe(
      "#/chat/lib-a%2FReports%2Fmonday.md",
    );
    expect(
      (screen.getByRole("switch", { name: "Monday summary on" }) as HTMLInputElement).checked,
    ).toBe(true);
  });

  it("turns a schedule off and on, clearing the failure count when turned on", async () => {
    const user = userEvent.setup();
    render(SchedulesPage, {});
    const toggle = await screen.findByRole("switch", { name: "Monday summary on" });
    await user.click(toggle);
    await waitFor(() => expect(files["monday-summary"]).toContain("enabled: false"));
    expect(files["monday-summary"]).toContain("Summarize last week.");
    await waitFor(() =>
      expect(
        (screen.getByRole("switch", { name: "Monday summary on" }) as HTMLInputElement).checked,
      ).toBe(false),
    );
    await user.click(screen.getByRole("switch", { name: "Monday summary on" }));
    await waitFor(() => expect(files["monday-summary"]).toContain("enabled: true"));
    expect(files["monday-summary"]).toContain("failures: 0");
  });

  it("adds a schedule, checking the time line first", async () => {
    const user = userEvent.setup();
    render(SchedulesPage, {});
    await user.click(await screen.findByRole("button", { name: "New schedule" }));
    const dialog = screen.getByRole("dialog");
    const add = within(dialog).getByRole("button", { name: "Add schedule" }) as HTMLButtonElement;
    expect(add.disabled).toBe(true);
    await user.type(within(dialog).getByLabelText(/Name/), "Evening recap");
    await user.type(within(dialog).getByLabelText(/Prompt/), "Recap my day");
    const when = within(dialog).getByLabelText(/When/);
    await user.clear(when);
    await user.type(when, "every day");
    expect(add.disabled).toBe(true);
    await user.clear(when);
    await user.type(when, "0 18 * * *");
    await user.click(within(dialog).getByRole("radio", { name: "Read and write notes" }));
    await user.click(add);
    await waitFor(() => expect(files["evening-recap"]).toBeTruthy());
    expect(files["evening-recap"]).toContain('cron: "0 18 * * *"');
    expect(files["evening-recap"]).toContain("mode: accept-edits");
    expect(files["evening-recap"]).toContain("Recap my day");
    expect(await screen.findByText("Evening recap")).toBeTruthy();
  });

  it("asks before deleting", async () => {
    const user = userEvent.setup();
    render(SchedulesPage, {});
    await user.click(await screen.findByRole("button", { name: "Delete" }));
    expect(files["monday-summary"]).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Delete schedule" }));
    await waitFor(() => expect(files["monday-summary"]).toBeUndefined());
  });

  it("asks for an agent folder when there is none", async () => {
    withAgent = false;
    render(SchedulesPage, {});
    expect(await screen.findByText("Choose an agent folder first")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "New schedule" })).toBeNull();
    expect(calls.some((c) => c.cmd === "list_schedules")).toBe(false);
  });
});
