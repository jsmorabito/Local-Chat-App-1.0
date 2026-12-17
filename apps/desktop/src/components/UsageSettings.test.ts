// @vitest-environment jsdom
// The Usage page: totals by period, what is listed, and the switch and clear button.
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { cleanup, render, screen } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import UsageSettings from "./UsageSettings.svelte";

afterEach(() => {
  cleanup();
  clearMocks();
});

const t = (calls: number, input: number, output: number, unknown = 0) => ({
  calls,
  input,
  output,
  unknown,
});
const period = (totals: ReturnType<typeof t>) => ({
  ...totals,
  byModel: [{ name: "claude-x", ...totals }],
  byPurpose: [{ name: "compaction", ...totals }],
});

function setup(over: object = {}) {
  const calls: string[] = [];
  mockIPC((cmd, args) => {
    calls.push(cmd === "set_usage_log" ? `set:${(args as { on: boolean }).on}` : cmd);
    if (cmd === "usage_summary")
      return {
        enabled: true,
        today: period(t(1, 10, 5)),
        week: period(t(3, 1200, 340, 1)),
        month: period(t(9, 50000, 9000)),
        days: [{ start: 1797379200, ...t(1, 10, 5) }],
        ...over,
      };
    return null;
  });
  return calls;
}

describe("UsageSettings", () => {
  it("shows the last 7 days, and the other periods on request", async () => {
    setup();
    render(UsageSettings);
    expect((await screen.findAllByText("1,200")).length).toBeGreaterThan(0);
    expect(screen.getByText(/1 call didn't report tokens/)).toBeTruthy();
    expect(screen.getByText("Compaction")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Last 30 days" }));
    expect(screen.getAllByText("50,000").length).toBeGreaterThan(0);
  });

  it("says plainly when nothing was counted", async () => {
    setup({ week: period(t(0, 0, 0)) });
    render(UsageSettings);
    expect(await screen.findByText("No calls in this period.")).toBeTruthy();
  });

  it("looks again when the window gains focus", async () => {
    const calls = setup();
    render(UsageSettings);
    await screen.findAllByText("1,200");
    window.dispatchEvent(new Event("focus"));
    await vi.waitFor(() => expect(calls.filter((c) => c === "usage_summary")).toHaveLength(2));
  });

  it("turns the log off and clears it", async () => {
    const calls = setup();
    render(UsageSettings);
    await userEvent.click(await screen.findByRole("switch", { name: "Keep a usage log" }));
    expect(calls).toContain("set:false");
    await userEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(calls).toContain("clear_usage_log");
  });
});
