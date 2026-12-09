// @vitest-environment jsdom
// Web search settings: the engine, an address of your own, and the browser that opens results.
import { clearMocks } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Settings, WebSettings } from "../lib/backend";
import { fakeFs } from "../test-support/fake-fs";
import LauncherSettings from "./LauncherSettings.svelte";

describe("web search settings", () => {
  /** What the app has stored; saving replaces it, as the real settings file does. */
  let stored: Partial<Settings>;

  beforeEach(() => {
    stored = {};
    fakeFs(undefined, {
      settings: stored,
      extra: async (cmd, args) => {
        if (cmd === "set_web_browser") {
          if (String(args.browser).includes("Gone")) throw "That browser isn't installed";
          stored.web = { ...(stored.web as WebSettings), browser: args.browser as string | null };
          return stored;
        }
        if (cmd === "save_settings") {
          const incoming = args.settings as Settings;
          if (incoming.web.engine === "bing") throw "Bing is refused in this test";
          for (const key of Object.keys(stored)) delete (stored as Record<string, unknown>)[key];
          Object.assign(stored, args.settings);
          return args.settings;
        }
        if (cmd === "web_options") {
          return {
            engines: [
              { id: "google", name: "Google" },
              { id: "duckduckgo", name: "DuckDuckGo" },
              { id: "bing", name: "Bing" },
            ],
            browsers: [
              { name: "Firefox", path: "/Applications/Firefox.app" },
              { name: "Safari", path: "/Applications/Safari.app" },
            ],
          };
        }
        return null;
      },
    });
  });
  afterEach(() => {
    cleanup();
    clearMocks();
  });

  async function settingsNow() {
    const { getSettings } = await import("../lib/backend");
    return (await getSettings()).settings;
  }

  it("starts on Google and the system browser", async () => {
    render(LauncherSettings);
    const engine = (await screen.findByLabelText("Search engine")) as HTMLSelectElement;
    expect(engine.value).toBe("google");
    expect((screen.getByLabelText("Open results in") as HTMLSelectElement).value).toBe("");
    expect(screen.getByRole("option", { name: "System default browser" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "Firefox" })).toBeTruthy();
  });

  it("saves the engine you pick", async () => {
    const user = userEvent.setup();
    render(LauncherSettings);
    await user.selectOptions(await screen.findByLabelText("Search engine"), "duckduckgo");
    await waitFor(async () => expect((await settingsNow()).web.engine).toBe("duckduckgo"));
  });

  it("saves the browser you pick, and back to the system's", async () => {
    const user = userEvent.setup();
    render(LauncherSettings);
    const browser = await screen.findByLabelText("Open results in");
    await user.selectOptions(browser, "/Applications/Firefox.app");
    await waitFor(async () =>
      expect((await settingsNow()).web.browser).toBe("/Applications/Firefox.app"),
    );
    await user.selectOptions(browser, "");
    await waitFor(async () => expect((await settingsNow()).web.browser).toBeNull());
  });

  it("saves the browser through its own command, not the settings update", async () => {
    const user = userEvent.setup();
    const calls: string[] = [];
    fakeFs(undefined, {
      settings: stored,
      extra: async (cmd, args) => {
        calls.push(cmd);
        if (cmd === "web_options") {
          return {
            engines: [{ id: "google", name: "Google" }],
            browsers: [{ name: "Firefox", path: "/Applications/Firefox.app" }],
          };
        }
        if (cmd === "set_web_browser") {
          stored.web = {
            engine: "google",
            customUrl: "",
            browser: args.browser as string,
            pageEngine: "",
            pageCustomUrl: "",
          };
          return stored;
        }
        return null;
      },
    });
    render(LauncherSettings);
    await user.selectOptions(
      await screen.findByLabelText("Open results in"),
      "/Applications/Firefox.app",
    );
    await waitFor(() => expect(calls).toContain("set_web_browser"));
    expect(calls).not.toContain("save_settings");
  });

  it("puts a menu back to what is stored when the change is refused", async () => {
    const user = userEvent.setup();
    render(LauncherSettings);
    const engine = (await screen.findByLabelText("Search engine")) as HTMLSelectElement;
    await user.selectOptions(engine, "bing");
    expect(await screen.findByRole("alert")).toBeTruthy();
    await waitFor(() =>
      expect((screen.getByLabelText("Search engine") as HTMLSelectElement).value).toBe("google"),
    );
  });

  it("asks for an address only for a custom engine, and saves it", async () => {
    const user = userEvent.setup();
    render(LauncherSettings);
    expect(screen.queryByLabelText("Search address")).toBeNull();
    await user.selectOptions(await screen.findByLabelText("Search engine"), "custom");
    const address = await screen.findByLabelText("Search address");
    await user.click(address);
    await user.paste("https://example.com/?q={query}");
    await user.tab();
    await waitFor(async () =>
      expect((await settingsNow()).web.customUrl).toBe("https://example.com/?q={query}"),
    );
  });

  it("keeps a browser that is no longer installed visible", async () => {
    const { saveSettings, getSettings } = await import("../lib/backend");
    const current = (await getSettings()).settings;
    await saveSettings({
      ...current,
      web: { ...current.web, browser: "/Applications/Gone.app" },
    });
    render(LauncherSettings);
    expect(await screen.findByRole("option", { name: "Gone (not found)" })).toBeTruthy();
  });
});
