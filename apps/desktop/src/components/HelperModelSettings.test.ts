// @vitest-environment jsdom
// The Helper model setting: a provider and a model, saved with the other settings.
import { clearMocks } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, type Settings } from "../lib/backend";
import { fakeFs } from "../test-support/fake-fs";
import HelperModelSettings from "./HelperModelSettings.svelte";

describe("the helper model setting", () => {
  let saved: Settings[];
  let current: Settings;

  const base = (): Settings => ({
    ...DEFAULT_SETTINGS,
    providers: [
      { id: "a", label: "Local server", preset: "openai", defaultModel: "gpt-4.1" },
      { id: "b", label: "Cheap cloud", preset: "openai", defaultModel: "gpt-small" },
    ],
  });

  beforeEach(() => {
    saved = [];
    current = base();
    fakeFs(undefined, {
      settings: current,
      extra: (cmd, args) => {
        if (cmd === "save_settings") {
          saved.push(args.settings as Settings);
          return args.settings;
        }
        return null;
      },
    });
  });
  afterEach(() => {
    cleanup();
    clearMocks();
  });

  const show = (settings: Settings) => {
    const view = render(HelperModelSettings, {
      settings,
      onChange: (next: Settings) => void view.rerender({ settings: next }),
    });
  };

  it("starts with none, and says what it is for and where chat text goes", () => {
    show(base());
    const provider = screen.getByLabelText("Provider") as HTMLSelectElement;
    expect(provider.value).toBe("");
    expect(screen.getByText(/writes the summary of an old part of a long chat/)).toBeTruthy();
    // The model row only appears once a provider is chosen.
    expect(document.getElementById("helper-model")).toBeNull();
  });

  it("saves the provider with its default model, then a model typed in", async () => {
    const user = userEvent.setup();
    show(base());
    await user.selectOptions(screen.getByLabelText("Provider"), "b");
    await waitFor(() =>
      expect(saved.at(-1)?.helperModel).toEqual({ providerId: "b", model: "gpt-small" }),
    );
    // The provider's own text is a warning that chat text is sent to it.
    expect(await screen.findByText(/notes, files and search results a helper reads/)).toBeTruthy();
    const model = await screen.findByLabelText("Model");
    await user.tripleClick(model);
    await user.keyboard("tiny");
    await user.tab();
    await waitFor(() =>
      expect(saved.at(-1)?.helperModel).toEqual({ providerId: "b", model: "tiny" }),
    );
  });

  it("treats a choice whose provider was removed as none, and forgets it", async () => {
    show({ ...base(), helperModel: { providerId: "gone", model: "x" } });
    expect((screen.getByLabelText("Provider") as HTMLSelectElement).value).toBe("");
    expect(document.getElementById("helper-model")).toBeNull();
    await waitFor(() => expect(saved.at(-1)?.helperModel).toBeNull());
  });

  it("clears the setting when you pick no helper model", async () => {
    const user = userEvent.setup();
    show({ ...base(), helperModel: { providerId: "a", model: "gpt-4.1" } });
    await user.selectOptions(screen.getByLabelText("Provider"), "");
    await waitFor(() => expect(saved.at(-1)?.helperModel).toBeNull());
  });
});
