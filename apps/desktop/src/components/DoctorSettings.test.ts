// @vitest-environment jsdom
// The Check setup card: nothing runs until asked, problems link to their page, and the report copies.
import { clearMocks } from "@tauri-apps/api/mocks";
import { cleanup, render, screen } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeFs } from "../test-support/fake-fs";
import DoctorSettings from "./DoctorSettings.svelte";

afterEach(() => {
  cleanup();
  clearMocks();
});

function setup() {
  const calls: string[] = [];
  fakeFs(undefined, {
    settings: { providers: [{ id: "p1", label: "Work", preset: "openai", defaultModel: "m" }] },
    extra: (cmd) => {
      calls.push(cmd);
      switch (cmd) {
        case "doctor_probe":
          return Promise.resolve({
            appVersion: "1.0.0",
            os: "macOS 15",
            libraries: [{ id: "lib-1", exists: true, isDir: true, readable: true, writable: true }],
            usageLogBytes: 0,
          });
        case "has_api_key":
          return Promise.resolve(false);
        case "secret_storage_status":
          return Promise.resolve({ backend: "keychain", warning: null });
        case "list_mcp_servers":
          return Promise.resolve([]);
        case "claude_code_status":
          return Promise.resolve({ path: null, version: null });
        case "read_reference_file":
          return Promise.reject(new Error("missing"));
        case "list_schedules":
          return Promise.resolve([]);
        default:
          throw new Error(`unexpected ${cmd}`);
      }
    },
  });
  return calls;
}

describe("DoctorSettings", () => {
  it("runs nothing until you click Check, then lists problems with a link", async () => {
    const calls = setup();
    render(DoctorSettings);
    expect(calls).not.toContain("doctor_probe");
    await userEvent.click(screen.getByRole("button", { name: "Check" }));
    expect(await screen.findByText("No API key is stored. Add one.")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toMatch(/1 problem/);
    const open = screen.getAllByRole("link", { name: "Open" });
    expect(open.some((a) => a.getAttribute("href")?.includes("providers"))).toBe(true);
    // Looking never asks a provider anything.
    expect(calls).not.toContain("provider_request");
  });

  it("copies a report without paths", async () => {
    setup();
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    render(DoctorSettings);
    await userEvent.click(screen.getByRole("button", { name: "Check" }));
    await userEvent.click(await screen.findByRole("button", { name: "Copy report" }));
    expect(writeText).toHaveBeenCalledOnce();
    const text = (writeText.mock.calls[0] as unknown as [string])[0];
    expect(text).toContain("Interfacer 1.0.0 on macOS 15");
    expect(text).toContain("[Problem]");
    expect(text).not.toContain("/Users/");
    await screen.findByRole("button", { name: "Copied" });
  });
});
