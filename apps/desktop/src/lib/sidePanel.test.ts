import { beforeEach, describe, expect, it } from "vitest";
import {
  artifactsIn,
  closeTab,
  openTab,
  setRelated,
  showHome,
  sidePanel,
} from "./sidePanel.svelte";

const tab = (n: string) => ({ libraryId: "l", path: `Artifacts/${n}.html`, title: n });

beforeEach(() => {
  sidePanel.open = false;
  sidePanel.tabs = [];
  sidePanel.active = null;
  sidePanel.versions = {};
  setRelated(null, []);
});

describe("side panel tabs", () => {
  it("opens a tab, shows it, and reuses it for the same page", () => {
    openTab(tab("a"));
    openTab(tab("b"));
    expect(sidePanel.open).toBe(true);
    expect(sidePanel.tabs.map((t) => t.title)).toEqual(["a", "b"]);
    expect(sidePanel.active).toBe("l/Artifacts/b.html");
    openTab(tab("a"), true);
    expect(sidePanel.tabs).toHaveLength(2);
    expect(sidePanel.active).toBe("l/Artifacts/a.html");
    expect(sidePanel.versions["l/Artifacts/a.html"]).toBe(1);
  });

  it("moves to a neighbour when the shown tab closes, and to home when none is left", () => {
    openTab(tab("a"));
    openTab(tab("b"));
    closeTab("l/Artifacts/b.html");
    expect(sidePanel.active).toBe("l/Artifacts/a.html");
    closeTab("l/Artifacts/a.html");
    expect(sidePanel.active).toBeNull();
    showHome();
    expect(sidePanel.open).toBe(true);
  });
});

describe("artifactsIn", () => {
  const made = (title: string, path: string, status = "ok") => ({
    type: "tool",
    name: "create_artifact",
    input: { title, html: "<p>x</p>" },
    meta: { status },
    result: `Saved the artifact "${title}" as ${path} in Agent.\n(artifact: lib-1/${path})`,
  });

  it("lists what the chat made, each once, skipping failures", () => {
    const list = artifactsIn([
      { type: "text" },
      made("Design system", "P/Artifacts/design-system.html"),
      made("Nope", "Artifacts/nope.html", "denied"),
      {
        type: "tool",
        name: "update_artifact",
        input: { path: "P/Artifacts/design-system.html", html: "<p>y</p>" },
        meta: { status: "ok" },
        result:
          "Replaced the artifact P/Artifacts/design-system.html in Agent\n(artifact: lib-1/P/Artifacts/design-system.html)",
      },
      { type: "tool", name: "create_note", meta: { status: "ok" }, result: "Created x" },
    ]);
    expect(list).toEqual([
      { libraryId: "lib-1", path: "P/Artifacts/design-system.html", title: "Design system" },
    ]);
  });
});

describe("legacyArtifactsIn", () => {
  it("reads results from before the marker line, and skips ones that have it", async () => {
    const { legacyArtifactsIn } = await import("./sidePanel.svelte");
    const old = {
      type: "tool",
      name: "create_artifact",
      meta: { status: "ok" },
      result:
        'Saved the artifact "Interfacer design system" as Projects/Interfacer/Artifacts/interfacer-design-system.html in Agent Vault. The user can open it on the Artifacts page.',
    };
    const fresh = {
      ...old,
      result: `${old.result}\n(artifact: lib-1/Projects/Interfacer/Artifacts/interfacer-design-system.html)`,
    };
    expect(legacyArtifactsIn([old])).toEqual([
      {
        path: "Projects/Interfacer/Artifacts/interfacer-design-system.html",
        title: "Interfacer design system",
      },
    ]);
    expect(legacyArtifactsIn([fresh])).toEqual([]);
  });
});
