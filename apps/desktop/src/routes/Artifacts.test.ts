// @vitest-environment jsdom
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor, within } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_SETTINGS,
  artifactUrl,
  resetMemoryBackend,
  type ArtifactListing,
} from "../lib/backend";
import ArtifactsPage from "./Artifacts.svelte";

const AGENT = { id: "lib-a", label: "Agent Vault", path: "/a", role: "vault" };

const general: ArtifactListing = {
  libraryId: "lib-a",
  libraryLabel: "Agent Vault",
  path: "Artifacts/sales-chart.html",
  title: "Sales chart",
  project: null,
  modifiedMs: Date.UTC(2026, 11, 10),
};
const tokens: ArtifactListing = {
  libraryId: "lib-a",
  libraryLabel: "Agent Vault",
  path: "AI/Projects/Interfacer/Artifacts/design-system.html",
  title: "Interfacer design system",
  project: "Interfacer",
  modifiedMs: Date.UTC(2026, 11, 15),
};

describe("artifacts page (mocked IPC)", () => {
  let artifacts: ArtifactListing[];
  const calls: { cmd: string; args: Record<string, unknown> }[] = [];

  beforeEach(() => {
    artifacts = [tokens, general];
    calls.length = 0;
    location.hash = "";
    mockIPC(
      (cmd, args) => {
        calls.push({ cmd, args: (args ?? {}) as Record<string, unknown> });
        if (cmd === "get_settings")
          return { settings: { ...DEFAULT_SETTINGS, libraries: [AGENT] }, warnings: [] };
        if (cmd === "list_artifacts") return { artifacts };
        if (cmd === "trash_artifact") {
          const path = (args as { path: string }).path;
          artifacts = artifacts.filter((a) => a.path !== path);
          return `.trash/${path}`;
        }
        throw new Error(`unexpected command ${cmd}`);
      },
      { shouldMockEvents: true },
    );
  });
  afterEach(() => {
    cleanup();
    clearMocks();
    resetMemoryBackend();
  });

  it("lists every artifact with its project, each in a sandboxed frame", async () => {
    render(ArtifactsPage);
    expect(await screen.findByText("Interfacer design system")).toBeTruthy();
    expect(screen.getByText("Sales chart")).toBeTruthy();
    expect(screen.getByText(/^Interfacer · /)).toBeTruthy();
    expect(screen.getByText(/^General · /)).toBeTruthy();
    for (const frame of document.querySelectorAll("iframe")) {
      expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
    }
    const link = screen.getByText("Sales chart").closest("a");
    expect(link?.getAttribute("href")).toBe(
      `#/artifacts/${encodeURIComponent("lib-a/Artifacts/sales-chart.html")}`,
    );
  });

  it("filters by project or general, and by search", async () => {
    const user = userEvent.setup();
    render(ArtifactsPage);
    await screen.findByText("Sales chart");
    await user.click(screen.getByRole("radio", { name: "Projects" }));
    expect(screen.queryByText("Sales chart")).toBeNull();
    expect(screen.getByText("Interfacer design system")).toBeTruthy();
    await user.click(screen.getByRole("radio", { name: "General" }));
    expect(screen.getByText("Sales chart")).toBeTruthy();
    expect(screen.queryByText("Interfacer design system")).toBeNull();
    await user.click(screen.getByRole("radio", { name: "All" }));
    await user.type(screen.getByLabelText("Search artifacts"), "design");
    expect(screen.queryByText("Sales chart")).toBeNull();
    expect(screen.getByText("Interfacer design system")).toBeTruthy();
  });

  it("says how to make one when there are none", async () => {
    artifacts = [];
    render(ArtifactsPage);
    expect(await screen.findByText("No artifacts yet")).toBeTruthy();
  });

  it("opens one artifact in a frame with no access to the app", async () => {
    render(ArtifactsPage, { artifact: `lib-a/${tokens.path}` });
    const frame = (await screen.findByTitle("Interfacer design system")) as HTMLIFrameElement;
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
    expect(frame.getAttribute("src")).toBe(artifactUrl("lib-a", tokens.path));
    expect(frame.getAttribute("src")).toContain("Interfacer");
  });

  it("deletes after asking, and goes back to the list", async () => {
    const user = userEvent.setup();
    render(ArtifactsPage, { artifact: `lib-a/${general.path}` });
    await user.click(await screen.findByRole("button", { name: "Delete" }));
    expect(calls.some((c) => c.cmd === "trash_artifact")).toBe(false);
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() =>
      expect(calls.find((c) => c.cmd === "trash_artifact")?.args).toEqual({
        library: "lib-a",
        path: general.path,
      }),
    );
    expect(location.hash).toBe("#/artifacts");
  });
});

describe("artifactUrl", () => {
  it("encodes each part of the path", () => {
    expect(artifactUrl("lib-1", "My Projects/Artifacts/a b.html", false)).toBe(
      "artifact://localhost/lib-1/My%20Projects/Artifacts/a%20b.html",
    );
    expect(artifactUrl("lib-1", "Artifacts/a.html", true)).toBe(
      "http://artifact.localhost/lib-1/Artifacts/a.html",
    );
  });
});
