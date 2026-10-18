// @vitest-environment jsdom
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, resetMemoryBackend, type Settings } from "../lib/backend";
import SettingsPage from "./Settings.svelte";

describe("settings page with the Rust backend (mocked IPC)", () => {
  let saved: Settings[] = [];
  let more: Partial<Settings> = {};
  let status: { backend: string; warning: string | null } = { backend: "keychain", warning: null };

  beforeEach(() => {
    saved = [];
    more = {};
    localStorage.clear();
    delete document.documentElement.dataset.theme;
    mockIPC(
      (cmd, args) => {
        if (cmd === "get_settings")
          return {
            settings: { ...DEFAULT_SETTINGS, theme: "light", ...more },
            warnings: ['Ignored an invalid value for "theme"'],
          };
        if (cmd === "save_settings") {
          const s = (args as { settings: Settings }).settings;
          saved.push(s);
          return s;
        }
        if (cmd === "secret_storage_status") return status;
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

  it("loads settings from the backend and shows load warnings", async () => {
    render(SettingsPage);
    expect(await screen.findByText('Ignored an invalid value for "theme"')).toBeTruthy();
    expect(
      ((await screen.findByRole("radio", { name: "Light" })) as HTMLInputElement).checked,
    ).toBe(true);
  });

  it("saves the theme to the settings file", async () => {
    const user = userEvent.setup();
    render(SettingsPage);
    await screen.findByText('Ignored an invalid value for "theme"');
    await user.click(screen.getByRole("radio", { name: "Dark" }));
    expect(saved.at(-1)).toMatchObject({ theme: "dark", defaultPermissionMode: "manual" });
    expect(document.documentElement.dataset.theme).toBe("dark");
  });

  it("turns math and diagrams on separately, both off by default", async () => {
    const user = userEvent.setup();
    render(SettingsPage);
    await screen.findByText('Ignored an invalid value for "theme"');
    const math = screen.getByRole("checkbox", { name: /Show math/ }) as HTMLInputElement;
    const diagrams = screen.getByRole("checkbox", { name: /Mermaid diagrams/ }) as HTMLInputElement;
    expect([math.checked, diagrams.checked]).toEqual([false, false]);
    await user.click(math);
    expect(saved.at(-1)?.rendering).toEqual({ math: true, diagrams: false });
    await user.click(diagrams);
    expect(saved.at(-1)?.rendering).toEqual({ math: true, diagrams: true });
  });

  it("saves the default system prompt, and clearing it removes it", async () => {
    const user = userEvent.setup();
    render(SettingsPage);
    await screen.findByText('Ignored an invalid value for "theme"');
    const field = screen.getByLabelText("Default system prompt");
    await user.type(field, "Answer briefly.");
    await user.tab();
    expect(saved.at(-1)?.defaultSystemPrompt).toBe("Answer briefly.");
    await user.clear(field);
    await user.tab();
    expect(saved.at(-1)?.defaultSystemPrompt).toBeNull();
  });

  it("turns secret categories on and off, all on by default", async () => {
    const user = userEvent.setup();
    render(SettingsPage);
    await screen.findByText('Ignored an invalid value for "theme"');
    const cards = screen.getByRole("checkbox", {
      name: "Payment card numbers",
    }) as HTMLInputElement;
    expect(cards.checked).toBe(true);
    expect(
      screen
        .getAllByRole("checkbox", { name: /keys|tokens|card/i })
        .every((c) => (c as HTMLInputElement).checked),
    ).toBe(true);
    await user.click(cards);
    expect(saved.at(-1)?.redaction).toEqual({
      apiKeys: true,
      tokens: true,
      jwt: true,
      privateKeys: true,
      cardNumbers: false,
    });
  });

  it("keeps shell commands off until turned on", async () => {
    const user = userEvent.setup();
    render(SettingsPage, { section: "permissions" });
    const box = (await screen.findByRole("checkbox", {
      name: "Let the assistant run shell commands",
    })) as HTMLInputElement;
    await waitFor(() => expect(box.disabled).toBe(false));
    expect(box.checked).toBe(false);
    await user.click(box);
    expect(saved.at(-1)?.tools).toEqual({ shell: true });
  });

  it("picks Auto's reviewer model, or none", async () => {
    more = {
      providers: [
        { id: "p-1", label: "Work", preset: "openai", defaultModel: "gpt-4.1" },
        { id: "p-2", label: "Local", preset: "ollama" },
      ],
    };
    const user = userEvent.setup();
    render(SettingsPage, { section: "permissions" });
    const select = (await screen.findByRole("combobox", { name: "Provider" })) as HTMLSelectElement;
    await waitFor(() => expect(select.disabled).toBe(false));
    expect(select.value).toBe("");
    expect(screen.queryByLabelText("Reviewer model")).toBeNull();
    // The provider's default model is used until another is typed.
    await user.selectOptions(select, "p-1");
    await waitFor(() =>
      expect(saved.at(-1)?.reviewer).toEqual({ providerId: "p-1", model: "gpt-4.1" }),
    );
    const model = (await screen.findByLabelText("Reviewer model")) as HTMLInputElement;
    expect(model.value).toBe("gpt-4.1");
    await user.clear(model);
    await user.type(model, " mini-1 ");
    model.blur();
    await waitFor(() =>
      expect(saved.at(-1)?.reviewer).toEqual({ providerId: "p-1", model: "mini-1" }),
    );
    await user.selectOptions(select, "");
    await waitFor(() => expect(saved.at(-1)?.reviewer).toBeNull());
    expect(screen.queryByLabelText("Reviewer model")).toBeNull();
  });

  it("says where keys are stored, and warns about the file fallback", async () => {
    render(SettingsPage, { section: "providers" });
    expect(await screen.findByText(/stored in macOS Keychain/)).toBeTruthy();
    cleanup();
    status = {
      backend: "file",
      warning:
        "No system keychain is available. API keys are stored in /x/secrets.json, readable only by your user account.",
    };
    render(SettingsPage, { section: "providers" });
    expect(await screen.findByText(/readable only by your user account/)).toBeTruthy();
    expect(screen.getByText(/stored in a private file/)).toBeTruthy();
  });
});
