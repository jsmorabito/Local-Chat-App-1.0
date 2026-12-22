// @vitest-environment jsdom
// Settings › Voice: turning hold-to-talk on, asking for the key permission, and getting models.
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, type Settings, type VoiceStatus } from "../lib/backend";
import VoiceSettings from "./VoiceSettings.svelte";

const MODELS = [
  {
    id: "base.en",
    label: "Base (English)",
    megabytes: 142,
    englishOnly: true,
    note: "Fast.",
    downloaded: false,
  },
  {
    id: "tiny.en",
    label: "Tiny (English)",
    megabytes: 75,
    englishOnly: true,
    note: "Fastest.",
    downloaded: true,
  },
];

describe("Settings › Voice", () => {
  let settings: Settings;
  let status: VoiceStatus;
  let saved: Settings[];
  let calls: Array<[string, unknown]>;

  beforeEach(() => {
    settings = structuredClone(DEFAULT_SETTINGS);
    status = {
      supported: true,
      command: false,
      keyPermission: false,
      listenerRunning: false,
      error: null,
      whisperBuiltIn: true,
      appleSpeech: "authorized",
      accessibility: true,
      models: structuredClone(MODELS),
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
        case "voice_request_permission":
          status = { ...status, keyPermission: true, listenerRunning: true, error: null };
          return status;
        case "voice_request_accessibility":
          status = { ...status, accessibility: true };
          return status;
        case "voice_reset_permissions":
          status = { ...status, keyPermission: false, accessibility: false };
          return status;
        case "voice_restart_app":
          return null;
        case "voice_request_speech_permission":
          status = { ...status, appleSpeech: "authorized" };
          return status;
        case "voice_download_model":
          return null;
        case "plugin:event|listen":
          return 1;
        case "plugin:event|unlisten":
          return null;
        default:
          throw new Error(`unexpected ${cmd}`);
      }
    });
  });
  afterEach(() => {
    cleanup();
    clearMocks();
  });

  it("is off until the user turns it on, and saves the choice", async () => {
    const user = userEvent.setup();
    render(VoiceSettings);
    const toggle = (await screen.findByRole("checkbox", {
      name: /hold-to-talk/i,
    })) as HTMLInputElement;
    expect(toggle.checked).toBe(false);
    await user.click(toggle);
    await waitFor(() => expect(saved.at(-1)?.voice.enabled).toBe(true));
  });

  it("turns on dictation where a command runs it, without the talk key settings", async () => {
    status = { ...status, supported: false, command: true };
    const user = userEvent.setup();
    render(VoiceSettings);
    const toggle = await screen.findByRole("checkbox", { name: /turn on dictation/i });
    expect(screen.getByText("local-chat-trigger --dictate")).toBeTruthy();
    expect(screen.getByText("Local Chat › Dictate")).toBeTruthy();
    expect(screen.queryByText("Key to hold")).toBeNull();
    expect(screen.queryByRole("checkbox", { name: /type into the text field/i })).toBeNull();
    await user.click(toggle);
    await waitFor(() => expect(saved.at(-1)?.voice.enabled).toBe(true));
  });

  it("asks macOS for the key permission when listening can't start", async () => {
    settings.voice.enabled = true;
    status.error = "macOS hasn't allowed Interfacer to watch the keyboard.";
    const user = userEvent.setup();
    render(VoiceSettings);
    await user.click(await screen.findByRole("button", { name: "Allow…" }));
    await waitFor(() => expect(calls.some(([c]) => c === "voice_request_permission")).toBe(true));
    expect(await screen.findByText("Listening for your key.")).toBeTruthy();
  });

  it("types into the focused field by default, asks for Accessibility, and can be turned off", async () => {
    settings.voice.enabled = true;
    status = { ...status, keyPermission: true, listenerRunning: true, accessibility: false };
    const user = userEvent.setup();
    render(VoiceSettings);
    const toggle = (await screen.findByRole("checkbox", {
      name: /type into the text field/i,
    })) as HTMLInputElement;
    expect(toggle.checked).toBe(true);
    expect(await screen.findByText(/allow Interfacer under Accessibility/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Allow…" }));
    await waitFor(() =>
      expect(calls.some(([c]) => c === "voice_request_accessibility")).toBe(true),
    );
    await waitFor(() =>
      expect(screen.queryByText(/allow Interfacer under Accessibility/)).toBeNull(),
    );
    await user.click(toggle);
    await waitFor(() => expect(saved.at(-1)?.voice.typeIntoFields).toBe(false));
  });

  it("lets you choose where the dictation pill shows, dropping a dragged spot", async () => {
    settings.voice.enabled = true;
    settings.voice.pillPosition = "custom";
    settings.voice.pillSpot = { x: 10, y: 20 };
    const user = userEvent.setup();
    render(VoiceSettings);
    const select = (await screen.findByLabelText(/Dictation pill position/)) as HTMLSelectElement;
    expect(select.value).toBe("custom");
    await user.selectOptions(select, "top-center");
    await waitFor(() => {
      expect(saved.at(-1)?.voice.pillPosition).toBe("top-center");
      expect(saved.at(-1)?.voice.pillSpot).toBeNull();
    });
  });

  it("starts the permissions over from a button, then offers a restart", async () => {
    settings.voice.enabled = true;
    status = { ...status, keyPermission: true, listenerRunning: true };
    const user = userEvent.setup();
    render(VoiceSettings);
    expect(screen.queryByRole("button", { name: "Restart Interfacer" })).toBeNull();
    await user.click(await screen.findByRole("button", { name: "Fix permissions" }));
    await waitFor(() => expect(calls.some(([c]) => c === "voice_reset_permissions")).toBe(true));
    await user.click(await screen.findByRole("button", { name: "Restart Interfacer" }));
    await waitFor(() => expect(calls.some(([c]) => c === "voice_restart_app")).toBe(true));
  });

  it("downloads a model on request and picks the one in use", async () => {
    const user = userEvent.setup();
    render(VoiceSettings);
    const buttons = await screen.findAllByRole("button", { name: "Download" });
    expect(buttons).toHaveLength(1); // the tiny model is already there
    await user.click(buttons[0]!);
    await waitFor(() =>
      expect(calls.find(([c]) => c === "voice_download_model")?.[1]).toEqual({ id: "base.en" }),
    );
    await user.click(screen.getByRole("radio", { name: /Tiny/ }));
    await waitFor(() => expect(saved.at(-1)?.voice.model).toBe("tiny.en"));
  });

  it("says when the system isn't supported", async () => {
    status.supported = false;
    render(VoiceSettings);
    expect(await screen.findByText(/macOS for now/)).toBeTruthy();
    expect(
      (screen.getByRole("checkbox", { name: /hold-to-talk/i }) as HTMLInputElement).disabled,
    ).toBe(true);
  });

  it("lets you choose the provider and model quick actions use", async () => {
    settings.providers = [
      { id: "p-1", label: "Local", preset: "ollama", defaultModel: "small" },
      { id: "p-2", label: "Cloud", preset: "openai", defaultModel: "gpt-4.1" },
    ];
    const user = userEvent.setup();
    render(VoiceSettings);
    // Nothing chosen: it follows the provider new chats start on, and says so.
    expect(await screen.findByText("Quick actions use: Local · small")).toBeTruthy();
    const provider = screen.getByRole("combobox", { name: "Provider" }) as HTMLSelectElement;
    expect([...provider.options].map((o) => o.textContent?.trim())).toEqual([
      "Same as new chats (Local)",
      "Local",
      "Cloud",
    ]);
    await user.selectOptions(provider, "p-2");
    await waitFor(() => expect(saved.at(-1)?.voice.actionProvider).toBe("p-2"));
    expect(await screen.findByText("Quick actions use: Cloud · gpt-4.1")).toBeTruthy();
    const model = screen.getByRole("textbox", { name: "Quick action model" });
    await user.type(model, "gpt-5-mini");
    await user.tab();
    await waitFor(() => expect(saved.at(-1)?.voice.actionModel).toBe("gpt-5-mini"));
    expect(await screen.findByText("Quick actions use: Cloud · gpt-5-mini")).toBeTruthy();
    // Going back to "same as new chats" clears the model too.
    await user.selectOptions(provider, "");
    await waitFor(() => expect(saved.at(-1)?.voice.actionProvider).toBeNull());
    expect(saved.at(-1)?.voice.actionModel).toBe("");
  });

  it("says Claude Code can use tools for quick actions, with no warning", async () => {
    settings.providers = [{ id: "p-1", label: "Claude", preset: "claude-code" }];
    render(VoiceSettings);
    expect(
      await screen.findByText(/Claude Code can use your tools for quick actions/),
    ).toBeTruthy();
    expect(screen.queryByText(/text only/i)).toBeNull();
    expect(screen.queryByRole("button", { name: /^Use / })).toBeNull();
  });

  it("asks for speech permission when you choose Apple, and hides the Whisper models", async () => {
    status.appleSpeech = "not-determined";
    const user = userEvent.setup();
    render(VoiceSettings);
    const engine = (await screen.findByRole("combobox", { name: "Engine" })) as HTMLSelectElement;
    expect(screen.getAllByRole("radio", { name: /English/ })).toHaveLength(2);
    await user.selectOptions(engine, "apple");
    await waitFor(() => expect(saved.at(-1)?.voice.engine).toBe("apple"));
    await waitFor(() =>
      expect(calls.some(([c]) => c === "voice_request_speech_permission")).toBe(true),
    );
    expect(screen.queryByRole("radio", { name: /English/ })).toBeNull();
    expect(screen.queryByText(/Download the selected model/)).toBeNull();
    expect(screen.queryByText(/macOS needs to allow speech recognition/)).toBeNull();
  });

  it("offers Allow while speech permission is undecided, and says when it's off", async () => {
    settings.voice.engine = "apple";
    status.appleSpeech = "not-determined";
    const user = userEvent.setup();
    render(VoiceSettings);
    await user.click(await screen.findByRole("button", { name: "Allow" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Allow" })).toBeNull());
    cleanup();
    status.appleSpeech = "denied";
    render(VoiceSettings);
    expect(await screen.findByText(/Speech recognition is turned off for Interfacer/)).toBeTruthy();
  });

  it("doesn't ask for speech permission if choosing Apple couldn't be saved", async () => {
    status.appleSpeech = "not-determined";
    const user = userEvent.setup();
    render(VoiceSettings);
    const engine = (await screen.findByRole("combobox", { name: "Engine" })) as HTMLSelectElement;
    mockIPC((cmd, raw) => {
      calls.push([cmd, raw]);
      if (cmd === "save_settings") throw new Error("disk full");
      if (cmd === "plugin:event|listen") return 1;
      if (cmd === "voice_status") return status;
      return null;
    });
    await user.selectOptions(engine, "apple");
    expect(await screen.findByText(/disk full/)).toBeTruthy();
    expect(calls.some(([c]) => c === "voice_request_speech_permission")).toBe(false);
  });
});
