// @vitest-environment jsdom
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import UpdateDialog from "./UpdateDialog.svelte";

function mock(info: unknown, calls: string[]) {
  mockIPC(
    (cmd) => {
      calls.push(cmd);
      if (cmd === "check_for_update") return info;
      return null;
    },
    { shouldMockEvents: true },
  );
}

describe("UpdateDialog", () => {
  afterEach(() => {
    cleanup();
    clearMocks();
  });

  it("says so when this is the newest version", async () => {
    const calls: string[] = [];
    mock({ current: "0.4.0", version: null, notes: null }, calls);
    render(UpdateDialog, { onClose: () => {} });
    expect(await screen.findByText(/newest version/i)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /update and restart/i })).toBeNull();
  });

  it("offers a newer version and installs only after you click", async () => {
    const calls: string[] = [];
    mock({ current: "0.4.0", version: "0.5.0", notes: "- Faster" }, calls);
    render(UpdateDialog, { onClose: () => {} });
    const button = await screen.findByRole("button", { name: /update and restart/i });
    expect(calls).not.toContain("install_update");
    await userEvent.click(button);
    await waitFor(() => expect(calls).toContain("install_update"));
  });

  it("shows an update that was already found without checking again", async () => {
    const calls: string[] = [];
    mock(null, calls);
    render(UpdateDialog, {
      onClose: () => {},
      initial: { current: "0.4.0", version: "0.5.0", notes: null },
    });
    expect(await screen.findByRole("button", { name: /update and restart/i })).toBeTruthy();
    expect(calls).not.toContain("check_for_update");
  });
});
