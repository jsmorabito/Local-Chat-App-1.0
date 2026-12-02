// @vitest-environment jsdom
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { cleanup, render, screen } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import IssueCard from "./IssueCard.svelte";

describe("issue card", () => {
  afterEach(() => {
    cleanup();
    clearMocks();
  });

  it("shows the identifier, title, status and priority, and opens the issue", async () => {
    const calls: { cmd: string; args: unknown }[] = [];
    mockIPC((cmd, args) => {
      calls.push({ cmd, args });
      return null;
    });
    render(IssueCard, {
      issue: {
        identifier: "PRO-258",
        title: "Custom Roam Graph Homepage",
        state: { name: "Discovery", type: "started", color: "#f2c94c" },
        priority: 0,
        url: "https://tasks.example.com/issue/PRO-258",
      },
    });
    expect(screen.getByText("PRO-258")).toBeTruthy();
    expect(screen.getByText("Custom Roam Graph Homepage")).toBeTruthy();
    expect(screen.getByText("Discovery")).toBeTruthy();
    expect(screen.getByText("No priority")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Open PRO-258" }));
    expect(calls).toEqual([
      { cmd: "open_link", args: { url: "https://tasks.example.com/issue/PRO-258" } },
    ]);
  });
});
