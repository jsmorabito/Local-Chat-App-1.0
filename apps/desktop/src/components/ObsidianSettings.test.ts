// @vitest-environment jsdom
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, type Settings } from "../lib/backend";
import ObsidianSettings from "./ObsidianSettings.svelte";

describe("Obsidian settings", () => {
  let calls: { cmd: string; args: Record<string, unknown> }[];
  let stored: Settings;
  let vaults: {
    id: string;
    name: string;
    path: string;
    approved: boolean;
    rootId: string;
    newNoteFolder: string;
  }[];

  beforeEach(() => {
    calls = [];
    stored = structuredClone(DEFAULT_SETTINGS);
    vaults = [
      {
        id: "v1",
        name: "Work",
        path: "/v/work",
        approved: false,
        rootId: "obsidian:v1",
        newNoteFolder: "",
      },
      {
        id: "v2",
        name: "Home",
        path: "/v/home",
        approved: false,
        rootId: "obsidian:v2",
        newNoteFolder: "",
      },
    ];
    mockIPC((cmd, raw) => {
      const args = (raw ?? {}) as Record<string, unknown>;
      calls.push({ cmd, args });
      if (cmd === "save_settings") {
        stored = args.settings as Settings;
        return stored;
      }
      if (cmd === "obsidian_vaults") return stored.obsidian.enabled ? vaults : [];
      if (cmd === "obsidian_set_approved") {
        vaults = vaults.map((v) => (v.id === args.id ? { ...v, approved: !!args.approved } : v));
        return vaults;
      }
      if (cmd === "obsidian_set_new_note_folder") {
        vaults = vaults.map((v) =>
          v.id === args.id ? { ...v, newNoteFolder: String(args.folder) } : v,
        );
        return vaults;
      }
      throw new Error(`unexpected ${cmd}`);
    });
  });
  afterEach(() => {
    cleanup();
    clearMocks();
  });

  it("is off until turned on, then lists the vaults and approves one at a time", async () => {
    const user = userEvent.setup();
    let current = stored;
    const view = render(ObsidianSettings, {
      settings: current,
      onsettings: (s: Settings) => {
        current = s;
        void view.rerender({ settings: s });
      },
    });
    expect(screen.queryByRole("checkbox", { name: "Work" })).toBeNull();
    await user.click(screen.getByRole("checkbox", { name: /Open notes from my Obsidian vaults/ }));
    await waitFor(() => expect(current.obsidian.enabled).toBe(true));
    const work = await screen.findByRole("checkbox", { name: "Work" });
    expect((work as HTMLInputElement).checked).toBe(false);
    await user.click(work);
    await waitFor(() =>
      expect(calls.find((c) => c.cmd === "obsidian_set_approved")?.args).toEqual({
        id: "v1",
        approved: true,
      }),
    );
    await waitFor(() => expect((work as HTMLInputElement).checked).toBe(true));
    expect((screen.getByRole("checkbox", { name: "Home" }) as HTMLInputElement).checked).toBe(
      false,
    );
  });

  it("sets where new notes go for an approved vault only", async () => {
    const user = userEvent.setup();
    stored.obsidian = { enabled: true };
    vaults[0] = { ...vaults[0]!, approved: true };
    render(ObsidianSettings, { settings: stored, onsettings: () => {} });
    const folder = await screen.findByRole("textbox", { name: "Folder for new notes in Work" });
    expect(screen.queryByRole("textbox", { name: /in Home/ })).toBeNull();
    await user.type(folder, "Inbox/Ideas");
    await user.tab();
    await waitFor(() =>
      expect(calls.find((c) => c.cmd === "obsidian_set_new_note_folder")?.args).toEqual({
        id: "v1",
        folder: "Inbox/Ideas",
      }),
    );
  });

  it("shows the folder the app kept, not what was typed", async () => {
    const user = userEvent.setup();
    stored.obsidian = { enabled: true };
    vaults[0] = { ...vaults[0]!, approved: true };
    // The app tidies "Inbox/ " to "Inbox".
    const original = vaults;
    mockIPC((cmd, raw) => {
      const args = (raw ?? {}) as Record<string, unknown>;
      if (cmd === "obsidian_vaults") return original;
      if (cmd === "obsidian_set_new_note_folder") {
        original[0] = { ...original[0]!, newNoteFolder: "Inbox" };
        return original;
      }
      throw new Error(`unexpected ${cmd} ${JSON.stringify(args)}`);
    });
    render(ObsidianSettings, { settings: stored, onsettings: () => {} });
    const folder = (await screen.findByRole("textbox", {
      name: "Folder for new notes in Work",
    })) as HTMLInputElement;
    await user.type(folder, "Inbox/ ");
    await user.tab();
    await waitFor(() => expect(folder.value).toBe("Inbox"));
  });
});
