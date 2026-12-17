// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import type { Breakdown } from "../lib/behindTheScenes";
import BehindTheScenes from "./BehindTheScenes.svelte";

afterEach(cleanup);

const breakdown: Breakdown = {
  parts: [{ label: "System prompt for this chat", text: "Read the vault first" }],
  systemChars: 20,
  tools: [{ name: "read_note", chars: 1200 }],
  toolChars: 1200,
  messageCount: 2,
  messageChars: 40,
  totalChars: 1260,
  approxTokens: 315,
};

const props = {
  fileText: "---\ntype: Chat\n---",
  path: "Chats/a.md",
  target: "Claude Code",
};

describe("BehindTheScenes", () => {
  it("shows the prompt parts, then the tools and the chat file on their tabs", async () => {
    render(BehindTheScenes, { props: { ...props, breakdown } });
    expect(screen.getByText("Read the vault first")).toBeTruthy();
    await userEvent.click(screen.getByRole("tab", { name: "Tools" }));
    expect(screen.getByText("read_note")).toBeTruthy();
    await userEvent.click(screen.getByRole("tab", { name: "Chat file" }));
    expect(screen.getByText(/type: Chat/)).toBeTruthy();
  });

  it("says why when it can't read what would be sent", () => {
    render(BehindTheScenes, { props: { ...props, breakdown: null, problem: "Could not read it" } });
    expect(screen.getByRole("alert").textContent).toContain("Could not read it");
  });
});
