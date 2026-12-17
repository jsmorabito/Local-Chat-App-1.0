// @vitest-environment jsdom
// The buttons the approval prompt offers beyond Allow and Deny, and what each answers with.
import { cleanup, render, screen } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ApprovalRequest } from "../lib/backend";
import ApprovalPrompt from "./ApprovalPrompt.svelte";

const request = (over: Partial<ApprovalRequest> = {}): ApprovalRequest => ({
  invocationId: "c1",
  chatKey: "lib/chat.md",
  tool: "run_command",
  action: {
    kind: "execute",
    summary: "Run a command in Notes",
    details: "git status",
    targets: [],
  },
  ...over,
});

afterEach(cleanup);

describe("ApprovalPrompt choices", () => {
  it("offers only Allow and Deny when nothing can be remembered", () => {
    render(ApprovalPrompt, { request: request(), onAnswer: vi.fn() });
    expect(screen.getByRole("button", { name: "Allow" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /for this chat/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Always allow/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Never allow/ })).toBeNull();
  });

  it("answers Allow for this chat", async () => {
    const onAnswer = vi.fn();
    render(ApprovalPrompt, { request: request({ canChat: true }), onAnswer });
    await userEvent.click(screen.getByRole("button", { name: "Allow for this chat" }));
    expect(onAnswer).toHaveBeenCalledWith(true, undefined, "chat");
  });

  it("names the command pattern Always allow would save", async () => {
    const onAnswer = vi.fn();
    render(ApprovalPrompt, {
      request: request({ canChat: true, commandPattern: "git status" }),
      onAnswer,
    });
    await userEvent.click(screen.getByRole("button", { name: "Always allow git status" }));
    expect(onAnswer).toHaveBeenCalledWith(true, undefined, "always");
  });

  it("offers Always allow and Never allow for a tool from a connector", async () => {
    const onAnswer = vi.fn();
    render(ApprovalPrompt, { request: request({ canAlways: true, canNever: true }), onAnswer });
    await userEvent.click(
      screen.getByRole("button", { name: "Always allow this tool in Accept edits" }),
    );
    await userEvent.click(screen.getByRole("button", { name: "Never allow this tool" }));
    expect(onAnswer).toHaveBeenNthCalledWith(1, true, undefined, "always");
    expect(onAnswer).toHaveBeenNthCalledWith(2, false, undefined, "never");
  });
});
