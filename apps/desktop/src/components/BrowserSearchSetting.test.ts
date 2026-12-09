// @vitest-environment jsdom
// The floating browser's search engine: the launcher's, one of the engines, or an address.
import { clearMocks } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Settings } from "../lib/backend";
import { fakeFs } from "../test-support/fake-fs";
import BrowserSearchSetting from "./BrowserSearchSetting.svelte";

describe("the floating browser's search setting", () => {
  let saved: Settings[];
  /** What the app has stored; saving replaces it, as the real settings file does. */
  let stored: Partial<Settings>;

  beforeEach(() => {
    saved = [];
    stored = {};
    fakeFs(undefined, {
      settings: stored,
      extra: (cmd, args) => {
        if (cmd === "web_options") {
          return {
            engines: [
              { id: "google", name: "Google" },
              { id: "duckduckgo", name: "DuckDuckGo" },
            ],
            browsers: [],
          };
        }
        if (cmd === "save_settings") {
          const incoming = args.settings as Settings;
          if (incoming.web.pageCustomUrl === "https://bad.example/") throw "Needs {query}";
          saved.push(incoming);
          Object.assign(stored, incoming);
          return incoming;
        }
        return null;
      },
    });
  });
  afterEach(() => {
    cleanup();
    clearMocks();
  });

  it("follows the launcher until you choose an engine", async () => {
    const user = userEvent.setup();
    render(BrowserSearchSetting);
    const menu = (await screen.findByRole("combobox")) as HTMLSelectElement;
    expect(menu.value).toBe("");
    expect(screen.getByRole("option", { name: "Same as the launcher (Google)" })).toBeTruthy();
    await user.selectOptions(menu, "duckduckgo");
    await waitFor(() => expect(saved.at(-1)?.web.pageEngine).toBe("duckduckgo"));
    expect(saved.at(-1)?.web.engine).toBe("google");
  });

  it("takes an address of your own, and shows why one is refused", async () => {
    const user = userEvent.setup();
    render(BrowserSearchSetting);
    await user.selectOptions(await screen.findByRole("combobox"), "custom");
    const field = await screen.findByRole("textbox", { name: "Search address" });
    await user.type(field, "https://example.com/?q={{query}");
    await user.tab();
    await waitFor(() =>
      expect(saved.at(-1)?.web.pageCustomUrl).toBe("https://example.com/?q={query}"),
    );
    const again = screen.getByRole("textbox", { name: "Search address" });
    await user.clear(again);
    await user.type(again, "https://bad.example/");
    await user.tab();
    expect((await screen.findByRole("alert")).textContent).toContain("Needs {query}");
  });
});
