// @vitest-environment jsdom
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "../lib/backend";
import SearxngSetup from "./SearxngSetup.svelte";

afterEach(() => {
  cleanup();
  clearMocks();
});

type Probe = { state: string; message: string };

function backend(opts: {
  probes: Probe[];
  docker: { docker: string; container: string; canLaunch?: boolean };
  setUp?: () => unknown;
}) {
  const calls: string[] = [];
  mockIPC(
    (cmd) => {
      calls.push(cmd);
      if (cmd === "test_searxng")
        return opts.probes.length > 1 ? opts.probes.shift() : opts.probes[0];
      if (cmd === "searxng_docker_status") return opts.docker;
      if (cmd === "set_up_searxng_docker") return opts.setUp?.();
      throw new Error(`unexpected command ${cmd}`);
    },
    { shouldMockEvents: true },
  );
  return calls;
}

const down: Probe = { state: "setup", message: "couldn't reach SearXNG at 127.0.0.1." };
const up: Probe = { state: "ok", message: "SearXNG answered, and JSON search works." };

describe("SearxngSetup", () => {
  it("shows that search works", async () => {
    backend({ probes: [up], docker: { docker: "ready", container: "running" } });
    render(SearxngSetup, { url: "http://127.0.0.1:8080" });
    expect(await screen.findByText(up.message)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Docker/ })).toBeNull();
  });

  it("offers to set SearXNG up in Docker, then shows it working", async () => {
    const saved = {
      ...DEFAULT_SETTINGS,
      tools: { ...DEFAULT_SETTINGS.tools, webSearch: true, searxngUrl: "http://127.0.0.1:8081" },
    };
    const calls = backend({
      probes: [down, up],
      docker: { docker: "ready", container: "none" },
      setUp: () => saved,
    });
    let got: unknown = null;
    const user = userEvent.setup();
    render(SearxngSetup, { url: "http://127.0.0.1:8080", onsettings: (s) => (got = s) });
    expect(await screen.findByText(down.message)).toBeTruthy();
    // Nothing runs until the button is pressed.
    expect(calls).not.toContain("set_up_searxng_docker");
    await user.click(await screen.findByRole("button", { name: "Set up search" }));
    expect(await screen.findByText(up.message)).toBeTruthy();
    expect(calls).toContain("set_up_searxng_docker");
    expect(got).toEqual(saved);
  });

  it("offers to start the container the app made before", async () => {
    backend({ probes: [down], docker: { docker: "ready", container: "stopped" } });
    render(SearxngSetup, { url: "x" });
    expect(await screen.findByRole("button", { name: "Start search" })).toBeTruthy();
  });

  it("starts Docker itself when it is installed but off", async () => {
    backend({
      probes: [down],
      docker: { docker: "not-running", container: "none", canLaunch: true },
    });
    render(SearxngSetup, { url: "x" });
    expect(await screen.findByRole("button", { name: "Set up search" })).toBeTruthy();
  });

  it("asks you to open Docker when it can't start it, and to get it when it's missing", async () => {
    backend({ probes: [down], docker: { docker: "not-running", container: "none" } });
    render(SearxngSetup, { url: "x" });
    expect(await screen.findByText(/Open Docker Desktop/)).toBeTruthy();
    expect(screen.getByText("Run it yourself")).toBeTruthy();
    cleanup();
    backend({ probes: [down], docker: { docker: "missing", container: "none" } });
    render(SearxngSetup, { url: "x" });
    expect(await screen.findByRole("button", { name: "Get Docker Desktop" })).toBeTruthy();
  });

  it("keeps the chat card plain: no raw error up front, no command to copy", async () => {
    backend({ probes: [down], docker: { docker: "missing", container: "none" } });
    render(SearxngSetup, { url: "x", card: true });
    expect(await screen.findByText(/I couldn't search the web/)).toBeTruthy();
    expect(screen.queryByText("Run it yourself")).toBeNull();
    expect(screen.getByText("Details")).toBeTruthy();
  });

  it("shows what went wrong when the setup fails", async () => {
    backend({
      probes: [down],
      docker: { docker: "ready", container: "none" },
      setUp: () => {
        throw "Docker couldn't start SearXNG: port in use";
      },
    });
    const user = userEvent.setup();
    render(SearxngSetup, { url: "x" });
    await user.click(await screen.findByRole("button", { name: "Set up search" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("port in use"));
  });

  it("is a card with a plain message in a chat", async () => {
    backend({ probes: [up], docker: { docker: "ready", container: "running" } });
    render(SearxngSetup, { url: "x", card: true });
    expect(screen.getByText("Web search isn't set up yet")).toBeTruthy();
    expect(await screen.findByText("Search works now. Ask again.")).toBeTruthy();
  });
});
