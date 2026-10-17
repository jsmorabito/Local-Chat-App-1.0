// @vitest-environment jsdom
// Settings › Providers (task 3.6b) against a fake Rust side.
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS, type ProviderConfig, type Settings } from "../lib/backend";
import type { HttpEvent } from "../lib/rustFetch";
import ProviderSettings from "./ProviderSettings.svelte";

describe("providers screen", () => {
  let settings: Settings;
  let keys: Map<string, string>;
  let calls: { cmd: string; args: Record<string, unknown> }[];
  let modelsReply: HttpEvent[];
  let nextId: number;
  let current: Settings;

  const OPENAI: ProviderConfig = {
    id: "p-1",
    label: "Work",
    preset: "openai",
    defaultModel: "gpt-4.1",
  };

  beforeEach(() => {
    settings = { ...DEFAULT_SETTINGS, providers: [] };
    keys = new Map();
    calls = [];
    nextId = 2;
    modelsReply = [];
    mockIPC((cmd, raw) => {
      const a = (raw ?? {}) as Record<string, unknown>;
      calls.push({ cmd, args: a });
      const input = a.input as {
        label: string;
        preset: string;
        baseUrl: string | null;
        defaultModel: string | null;
      };
      const toConfig = (id: string): ProviderConfig => ({
        id,
        label: input.label,
        preset: input.preset,
        ...(input.baseUrl ? { baseUrl: input.baseUrl } : {}),
        ...(input.defaultModel ? { defaultModel: input.defaultModel } : {}),
      });
      switch (cmd) {
        case "has_api_key":
          return keys.has(a.name as string);
        case "set_api_key":
          keys.set(a.name as string, a.value as string);
          return null;
        case "delete_api_key":
          keys.delete(a.name as string);
          return null;
        case "add_provider":
          if (input.preset === "generic" && !input.baseUrl)
            throw "An OpenAI-compatible provider needs a base URL";
          settings = { ...settings, providers: [...settings.providers, toConfig(`p-${nextId++}`)] };
          return settings;
        case "update_provider": {
          const id = a.id as string;
          const old = settings.providers.find((p) => p.id === id)!;
          const cleared =
            (old.baseUrl ?? "") !== (input.baseUrl ?? "") && keys.has(`provider.${id}`);
          if ((old.baseUrl ?? "") !== (input.baseUrl ?? "")) keys.delete(`provider.${id}`);
          settings = {
            ...settings,
            providers: settings.providers.map((p) => (p.id === id ? toConfig(id) : p)),
          };
          return { settings, keyCleared: cleared };
        }
        case "remove_provider":
          settings = { ...settings, providers: settings.providers.filter((p) => p.id !== a.id) };
          keys.delete(`provider.${a.id as string}`);
          return settings;
        case "provider_request": {
          const channel = a.onEvent as { onmessage: (e: HttpEvent) => void };
          setTimeout(() => modelsReply.forEach((e) => channel.onmessage(e)), 0);
          return null;
        }
        default:
          throw new Error(`unexpected ${cmd}`);
      }
    });
  });

  afterEach(() => {
    cleanup();
    clearMocks();
    vi.restoreAllMocks();
  });

  /** Render with an onChange that feeds new settings back in, like the Settings page. */
  function mount() {
    let rerender: (props: Record<string, unknown>) => Promise<void> = async () => {};
    const onChange = (next: Settings) => {
      current = next;
      void rerender({ settings: next, onChange });
    };
    current = settings;
    const view = render(ProviderSettings, { settings: current, onChange });
    rerender = view.rerender;
    return view;
  }
  it("adds a provider and saves its key under the provider's id", async () => {
    const user = userEvent.setup();
    mount();
    expect(screen.getByText(/No providers yet/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Add provider" }));
    await user.type(screen.getByLabelText("Name"), "Personal");
    await user.type(screen.getByLabelText(/^API key/), "sk-test-not-real");
    await user.type(screen.getByLabelText("Default model"), "gpt-4.1");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.getByText("Personal")).toBeTruthy());
    expect(current.providers).toEqual([
      { id: "p-2", label: "Personal", preset: "openai", defaultModel: "gpt-4.1" },
    ]);
    expect(keys.get("provider.p-2")).toBe("sk-test-not-real");
    expect(screen.getByText(/Key saved/)).toBeTruthy();
    // The key isn't kept in the page.
    expect(document.body.innerHTML).not.toContain("sk-test-not-real");
  });

  it("shows Rust's refusal and keeps the form open", async () => {
    const user = userEvent.setup();
    mount();
    await user.click(screen.getByRole("button", { name: "Add provider" }));
    await user.selectOptions(screen.getByLabelText("Type"), "generic");
    // The browser's own required check is bypassed to reach Rust's.
    (screen.getByLabelText(/^Base URL/) as HTMLInputElement).required = false;
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveProperty(
      "textContent",
      "An OpenAI-compatible provider needs a base URL",
    );
    expect(screen.getByRole("form", { name: "New provider" })).toBeTruthy();
  });

  it("says so when changing the address deleted the saved key", async () => {
    const user = userEvent.setup();
    settings.providers = [OPENAI];
    keys.set("provider.p-1", "sk-test-not-real");
    mount();
    await waitFor(() => expect(screen.getByText(/Key saved/)).toBeTruthy());
    await user.click(screen.getByRole("button", { name: "Edit" }));
    await user.type(screen.getByLabelText(/^Base URL/), "https://proxy.example.com/v1");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/saved key was deleted/)).toBeTruthy();
    expect(keys.has("provider.p-1")).toBe(false);
    expect(screen.getByText(/No key/)).toBeTruthy();
  });

  it("keeps the key on a rename, and can replace or delete it", async () => {
    const user = userEvent.setup();
    settings.providers = [OPENAI];
    keys.set("provider.p-1", "old-test-key");
    mount();
    await user.click(await screen.findByRole("button", { name: "Edit" }));
    const name = screen.getByLabelText("Name");
    await user.clear(name);
    await user.type(name, "Renamed");
    await user.type(screen.getByLabelText(/^API key/), "new-test-key");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.getByText("Renamed")).toBeTruthy());
    expect(keys.get("provider.p-1")).toBe("new-test-key");
    await user.click(screen.getByRole("button", { name: "Edit" }));
    await user.click(screen.getByRole("button", { name: "Delete the saved key" }));
    expect(keys.has("provider.p-1")).toBe(false);
  });

  it("removes a provider after confirming", async () => {
    const user = userEvent.setup();
    settings.providers = [OPENAI];
    const confirm = vi
      .spyOn(window, "confirm")
      .mockReturnValueOnce(false)
      .mockReturnValueOnce(true);
    mount();
    await user.click(await screen.findByRole("button", { name: "Remove" }));
    expect(current.providers).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(current.providers).toEqual([]));
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(calls.filter((c) => c.cmd === "remove_provider")).toHaveLength(1);
  });

  it("fetches the model list through Rust and offers it in the model field", async () => {
    const user = userEvent.setup();
    settings.providers = [OPENAI];
    modelsReply = [
      { type: "head", status: 200, headers: [["content-type", "application/json"]] },
      { type: "chunk", data: JSON.stringify({ data: [{ id: "gpt-5" }, { id: "gpt-4.1" }] }) },
      { type: "end" },
    ];
    const { container } = mount();
    await user.click(await screen.findByRole("button", { name: "Edit" }));
    await user.click(screen.getByRole("button", { name: "Fetch models" }));
    expect(await screen.findByText("2 models found; pick one in the model field.")).toBeTruthy();
    const options = [...container.querySelectorAll("datalist option")].map((o) =>
      o.getAttribute("value"),
    );
    expect(options).toEqual(["gpt-4.1", "gpt-5"]);
    const request = calls.find((c) => c.cmd === "provider_request")!;
    expect(request.args).toMatchObject({ providerId: "p-1", path: "models", method: "GET" });
  });

  it("reports a failed model list", async () => {
    const user = userEvent.setup();
    settings.providers = [OPENAI];
    modelsReply = [
      { type: "head", status: 401, headers: [] },
      { type: "chunk", data: JSON.stringify({ error: { message: "Invalid API key" } }) },
      { type: "end" },
    ];
    mount();
    await user.click(await screen.findByRole("button", { name: "Edit" }));
    await user.click(screen.getByRole("button", { name: "Fetch models" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/Couldn't fetch models/);
  });

  it("offers no model list for presets that can't list them yet", async () => {
    const user = userEvent.setup();
    settings.providers = [{ id: "p-9", label: "Claude", preset: "anthropic" }];
    mount();
    await user.click(await screen.findByRole("button", { name: "Edit" }));
    expect(screen.queryByRole("button", { name: "Fetch models" })).toBeNull();
    expect(screen.getByLabelText("Default model")).toBeTruthy();
  });
});
