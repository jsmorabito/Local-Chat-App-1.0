// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { artifactUrl } from "../lib/backend";
import { closePanel, openTab, setRelated, showHome, sidePanel } from "../lib/sidePanel.svelte";
import SidePanel from "./SidePanel.svelte";

const plan = { libraryId: "lib-1", path: "Artifacts/plan.html", title: "Plan" };

beforeEach(() => {
  sidePanel.tabs = [];
  sidePanel.versions = {};
  setRelated(null, []);
  showHome();
});
afterEach(() => {
  cleanup();
  closePanel();
});

describe("side panel", () => {
  it("lists this chat's artifacts on the home view and opens one in a sandboxed tab", async () => {
    setRelated("lib-1/chat.md", [plan]);
    render(SidePanel, { chatKey: "lib-1/chat.md", onbrowser: () => {} });
    await userEvent.click(screen.getByRole("button", { name: "Plan" }));
    const frame = screen.getByTitle("Plan") as HTMLIFrameElement;
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
    expect(frame.getAttribute("src")).toBe(artifactUrl("lib-1", "Artifacts/plan.html"));
    expect(screen.getByText("Open full size").getAttribute("href")).toBe(
      `#/artifacts/${encodeURIComponent("lib-1/Artifacts/plan.html")}`,
    );
  });

  it("lists nothing from another chat", () => {
    setRelated("lib-1/other.md", [plan]);
    render(SidePanel, { chatKey: "lib-1/chat.md", onbrowser: () => {} });
    expect(screen.queryByRole("button", { name: "Plan" })).toBeNull();
    expect(screen.getByText(/show up here/)).toBeTruthy();
  });

  it("closes a tab back to home, and offers the browser", async () => {
    const onbrowser = vi.fn();
    openTab(plan);
    render(SidePanel, { chatKey: null, onbrowser });
    await userEvent.click(screen.getByRole("button", { name: "Close Plan" }));
    expect(screen.getByText("Related artifacts")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Browser" }));
    expect(onbrowser).toHaveBeenCalled();
  });
});
