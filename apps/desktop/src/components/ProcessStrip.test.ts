// @vitest-environment jsdom
// The strip of background commands: only running ones show, each has a Stop, and it follows the app's events.
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { emit } from "@tauri-apps/api/event";
import { cleanup, render, screen } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import ProcessStrip from "./ProcessStrip.svelte";

afterEach(() => {
  cleanup();
  clearMocks();
});

const proc = (id: string, name: string, running: boolean, seconds = 5) => ({
  id,
  name,
  command: `run ${name}`,
  running,
  status: running ? "running" : "stopped",
  seconds,
});

function setup(first: object[]) {
  let list = first;
  const calls: { cmd: string; args: Record<string, unknown> }[] = [];
  mockIPC(
    (cmd, args) => {
      calls.push({ cmd, args: args as Record<string, unknown> });
      if (cmd === "list_processes") return list;
      return null;
    },
    { shouldMockEvents: true },
  );
  return { calls, set: (l: object[]) => (list = l) };
}

describe("ProcessStrip", () => {
  it("shows nothing when nothing is running", async () => {
    const { calls } = setup([proc("p1", "build", false)]);
    const { container } = render(ProcessStrip, { chatKey: "L/c.md" });
    await tick();
    expect(calls.some((c) => c.cmd === "list_processes")).toBe(true);
    expect(container.querySelector(".strip")).toBeNull();
  });

  it("lists the running ones and stops one on request, for this chat only", async () => {
    const { calls, set } = setup([proc("p1", "dev server", true, 125), proc("p2", "old", false)]);
    render(ProcessStrip, { chatKey: "L/c.md" });
    expect(await screen.findByText("dev server")).toBeTruthy();
    expect(screen.queryByText("old")).toBeNull();
    expect(screen.getByText("2 min")).toBeTruthy();
    set([]);
    await userEvent.click(screen.getByRole("button", { name: "Stop" }));
    const stop = calls.find((c) => c.cmd === "stop_process");
    expect(stop?.args).toEqual({ chatKey: "L/c.md", id: "p1" });
    // After the stop it asks again, and the row is gone.
    await until(() => screen.queryByText("dev server") === null);
  });

  it("follows the app's events", async () => {
    const { set } = setup([]);
    render(ProcessStrip, { chatKey: "L/c.md" });
    await tick();
    expect(screen.queryByText("watcher")).toBeNull();
    set([proc("p3", "watcher", true)]);
    await emit("processes-changed", null);
    expect(await screen.findByText("watcher")).toBeTruthy();
  });
});

const tick = () => new Promise((r) => setTimeout(r, 20));
async function until(ok: () => boolean) {
  for (let i = 0; i < 50; i++) {
    if (ok()) return;
    await tick();
  }
  expect(ok()).toBe(true);
}
