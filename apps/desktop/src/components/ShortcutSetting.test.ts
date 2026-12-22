// @vitest-environment jsdom
// The shortcut settings on the Launcher and Floating window pages: each edits only its own
// shortcut.
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_LAUNCHER_SHORTCUT,
  DEFAULT_PANEL_SHORTCUT,
  DEFAULT_SETTINGS,
  type Settings,
  type VoiceStatus,
} from "../lib/backend";
import FloatingSettings from "./FloatingSettings.svelte";
import LauncherSettings from "./LauncherSettings.svelte";

const PAGES = [
  {
    name: "Launcher",
    Page: LauncherSettings,
    label: "Show or hide the launcher",
    key: "launcherShortcut",
    other: "panelShortcut",
    fallback: DEFAULT_LAUNCHER_SHORTCUT,
    problem: "Couldn't use the launcher shortcut (another app may have it)",
    heading: "Launcher",
  },
  {
    name: "Floating window",
    Page: FloatingSettings,
    label: "Show or hide the floating window",
    key: "panelShortcut",
    other: "launcherShortcut",
    fallback: DEFAULT_PANEL_SHORTCUT,
    problem: "Couldn't use the floating window shortcut (another app may have it)",
    heading: "Floating window",
  },
] as const;

describe.each(PAGES)(
  "Settings › $name",
  ({ Page, label, key, other, fallback, problem, heading }) => {
    let settings: Settings;
    let status: VoiceStatus;
    let saved: Settings[];
    let calls: Array<[string, unknown]>;

    beforeEach(() => {
      settings = structuredClone(DEFAULT_SETTINGS);
      status = {
        supported: true,
        command: false,
        keyPermission: true,
        listenerRunning: true,
        error: null,
        whisperBuiltIn: true,
        appleSpeech: "authorized",
        accessibility: true,
        models: [],
        downloading: [],
      };
      saved = [];
      calls = [];
      mockIPC((cmd, raw) => {
        calls.push([cmd, raw]);
        const a = (raw ?? {}) as Record<string, unknown>;
        switch (cmd) {
          case "get_settings":
            return { settings, warnings: [] };
          case "save_settings":
            settings = a.settings as Settings;
            saved.push(settings);
            return settings;
          case "voice_status":
            return status;
          case "plugin:event|listen":
            return 1;
          default:
            return null;
        }
      });
    });
    afterEach(() => {
      cleanup();
      clearMocks();
    });

    const field = async () => (await screen.findByLabelText(label)) as HTMLInputElement;

    it("is its own page with only its own shortcut", async () => {
      render(Page);
      expect(screen.getByRole("heading", { name: heading })).toBeTruthy();
      expect((await field()).value).toBe(settings.voice[key]);
      // The Launcher page also has its quicklinks' boxes, which aren't shortcuts.
      const others = ["Keyword", "Name", "Address"];
      const shortcuts = screen
        .getAllByRole("textbox")
        .filter((box) => !others.includes(box.getAttribute("aria-label") ?? ""));
      expect(shortcuts).toHaveLength(1);
    });

    it("records the keys you press and saves only this shortcut", async () => {
      const user = userEvent.setup();
      render(Page);
      await user.click(await screen.findByRole("button", { name: "Record" }));
      // Modifiers alone, and a bare letter, aren't shortcuts yet.
      await user.keyboard("{Shift}a");
      expect(saved).toHaveLength(0);
      await user.keyboard("{Alt>}{Shift>}k{/Shift}{/Alt}");
      await waitFor(() => expect(saved.at(-1)?.voice[key]).toBe("Alt+Shift+K"));
      expect(saved.at(-1)?.voice[other]).toBe(DEFAULT_SETTINGS.voice[other]);
    });

    it("keeps a change made elsewhere on the page since it loaded", async () => {
      const user = userEvent.setup();
      render(Page);
      await field();
      // The web search settings on the same page saved a new engine after this field loaded.
      settings = { ...settings, web: { ...settings.web, engine: "duckduckgo" } };
      await user.click(screen.getByRole("button", { name: "Record" }));
      await user.keyboard("{Alt>}{Shift>}k{/Shift}{/Alt}");
      await waitFor(() => expect(saved.at(-1)?.voice[key]).toBe("Alt+Shift+K"));
      expect(saved.at(-1)?.web.engine).toBe("duckduckgo");
    });

    it("shows a refused shortcut and keeps the old one", async () => {
      const user = userEvent.setup();
      render(Page);
      const box = await field();
      const before = box.value;
      mockIPC((cmd) => {
        if (cmd === "save_settings") throw new Error("That isn't a valid shortcut: nope");
        if (cmd === "plugin:event|listen") return 1;
        if (cmd === "voice_status") return status;
        if (cmd === "get_settings") return { settings, warnings: [] };
        return null;
      });
      await user.clear(box);
      await user.type(box, "Banana+Nothing");
      await user.tab();
      expect(await screen.findByRole("alert")).toBeTruthy();
      await waitFor(() => expect(box.value).toBe(before));
    });

    it("stops recording on Escape and offers to reset a changed shortcut", async () => {
      settings.voice[key] = "Control+Alt+K";
      const user = userEvent.setup();
      render(Page);
      await user.click(await screen.findByRole("button", { name: "Record" }));
      await user.keyboard("{Escape}");
      expect(await screen.findByRole("button", { name: "Record" })).toBeTruthy();
      expect(saved).toHaveLength(0);
      await user.click(screen.getByRole("button", { name: `Reset ${label}` }));
      await waitFor(() => expect(saved.at(-1)?.voice[key]).toBe(fallback));
    });

    it("stops recording when you click elsewhere, so other fields take keys again", async () => {
      const user = userEvent.setup();
      render(Page);
      await user.click(await screen.findByRole("button", { name: "Record" }));
      expect(
        calls.some(
          ([cmd, a]) => cmd === "voice_pause_shortcut" && (a as { paused: boolean }).paused,
        ),
      ).toBe(true);
      const box = await field();
      await user.click(box);
      expect(await screen.findByRole("button", { name: "Record" })).toBeTruthy();
      // The shortcuts are switched back on.
      expect(calls.at(-1)).toEqual(["voice_pause_shortcut", { paused: false }]);
      const before = box.value;
      await user.type(box, "x");
      expect(box.value).toBe(`${before}x`);
    });

    it("won't take a key the app already uses", async () => {
      const user = userEvent.setup();
      render(Page);
      await user.click(await screen.findByRole("button", { name: "Record" }));
      await user.keyboard("{Meta>}n{/Meta}");
      expect(await screen.findByText(/The app uses that one itself/)).toBeTruthy();
      expect(saved).toHaveLength(0);
      expect(screen.getByRole("button", { name: "Press the keys…" })).toBeTruthy();
    });

    it("shows why this shortcut didn't register, and only this one", async () => {
      status = { ...status, error: problem };
      render(Page);
      expect((await screen.findByRole("alert")).textContent).toContain("another app may have it");
    });

    it("shows only its own line when both shortcuts failed", async () => {
      const lines = PAGES.map((p) => p.problem);
      status = { ...status, error: lines.join("\n") };
      render(Page);
      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toBe(problem);
    });

    it("leaves other problems to the other page", async () => {
      const elsewhere = PAGES.find((p) => p.key === other)!.problem;
      status = { ...status, error: elsewhere };
      render(Page);
      await field();
      expect(screen.queryByRole("alert")).toBeNull();
    });
  },
);
