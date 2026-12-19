// @vitest-environment jsdom
// An app's icon: the plain square until the app's own arrives, and again if it has none.
import { clearMocks } from "@tauri-apps/api/mocks";
import { cleanup, render, waitFor } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fakeFs } from "../test-support/fake-fs";
import AppIcon from "./AppIcon.svelte";

const PNG = "data:image/png;base64,iVBORw0KGgo=";

describe("app icon", () => {
  let asked: string[];
  let icons: Record<string, string | null>;

  beforeEach(() => {
    asked = [];
    icons = {};
    fakeFs(undefined, {
      extra: (cmd, args) => {
        if (cmd !== "app_icon") return null;
        asked.push(args.path as string);
        return icons[args.path as string] ?? null;
      },
    });
  });
  afterEach(() => {
    cleanup();
    clearMocks();
  });

  it("shows the app's own icon once it arrives", async () => {
    icons["/Applications/Has.app"] = PNG;
    const { container } = render(AppIcon, {
      path: "/Applications/Has.app",
      fallback: "app-window",
    });
    await waitFor(() => expect(container.querySelector("img")?.getAttribute("src")).toBe(PNG));
    expect(container.querySelector("svg")).toBeNull();
  });

  it("keeps the plain square for an app with no icon", async () => {
    const { container } = render(AppIcon, {
      path: "/Applications/None.app",
      fallback: "app-window",
    });
    await waitFor(() => expect(asked).toContain("/Applications/None.app"));
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("svg path, svg rect")).not.toBeNull();
  });

  it("asks for each app's icon only once", async () => {
    icons["/Applications/Once.app"] = PNG;
    const first = render(AppIcon, { path: "/Applications/Once.app", fallback: "app-window" });
    await waitFor(() => expect(first.container.querySelector("img")).not.toBeNull());
    first.unmount();
    const second = render(AppIcon, { path: "/Applications/Once.app", fallback: "app-window" });
    await waitFor(() => expect(second.container.querySelector("img")).not.toBeNull());
    expect(asked.filter((p) => p === "/Applications/Once.app")).toHaveLength(1);
  });
});
