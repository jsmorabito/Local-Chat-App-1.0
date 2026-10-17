// @vitest-environment jsdom
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_SETTINGS,
  addProvider,
  getSettings,
  providerKeyName,
  removeProvider,
  resetMemoryBackend,
  updateProvider,
} from "./backend";

describe("provider commands", () => {
  afterEach(() => {
    clearMocks();
    resetMemoryBackend();
  });

  it("sends add, edit and remove to Rust", async () => {
    const calls: { cmd: string; args: unknown }[] = [];
    mockIPC((cmd, args) => {
      calls.push({ cmd, args });
      if (cmd === "update_provider") return { settings: DEFAULT_SETTINGS, keyCleared: true };
      return DEFAULT_SETTINGS;
    });
    const input = { label: "Work", preset: "openai", baseUrl: null, defaultModel: "gpt-4.1" };
    await addProvider(input);
    expect(await updateProvider("p-1", input)).toMatchObject({ keyCleared: true });
    await removeProvider("p-1");
    expect(calls).toEqual([
      { cmd: "add_provider", args: { input } },
      { cmd: "update_provider", args: { id: "p-1", input } },
      { cmd: "remove_provider", args: { id: "p-1" } },
    ]);
  });

  it("keeps providers in memory outside the desktop app", async () => {
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
    let s = await addProvider({ label: " Local ", preset: "ollama", defaultModel: "llama3" });
    const id = s.providers[0]!.id;
    expect(s.providers[0]).toEqual({
      id,
      label: "Local",
      preset: "ollama",
      defaultModel: "llama3",
    });
    s = (await updateProvider(id, { label: "Local 2", preset: "ollama" })).settings;
    expect(s.providers[0]).toEqual({ id, label: "Local 2", preset: "ollama" });
    await expect(updateProvider("missing", { label: "x", preset: "ollama" })).rejects.toThrow();
    await removeProvider(id);
    expect((await getSettings()).settings.providers).toEqual([]);
  });

  it("names keys the way Rust does", () => {
    expect(providerKeyName("p-abc")).toBe("provider.p-abc");
  });
});
