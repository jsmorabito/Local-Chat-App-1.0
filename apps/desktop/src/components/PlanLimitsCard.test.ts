// @vitest-environment jsdom
// The Claude plan bars: what is drawn, what is hidden, and Refresh.
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { cleanup, render, screen } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import PlanLimitsCard from "./PlanLimitsCard.svelte";

afterEach(() => {
  cleanup();
  clearMocks();
});

function setup(answer: () => unknown, signIn: unknown = { plan: "max" }) {
  const calls: string[] = [];
  mockIPC((cmd) => {
    if (cmd === "claude_plan_sign_in") return signIn;
    calls.push(cmd);
    return answer();
  });
  render(PlanLimitsCard);
  return calls;
}

const limit = (kind: string, percent: number, model: string | null = null) => ({
  kind,
  model,
  percent,
  severity: "normal",
  resetsAt: "2026-12-30T12:00:00+00:00",
});

describe("PlanLimitsCard", () => {
  it("shows each limit and asks again on Refresh", async () => {
    const calls = setup(() => ({
      plan: "max",
      limits: [limit("session", 6), limit("weekly_scoped", 140, "Opus")],
    }));
    expect(await screen.findByText("Claude Max plan")).toBeTruthy();
    expect(await screen.findByRole("progressbar", { name: "Session (5 hours)" })).toBeTruthy();
    expect(screen.getByText("Weekly · Opus")).toBeTruthy();
    expect(screen.getByText("100% used")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(calls).toHaveLength(2);
  });

  it("shows nothing without a Claude subscription", async () => {
    const calls = setup(() => null, null);
    await new Promise((done) => setTimeout(done));
    expect(calls).toHaveLength(0);
    expect(screen.queryByText(/plan/)).toBeNull();
  });

  it("holds its place while Anthropic is asked", async () => {
    setup(() => new Promise(() => {}));
    expect(await screen.findByText("Loading…")).toBeTruthy();
    expect(screen.getByText("Claude Max plan")).toBeTruthy();
    expect(screen.queryByRole("progressbar")).toBeNull();
  });

  it("draws two limits that share a name", async () => {
    setup(() => ({
      plan: "max",
      limits: [limit("weekly_scoped", 1), limit("weekly_scoped", 2)],
    }));
    expect(await screen.findAllByRole("progressbar")).toHaveLength(2);
  });

  it("says why when the limits can't be read", async () => {
    setup(() => {
      throw "Couldn't reach Anthropic.";
    });
    expect((await screen.findByRole("alert")).textContent).toBe("Couldn't reach Anthropic.");
  });
});
