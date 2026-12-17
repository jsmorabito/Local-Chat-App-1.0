// @vitest-environment jsdom
// Settings › Models (task 3.6b) against a fake Rust side.
import { clearMocks } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type ProviderConfig, type Settings } from "../lib/backend";
import { installProviderBackend, type ProviderBackend } from "../test-support/providerBackend";
import ProviderSettings from "./ProviderSettings.svelte";

describe("providers screen", () => {
  let be: ProviderBackend;
  let current: Settings;

  const OPENAI: ProviderConfig = {
    id: "p-1",
    label: "Work",
    preset: "openai",
    defaultModel: "gpt-4.1",
  };

  beforeEach(() => {
    location.hash = "";
    be = installProviderBackend();
  });

  afterEach(() => {
    cleanup();
    clearMocks();
    vi.restoreAllMocks();
  });

  /** Render with an onChange that feeds new be.settings back in, like the Settings page. */
  function mount() {
    let rerender: (props: Record<string, unknown>) => Promise<void> = async () => {};
    const onChange = (next: Settings) => {
      current = next;
      void rerender({ settings: next, onChange });
    };
    current = be.settings;
    const view = render(ProviderSettings, { settings: current, onChange });
    rerender = view.rerender;
    return view;
  }

  it("opens a provider's page from Edit, and a new one from Add provider", async () => {
    const user = userEvent.setup();
    be.settings.providers = [OPENAI];
    mount();
    await user.click(await screen.findByRole("button", { name: "Edit Work" }));
    expect(location.hash).toBe("#/settings/providers/p-1");
    await user.click(screen.getByRole("button", { name: "Add provider" }));
    expect(location.hash).toBe("#/settings/providers/new");
  });

  it("shows a llama.cpp server's model by its file name, never the path", async () => {
    const PATH = "/private/tmp/models/Ternary-Bonsai-2-9B-PQ2_0.gguf";
    be.settings.providers = [
      {
        id: "p-1",
        label: "llama.cpp server",
        preset: "generic",
        baseUrl: "http://localhost:8080/v1",
        defaultModel: PATH,
      },
    ];
    be.modelsReply = [
      { type: "head", status: 200, headers: [["content-type", "application/json"]] },
      { type: "chunk", data: JSON.stringify({ data: [{ id: PATH }] }) },
      { type: "end" },
    ];
    mount();
    const select = (await screen.findByRole("combobox", {
      name: "Default model for llama.cpp server",
    })) as HTMLSelectElement;
    expect(select.value).toBe(PATH);
    expect(select.selectedOptions[0]?.textContent).toBe("Ternary-Bonsai-2-9B-PQ2_0");
    expect(document.body.textContent).not.toContain(PATH);
  });

  it("removes a provider after confirming", async () => {
    const user = userEvent.setup();
    be.settings.providers = [OPENAI];
    mount();
    await user.click(await screen.findByRole("button", { name: "Remove Work" }));
    await user.click(await screen.findByRole("button", { name: "Keep provider" }));
    expect(current.providers).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Remove Work" }));
    await user.click(await screen.findByRole("button", { name: "Remove provider" }));
    await waitFor(() => expect(current.providers).toEqual([]));
    expect(be.calls.filter((c) => c.cmd === "remove_provider")).toHaveLength(1);
  });

  it("lets you set the default model right from the provider's row", async () => {
    const user = userEvent.setup();
    be.settings.providers = [{ id: "p-1", label: "Work", preset: "openai" }];
    mount();
    // No model yet: the row has a box for one, and typing it saves without opening the form.
    const box = (await screen.findByLabelText("Default model for Work")) as HTMLInputElement;
    expect(box.value).toBe("");
    await user.type(box, "gpt-4.1");
    await user.tab();
    await waitFor(() => expect(current.providers[0]?.defaultModel).toBe("gpt-4.1"));
    expect(screen.queryByRole("form")).toBeNull();
    const update = be.calls.find((c) => c.cmd === "update_provider")!;
    expect(update.args).toMatchObject({ id: "p-1", input: { defaultModel: "gpt-4.1" } });
  });

  it("offers the server's models as a list once they are fetched, and saves the pick", async () => {
    const user = userEvent.setup();
    be.settings.providers = [{ id: "p-1", label: "Work", preset: "openai" }];
    be.modelsReply = [
      { type: "head", status: 200, headers: [["content-type", "application/json"]] },
      { type: "chunk", data: JSON.stringify({ data: [{ id: "gpt-5" }, { id: "gpt-4.1" }] }) },
      { type: "end" },
    ];
    mount();
    await user.click(await screen.findByRole("button", { name: "List models" }));
    const select = (await screen.findByRole("combobox", {
      name: "Default model for Work",
    })) as HTMLSelectElement;
    expect([...select.options].map((o) => o.value)).toEqual(["", "gpt-4.1", "gpt-5"]);
    await user.selectOptions(select, "gpt-5");
    await waitFor(() => expect(current.providers[0]?.defaultModel).toBe("gpt-5"));
  });

  it("fills in a local server's models by itself", async () => {
    be.settings.providers = [{ id: "p-1", label: "Ollama", preset: "ollama" }];
    be.modelsReply = [
      { type: "head", status: 200, headers: [["content-type", "application/json"]] },
      { type: "chunk", data: JSON.stringify({ data: [{ id: "qwen3:8b" }] }) },
      { type: "end" },
    ];
    mount();
    const select = (await screen.findByRole("combobox", {
      name: "Default model for Ollama",
    })) as HTMLSelectElement;
    expect([...select.options].map((o) => o.value)).toEqual(["", "qwen3:8b"]);
    expect(select.value).toBe("");
  });

  it("marks the provider new chats start on, once there is more than one", async () => {
    be.settings.providers = [
      { id: "p-1", label: "Local", preset: "ollama", defaultModel: "small" },
      { id: "p-2", label: "Cloud", preset: "openai", defaultModel: "gpt-4.1" },
    ];
    mount();
    const badges = await screen.findAllByText("Default for new chats");
    expect(badges).toHaveLength(1);
    expect(badges[0]!.closest(".provider")?.textContent).toContain("Local");
  });

  it("shows no badge when there is only one provider", async () => {
    be.settings.providers = [OPENAI];
    mount();
    await screen.findByText("Work");
    expect(screen.queryByText("Default for new chats")).toBeNull();
  });
  describe("tools setting", () => {
    it("keeps the choice when only the default model is changed from the row", async () => {
      const user = userEvent.setup();
      be.settings.providers = [
        { id: "p-1", label: "Local", preset: "ollama", defaultModel: "a", useTools: true },
      ];
      mount();
      const box = await screen.findByLabelText("Default model for Local");
      await user.clear(box);
      await user.type(box, "b");
      await user.tab();
      await waitFor(() => expect(current.providers[0]?.defaultModel).toBe("b"));
      expect(current.providers[0]?.useTools).toBe(true);
    });
  });

  describe("detect local models", () => {
    const OLLAMA = {
      preset: "ollama",
      label: "Ollama",
      baseUrl: "http://localhost:11434/v1",
      models: ["small", "big"],
    };
    const LLAMA = {
      preset: "generic",
      label: "llama.cpp server",
      baseUrl: "http://localhost:8080/v1",
      models: ["Ternary-Bonsai-2-9B-PQ2_0.gguf"],
    };

    it("lists what it finds and adds a named server by its type, without an address", async () => {
      const user = userEvent.setup();
      be.detectReply = [OLLAMA];
      mount();
      await user.click(screen.getByRole("button", { name: "Detect local models" }));
      expect(await screen.findByText("2 models")).toBeTruthy();
      await user.click(screen.getByRole("button", { name: "Add" }));
      await waitFor(() => expect(current.providers).toHaveLength(1));
      expect(current.providers[0]).toMatchObject({ label: "Ollama", preset: "ollama" });
      expect(current.providers[0]!.baseUrl).toBeUndefined();
      // With several models there is no obvious default, so none is set.
      expect(current.providers[0]!.defaultModel).toBeUndefined();
    });

    it("adds a llama.cpp server by its address and uses its only model as the default", async () => {
      const user = userEvent.setup();
      be.detectReply = [LLAMA];
      mount();
      await user.click(screen.getByRole("button", { name: "Detect local models" }));
      await user.click(await screen.findByRole("button", { name: "Add" }));
      await waitFor(() => expect(current.providers).toHaveLength(1));
      expect(current.providers[0]).toMatchObject({
        preset: "generic",
        baseUrl: "http://localhost:8080/v1",
        defaultModel: "Ternary-Bonsai-2-9B-PQ2_0.gguf",
      });
    });

    it("doesn't offer a server that is already added", async () => {
      const user = userEvent.setup();
      be.settings.providers = [{ id: "p-1", label: "My Ollama", preset: "ollama" }];
      be.detectReply = [OLLAMA, LLAMA];
      mount();
      await user.click(screen.getByRole("button", { name: "Detect local models" }));
      expect(await screen.findByText("llama.cpp server")).toBeTruthy();
      expect(screen.queryByText("2 models")).toBeNull();
    });

    it("says so when nothing is running", async () => {
      const user = userEvent.setup();
      mount();
      await user.click(screen.getByRole("button", { name: "Detect local models" }));
      expect(await screen.findByText(/No local model servers found/)).toBeTruthy();
    });
  });
});
