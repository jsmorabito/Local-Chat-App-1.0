// @vitest-environment jsdom
// The launcher window: type to find an app, Enter opens it, Esc closes the window.
import { emit } from "@tauri-apps/api/event";
import { clearMocks } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeFs, type FakeFs } from "../test-support/fake-fs";
import Launcher from "./Launcher.svelte";

const ICON = "data:image/png;base64,iVBORw0KGgo=";

describe("launcher", () => {
  let fs: FakeFs;
  let apps: { name: string; path: string }[];
  let queries: string[];
  let launched: string[];
  let hidden: number;
  let heights: number[];
  let failLaunch: boolean;
  /** Holds back the answer to a search for this text until `release` is called. */
  let holdFor: string | null;
  let release: () => void;

  beforeEach(() => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );
    window.location.hash = "#/launcher";
    apps = [
      { name: "Safari", path: "/Applications/Safari.app" },
      { name: "Slack", path: "/Applications/Slack.app" },
      { name: "Notes", path: "/System/Applications/Notes.app" },
    ];
    queries = [];
    launched = [];
    hidden = 0;
    heights = [];
    failLaunch = false;
    holdFor = null;
    release = () => {};
    fs = fakeFs(undefined, {
      extra: async (cmd, args) => {
        if (cmd === "search_apps") {
          queries.push(args.query as string);
          const q = String(args.query).toLowerCase();
          if (q === holdFor) await new Promise<void>((done) => (release = done));
          return apps.filter((a) => a.name.toLowerCase().includes(q));
        }
        if (cmd === "open_app") {
          if (failLaunch) throw "That app isn't installed";
          launched.push(args.path as string);
        }
        if (cmd === "app_icon") return args.path === "/Applications/Safari.app" ? ICON : null;
        if (cmd === "launcher_hide") hidden++;
        if (cmd === "launcher_set_height") heights.push(args.height as number);
        return null;
      },
    });
  });
  afterEach(() => {
    cleanup();
    clearMocks();
    vi.unstubAllGlobals();
  });

  it("starts with the keyboard in an empty box and searches nothing", async () => {
    render(Launcher);
    const box = await screen.findByRole("textbox", { name: "Search apps" });
    expect(document.activeElement).toBe(box);
    expect(screen.queryByRole("option")).toBeNull();
    expect(queries).toEqual([]);
  });

  it("lists the apps that match, and Enter opens the first then closes the window", async () => {
    const user = userEvent.setup();
    render(Launcher);
    await user.type(await screen.findByRole("textbox", { name: "Search apps" }), "s");
    expect(await screen.findAllByRole("option")).toHaveLength(3);
    await user.keyboard("{Enter}");
    await waitFor(() => expect(launched).toEqual(["/Applications/Safari.app"]));
    await waitFor(() => expect(hidden).toBe(1));
  });

  it("arrow keys move the highlight and wrap, and Enter opens the highlighted app", async () => {
    const user = userEvent.setup();
    render(Launcher);
    await user.type(await screen.findByRole("textbox", { name: "Search apps" }), "s");
    await screen.findAllByRole("option");
    await user.keyboard("{ArrowDown}");
    expect(screen.getAllByRole("option")[1]?.getAttribute("aria-selected")).toBe("true");
    await user.keyboard("{ArrowUp}{ArrowUp}");
    expect(screen.getAllByRole("option").at(-1)?.getAttribute("aria-selected")).toBe("true");
    await user.keyboard("{Enter}");
    await waitFor(() => expect(launched).toEqual(["/System/Applications/Notes.app"]));
  });

  it("shows each app's own icon, and a plain square for one without", async () => {
    const user = userEvent.setup();
    render(Launcher);
    await user.type(await screen.findByRole("textbox", { name: "Search apps" }), "s");
    const safari = await screen.findByRole("option", { name: /Safari/ });
    await waitFor(() => expect(safari.querySelector("img")?.getAttribute("src")).toBe(ICON));
    expect(screen.getByRole("option", { name: /Slack/ }).querySelector("svg")).not.toBeNull();
  });

  it("clicking an app opens it", async () => {
    const user = userEvent.setup();
    render(Launcher);
    await user.type(await screen.findByRole("textbox", { name: "Search apps" }), "sla");
    await user.click(await screen.findByRole("option", { name: /Slack/ }));
    await waitFor(() => expect(launched).toEqual(["/Applications/Slack.app"]));
  });

  it("says when no app matches, once the answer is in", async () => {
    const user = userEvent.setup();
    render(Launcher);
    expect(screen.queryByText("No apps match.")).toBeNull();
    await user.type(await screen.findByRole("textbox", { name: "Search apps" }), "zzz");
    expect(await screen.findByText("No apps match.")).toBeTruthy();
    await user.clear(screen.getByRole("textbox", { name: "Search apps" }));
    await waitFor(() => expect(screen.queryByText("No apps match.")).toBeNull());
  });

  it("Enter waits for the search for what is typed, not the list of an earlier letter", async () => {
    const user = userEvent.setup();
    apps = [
      { name: "Notion", path: "/Applications/Notion.app" },
      { name: "Notes", path: "/System/Applications/Notes.app" },
    ];
    holdFor = "notes";
    render(Launcher);
    const box = await screen.findByRole("textbox", { name: "Search apps" });
    await user.type(box, "not");
    expect(await screen.findByRole("option", { name: /Notion/ })).toBeTruthy();
    // The answer for "notes" is still on its way; Enter must not open Notion from the old list.
    await user.type(box, "es{Enter}");
    await waitFor(() => expect(queries.at(-1)).toBe("notes"));
    expect(launched).toEqual([]);
    release();
    await waitFor(() => expect(launched).toEqual(["/System/Applications/Notes.app"]));
  });

  it("keeps the keys working after you click the glass around the box", async () => {
    const user = userEvent.setup();
    const { container } = render(Launcher);
    const box = await screen.findByRole("textbox", { name: "Search apps" });
    await user.type(box, "s");
    await screen.findAllByRole("option");
    await user.click(container.querySelector(".launcher") as HTMLElement);
    expect(document.activeElement).toBe(box);
    await user.keyboard("{ArrowDown}");
    expect(screen.getAllByRole("option")[1]?.getAttribute("aria-selected")).toBe("true");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(hidden).toBe(1));
  });

  it("Escape closes the window", async () => {
    const user = userEvent.setup();
    render(Launcher);
    await user.type(await screen.findByRole("textbox", { name: "Search apps" }), "{Escape}");
    await waitFor(() => expect(hidden).toBe(1));
  });

  it("keeps the window open and says so when an app can't be opened", async () => {
    const user = userEvent.setup();
    failLaunch = true;
    render(Launcher);
    await user.type(await screen.findByRole("textbox", { name: "Search apps" }), "saf{Enter}");
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(hidden).toBe(0);
  });

  it("forgets the last search when it is opened again", async () => {
    const user = userEvent.setup();
    render(Launcher);
    const box = (await screen.findByRole("textbox", { name: "Search apps" })) as HTMLInputElement;
    await user.type(box, "saf");
    await screen.findByRole("option", { name: /Safari/ });
    await fs.listening("launcher-shown");
    await emit("launcher-shown");
    await waitFor(() => expect(box.value).toBe(""));
    expect(screen.queryByRole("option")).toBeNull();
    expect(document.activeElement).toBe(box);
  });
});
