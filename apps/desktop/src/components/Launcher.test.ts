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
  let searched: string[];
  let failSearch: boolean;
  let engine: string;
  /** Holds back the answer to a search for this text until `release` is called. */
  let holdFor: string | null;
  let release: () => void;
  let ran: string[];
  /** The note search never answers. */
  let holdNotes: boolean;

  beforeEach(() => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );
    window.location.hash = "#/launcher";
    localStorage.clear();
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
    searched = [];
    failSearch = false;
    engine = "duckduckgo";
    holdFor = null;
    release = () => {};
    ran = [];
    holdNotes = false;
    fs = fakeFs(undefined, {
      settings: {
        web: { engine, customUrl: "", browser: null, pageEngine: "", pageCustomUrl: "" },
      },
      extra: async (cmd, args) => {
        if (cmd === "launcher_search_notes" && holdNotes) await new Promise(() => {});
        if (cmd === "search_apps") {
          queries.push(args.query as string);
          const q = String(args.query).toLowerCase();
          if (q === holdFor) await new Promise<void>((done) => (release = done));
          return apps.filter((a) => a.name.toLowerCase().includes(q));
        }
        if (cmd === "search_system_actions") {
          const q = String(args.query).toLowerCase();
          // Only longer words find actions here, so the app tests' "s" and "sla" don't.
          if (q.length < 4) return [];
          return [
            { id: "shutdown", name: "Shut down", icon: "power", confirm: true },
            { id: "wallpaper", name: "Change wallpaper", icon: "image", confirm: false },
          ].filter((a) => a.name.toLowerCase().includes(q));
        }
        if (cmd === "run_system_action") ran.push(args.id as string);
        if (cmd === "open_app") {
          if (failLaunch) throw "That app isn't installed";
          launched.push(args.path as string);
        }
        if (cmd === "web_options") {
          return {
            engines: [
              { id: "google", name: "Google" },
              { id: "duckduckgo", name: "DuckDuckGo" },
            ],
            browsers: [],
          };
        }
        if (cmd === "web_search") {
          if (failSearch) throw "No browser";
          searched.push(args.query as string);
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
    // Three apps, then the web search row.
    expect(await screen.findAllByRole("option")).toHaveLength(4);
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
    // Past the first row it wraps to the last one, the web search.
    expect(screen.getAllByRole("option").at(-1)?.getAttribute("aria-selected")).toBe("true");
    await user.keyboard("{ArrowUp}{Enter}");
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

  it("has no web search row until something is typed", async () => {
    const user = userEvent.setup();
    render(Launcher);
    const box = await screen.findByRole("textbox", { name: "Search apps" });
    expect(screen.queryByRole("option")).toBeNull();
    await user.type(box, "zzz");
    expect(await screen.findByRole("option", { name: /Search/ })).toBeTruthy();
    await user.clear(box);
    await waitFor(() => expect(screen.queryByRole("option")).toBeNull());
  });

  it("names the chosen search engine on the last row", async () => {
    const user = userEvent.setup();
    render(Launcher);
    await user.type(await screen.findByRole("textbox", { name: "Search apps" }), "zzz");
    expect(await screen.findByRole("option", { name: "Search DuckDuckGo for “zzz”" })).toBeTruthy();
  });

  it("Enter searches the web when no app matches, then closes the window", async () => {
    const user = userEvent.setup();
    render(Launcher);
    await user.type(
      await screen.findByRole("textbox", { name: "Search apps" }),
      "best pizza{Enter}",
    );
    await waitFor(() => expect(searched).toEqual(["best pizza"]));
    await waitFor(() => expect(hidden).toBe(1));
    expect(launched).toEqual([]);
  });

  it("an app still comes first: Enter opens it, and the web row is one arrow away", async () => {
    const user = userEvent.setup();
    render(Launcher);
    await user.type(await screen.findByRole("textbox", { name: "Search apps" }), "saf");
    await screen.findByRole("option", { name: /Safari/ });
    await user.keyboard("{ArrowDown}{Enter}");
    await waitFor(() => expect(searched).toEqual(["saf"]));
    expect(launched).toEqual([]);
  });

  it("clicking the web row searches", async () => {
    const user = userEvent.setup();
    render(Launcher);
    await user.type(await screen.findByRole("textbox", { name: "Search apps" }), "weather");
    await user.click(await screen.findByRole("option", { name: /Search DuckDuckGo/ }));
    await waitFor(() => expect(searched).toEqual(["weather"]));
  });

  it("keeps the window open and says so when the web search can't start", async () => {
    const user = userEvent.setup();
    failSearch = true;
    render(Launcher);
    await user.type(await screen.findByRole("textbox", { name: "Search apps" }), "weather{Enter}");
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(hidden).toBe(0);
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

  it("runs a settings page with one Enter", async () => {
    const user = userEvent.setup();
    render(Launcher);
    await user.type(await screen.findByRole("textbox", { name: "Search apps" }), "wallp{Enter}");
    await waitFor(() => expect(ran).toEqual(["wallpaper"]));
    await waitFor(() => expect(hidden).toBe(1));
  });

  it("asks for a second Enter before shutting down", async () => {
    const user = userEvent.setup();
    render(Launcher);
    await user.type(await screen.findByRole("textbox", { name: "Search apps" }), "shut{Enter}");
    await screen.findByText("Press Enter again to confirm");
    expect(ran).toEqual([]);
    await user.keyboard("{Enter}");
    await waitFor(() => expect(ran).toEqual(["shutdown"]));
  });

  it("drops the confirmation when you type again", async () => {
    const user = userEvent.setup();
    render(Launcher);
    const box = await screen.findByRole("textbox", { name: "Search apps" });
    await user.type(box, "shut{Enter}");
    await screen.findByText("Press Enter again to confirm");
    await user.type(box, " ");
    await waitFor(() => expect(screen.queryByText("Press Enter again to confirm")).toBeNull());
    expect(ran).toEqual([]);
  });

  it("answers a sum first and copies it on Enter", async () => {
    const user = userEvent.setup();
    const copy = vi.spyOn(navigator.clipboard, "writeText");
    render(Launcher);
    await user.type(await screen.findByRole("textbox", { name: "Search apps" }), "18% of 240");
    await screen.findByRole("option", { name: /= 43\.2/ });
    await user.keyboard("{Enter}");
    await waitFor(() => expect(copy).toHaveBeenCalledWith("43.2"));
  });

  it("lists and opens an app without waiting for the slower searches", async () => {
    const user = userEvent.setup();
    holdNotes = true;
    render(Launcher);
    await user.type(await screen.findByRole("textbox", { name: "Search apps" }), "sla");
    await screen.findByRole("option", { name: "Slack" });
    await user.keyboard("{Enter}");
    await waitFor(() => expect(launched).toEqual(["/Applications/Slack.app"]));
  });

  it("ranks first what you picked last time for the same text", async () => {
    const user = userEvent.setup();
    render(Launcher);
    const box = await screen.findByRole("textbox", { name: "Search apps" });
    await user.type(box, "s");
    await screen.findByRole("option", { name: "Slack" });
    await user.keyboard("{ArrowDown}{Enter}");
    await waitFor(() => expect(launched).toEqual(["/Applications/Slack.app"]));
    await emit("launcher-shown");
    await user.type(box, "s");
    await waitFor(() => expect(screen.getAllByRole("option")[0]?.textContent).toContain("Slack"));
  });
});
