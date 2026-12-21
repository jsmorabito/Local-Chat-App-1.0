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
  type ReportList,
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

const weekly = {
  libraryId: "lib-a",
  libraryLabel: "Agent Vault",
  path: "Reports/weekly.md",
  title: "Weekly review",
  group: null,
  modifiedMs: Date.UTC(2026, 11, 16),
};
const q1 = {
  ...weekly,
  path: "Reports/2026/q1.md",
  title: "Q1 numbers",
  group: "2026",
  modifiedMs: Date.UTC(2026, 11, 1),
};

describe("artifacts page (mocked IPC)", () => {
  let artifacts: ArtifactListing[];
  let reports: ReportList;
  const calls: { cmd: string; args: Record<string, unknown> }[] = [];

  beforeEach(() => {
    artifacts = [tokens, general];
    reports = { libraryLabel: "Agent Vault", folder: "Reports", reports: [weekly, q1] };
    calls.length = 0;
    location.hash = "";
    mockIPC(
      (cmd, args) => {
        calls.push({ cmd, args: (args ?? {}) as Record<string, unknown> });
        if (cmd === "get_settings")
          return { settings: { ...DEFAULT_SETTINGS, libraries: [AGENT] }, warnings: [] };
        if (cmd === "list_artifacts") return { artifacts };
        if (cmd === "list_reports") return reports;
        if (cmd === "read_reference_file")
          return { text: "# Weekly review\n\nShipped the **launcher**.", truncated: false };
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

  it("filters by type, by project and by search", async () => {
    const user = userEvent.setup();
    render(ArtifactsPage);
    await screen.findByText("Sales chart");
    await user.click(screen.getByRole("radio", { name: "Reports" }));
    expect(screen.queryByText("Sales chart")).toBeNull();
    expect(screen.getByText("Weekly review")).toBeTruthy();
    await user.click(screen.getByRole("radio", { name: "Artifacts" }));
    expect(screen.getByText("Sales chart")).toBeTruthy();
    expect(screen.queryByText("Weekly review")).toBeNull();
    await user.click(screen.getByRole("radio", { name: "All" }));

    await user.click(screen.getByRole("button", { name: "Filter by project" }));
    await user.click(await screen.findByRole("menuitemradio", { name: "Interfacer" }));
    expect(screen.queryByText("Sales chart")).toBeNull();
    expect(screen.getByText("Interfacer design system")).toBeTruthy();
    // A report isn't in a project.
    expect(screen.queryByText("Weekly review")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Filter by project" }));
    await user.click(await screen.findByRole("menuitemradio", { name: "General" }));
    expect(screen.getByText("Sales chart")).toBeTruthy();
    expect(screen.queryByText("Interfacer design system")).toBeNull();
    expect(screen.getByText("Weekly review")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Filter by project" }));
    await user.click(await screen.findByRole("menuitemradio", { name: "All projects" }));
    await user.type(screen.getByLabelText("Search artifacts"), "design");
    expect(screen.queryByText("Sales chart")).toBeNull();
    expect(screen.getByText("Interfacer design system")).toBeTruthy();
  });

  it("lists the agent folder's reports in a Reports section", async () => {
    const user = userEvent.setup();
    render(ArtifactsPage);
    expect(await screen.findByRole("heading", { name: "Reports" })).toBeTruthy();
    const link = screen.getByText("Weekly review").closest("a");
    expect(link?.getAttribute("href")).toBe(
      `#/artifacts/reports/${encodeURIComponent("lib-a/Reports/weekly.md")}`,
    );
    expect(screen.getByText(/^2026 · /)).toBeTruthy();
    await user.type(screen.getByLabelText("Search artifacts"), "q1");
    expect(screen.queryByText("Weekly review")).toBeNull();
    expect(screen.getByText("Q1 numbers")).toBeTruthy();
    await user.clear(screen.getByLabelText("Search artifacts"));
  });

  it("shows reports when there are no artifacts", async () => {
    artifacts = [];
    render(ArtifactsPage);
    expect(await screen.findByText("Weekly review")).toBeTruthy();
    expect(screen.queryByText("No artifacts yet")).toBeNull();
  });

  it("says where reports come from when there is no agent folder or no report yet", async () => {
    reports = { libraryLabel: null, folder: "Reports", reports: [] };
    const first = render(ArtifactsPage);
    expect(await screen.findByText(/Choose an agent folder/)).toBeTruthy();
    first.unmount();
    reports = { libraryLabel: "Agent Vault", folder: "Reports", reports: [] };
    render(ArtifactsPage);
    expect(await screen.findByText(/Nothing in the/)).toBeTruthy();
  });

  it("opens a report as Markdown", async () => {
    render(ArtifactsPage, { report: `lib-a/${weekly.path}` });
    expect((await screen.findByText("launcher")).tagName).toBe("STRONG");
    expect(calls.find((c) => c.cmd === "read_reference_file")?.args).toEqual({
      library: "lib-a",
      path: weekly.path,
    });
  });

  it("says how to make one when there are none", async () => {
    artifacts = [];
    reports.reports = [];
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
