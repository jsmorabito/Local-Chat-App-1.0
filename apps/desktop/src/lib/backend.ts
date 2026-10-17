// Calls into the Rust backend. Outside Tauri (browser dev server, tests without IPC mocks) a
// small in-memory stand-in keeps the UI usable; it never stores API keys anywhere.
import { invoke } from "@tauri-apps/api/core";
import type { ChatList } from "./chatList";
import type { Theme } from "./theme";

export type DefaultPermissionMode = "manual" | "accept-edits" | "plan";

export interface Library {
  id: string;
  label: string;
  path: string;
}

export interface Settings {
  version: number;
  theme: Theme;
  defaultPermissionMode: DefaultPermissionMode;
  defaultSystemPrompt: string | null;
  libraries: Library[];
  redaction: {
    apiKeys: boolean;
    tokens: boolean;
    jwt: boolean;
    privateKeys: boolean;
    cardNumbers: boolean;
  };
  [unknownKey: string]: unknown;
}

export interface StorageStatus {
  backend: "keychain" | "secret-service" | "file" | "memory";
  warning: string | null;
}

export const DEFAULT_SETTINGS: Settings = {
  version: 1,
  theme: "system",
  defaultPermissionMode: "manual",
  defaultSystemPrompt: null,
  libraries: [],
  redaction: { apiKeys: true, tokens: true, jwt: true, privateKeys: true, cardNumbers: true },
};

export function inTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

let memorySettings: Settings = structuredClone(DEFAULT_SETTINGS);

export async function getSettings(): Promise<{ settings: Settings; warnings: string[] }> {
  if (!inTauri()) return { settings: structuredClone(memorySettings), warnings: [] };
  return invoke("get_settings");
}

export async function saveSettings(settings: Settings): Promise<Settings> {
  if (!inTauri()) {
    memorySettings = structuredClone(settings);
    return settings;
  }
  return invoke("save_settings", { settings });
}

export async function secretStorageStatus(): Promise<StorageStatus> {
  if (!inTauri()) {
    return {
      backend: "memory",
      warning: "Running outside the desktop app: API keys can't be saved here.",
    };
  }
  return invoke("secret_storage_status");
}

export async function setApiKey(name: string, value: string): Promise<void> {
  if (!inTauri()) throw new Error("API keys can only be saved in the desktop app");
  return invoke("set_api_key", { name, value });
}

export async function hasApiKey(name: string): Promise<boolean> {
  if (!inTauri()) return false;
  return invoke("has_api_key", { name });
}

export async function deleteApiKey(name: string): Promise<void> {
  if (!inTauri()) return;
  return invoke("delete_api_key", { name });
}

/** Test helper: reset the in-memory stand-in. */
export function resetMemoryBackend(): void {
  memorySettings = structuredClone(DEFAULT_SETTINGS);
}

// ── Libraries (task 3.1) ────────────────────────────────────────────────────────────────

/** Fired on window when libraries change, so the sidebar reloads its list. */
export const LIBRARIES_CHANGED = "local-chat:libraries-changed";

function librariesChanged(): void {
  window.dispatchEvent(new Event(LIBRARIES_CHANGED));
}

/** Opens the native folder picker (in Rust) and adds the chosen folder. Null if cancelled. */
export async function chooseLibraryFolder(): Promise<Settings | null> {
  if (!inTauri()) throw new Error("Chat folders can only be added in the desktop app");
  const settings = await invoke<Settings | null>("choose_library_folder");
  if (settings) librariesChanged();
  return settings;
}

export async function removeLibrary(id: string): Promise<Settings> {
  if (!inTauri()) {
    memorySettings = {
      ...memorySettings,
      libraries: memorySettings.libraries.filter((l) => l.id !== id),
    };
    librariesChanged();
    return structuredClone(memorySettings);
  }
  const settings = await invoke<Settings>("remove_library", { id });
  librariesChanged();
  return settings;
}

export async function relabelLibrary(id: string, label: string): Promise<Settings> {
  if (!inTauri()) {
    memorySettings = {
      ...memorySettings,
      libraries: memorySettings.libraries.map((l) => (l.id === id ? { ...l, label } : l)),
    };
    librariesChanged();
    return structuredClone(memorySettings);
  }
  const settings = await invoke<Settings>("relabel_library", { id, label });
  librariesChanged();
  return settings;
}

export async function listChats(): Promise<ChatList> {
  if (!inTauri()) return { chats: [], problems: [] };
  return invoke("list_chats");
}
