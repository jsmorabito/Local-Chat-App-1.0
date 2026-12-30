// Calls into the Rust backend. Outside Tauri (browser dev server, tests without IPC mocks) a
// small in-memory stand-in keeps the UI usable; it never stores API keys anywhere.
import type { Part } from "@local-chat/chat-format";
import { invoke } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import type { ChatList } from "./chatList";
import type { Theme } from "./theme";

/** Bypass can never be a default (D5); Auto can. */
export type DefaultPermissionMode = "manual" | "accept-edits" | "plan" | "auto";

export interface ProviderConfig {
  id: string;
  label: string;
  /** openai, mistral, deepinfra, openrouter, lmstudio, ollama, gpt4all, generic, anthropic, google */
  preset: string;
  baseUrl?: string;
  defaultModel?: string;
  /** Send tools with replies: true always, false never, unset automatic (see lib/toolPolicy). */
  useTools?: boolean;
  /** With `useTools`, send only the tools with these names (unset: all of them). */
  allowedTools?: string[];
  /** Send a short list of tools and load each one only when the model asks (lib/toolCatalog). */
  lazyTools?: boolean;
}

/** What a library folder is for: chats are saved and listed in "chats" folders; a "vault" is
 *  only for the assistant to read and change, and isn't searched for chats. */
export type LibraryRole = "chats" | "vault";

export interface Library {
  id: string;
  label: string;
  path: string;
  /** Missing in settings saved before roles existed: those are all chat folders. */
  role?: LibraryRole;
}

/** The libraries chats are saved in and listed from, in order (new chats go to the first). */
export const chatLibraries = <L extends Pick<Library, "role">>(libraries: readonly L[]): L[] =>
  libraries.filter((l) => l.role !== "vault");

export type TriggerKey = "right-option" | "right-command" | "right-control" | "fn";
export type SpeechEngine = "whisper" | "apple";

export interface VoiceSettings {
  enabled: boolean;
  triggerKey: TriggerKey;
  engine: SpeechEngine;
  /** A Whisper model id, such as "base.en". */
  model: string;
  /** A language code, or "auto". */
  language: string;
  /** Global shortcut that shows or hides the floating panel (Tauri accelerator syntax). */
  panelShortcut: string;
  /** Global shortcut that shows or hides the launcher (Tauri accelerator syntax). */
  launcherShortcut: string;
  /** Send what you said as soon as you stop talking; off shows the text first, to edit. */
  autoSend: boolean;
  /** What the quick action assistant should know about you and your tools. */
  actionPrompt: string;
  /** The provider quick actions use (its id); none means the one new chats start on. */
  actionProvider: string | null;
  /** The model quick actions use; empty means that provider's default model. */
  actionModel: string;
  /** The mode new quick chats start in; null means the same as new chats elsewhere. */
  quickPermissionMode: DefaultPermissionMode | null;
  /** Type what you said into another app's focused text field instead of opening the quick chat. */
  typeIntoFields: boolean;
  /** Where the dictation pill shows; "custom" is where you dragged it (`pillSpot`). */
  pillPosition: PillPosition;
  /** Where you dragged the pill to (physical pixels); used when `pillPosition` is "custom". */
  pillSpot: { x: number; y: number } | null;
}

export type PillPosition =
  | "bottom-right"
  | "bottom-left"
  | "bottom-center"
  | "top-right"
  | "top-left"
  | "top-center"
  | "custom";

export interface WebSettings {
  /** An engine's id from `webOptions`, or "custom". */
  engine: string;
  /** The address used for "custom", with {query} where the words go. */
  customUrl: string;
  /** A browser app's path from `webOptions`; null opens links in the system's browser. */
  browser: string | null;
  /** The engine for the floating browser's address bar: an id, "custom", or "" for the launcher's. */
  pageEngine: string;
  /** The address used when `pageEngine` is "custom". */
  pageCustomUrl: string;
}

/** Features still being tried out (Settings › General › Experimental); each is off until turned on. */
export interface Experimental {
  /** A suggested task in the Everything thread. */
  suggestionCard: boolean;
  /** Scheduled tasks run on their own. */
  schedules: boolean;
  /** The `delegate` tool, which hands a task to a helper chat. */
  subagents: boolean;
  /** Old parts of a long chat are folded into a summary before the model's window fills. */
  compaction: boolean;
  /** Long-running commands the assistant starts and stops (needs the shell switch too). */
  backgroundCommands: boolean;
  /** "Always allow" on command prompts, and the saved patterns it makes. */
  alwaysAllowCommands: boolean;
  /** The Dashboard page and its sidebar link. */
  dashboard: boolean;
  /** The sidebar's Channels section. */
  channels: boolean;
  /** A tap of the Fn / Globe key opens Home (macOS). */
  home: boolean;
  /** The Code page: your Claude Code sessions, and its link in the sidebar. */
  codeChats: boolean;
  /** Coding chats: a chat that works in a code folder. */
  codingAgent: boolean;
}

/** Every switch at its starting value: off. */
export const NO_EXPERIMENTS: Experimental = {
  suggestionCard: false,
  schedules: false,
  subagents: false,
  compaction: false,
  backgroundCommands: false,
  alwaysAllowCommands: false,
  dashboard: false,
  channels: false,
  codeChats: false,
  codingAgent: false,
  home: false,
};

export interface Settings {
  version: number;
  theme: Theme;
  defaultPermissionMode: DefaultPermissionMode;
  defaultSystemPrompt: string | null;
  libraries: Library[];
  providers: ProviderConfig[];
  redaction: {
    apiKeys: boolean;
    tokens: boolean;
    jwt: boolean;
    privateKeys: boolean;
    cardNumbers: boolean;
  };
  /** Math (KaTeX) and diagrams (Mermaid) in messages; off by default. */
  rendering: { math: boolean; diagrams: boolean };
  /** Optional tools; each is off until the user turns it on. */
  tools: {
    shell: boolean;
    webSearch: boolean;
    searxngUrl: string;
    browser: boolean;
    /** Ladybird's WebDriver program, when chosen; set only by `chooseBrowserProgram`. */
    browserPath: string | null;
    /** Which browser the tools drive: Ladybird (hidden) or the app's own window. */
    browserEngine: "ladybird" | "builtin";
    /** The built-in browser asks sites for their phone layouts, which suit its narrow pane. */
    browserMobile: boolean;
    /** Shell command patterns you chose "Always allow" for; changed only by the prompt. */
    commandPatterns: string[];
    /** Apps the assistant opens without asking in Accept edits and Auto (when not "any app"). */
    openApps: string[];
    /** The assistant may open apps at all. Changed only by `setOpenApps`. */
    openAppsOn: boolean;
    /** Apps open without asking in Accept edits and Auto. Changed only by `setOpenApps`. */
    openAppsTrusted: boolean;
    /** With that on, any app opens without asking, not only `openApps`. */
    openAppsAny: boolean;
    /** The Mac actions by group id: offered, and run without asking. Changed only by `setMacAction`. */
    macActions: Record<string, { on: boolean; trusted: boolean }>;
    /**
     * Whether connector tools are held back until the model asks for them: "auto" when they are
     * big, "always", or "off" to send every tool with every message.
     */
    toolLoading: "auto" | "always" | "off";
  };
  /** Obsidian vaults in the floating note; off until turned on. */
  obsidian: { enabled: boolean; vaults?: { id: string; path: string }[] };
  /** Look for a newer version when the app starts. */
  checkUpdates: boolean;
  /** Show an icon in the menu bar while the app is running. */
  menuBarIcon: boolean;
  /** Linux: window buttons in the app's top row instead of a title bar. Read at start. */
  mergeTitleBar?: boolean;
  /** Hold-to-talk and the floating quick-chat panel. */
  voice: VoiceSettings;
  /** The launcher's web search: the engine, and the browser that opens the results. */
  web: WebSettings;
  /** The launcher's file search and quicklinks. */
  launcher: LauncherSettings;
  /** Features still being tried out; each is off until turned on in Settings › General. */
  experimental: Experimental;
  /** Where the floating window's Add a task saves: "local" (the checklist) or a task app's name. */
  taskAddTo?: string;
  /** Sources hidden in the floating window's Tasks: a connection's name, or "local" for the checklist. */
  taskSourcesHidden?: string[];
  /** Calendars whose events views leave out, by name. */
  calendarsHidden?: string[];
  /** Repositories and teams hidden in Tasks, each as "<connection>::<repository or team>". */
  taskScopesHidden?: string[];
  /** Whether the Tasks checklist is kept in step with Task App's. */
  taskChecklistSync?: boolean;
  /** The floating window's side chat: "off" (not kept), a chat folder's id, or unset for the first one. */
  sideChatSave?: string;
  /** Where clicking a code chat opens it; unset reads it on Interfacer's own Code page. */
  codeChatsOpenIn?: CodeChatTarget | undefined;
  /** The help and settings button wears a glass orb instead of the turning solid. */
  helpOrb?: boolean;
  /** Auto mode's reviewer model (task 7.2); unset until the user picks one. */
  reviewer?: { providerId: string; model: string } | null;
  /** The model for background work (summaries, `delegate` helpers); unset uses the chat's model. */
  helperModel?: { providerId: string; model: string } | null;
  [unknownKey: string]: unknown;
}

export interface StorageStatus {
  backend: "keychain" | "secret-service" | "file" | "memory";
  warning: string | null;
}

/** The launcher's shortcut until you change it (the same as the app's, in settings.rs). */
export const DEFAULT_LAUNCHER_SHORTCUT = "Alt+Space";
/** The floating window's shortcut until you change it (the same as the app's, in settings.rs). */
export const DEFAULT_PANEL_SHORTCUT = "Alt+Shift+Space";

export const DEFAULT_SETTINGS: Settings = {
  version: 1,
  theme: "system",
  defaultPermissionMode: "manual",
  defaultSystemPrompt: null,
  libraries: [],
  providers: [],
  redaction: { apiKeys: true, tokens: true, jwt: true, privateKeys: true, cardNumbers: true },
  rendering: { math: false, diagrams: false },
  obsidian: { enabled: false },
  checkUpdates: true,
  menuBarIcon: true,
  launcher: {
    fileSearch: false,
    quicklinks: [
      { keyword: "gh", name: "GitHub", url: "https://github.com/search?q={query}" },
      { keyword: "lin", name: "Linear", url: "https://linear.app/search?q={query}" },
    ],
  },
  web: { engine: "google", customUrl: "", browser: null, pageEngine: "", pageCustomUrl: "" },
  experimental: { ...NO_EXPERIMENTS },
  tools: {
    shell: false,
    webSearch: false,
    searxngUrl: "http://127.0.0.1:8080",
    browser: false,
    browserPath: null,
    browserEngine: "ladybird",
    browserMobile: false,
    commandPatterns: [],
    openApps: [],
    openAppsOn: false,
    openAppsTrusted: false,
    openAppsAny: false,
    macActions: {},
    toolLoading: "auto",
  },
  voice: {
    enabled: false,
    triggerKey: "right-option",
    engine: "whisper",
    model: "base.en",
    language: "en",
    panelShortcut: DEFAULT_PANEL_SHORTCUT,
    launcherShortcut: DEFAULT_LAUNCHER_SHORTCUT,
    autoSend: false,
    actionPrompt: "",
    actionProvider: null,
    actionModel: "",
    quickPermissionMode: null,
    typeIntoFields: true,
    pillPosition: "bottom-right",
    pillSpot: null,
  },
};

/** A saved search: type the keyword, a space and some words. */
export interface Quicklink {
  keyword: string;
  name: string;
  /** A web address with `{query}` where the words go. */
  url: string;
}

export interface LauncherSettings {
  /** Search file names in your home folder. */
  fileSearch: boolean;
  quicklinks: Quicklink[];
}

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

/** What an update check found: the version running, and the newer one if there is one. */
export interface UpdateInfo {
  current: string;
  version: string | null;
  notes: string | null;
}

/** Asks GitHub's releases whether a newer version exists. Outside Tauri there is nothing to check. */
export async function checkForUpdate(): Promise<UpdateInfo> {
  if (!inTauri()) return { current: "", version: null, notes: null };
  return invoke("check_for_update");
}

/** Downloads the newer version, checks its signature, replaces the app and restarts it. */
export async function installUpdate(): Promise<void> {
  if (!inTauri()) throw new Error("Updates can only be installed in the desktop app");
  await invoke("install_update");
}

/** Download progress while an update installs. */
export async function onUpdateProgress(
  handler: (p: { downloaded: number; total: number | null }) => void,
): Promise<() => void> {
  if (!inTauri()) return () => {};
  return listen<{ downloaded: number; total: number | null }>("update-progress", (e) =>
    handler(e.payload),
  );
}

/** The assistant opened a page in the built-in browser (open), or it was closed (not open). */
export async function onBrowserPane(handler: (open: boolean) => void): Promise<() => void> {
  if (!inTauri()) return () => {};
  return listen<{ open: boolean }>("browser-pane", (e) => handler(e.payload.open));
}

/** Where the browser pane's space is (logical pixels in the window). This shows the browser there. */
export async function browserPaneBounds(
  x: number,
  y: number,
  width: number,
  height: number,
): Promise<void> {
  if (!inTauri()) return;
  await invoke("browser_pane_bounds", { x, y, width, height });
}

/** Hides the built-in browser (its pane was closed). It keeps its page. */
export async function browserPaneHide(): Promise<void> {
  if (!inTauri()) return;
  await invoke("browser_pane_hide");
}

/**
 * Lays out the floating window's browser. `bar` is the height of the header and address bar
 * (logical pixels). The page fills the window under the bar and scrolls beneath it; the window's
 * own web view shrinks to the bar while a page is `page`-open, unless a menu or panel is
 * `expanded` over it, which gives that web view the whole window again.
 */
export async function floatBrowserLayout(
  bar: number,
  expanded: boolean,
  page: boolean,
): Promise<void> {
  if (!inTauri()) return;
  await invoke("float_browser_layout", { bar, expanded, page });
}

/** Hides the floating window's browser (its view was left, or a menu opened over it). It keeps its page. */
export async function floatBrowserHide(): Promise<void> {
  if (!inTauri()) return;
  await invoke("float_browser_hide");
}

/** Opens a public web page in the floating window's browser. Rejects with why it can't be opened. */
export async function floatBrowserGo(url: string): Promise<void> {
  if (!inTauri()) return;
  await invoke("float_browser_go", { url });
}

/** The address that searches for `query` with the engine chosen for the floating browser. */
export async function floatBrowserSearch(query: string): Promise<string> {
  if (!inTauri()) throw new Error("Searching only works in the desktop app");
  return invoke<string>("float_browser_search", { query });
}

/** Back, forward or reload in the floating window's browser. */
export async function floatBrowserNav(action: "back" | "forward" | "reload"): Promise<void> {
  if (!inTauri()) return;
  await invoke("float_browser_nav", { action });
}

/** The address the floating window's browser is on, or null when it has no page. */
export async function floatBrowserUrl(): Promise<string | null> {
  if (!inTauri()) return null;
  return invoke("float_browser_url");
}

/** The floating window's browser went to a new address. */
export async function onFloatBrowserUrl(handler: (url: string) => void): Promise<() => void> {
  if (!inTauri()) return () => {};
  return listen<string>("float-browser-url", (e) => handler(e.payload));
}

/** The page's top colour in the floating window's browser (six hex digits, no #), and whether it has scrolled; or null. */
export async function floatBrowserTint(): Promise<{ hex: string; scrolled: boolean } | null> {
  if (!inTauri()) return null;
  return invoke("float_browser_tint");
}

/**
 * Sets whether the floating browser asks sites for their phone layouts (`phone`), or goes back to
 * the setting (null), for the pages it loads from now on. Answers with what it will ask for.
 */
export async function floatBrowserAgent(phone: boolean | null): Promise<boolean> {
  if (!inTauri()) return phone ?? false;
  return invoke<boolean>("float_browser_agent", { phone });
}

/** Whether the page in the floating browser is wider than the window; null when that can't be read. */
export async function floatBrowserWide(): Promise<boolean | null> {
  if (!inTauri()) return null;
  return invoke("float_browser_wide");
}

/** The Ladybird program the browser tools would start, or null when none was found. */
export async function browserProgramPath(): Promise<string | null> {
  if (!inTauri()) return null;
  return invoke("browser_program_path");
}

/** Opens the native file picker for Ladybird's WebDriver program; null if cancelled. */
export async function chooseBrowserProgram(): Promise<Settings | null> {
  if (!inTauri()) return null;
  return invoke("choose_browser_program");
}

export interface SearxngProbe {
  /** "ok", "setup" (unreachable, or JSON output off) or "error". */
  state: "ok" | "setup" | "error";
  message: string;
}

export interface DockerStatus {
  docker: "missing" | "not-running" | "ready";
  container: "none" | "stopped" | "running";
  /** Docker Desktop is installed, so setting up can start it. */
  canLaunch: boolean;
}

/** Tries the saved SearXNG address with one search. */
export async function testSearxng(): Promise<SearxngProbe> {
  if (!inTauri()) {
    return { state: "error", message: "Testing needs the desktop app." };
  }
  return invoke("test_searxng");
}

export async function searxngDockerStatus(): Promise<DockerStatus> {
  if (!inTauri()) return { docker: "missing", container: "none", canLaunch: false };
  return invoke("searxng_docker_status");
}

/** Runs SearXNG in Docker, turns web search on and points it there. */
export async function setUpSearxngDocker(): Promise<Settings> {
  if (!inTauri()) throw new Error("Setting up search needs the desktop app.");
  return invoke("set_up_searxng_docker");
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
/** Fired on `window` when a switch in Settings › General › Experimental changes, so the sidebar follows. */
export const EXPERIMENTS_CHANGED = "local-chat:experiments-changed";
/** Fired on window when a chat file is created, renamed, moved or deleted. */
export const CHATS_CHANGED = "local-chat:chats-changed";

export function chatsChanged(): void {
  window.dispatchEvent(new Event(CHATS_CHANGED));
}

function librariesChanged(): void {
  window.dispatchEvent(new Event(LIBRARIES_CHANGED));
}

/** Opens the native folder picker (in Rust) and adds the chosen folder. Null if cancelled. */
export async function chooseLibraryFolder(role: LibraryRole = "chats"): Promise<Settings | null> {
  if (!inTauri()) throw new Error("Folders can only be added in the desktop app");
  const settings = await invoke<Settings | null>("choose_library_folder", { role });
  if (settings) librariesChanged();
  return settings;
}

export interface CodeFolder {
  id: string;
  label: string;
  path: string;
}

export interface CodeFolderInfo {
  label: string;
  path: string;
  instructionsName: string | null;
  instructions: string | null;
}

/** Opens the native folder picker for a coding chat. Null if cancelled. */
export async function chooseCodeFolder(): Promise<CodeFolder | null> {
  if (!inTauri()) throw new Error("Coding chats only work in the desktop app");
  return invoke("choose_code_folder");
}

/** A coding chat's folder, or null when this computer doesn't know it or it's gone. */
export async function codeFolderInfo(id: string): Promise<CodeFolderInfo | null> {
  return inTauri() ? invoke("code_folder_info", { id }) : null;
}

/** Where chats are kept unless the user picks another folder. */
export async function defaultChatFolder(): Promise<string> {
  if (!inTauri()) return "~/Documents/Local Chat";
  return invoke<string>("default_chat_folder");
}

/** Creates the default chat folder and adds it as a library. */
export async function useDefaultChatFolder(): Promise<Settings> {
  if (!inTauri()) throw new Error("Chat folders can only be added in the desktop app");
  const settings = await invoke<Settings>("use_default_chat_folder");
  librariesChanged();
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

/** What the settings screen sends for a new or edited provider; Rust checks it. */
export interface ProviderInput {
  label: string;
  preset: string;
  baseUrl?: string | null;
  defaultModel?: string | null;
  /** true always, false never, null or unset automatic. */
  useTools?: boolean | null;
  allowedTools?: string[] | null;
  lazyTools?: boolean | null;
}

/** The secret-store name of a provider's API key. */
export function providerKeyName(providerId: string): string {
  return `provider.${providerId}`;
}

function memoryProvider(id: string, input: ProviderInput): ProviderConfig {
  const config: ProviderConfig = { id, label: input.label.trim(), preset: input.preset };
  if (input.baseUrl?.trim()) config.baseUrl = input.baseUrl.trim();
  if (input.defaultModel?.trim()) config.defaultModel = input.defaultModel.trim();
  if (typeof input.useTools === "boolean") config.useTools = input.useTools;
  if (input.allowedTools) config.allowedTools = [...input.allowedTools];
  if (input.lazyTools === true) config.lazyTools = true;
  return config;
}

export async function addProvider(input: ProviderInput): Promise<Settings> {
  if (!inTauri()) {
    const id = `p-${Date.now().toString(16)}${memorySettings.providers.length}`;
    memorySettings = {
      ...memorySettings,
      providers: [...memorySettings.providers, memoryProvider(id, input)],
    };
    return structuredClone(memorySettings);
  }
  return invoke("add_provider", { input });
}

/**
 * Edit a provider. If its requests now go to another host, Rust deletes the stored key
 * (`keyCleared`), so it has to be entered again.
 */
export async function updateProvider(
  id: string,
  input: ProviderInput,
): Promise<{ settings: Settings; keyCleared: boolean }> {
  if (!inTauri()) {
    if (!memorySettings.providers.some((p) => p.id === id))
      throw new Error(`There is no provider "${id}"`);
    memorySettings = {
      ...memorySettings,
      providers: memorySettings.providers.map((p) => (p.id === id ? memoryProvider(id, input) : p)),
    };
    return { settings: structuredClone(memorySettings), keyCleared: false };
  }
  return invoke("update_provider", { id, input });
}

/** Remove a provider and its stored key. */
export async function removeProvider(id: string): Promise<Settings> {
  if (!inTauri()) {
    memorySettings = {
      ...memorySettings,
      providers: memorySettings.providers.filter((p) => p.id !== id),
    };
    return structuredClone(memorySettings);
  }
  return invoke("remove_provider", { id });
}

export async function listChats(): Promise<ChatList> {
  if (!inTauri()) return { chats: [], problems: [] };
  return invoke("list_chats");
}

// ── Chat files (task 3.2) ───────────────────────────────────────────────────────────────

export interface ChatFileData {
  text: string;
  modifiedMs: number | null;
  /** Content version token from Rust; pass it back to make a save conditional. */
  version: string;
}

export type WriteOutcome =
  | { status: "written"; version: string; modifiedMs: number | null }
  /** Changed elsewhere since `expected` (current is what's on disk), or deleted (current null). */
  | { status: "conflict"; current: ChatFileData | null };

/** Tiny non-cryptographic hash for the in-memory stand-in's version tokens. */
function memVersion(text: string): string {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619) >>> 0;
  return `mem-${h.toString(16)}-${text.length}`;
}

/** In-memory stand-in for chat files outside Tauri (browser preview). Keyed "library/path". */
const memoryFiles = new Map<string, string>();
const memKey = (library: string, path: string) => `${library}/${path}`;

export async function readChat(library: string, path: string): Promise<ChatFileData> {
  if (!inTauri()) {
    const text = memoryFiles.get(memKey(library, path));
    if (text === undefined) throw new Error("No such chat");
    return { text, modifiedMs: null, version: memVersion(text) };
  }
  return invoke("read_chat", { library, path });
}

/**
 * Write a chat file. With `expected` (a version from readChat or a previous write), the write
 * is refused if the file changed or vanished, and the current disk contents come back instead.
 */
export async function writeChat(
  library: string,
  path: string,
  text: string,
  expected?: string,
): Promise<WriteOutcome> {
  if (!inTauri()) {
    const key = memKey(library, path);
    const current = memoryFiles.get(key);
    if (expected !== undefined) {
      if (current === undefined) return { status: "conflict", current: null };
      if (memVersion(current) !== expected) {
        return {
          status: "conflict",
          current: { text: current, modifiedMs: null, version: memVersion(current) },
        };
      }
    }
    memoryFiles.set(key, text);
    return { status: "written", version: memVersion(text), modifiedMs: null };
  }
  return invoke("write_chat", { library, path, text, expected: expected ?? null });
}

export async function createChat(
  library: string,
  folder: string,
  slug: string,
  text: string,
): Promise<string> {
  if (!inTauri()) {
    let n = 1;
    const name = () => `${folder ? folder + "/" : ""}${slug}${n === 1 ? "" : `-${n}`}.md`;
    while (memoryFiles.has(memKey(library, name()))) n++;
    memoryFiles.set(memKey(library, name()), text);
    return name();
  }
  return invoke("create_chat", { library, folder, slug, text });
}

export async function renameChat(library: string, path: string, slug: string): Promise<string> {
  if (!inTauri()) {
    const text = memoryFiles.get(memKey(library, path)) ?? "";
    const folder = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
    memoryFiles.delete(memKey(library, path));
    return createChat(library, folder, slug, text);
  }
  return invoke("rename_chat", { library, path, slug });
}

export async function moveChat(
  fromLibrary: string,
  path: string,
  toLibrary: string,
  toFolder: string,
  chatId: string | null,
): Promise<string> {
  if (!inTauri()) {
    const text = memoryFiles.get(memKey(fromLibrary, path)) ?? "";
    memoryFiles.delete(memKey(fromLibrary, path));
    const stem = (path.split("/").pop() ?? path).replace(/\.md$/i, "");
    return createChat(toLibrary, toFolder, stem, text);
  }
  return invoke("move_chat", { fromLibrary, path, toLibrary, toFolder, chatId });
}

export async function trashChat(
  library: string,
  path: string,
  chatId: string | null,
  includeAttachments: boolean,
): Promise<string> {
  if (!inTauri()) {
    memoryFiles.delete(memKey(library, path));
    return `.trash/${path.split("/").pop()}`;
  }
  return invoke("trash_chat", { library, path, chatId, includeAttachments });
}

// ── File changes from the watcher (task 3.3) ────────────────────────────────────────────

export interface ChatFileChange {
  libraryId: string;
  path: string;
  kind: "changed" | "removed";
}

/** Listen for chat files changed outside the app. Returns a function that stops listening. */
export async function onChatFileChanged(
  handler: (change: ChatFileChange) => void,
): Promise<() => void> {
  if (!inTauri()) return () => {};
  return listen<ChatFileChange>("chat-file-changed", (event) => handler(event.payload));
}

/** A helper's chat takes on what its parent chat approved for internet tools (web search, browser). */
export async function shareApprovals(from: string, to: string): Promise<void> {
  if (inTauri()) await invoke("share_approvals", { from, to });
}

/** Every 30 seconds from the app itself, to wake the scheduler even if the window is hidden. */
export async function onScheduleTick(handler: () => void): Promise<() => void> {
  if (!inTauri()) return () => {};
  return listen("schedule-tick", () => handler());
}

/** Hide the launcher window (it hides itself when it loses the keyboard, too). */
export async function launcherHide(): Promise<void> {
  if (inTauri()) await invoke("launcher_hide");
}

/** Fit the launcher window's height to its search box and results (logical pixels). */
export async function launcherSetHeight(height: number): Promise<void> {
  if (inTauri()) await invoke("launcher_set_height", { height });
}

/** The launcher was just opened (by its shortcut), so it should start with an empty search. */
export async function onLauncherShown(handler: () => void): Promise<() => void> {
  if (!inTauri()) return () => {};
  return listen("launcher-shown", () => handler());
}

/** An installed app found by the floating window's search. */
export interface AppEntry {
  name: string;
  path: string;
}

/** The installed apps that match `query`, best first (none outside the app, or for a blank query). */
export async function searchApps(query: string): Promise<AppEntry[]> {
  if (!inTauri() || !query.trim()) return [];
  return (await invoke<AppEntry[] | null>("search_apps", { query })) ?? [];
}

/** A system action found by the launcher: shut down, log out, a settings page, … */
export interface SystemAction {
  id: string;
  name: string;
  /** The Lucide icon name. */
  icon: string;
  /** Whether it ends your session, so the launcher asks for a second Enter. */
  confirm: boolean;
}

/** The system actions that match `query` (none outside the app, on a desktop without them, or for a blank query). */
export async function searchSystemActions(query: string): Promise<SystemAction[]> {
  if (!inTauri() || !query.trim()) return [];
  return (await invoke<SystemAction[] | null>("search_system_actions", { query })) ?? [];
}

/** Run an action from `searchSystemActions`; Rust refuses any other id. */
export async function runSystemAction(id: string): Promise<void> {
  if (!inTauri()) throw new Error("System actions only work in the desktop app");
  await invoke("run_system_action", { id });
}

/** A note or a file the launcher found by name. */
export interface FileHit {
  name: string;
  path: string;
}

export async function searchNotes(query: string): Promise<FileHit[]> {
  if (!inTauri()) return [];
  return (await invoke<FileHit[] | null>("launcher_search_notes", { query })) ?? [];
}

export async function openNote(path: string): Promise<void> {
  if (inTauri()) await invoke("launcher_open_note", { path });
}

export async function openChatFromLauncher(chatKey: string): Promise<void> {
  if (inTauri()) await invoke("launcher_open_chat", { chatKey });
}

/** Files in your home folder; none while file search is off. */
export async function searchFiles(query: string): Promise<FileHit[]> {
  if (!inTauri()) return [];
  return (await invoke<FileHit[] | null>("launcher_search_files", { query })) ?? [];
}

export async function openFile(path: string): Promise<void> {
  if (inTauri()) await invoke("launcher_open_file", { path });
}

export async function openQuicklink(keyword: string, query: string): Promise<void> {
  if (inTauri()) await invoke("open_quicklink", { keyword, query });
}

export async function currencyRates(): Promise<Record<string, number> | null> {
  if (!inTauri()) return null;
  return invoke("currency_rates");
}

/** The search engines and installed browsers the web search settings choose from. */
export interface WebOptions {
  engines: { id: string; name: string }[];
  browsers: AppEntry[];
}

/** What can be chosen for web search (nothing outside the app). */
export async function webOptions(): Promise<WebOptions> {
  if (!inTauri()) return { engines: [], browsers: [] };
  return (await invoke<WebOptions | null>("web_options")) ?? { engines: [], browsers: [] };
}

/**
 * Choose the browser for web search results: an installed browser's path from `webOptions`, or
 * null for the system's. It has its own command because it names an app the app starts.
 */
export async function setWebBrowser(browser: string | null): Promise<Settings> {
  if (!inTauri()) {
    memorySettings = { ...memorySettings, web: { ...memorySettings.web, browser } };
    return structuredClone(memorySettings);
  }
  return invoke("set_web_browser", { browser });
}

/** Search the web for `query` with the chosen engine, in the chosen browser. */
export async function webSearch(query: string): Promise<void> {
  if (!inTauri()) throw new Error("Web search only works in the desktop app");
  await invoke("web_search", { query });
}

/** Icons already asked for, so each app's is fetched once per session. */
const appIcons = new Map<string, Promise<string | null>>();

/** An installed app's icon as an image address, or null if it has none (or outside the app). */
export function appIcon(path: string): Promise<string | null> {
  if (!inTauri()) return Promise.resolve(null);
  let icon = appIcons.get(path);
  if (!icon) {
    icon = invoke<string | null>("app_icon", { path })
      .then((url) => url ?? null)
      .catch(() => null);
    appIcons.set(path, icon);
  }
  return icon;
}

/** Open an app from `searchApps`; Rust refuses any path that isn't an installed app. */
export async function openApp(path: string): Promise<void> {
  if (!inTauri()) throw new Error("Apps can only be opened in the desktop app");
  await invoke("open_app", { path });
}

/** Open a link from a message in the system browser (Rust checks it first). */
export async function openLink(url: string): Promise<void> {
  if (!inTauri()) {
    window.open(url, "_blank", "noopener,noreferrer");
    return;
  }
  await invoke("open_link", { url });
}

// ── Attachments (task 4.3) ───────────────────────────────────────────────────────────────

/** A stored attachment, as its `[!attachment]` callout records it (chat-format.md §5). */
export interface AttachmentInfo {
  name: string;
  type: string;
  size: number;
  /** Relative to the chat's folder, URL-encoded: `attachments/<chat id>/<name>`. */
  link: string;
}

export interface AttachmentData {
  type: string;
  size: number;
  base64: string;
}

/** Pick files in the native dialog and copy them into the chat's attachments folder. */
export async function chooseAttachments(
  library: string,
  chatPath: string,
  chatId: string,
): Promise<AttachmentInfo[]> {
  if (!inTauri()) throw new Error("Files can only be attached in the desktop app");
  return invoke("choose_attachments", { library, chatPath, chatId });
}

/** Store a pasted or dropped file (its bytes base64-encoded). */
export async function addPastedAttachment(
  library: string,
  chatPath: string,
  chatId: string,
  name: string,
  base64: string,
): Promise<AttachmentInfo> {
  if (!inTauri()) throw new Error("Files can only be attached in the desktop app");
  return invoke("add_pasted_attachment", { library, chatPath, chatId, name, base64 });
}

/** Read one of the chat's attachments back for sending. */
export async function readAttachment(
  library: string,
  chatPath: string,
  chatId: string,
  link: string,
): Promise<AttachmentData> {
  if (!inTauri()) throw new Error("Attachments can only be read in the desktop app");
  return invoke("read_attachment", { library, chatPath, chatId, link });
}

/** Take back an attachment that wasn't sent: Rust moves it to the library's `.trash`. */
export async function removeAttachment(
  library: string,
  chatPath: string,
  chatId: string,
  link: string,
): Promise<string> {
  if (!inTauri()) throw new Error("Attachments can only be changed in the desktop app");
  return invoke("remove_attachment", { library, chatPath, chatId, link });
}

// ── Floating canvas ──────────────────────────────────────────────────────────────────────

/** An image stored for the canvas. `path` is what a JSON Canvas file node records. */
export interface CanvasImage {
  path: string;
  type: string;
  size: number;
}

/** In-memory stand-ins outside Tauri (browser preview): the canvas file and its images. */
const memoryCanvas = new Map<string, string>();
const memoryImages = new Map<string, { type: string; base64: string }>();

/** The canvas file, or null when nothing has been put on it yet. */
export async function canvasRead(library: string): Promise<ChatFileData | null> {
  if (!inTauri()) {
    const text = memoryCanvas.get(library);
    return text === undefined ? null : { text, modifiedMs: null, version: memVersion(text) };
  }
  return invoke("canvas_read", { library });
}

/** Save the canvas; with `expected`, only if it still has that version. */
export async function canvasWrite(
  library: string,
  text: string,
  expected?: string,
): Promise<WriteOutcome> {
  if (!inTauri()) {
    const current = memoryCanvas.get(library);
    if (expected === undefined && current !== undefined) {
      return {
        status: "conflict",
        current: { text: current, modifiedMs: null, version: memVersion(current) },
      };
    }
    if (expected !== undefined) {
      if (current === undefined) return { status: "conflict", current: null };
      if (memVersion(current) !== expected) {
        return {
          status: "conflict",
          current: { text: current, modifiedMs: null, version: memVersion(current) },
        };
      }
    }
    memoryCanvas.set(library, text);
    return { status: "written", version: memVersion(text), modifiedMs: null };
  }
  return invoke("canvas_write", { library, text, expected: expected ?? null });
}

/** Store an image for the canvas (its bytes base64-encoded). */
export async function canvasAddImage(
  library: string,
  name: string,
  base64: string,
): Promise<CanvasImage> {
  if (!inTauri()) {
    const path = `Canvas/attachments/${name}`;
    const type = name.toLowerCase().endsWith(".jpg") ? "image/jpeg" : "image/png";
    memoryImages.set(`${library}/${path}`, { type, base64 });
    return { path, type, size: Math.floor((base64.length * 3) / 4) };
  }
  return invoke("canvas_add_image", { library, name, base64 });
}

/** Read a canvas image back to draw it. */
export async function canvasReadImage(library: string, path: string): Promise<AttachmentData> {
  if (!inTauri()) {
    const image = memoryImages.get(`${library}/${path}`);
    if (!image) throw new Error("No such image");
    return {
      type: image.type,
      size: Math.floor((image.base64.length * 3) / 4),
      base64: image.base64,
    };
  }
  return invoke("canvas_read_image", { library, path });
}

/** Take an image off the canvas: Rust moves it to the library's `.trash`. */
export async function canvasRemoveImage(library: string, path: string): Promise<void> {
  if (!inTauri()) {
    memoryImages.delete(`${library}/${path}`);
    return;
  }
  await invoke("canvas_remove_image", { library, path });
}

// ── Search (task 4.4) ────────────────────────────────────────────────────────────────────

export interface SearchQuery {
  /** Words must all appear; "quoted phrases" stay whole. Case doesn't matter. */
  text: string;
  /** Empty for every library. */
  libraryIds?: string[];
  projectId?: string | null;
  /** One project's chats: by id, else (version 0) by folder or name in its library (task 8.3). */
  project?: { id: string | null; libraryId: string; folder: string; name: string } | null;
  fromMs?: number | null;
  toMs?: number | null;
  limit?: number;
  /** Leave out the chats helpers made. */
  skipHelpers?: boolean;
}

export interface SearchHit {
  libraryId: string;
  path: string;
  title: string;
  snippet: string;
  updatedMs: number | null;
  score: number;
}

export interface SearchResults {
  hits: SearchHit[];
  total: number;
}

/** Search every chat in every library (the browser preview has none to search). */
export async function searchChats(query: SearchQuery): Promise<SearchResults> {
  if (!inTauri()) return { hits: [], total: 0 };
  return invoke("search_chats", { query });
}

// ── Tools and the permission gate (task 5.2) ─────────────────────────────────────────────

export type ToolKind = "read" | "write" | "execute";

export interface ToolInfo {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  kind: ToolKind;
}

/** What a call will do, from the tool itself in Rust (shown in the approval prompt). */
export interface ToolAction {
  kind: ToolKind;
  summary: string;
  details: string;
  targets: { libraryId: string | null; path: string }[];
}

export interface ApprovalRequest {
  invocationId: string;
  chatKey: string;
  tool: string;
  action: ToolAction;
  /** The prompt may offer "always allow this tool in Accept edits" (MCP tools, task 6.3). */
  canAlways?: boolean;
  /** The prompt may offer "Allow for this chat". */
  canChat?: boolean;
  /** For a shell command a pattern can trust: the pattern "Always allow" would save. */
  commandPattern?: string;
  /** The prompt may offer "Never allow this tool" (MCP tools). */
  canNever?: boolean;
  /** Why Auto's reviewer left this call to the user (task 7.2). */
  reviewReason?: string;
}

/** Auto mode: a call the rules engine wants the AI reviewer to judge (task 7.2). */
export interface ReviewRequest {
  invocationId: string;
  chatKey: string;
  tool: string;
  action: ToolAction;
  /** Why it needs review, for example "It changes files". */
  why: string;
}

export interface GateOutcome {
  status: "ok" | "error" | "denied" | "blocked" | "cancelled";
  result?: string;
  reason?: string;
  /** Auto's reviewer's verdict, when it was asked (task 7.4). */
  review?: { decision: "allow" | "ask" | "deny"; reason: string };
  /** This denial switched the chat from Auto to Manual. */
  fallback?: boolean;
}

export const TOOL_APPROVAL_REQUESTED = "tool-approval-requested";
export const TOOL_APPROVAL_SETTLED = "tool-approval-settled";
export const TOOL_REVIEW_REQUESTED = "tool-review-requested";

/** A command the assistant started in the background (the strip under the message box). */
export interface BackgroundProcess {
  id: string;
  name: string;
  command: string;
  running: boolean;
  /** "running", "exited with code 0", "stopped" or "stopped at the time limit". */
  status: string;
  seconds: number;
}

export async function listProcesses(chatKey: string): Promise<BackgroundProcess[]> {
  if (!inTauri()) return [];
  return (await invoke<BackgroundProcess[] | null>("list_processes", { chatKey })) ?? [];
}

export async function stopProcess(chatKey: string, id: string): Promise<void> {
  if (inTauri()) await invoke("stop_process", { chatKey, id });
}

/** The chat was closed or its reply stopped: its background commands end. */
export async function endChatProcesses(chatKey: string): Promise<void> {
  if (inTauri()) await invoke("end_chat_processes", { chatKey });
}

/** The chat's file was renamed or moved, so its key changed: its background commands follow. */
export async function moveChatProcesses(from: string, to: string): Promise<void> {
  if (inTauri()) await invoke("move_chat_processes", { from, to });
}

/** A background command started, wrote nothing new but ended, or was stopped. */
export async function onProcessesChanged(handler: () => void): Promise<() => void> {
  if (!inTauri()) return () => {};
  return listen("processes-changed", () => handler());
}

/** The tools the model may use in this chat (a chat in a small window can also close it). */
export async function listTools(chatKey?: string): Promise<ToolInfo[]> {
  if (!inTauri()) return [];
  return invoke("list_tools", { chatKey: chatKey ?? null });
}

/**
 * The tools Claude Code is offered for a chat right now: with connector tools held back, the
 * app's own tools, the connectors the chat has used and `load_tools` / `use_tool`.
 */
export async function listClaudeCodeTools(chatKey: string): Promise<ToolInfo[]> {
  if (!inTauri()) return [];
  return invoke("list_claude_code_tools", { chatKey });
}

export async function toolCall(request: {
  invocationId: string;
  chatKey: string;
  mode: string;
  name: string;
  input: unknown;
}): Promise<GateOutcome> {
  if (!inTauri()) return { status: "error", result: "Tools only run in the desktop app" };
  return invoke("tool_call", { request });
}

/** What to remember about an answer: "chat" (don't ask again in this chat), "always" (a command
 * pattern, or an MCP tool in Accept edits) or "never" (turn an MCP tool off). Only what the
 * request offered is accepted. */
export type Remember = "chat" | "always" | "never";

export async function answerToolApproval(
  invocationId: string,
  allow: boolean,
  reason?: string,
  remember?: Remember,
): Promise<void> {
  await invoke("answer_tool_approval", {
    invocationId,
    allow,
    reason: reason ?? null,
    remember: remember ?? null,
  });
}

/** An MCP tool named in the approvals list. */
export interface McpToolRef {
  serverId: string;
  serverName: string;
  tool: string;
}

/** What you trusted or turned off for good, for Settings › Permissions. */
export interface ApprovalsGiven {
  commandPatterns: string[];
  mcpAlways: McpToolRef[];
  mcpNever: McpToolRef[];
}

export async function listApprovals(): Promise<ApprovalsGiven> {
  if (!inTauri()) return { commandPatterns: [], mcpAlways: [], mcpNever: [] };
  return invoke("list_approvals");
}

export async function removeCommandPattern(pattern: string): Promise<void> {
  if (!inTauri()) return;
  await invoke("remove_command_pattern", { pattern });
}

/**
 * Turn app opening on or off, and choose any app or only the listed ones. Turning it on asks you
 * in a native window; the answer is false when you cancelled.
 */
export async function setOpenApps(on: boolean, trusted: boolean, any: boolean): Promise<boolean> {
  if (!inTauri()) return true;
  return invoke("set_open_apps", { on, trusted, any });
}

/** Turn one group of Mac actions on or off, and whether it runs without asking (false: cancelled). */
export async function setMacAction(group: string, on: boolean, trusted: boolean): Promise<boolean> {
  if (!inTauri()) return true;
  return invoke("set_mac_action", { group, on, trusted });
}

export interface MacActionGroup {
  id: string;
  label: string;
  description: string;
}

/** The groups of Mac actions the app knows, for Settings. */
export async function listMacActionGroups(): Promise<MacActionGroup[]> {
  if (!inTauri()) return [];
  return invoke("list_mac_action_groups");
}

/** Add an app to the list that opens without asking (in Accept edits and Auto). */
export async function addOpenApp(name: string): Promise<boolean> {
  if (!inTauri()) return true;
  return invoke("add_open_app", { name });
}

export async function removeOpenApp(name: string): Promise<void> {
  if (!inTauri()) return;
  await invoke("remove_open_app", { name });
}

/** Turn one MCP tool on or off, or give or take back "always allow in Accept edits". */
export async function setMcpTool(
  serverId: string,
  tool: string,
  change: { enabled?: boolean; trusted?: boolean },
): Promise<McpServer[]> {
  if (!inTauri()) throw new Error("Connectors can only be changed in the desktop app");
  return invoke("set_mcp_tool", {
    serverId,
    tool,
    enabled: change.enabled ?? null,
    trusted: change.trusted ?? null,
  });
}

export async function cancelToolCall(invocationId: string): Promise<void> {
  if (!inTauri()) return;
  await invoke("cancel_tool_call", { invocationId });
}

export async function onToolApproval(
  handler: (request: ApprovalRequest) => void,
): Promise<() => void> {
  if (!inTauri()) return () => {};
  return listen<ApprovalRequest>(TOOL_APPROVAL_REQUESTED, (e) => handler(e.payload));
}

/** A call stopped waiting for approval (answered, cancelled, or its reply ended). */
export async function onToolApprovalSettled(
  handler: (invocationId: string) => void,
): Promise<() => void> {
  if (!inTauri()) return () => {};
  return listen<string>(TOOL_APPROVAL_SETTLED, (e) => handler(e.payload));
}

export async function onToolReview(handler: (request: ReviewRequest) => void): Promise<() => void> {
  if (!inTauri()) return () => {};
  return listen<ReviewRequest>(TOOL_REVIEW_REQUESTED, (e) => handler(e.payload));
}

/** The reviewer's verdict for a call Rust is holding for review. */
export async function answerToolReview(
  invocationId: string,
  decision: "allow" | "ask" | "deny",
  reason: string,
): Promise<void> {
  await invoke("answer_tool_review", { invocationId, decision, reason });
}

/** The user chose Auto: it applies again after a fallback. True if the chat had fallen back. */
export async function resumeAuto(chatKey: string): Promise<boolean> {
  if (!inTauri()) return false;
  return invoke("resume_auto", { chatKey });
}

/** Ask Rust to turn Bypass on for one chat; Rust shows its own warning dialog (D5). */
export async function enableBypass(chatKey: string): Promise<boolean> {
  if (!inTauri()) return false;
  return invoke("enable_bypass", { chatKey });
}

export async function disableBypass(chatKey: string): Promise<void> {
  if (!inTauri()) return;
  await invoke("disable_bypass", { chatKey });
}

export async function bypassEnabled(chatKey: string): Promise<boolean> {
  if (!inTauri()) return false;
  return invoke("bypass_enabled", { chatKey });
}

// ── MCP servers (task 6.1) ───────────────────────────────────────────────────────────────

export interface McpServerStatus {
  id: string;
  name: string;
  state: "disabled" | "connecting" | "connected" | "failed";
  error?: string;
  /** The server wants the user to sign in (again) in the browser. */
  needsAuth?: boolean;
  /** Every tool the server offers, with the user's choices for it. */
  tools: McpToolEntry[];
}

export interface McpToolEntry {
  /** The server's own name for it. */
  tool: string;
  /** The name the model sees (`mcp__server__tool`). */
  name: string;
  description: string;
  enabled: boolean;
  /** Always allowed in Accept edits. */
  trusted: boolean;
}

export interface McpServer {
  id: string;
  name: string;
  /** Empty for a server reached by URL. */
  command: string;
  args: string[];
  /** Names only; the values stay in the secret store. */
  envNames: string[];
  url?: string;
  headerNames?: string[];
  enabled: boolean;
  status: McpServerStatus | null;
}

export interface McpServerInput {
  name: string;
  command?: string;
  args?: string[];
  /** Omit to keep the stored values when editing. */
  env?: Record<string, string> | null;
  url?: string | null;
  headers?: Record<string, string> | null;
  enabled?: boolean;
}

export async function listMcpServers(): Promise<McpServer[]> {
  if (!inTauri()) return [];
  return invoke("list_mcp_servers");
}

export async function addMcpServer(input: McpServerInput): Promise<McpServer[]> {
  if (!inTauri()) throw new Error("Connectors can only be added in the desktop app");
  return invoke("add_mcp_server", { input });
}

export async function updateMcpServer(id: string, input: McpServerInput): Promise<McpServer[]> {
  if (!inTauri()) throw new Error("Connectors can only be changed in the desktop app");
  return invoke("update_mcp_server", { id, input });
}

export async function removeMcpServer(id: string): Promise<McpServer[]> {
  if (!inTauri()) throw new Error("Connectors can only be changed in the desktop app");
  return invoke("remove_mcp_server", { id });
}

/** Opens the server's sign-in page in the browser and resolves once the sign-in is done. */
/** A sign-in client the user made in a service's console (Google), saved for later sign-ins. */
export interface OAuthClient {
  clientId: string;
  clientSecret?: string;
  scopes?: string[];
  /** The fixed port its redirect address was registered with. */
  port?: number;
}

/** Sign in to a connector in the browser. `client` is one the user made; it is kept for next time. */
export async function signInMcpServer(id: string, client?: OAuthClient): Promise<McpServer[]> {
  if (!inTauri()) throw new Error("Connectors can only be changed in the desktop app");
  return invoke("sign_in_mcp_server", { id, client: client ?? null });
}

/** Stops a sign-in that is waiting for the browser, so its port is free for the next try. */
export async function cancelMcpSignIn(id: string): Promise<void> {
  if (!inTauri()) return;
  await invoke("cancel_mcp_sign_in", { id });
}

/**
 * Saves the Tasks view's choices: where new tasks go, and what is hidden. Only what is given
 * changes. They have their own command so a window holding older settings can't undo them.
 */
export async function saveTaskView(choices: {
  addTo?: string;
  hiddenSources?: string[];
  hiddenScopes?: string[];
  checklistSync?: boolean;
}): Promise<void> {
  if (!inTauri()) return;
  return invoke("save_task_view", choices);
}

/** Which calendars Home and the floating window leave out, by name. */
export async function saveHiddenCalendars(hidden: string[]): Promise<void> {
  if (!inTauri()) return;
  return invoke("save_hidden_calendars", { hidden });
}

/** "Don't suggest this" on a Connect card: the assistant stops offering this catalog service. */
export async function stopConnectionSuggestion(id: string): Promise<void> {
  if (!inTauri()) return;
  return invoke("stop_connection_suggestion", { id });
}

/** The code a device sign-in shows, and the page it's entered on (already opened). */
export interface DeviceCode {
  userCode: string;
  verificationUri: string;
  expiresIn: number;
}

/** Device sign-in for a catalog service: gets a code and opens the service's page. */
export async function deviceSignInStart(id: string): Promise<DeviceCode> {
  if (!inTauri()) throw new Error("Signing in only works in the desktop app");
  return invoke("device_sign_in_start", { id });
}

/** Waits until the user approves the code, then adds and connects the server. */
export async function deviceSignInFinish(id: string): Promise<McpServer[]> {
  if (!inTauri()) throw new Error("Signing in only works in the desktop app");
  return invoke("device_sign_in_finish", { id });
}

export async function deviceSignInCancel(id: string): Promise<void> {
  if (!inTauri()) return;
  return invoke("device_sign_in_cancel", { id });
}

/** A folder a Connect card asks for, picked in the native dialog; null if cancelled. */
export async function pickConnectionFolder(title: string): Promise<string | null> {
  if (!inTauri()) return null;
  return invoke("pick_connection_folder", { title });
}

export async function reconnectMcpServer(id: string): Promise<McpServer[]> {
  if (!inTauri()) throw new Error("Connectors can only be changed in the desktop app");
  return invoke("reconnect_mcp_server", { id });
}

/** A server found in another app's MCP config (only variable names, never their values). */
export interface McpImportCandidate {
  id: string;
  app: string;
  file: string;
  name: string;
  command: string;
  args: string[];
  envNames: string[];
  url?: string;
  headerNames: string[];
  alreadyAdded: boolean;
  problem?: string;
}

export interface McpImportScan {
  candidates: McpImportCandidate[];
  problems: { app: string; file: string; problem: string }[];
}

/** A skill another tool has, that can be copied into the agent folder. */
export interface ImportSkill {
  id: string;
  tool: string;
  name: string;
  description: string;
  /** Where it is, with the home folder written as `~`. */
  path: string;
  files: number;
  /** Files that would be left out, and why. */
  skipped: string[];
  /** It has files that run (`.sh`, `.py`, …). */
  scripts: boolean;
  /** A skill with this name or folder is already in the agent folder. */
  exists: boolean;
}

/** A file of instructions or memory another tool has. */
export interface ImportMemory {
  id: string;
  tool: string;
  name: string;
  path: string;
  bytes: number;
}

export interface ImportScan {
  skills: ImportSkill[];
  memory: ImportMemory[];
}

export interface ImportResult {
  id: string;
  name: string;
  status: "copied" | "skipped" | "failed";
  message: string;
}

/** What "Check setup" reads from the file system and the OS. Nothing is written. */
export interface DoctorProbe {
  appVersion: string;
  os: string;
  libraries: {
    id: string;
    exists: boolean;
    isDir: boolean;
    readable: boolean;
    writable: boolean;
  }[];
  usageLogBytes: number;
}

export async function doctorProbe(): Promise<DoctorProbe> {
  if (!inTauri()) return { appVersion: "", os: "", libraries: [], usageLogBytes: 0 };
  return invoke("doctor_probe");
}

/** What a model call was for, in the usage log. */
export type UsagePurpose = "chat" | "scheduled" | "subagent" | "helper" | "compaction";

export interface UsageTotals {
  calls: number;
  input: number;
  output: number;
  /** Calls whose provider reported no tokens. */
  unknown: number;
}
export interface UsageRow extends UsageTotals {
  name: string;
}
export interface UsagePeriod extends UsageTotals {
  byModel: UsageRow[];
  byPurpose: UsageRow[];
}
export interface UsageSummary {
  enabled: boolean;
  today: UsagePeriod;
  week: UsagePeriod;
  month: UsagePeriod;
  /** The last 30 days, oldest first. */
  days: (UsageTotals & { start: number; day: string })[];
}

/** Count one model call in the local usage log. Tokens only; never text. */
export async function recordUsage(
  provider: string,
  model: string,
  input: number | undefined,
  output: number | undefined,
  purpose: UsagePurpose,
): Promise<void> {
  if (!inTauri()) return;
  await invoke("record_usage", { provider, model, input, output, purpose });
}

export async function usageSummary(): Promise<UsageSummary> {
  const empty = { calls: 0, input: 0, output: 0, unknown: 0, byModel: [], byPurpose: [] };
  if (!inTauri()) return { enabled: true, today: empty, week: empty, month: empty, days: [] };
  // Each day's own midnight, worked out here, so a 23 or 25 hour day (daylight saving) ends at
  // your midnight and no day is shifted by an hour: 30 days, then the start of tomorrow.
  const now = new Date();
  const starts = Array.from({ length: 31 }, (_, i) =>
    Math.floor(
      new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29 + i).getTime() / 1000,
    ),
  );
  const found = await invoke<Omit<UsageSummary, "days"> & { days: { start: number }[] }>(
    "usage_summary",
    { starts },
  );
  const pad = (n: number) => String(n).padStart(2, "0");
  return {
    ...found,
    days: (found.days as UsageSummary["days"]).map((d) => {
      const date = new Date(d.start * 1000);
      return {
        ...d,
        day: `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`,
      };
    }),
  };
}

export async function setUsageLog(on: boolean): Promise<void> {
  if (inTauri()) await invoke("set_usage_log", { on });
}

export async function clearUsageLog(): Promise<void> {
  if (inTauri()) await invoke("clear_usage_log");
}

/** One of your Claude plan's limits, such as the 5-hour session. */
export interface PlanLimit {
  kind: string;
  /** The model a per-model limit is for. */
  model: string | null;
  percent: number;
  severity: string | null;
  /** ISO 8601. */
  resetsAt: string | null;
}

export interface PlanLimits {
  plan: string | null;
  limits: PlanLimit[];
}

/** Whether Claude Code has a subscription sign-in, and for which plan. Quick: it asks no one. */
export async function claudePlanSignIn(): Promise<{ plan: string | null } | null> {
  return inTauri() ? await invoke<{ plan: string | null } | null>("claude_plan_sign_in") : null;
}

/** How much of your Claude plan is used, or null without a subscription sign-in in Claude Code. */
export async function claudePlanLimits(): Promise<PlanLimits | null> {
  return inTauri() ? await invoke<PlanLimits | null>("claude_plan_limits") : null;
}

/** A skill in a GitHub repository, before it is installed. */
export interface HubSkill {
  /** The skill's folder in the repository (empty for the root); also its id. */
  path: string;
  folder: string;
  name: string;
  description: string;
  files: number;
  bytes: number;
  skipped: string[];
  scripts: boolean;
  /** A skill with this name or folder is already in the agent folder. */
  exists: boolean;
}

export interface HubFound {
  repository: string;
  gitRef: string | null;
  commit: string;
  skills: HubSkill[];
  /** More skills than are listed. */
  more: number;
  /** Skills whose SKILL.md couldn't be downloaded, so they aren't listed. */
  unread: number;
}

export interface HubUpdateStatus {
  repository: string;
  commit: string;
  latest: string;
  status: "current" | "available";
  /** Files changed here since the install; an update would erase them. */
  modified: string[];
  /** The skill's folder in the repository, for reading its new SKILL.md. */
  path: string;
  /** The new version has files that run. */
  scripts: boolean;
}

/** List the skills in a GitHub repository or folder link. Downloads only each SKILL.md. */
export async function skillHubFind(input: string): Promise<HubFound> {
  if (!inTauri()) throw new Error("Skills can only be added in the desktop app");
  return invoke("skill_hub_find", { input });
}

/** A skill's SKILL.md at the commit the listing showed. */
export async function skillHubText(
  repository: string,
  commit: string,
  path: string,
): Promise<string> {
  if (!inTauri()) throw new Error("Skills can only be added in the desktop app");
  return invoke("skill_hub_text", { repository, commit, path });
}

/** Install the picked skills (their folder paths) into the agent folder. */
export async function skillHubInstall(found: HubFound, paths: string[]): Promise<ImportResult[]> {
  if (!inTauri()) throw new Error("Skills can only be added in the desktop app");
  return invoke("skill_hub_install", {
    repository: found.repository,
    gitRef: found.gitRef,
    commit: found.commit,
    paths,
  });
}

/** Where an installed skill came from, or null when it wasn't installed from GitHub. */
export async function skillHubSource(
  library: string,
  folder: string,
): Promise<{ repository: string; commit: string } | null> {
  if (!inTauri()) return null;
  return invoke("skill_hub_source", { library, folder });
}

export async function skillHubCheck(library: string, folder: string): Promise<HubUpdateStatus> {
  if (!inTauri()) throw new Error("Skills can only be updated in the desktop app");
  return invoke("skill_hub_check", { library, folder });
}

/** Replace the skill with `commit`, the version you were shown; refused if it was changed here or the branch moved on. Returns the commit. */
export async function skillHubUpdate(
  library: string,
  folder: string,
  commit: string,
): Promise<string> {
  if (!inTauri()) throw new Error("Skills can only be updated in the desktop app");
  return invoke("skill_hub_update", { library, folder, commit });
}

/** List the skills and memory files other tools keep under the home folder. Copies nothing. */
export async function scanAgentImport(): Promise<ImportScan> {
  if (!inTauri()) return { skills: [], memory: [] };
  return invoke("scan_agent_import");
}

/** Copy the picked skills (ids from the scan) into the agent folder's `Skills`. */
export async function importAgentSkills(ids: string[]): Promise<ImportResult[]> {
  if (!inTauri()) throw new Error("Skills can only be imported in the desktop app");
  return invoke("import_agent_skills", { ids });
}

/** The text of a memory file from the scan (the first 64 KB). */
export async function readAgentImportMemory(
  id: string,
): Promise<{ name: string; text: string; truncated: boolean }> {
  if (!inTauri()) throw new Error("Memory can only be imported in the desktop app");
  return invoke("read_agent_import_memory", { id });
}

/** Look in Claude Desktop, Claude Code, Cursor, Windsurf and VS Code for MCP servers. */
export async function scanMcpImports(): Promise<McpImportScan> {
  if (!inTauri()) return { candidates: [], problems: [] };
  return invoke("scan_mcp_imports");
}

/** Add the picked servers from the last scan (their secret values never leave Rust). */
export async function importMcpServers(ids: string[]): Promise<McpServer[]> {
  if (!inTauri()) throw new Error("Connectors can only be added in the desktop app");
  return invoke("import_mcp_servers", { ids });
}

// ── Projects (task 8.1b) ─────────────────────────────────────────────────────────────────

export interface ProjectListing {
  libraryId: string;
  libraryLabel: string;
  /** The project's folder in the library, for example `AI/Projects/apollo-research`. */
  folder: string;
  slug: string;
  /** Its PROJECT.md. */
  path: string;
  text: string;
  version: string;
  modifiedMs: number | null;
}

export interface ProjectList {
  projects: ProjectListing[];
  /** Where each library puts new projects. */
  projectsFolders: { libraryId: string; folder: string }[];
  problems: { libraryId: string; message: string }[];
}

export async function listProjects(): Promise<ProjectList> {
  if (!inTauri()) return { projects: [], projectsFolders: [], problems: [] };
  return invoke("list_projects");
}

// ── Artifacts ──────────────────────────────────────────────────────────────────────────

/** An HTML page the assistant made: in a project's Artifacts folder or the agent folder's. */
export interface ArtifactListing {
  libraryId: string;
  libraryLabel: string;
  /** Relative to the library, for example `AI/Projects/apollo/Artifacts/plan.html`. */
  path: string;
  title: string;
  /** The project it belongs to; null for one in the agent folder's own Artifacts folder. */
  project: string | null;
  modifiedMs: number | null;
}

/** Every artifact, newest first. */
export async function listArtifacts(): Promise<ArtifactListing[]> {
  if (!inTauri()) return [];
  const found = await invoke<{ artifacts: ArtifactListing[] }>("list_artifacts");
  return found.artifacts;
}

/** A report: a note in the agent folder's reports folder. */
export interface ReportListing {
  libraryId: string;
  libraryLabel: string;
  /** Relative to the library, for example `Reports/weekly.md`. */
  path: string;
  title: string;
  /** The folder it is in below the reports folder; null for one directly in it. */
  group: string | null;
  modifiedMs: number | null;
  /** Its `project:`, tags and linked notes, to tell which project it is about. */
  names?: string[];
}

/** The reports folder's notes, newest first. `libraryLabel` is null when no agent folder is chosen. */
export interface ReportList {
  libraryLabel: string | null;
  folder: string;
  reports: ReportListing[];
}

export async function listReports(): Promise<ReportList> {
  if (!inTauri()) return { libraryLabel: null, folder: "Reports", reports: [] };
  return invoke<ReportList>("list_reports");
}

/** Take an artifact off the page: Rust moves it to the library's `.trash`. */
export async function trashArtifact(library: string, path: string): Promise<void> {
  await invoke("trash_artifact", { library, path });
}

/** An artifact the assistant just saved, in the chat with this key. */
export interface ArtifactCreated {
  chatKey: string;
  libraryId: string;
  path: string;
  title: string;
}

export async function onArtifactCreated(
  handler: (made: ArtifactCreated) => void,
): Promise<() => void> {
  if (!inTauri()) return () => {};
  return listen<ArtifactCreated>("artifact-created", (e) => handler(e.payload));
}

/** Where a page is served (Rust's `artifact://` scheme; Windows uses an http form). */
export function artifactUrl(
  library: string,
  path: string,
  windows = /Windows/.test(navigator.userAgent),
): string {
  const rest = [library, ...path.split("/")].map(encodeURIComponent).join("/");
  return windows ? `http://artifact.localhost/${rest}` : `artifact://localhost/${rest}`;
}

export async function readProjectFile(library: string, path: string): Promise<ChatFileData> {
  return invoke("read_project", { library, path });
}

export async function writeProjectFile(
  library: string,
  path: string,
  text: string,
  expected?: string,
): Promise<WriteOutcome> {
  return invoke("write_project", { library, path, text, expected: expected ?? null });
}

/** Open a project's own file: in Obsidian when it is in a vault, else in the system's app for
 *  Markdown files. Rust picks, and refuses any other file. */
export async function openProjectFile(library: string, path: string): Promise<void> {
  if (!inTauri()) throw new Error("Files can only be opened from the desktop app");
  await invoke("open_project_file", { library, path });
}

export async function createProjectFolder(
  library: string,
  projectsFolder: string,
  slug: string,
  text: string,
): Promise<{ folder: string; path: string }> {
  return invoke("create_project", { library, projectsFolder, slug, text });
}

/** A project reference file's text (task 8.2a): read-only, cut at 100 KiB. */
export async function readReferenceFile(
  library: string,
  path: string,
): Promise<{ text: string; truncated: boolean }> {
  return invoke("read_reference_file", { library, path });
}

/** A skill: a folder with a SKILL.md in a library's `Skills`, `.agents/skills` or `.claude/skills`. */
export interface SkillInfo {
  name: string;
  description: string;
  /** The skill's folder in its library, such as `.claude/skills/icm-architect`. */
  folder: string;
}

/** The skills in a library. */
export async function listSkills(library: string): Promise<SkillInfo[]> {
  if (!inTauri()) return [];
  return invoke("list_skills", { library });
}

/** A scheduled task's file in a library's `Schedules` folder, as written. */
export interface ScheduleFile {
  path: string;
  text: string;
}

export async function listScheduleFiles(library: string): Promise<ScheduleFile[]> {
  if (!inTauri()) return [];
  return invoke("list_schedules", { library });
}

/** Saves `Schedules/<name>.md`, replacing the file of that name. `name` is a plain slug. */
export async function writeScheduleFile(
  library: string,
  name: string,
  text: string,
): Promise<string> {
  return invoke("write_schedule", { library, name, text });
}

export async function deleteScheduleFile(library: string, name: string): Promise<void> {
  return invoke("delete_schedule", { library, name });
}

/** Makes a skill in a library's `Skills` folder; refused when the name is taken. */
export async function createSkill(
  library: string,
  name: string,
  description: string,
  instructions: string,
): Promise<SkillInfo> {
  return invoke("create_skill", { library, name, description, instructions });
}

/** A skill's SKILL.md, and the paths of its other files. */
export async function readSkill(
  library: string,
  folder: string,
): Promise<{ text: string; truncated: boolean; files: string[] }> {
  return invoke("read_skill", { library, folder });
}

/** One of a skill's other files, by its path inside the skill's folder. */
export async function readSkillFile(
  library: string,
  folder: string,
  path: string,
): Promise<{ text: string; truncated: boolean }> {
  return invoke("read_skill_file", { library, folder, path });
}

/** Notes in a library (dot folders skipped), for picking reference files. */
export async function listLibraryNotes(library: string): Promise<string[]> {
  if (!inTauri()) return [];
  return invoke("list_library_notes", { library });
}

/** Whether Claude Code (the user's own install, signed in with their Claude plan) is available. */
export interface ClaudeCodeStatus {
  path: string | null;
  version: string | null;
}

export async function claudeCodeStatus(): Promise<ClaudeCodeStatus> {
  if (!inTauri()) return { path: null, version: null };
  return invoke("claude_code_status");
}

/** A model server found answering on this computer. */
export interface DetectedServer {
  /** The provider type to add it as (a llama.cpp server has no type of its own: "generic"). */
  preset: string;
  label: string;
  baseUrl: string;
  /** The model ids it lists; empty when it runs but has none yet. */
  models: string[];
}

/** Looks for Ollama, LM Studio, GPT4All and a llama.cpp server on this computer (none outside the app). */
export async function detectLocalServers(): Promise<DetectedServer[]> {
  if (!inTauri()) return [];
  return (await invoke<DetectedServer[] | null>("detect_local_servers")) ?? [];
}

/** An Obsidian vault found on this computer. */
export interface Vault {
  id: string;
  name: string;
  path: string;
  /** You allowed the app to open it. */
  approved: boolean;
  /** The folder id its notes are read and written under (with `readChat` and `writeChat`). */
  rootId: string;
  /** Where new notes are created in it: a folder in the vault, or "" for its root. */
  newNoteFolder: string;
}

/** The vaults Obsidian lists (none while the Obsidian setting is off, or outside the app). */
export async function obsidianVaults(): Promise<Vault[]> {
  if (!inTauri()) return [];
  try {
    return (await invoke<Vault[] | null>("obsidian_vaults")) ?? [];
  } catch {
    return [];
  }
}

/** Allow or stop allowing the app to open a vault; the vaults after the change. */
export async function obsidianSetApproved(id: string, approved: boolean): Promise<Vault[]> {
  if (!inTauri()) return [];
  return invoke("obsidian_set_approved", { id, approved });
}

/** Set the folder new notes are created in for an approved vault; the vaults after the change. */
export async function obsidianSetNewNoteFolder(id: string, folder: string): Promise<Vault[]> {
  if (!inTauri()) return [];
  return invoke("obsidian_set_new_note_folder", { id, folder });
}

/** Create an empty note in an approved vault, in its new-note folder; its path in the vault. */
export async function obsidianCreateNote(vault: string, name: string): Promise<string> {
  if (!inTauri()) throw new Error("Notes can only be created in the app.");
  return invoke("obsidian_create_note", { vault, name });
}

/** The Markdown notes in an approved vault. */
export async function obsidianNotes(vault: string): Promise<string[]> {
  if (!inTauri()) return [];
  try {
    return (await invoke<string[] | null>("obsidian_notes", { vault })) ?? [];
  } catch {
    return [];
  }
}

/** The favicon of a service's site as a data URL, or null (none, offline, or outside the app). */
export async function serviceIcon(url: string): Promise<string | null> {
  if (!inTauri()) return null;
  try {
    return await invoke("service_icon", { url });
  } catch {
    return null;
  }
}

/** Sign in to Claude Code in the browser; whether it is signed in afterwards. */
export async function claudeCodeSignIn(): Promise<boolean> {
  if (!inTauri()) return false;
  return invoke("claude_code_sign_in");
}

// --- Voice: hold-to-talk and the floating quick-chat panel ---

export interface VoiceModel {
  id: string;
  label: string;
  megabytes: number;
  englishOnly: boolean;
  note: string;
  downloaded: boolean;
}

export interface VoiceStatus {
  /** This system can watch the trigger key (macOS only for now). */
  supported: boolean;
  /** Dictation can be started and stopped with `--dictate` (Linux). */
  command: boolean;
  keyPermission: boolean;
  listenerRunning: boolean;
  error: string | null;
  whisperBuiltIn: boolean;
  /** Permission for Apple speech recognition; "unsupported" off macOS. */
  appleSpeech: "authorized" | "denied" | "restricted" | "not-determined" | "unsupported";
  /** Allowed to see which text field has focus and type into it (macOS Accessibility). */
  accessibility: boolean;
  models: VoiceModel[];
  downloading: string[];
}

export interface VoiceStateEvent {
  state: "idle" | "listening" | "transcribing" | "error";
  /** Why it went idle without text ("too-short", "silence", "cancelled"), or the error. */
  detail: string | null;
}

export interface ModelProgress {
  id: string;
  downloaded: number;
  total: number | null;
  phase: "downloading" | "verifying" | "done" | "failed";
  error: string | null;
}

const NO_VOICE: VoiceStatus = {
  supported: false,
  command: false,
  keyPermission: false,
  listenerRunning: false,
  error: null,
  whisperBuiltIn: false,
  appleSpeech: "unsupported",
  accessibility: false,
  models: [],
  downloading: [],
};

export async function voiceStatus(): Promise<VoiceStatus> {
  if (!inTauri()) return NO_VOICE;
  return invoke("voice_status");
}

/** Asks macOS to allow watching the trigger key, then tries to start listening for it. */
export async function voiceRequestPermission(): Promise<VoiceStatus> {
  if (!inTauri()) return NO_VOICE;
  return invoke("voice_request_permission");
}

/** Asks macOS to let the app see the focused text field and type into it (Accessibility). */
export async function voiceRequestAccessibility(): Promise<VoiceStatus> {
  if (!inTauri()) return NO_VOICE;
  return invoke("voice_request_accessibility");
}

/** Starts the Input Monitoring and Accessibility permissions over (macOS keeps an old entry that
 *  shows as on but no longer applies after an update) and asks for both again. */
export async function voiceResetPermissions(): Promise<VoiceStatus> {
  if (!inTauri()) return NO_VOICE;
  return invoke("voice_reset_permissions");
}

/** Restarts the app, so the talk key's listener starts over with the permissions as they are. */
export async function voiceRestartApp(): Promise<void> {
  if (inTauri()) await invoke("voice_restart_app");
}

/**
 * Listens for an event sent to this window, or to every window. A plain `listen` also hears
 * events the app sent to one other window by label, so the main window would start "listening"
 * for dictation meant for the floating note. Falls back to it where the window can't be told.
 */
async function listenHere<T>(event: string, handler: (e: { payload: T }) => void) {
  try {
    return await getCurrentWebviewWindow().listen<T>(event, handler);
  } catch {
    return listen<T>(event, handler);
  }
}

/** Asks macOS to allow Apple speech recognition, and waits for the answer. */
export async function voiceRequestSpeechPermission(): Promise<VoiceStatus> {
  if (!inTauri()) return NO_VOICE;
  return invoke("voice_request_speech_permission");
}

export async function voiceDownloadModel(id: string): Promise<void> {
  if (!inTauri()) return;
  return invoke("voice_download_model", { id });
}

export async function voiceDeleteModel(id: string): Promise<void> {
  if (!inTauri()) return;
  return invoke("voice_delete_model", { id });
}

export async function onModelProgress(handler: (p: ModelProgress) => void): Promise<() => void> {
  if (!inTauri()) return () => {};
  return listen<ModelProgress>("voice-model-progress", (e) => handler(e.payload));
}

export async function onVoiceState(handler: (e: VoiceStateEvent) => void): Promise<() => void> {
  if (!inTauri()) return () => {};
  return listenHere<VoiceStateEvent>("voice-state", (e) => handler(e.payload));
}

/** The live microphone level (0 to 1) while listening, about 20 times a second. */
export async function onVoiceLevel(handler: (level: number) => void): Promise<() => void> {
  if (!inTauri()) return () => {};
  return listenHere<number>("voice-level", (e) => handler(e.payload));
}

/** Text from a finished dictation, ready to send. */
export async function onVoiceTranscript(handler: (text: string) => void): Promise<() => void> {
  if (!inTauri()) return () => {};
  return listen<{ text: string }>("voice-transcript", (e) => handler(e.payload.text));
}

/** This small window now shows this chat (null: a new chat not saved yet). */
export async function quickShowing(chatKey: string | null): Promise<void> {
  if (inTauri()) await invoke("quick_showing", { chatKey });
}

/** The model asked a small window to close (payload: that window's label, "quick" or "action"). */
export async function onQuickClose(handler: (label: string) => void): Promise<() => void> {
  if (!inTauri()) return () => {};
  return listen<string>("quick-close-requested", (e) => handler(e.payload));
}

/** A live transcript of what has been said so far, while listening; each replaces the last. */
export async function onVoicePartial(handler: (text: string) => void): Promise<() => void> {
  if (!inTauri()) return () => {};
  return listenHere<{ text: string }>("voice-partial", (e) => handler(e.payload.text));
}

/** The floating chat should open this chat (the quick action's "Continue in floating chat"). */
export async function onFloatingOpenChat(handler: (chatKey: string) => void): Promise<() => void> {
  if (!inTauri()) return () => {};
  return listen<string>("floating-open-chat", (e) => handler(e.payload));
}

/** Whether the desktop is blurring what is behind this window (Linux; the page is opaque when not). */
export async function onWindowBlur(handler: (on: boolean) => void): Promise<() => void> {
  if (!inTauri()) return () => {};
  return listen<boolean>("window-blur", (e) => handler(e.payload));
}

/** The floating window should switch to this view ("chat", "notes", ...), as `local-chat --note` asks. */
export async function onFloatingOpenMode(handler: (mode: string) => void): Promise<() => void> {
  if (!inTauri()) return () => {};
  return listen<string>("floating-open-mode", (e) => handler(e.payload));
}

/** Close the quick action window and continue that chat in the floating chat. */
export async function continueInFloating(chatKey: string): Promise<void> {
  if (inTauri()) await invoke("continue_in_floating", { chatKey });
}

/** Show a chat in the floating chat, leaving the quick action window as it is. */
export async function openInFloating(chatKey: string): Promise<void> {
  if (inTauri()) await invoke("open_in_floating", { chatKey });
}

/** The main window should open this chat (the quick panel's "Open in app"). */
export async function onOpenChat(handler: (chatKey: string) => void): Promise<() => void> {
  if (!inTauri()) return () => {};
  return listen<string>("open-chat", (e) => handler(e.payload));
}

/** The main window's mic button: start hands-free dictation into its message box. */
export async function voiceStartMain(): Promise<void> {
  if (inTauri()) await invoke("voice_start_main");
}

/** Tells the backend whether the main window's message box has the keyboard: only then does the
 *  talk key dictate into it instead of the quick action window. */
export async function voiceMainInputFocus(focused: boolean): Promise<void> {
  // Only a flag: if it can't be set, the talk key goes to the quick action window as before.
  if (inTauri()) await invoke("voice_main_input_focus", { focused }).catch(() => {});
}

/** Tells the backend whether the floating window's note has the keyboard: only then does the
 *  talk key dictate into it instead of the quick action window. */
export async function voiceNoteFocus(focused: boolean): Promise<void> {
  // Only a flag: if it can't be set, the talk key goes to the quick action window as before.
  if (inTauri()) await invoke("voice_note_focus", { focused }).catch(() => {});
}

/** Tells the backend whether the floating window shows its note. With the note gone, words that
 *  finish transcribing go to the quick action chat instead of being dropped. */
export async function voiceNoteOpen(open: boolean): Promise<void> {
  if (inTauri()) await invoke("voice_note_open", { open }).catch(() => {});
}

/** The app is about to restart: save anything you haven't yet. */
export async function onAppWillRestart(handler: () => void): Promise<() => void> {
  if (!inTauri()) return () => {};
  return listen("app-will-restart", () => handler());
}

/** Whether the pointer is over the floating window while it isn't the active one (the page gets
 *  no hover from the system then). */
export async function onQuickPointer(handler: (over: boolean) => void): Promise<() => void> {
  if (!inTauri()) return () => {};
  return listen<boolean>("quick-pointer", (e) => handler(e.payload));
}

/** This window's label, or null when it can't be told (a test, say). */
function ownLabel(): string | null {
  try {
    return getCurrentWebviewWindow().label;
  } catch {
    return null;
  }
}

/** Where the pointer is in this window, in page pixels, as it moves, or null once it has left
 *  (the page gets no mouse events while the window isn't the active one). The app tells every
 *  window about every panel's pointer, so positions that belong to another window are ignored. */
export async function onQuickPointerAt(
  handler: (point: { x: number; y: number } | null) => void,
): Promise<() => void> {
  if (!inTauri()) return () => {};
  return listen<{ label: string; x: number | null; y: number | null }>("quick-pointer-at", (e) => {
    const mine = ownLabel();
    if (mine !== null && e.payload.label !== mine) return;
    const { x, y } = e.payload;
    handler(x === null || y === null ? null : { x, y });
  });
}

/** The talk key started dictation for this window's own text box (the main window's message box,
 *  or the floating note, when it had the keyboard), as the main window's mic button does. */
export async function onVoiceMainKey(handler: () => void): Promise<() => void> {
  if (!inTauri()) return () => {};
  return listenHere<void>("voice-main-key", () => handler());
}

/** Text from dictation for this window's own text box: the main window's (its mic button, or the
 *  talk key while it has focus) or the floating note's (the talk key while it has the cursor). */
export async function onVoiceMainTranscript(handler: (text: string) => void): Promise<() => void> {
  if (!inTauri()) return () => {};
  return listenHere<{ text: string }>("voice-main-transcript", (e) => handler(e.payload.text));
}

/** Switches the floating window's global shortcut off while Settings records a new one. */
export async function voicePauseShortcut(paused: boolean): Promise<void> {
  if (inTauri()) await invoke("voice_pause_shortcut", { paused });
}

/** Hands-free listening: send what was heard. */
export async function voiceStop(): Promise<void> {
  if (inTauri()) await invoke("voice_stop");
}

/** Throw away the current recording. */
export async function voiceCancel(): Promise<void> {
  if (inTauri()) await invoke("voice_cancel");
}

/** Put the panel back at the top centre of the screen. */
/** Show the floating window (the same as its shortcut). */
export async function quickShow(): Promise<void> {
  if (inTauri()) await invoke("quick_show");
}

/** Whether the main window started without the desktop's title bar (Linux, opt-in). */
export async function titleBarMerged(): Promise<boolean> {
  return inTauri() ? (await invoke<boolean>("title_bar_merged")) === true : false;
}

export async function windowControl(action: "close" | "minimize" | "toggle-maximize") {
  if (inTauri()) await invoke("window_control", { action });
}

export async function quickHide(): Promise<void> {
  if (inTauri()) await invoke("quick_hide");
}

export async function quickSetHeight(height: number): Promise<void> {
  if (inTauri()) await invoke("quick_set_height", { height });
}

/** The quick action window shows its chat (resizable) rather than its listening card. */
export async function quickSetExpanded(expanded: boolean): Promise<void> {
  if (inTauri()) await invoke("quick_set_expanded", { expanded });
}

/** Sends a typed question to the quick action window, which opens and asks it. */
export async function quickAsk(text: string): Promise<void> {
  if (inTauri()) await invoke("quick_ask", { text });
}

export async function onQuickAsk(handler: (text: string) => void): Promise<() => void> {
  if (!inTauri()) return () => {};
  return listen<string>("quick-ask", (e) => handler(e.payload));
}

export async function openInMainWindow(chatKey: string | null): Promise<void> {
  if (inTauri()) await invoke("open_in_main_window", { chatKey });
}

/** A small window's link to another page (a settings section): open it in the main window. */
export async function openRouteInMainWindow(route: string): Promise<void> {
  if (inTauri()) await invoke("open_route_in_main_window", { route });
}

/** The main window should show this page (payload: its hash, like "#/settings/providers"). */
/**
 * A chat the window running its reply has something to say about: a request that waits for your
 * answer, a reply being written, or one that finished and you haven't opened.
 */
export type WaitingItem =
  | { chatKey: string; kind: "approval" | "held"; tool: string }
  | { chatKey: string; kind: "working" }
  | { chatKey: string; kind: "finished"; at: number };

/** Everything one window says about its chats. */
export interface WindowWaiting {
  window: string;
  items: WaitingItem[];
}

/** Home asks every window what it has waiting: it opens after the requests were made. */
export async function askWaiting(): Promise<void> {
  if (inTauri()) await emit("waiting-asked");
}

export async function onWaitingAsked(handler: () => void): Promise<() => void> {
  if (!inTauri()) return () => {};
  return listen("waiting-asked", () => handler());
}

export async function tellWaiting(items: WaitingItem[]): Promise<void> {
  if (!inTauri()) return;
  await emit("waiting-here", { window: getCurrentWebviewWindow().label, items });
}

/** A window tells the others you've seen a chat there. */
export async function tellChatOpened(key: string): Promise<void> {
  if (inTauri()) await emit("chat-opened", key);
}

export async function onChatOpened(handler: (key: string) => void): Promise<() => void> {
  if (!inTauri()) return () => {};
  return listen<string>("chat-opened", (e) => handler(e.payload));
}

export async function onWaiting(handler: (waiting: WindowWaiting) => void): Promise<() => void> {
  if (!inTauri()) return () => {};
  return listen<WindowWaiting>("waiting-here", (e) => handler(e.payload));
}

export async function onOpenRoute(handler: (route: string) => void): Promise<() => void> {
  if (!inTauri()) return () => {};
  return listen<string>("open-route", (e) => handler(e.payload));
}

/** An MCP tool a widget declares, and whether you've let it run the tool without asking. */
export interface WidgetTool {
  connection: string;
  tool: string;
  granted: boolean;
  /** The connection is set up and offers the tool right now. */
  available: boolean;
  /** You hid this connector's Connect card on the widget (Settings › Widgets shows it again). */
  promptHidden?: boolean;
}

export interface WidgetInfo {
  id: string;
  name: string;
  version: string;
  entry: string;
  tools: WidgetTool[];
  /** The size it asks for on the Dashboard, in grid columns and rows. */
  size?: { cols: number; rows: number };
}

/** The widgets installed in the app's config folder (`widgets/<id>/widget.json`). */
export async function listWidgets(): Promise<{ widgets: WidgetInfo[]; problems: string[] }> {
  if (!inTauri()) return { widgets: [], problems: [] };
  return invoke("list_widgets");
}

/** Sets which of a widget's declared tools it may run without asking (Rust drops the rest). */
export async function setWidgetGrants(
  widgetId: string,
  tools: { connection: string; tool: string }[],
): Promise<void> {
  if (!inTauri()) return;
  await invoke("set_widget_grants", { widgetId, tools });
}

/** A widget's request for data. Rust checks it against the widget's own grants. */
export async function widgetToolCall(
  widgetId: string,
  connection: string,
  tool: string,
  input: unknown,
): Promise<GateOutcome> {
  if (!inTauri()) return { status: "error", result: "Widgets only run in the desktop app" };
  return invoke("widget_tool_call", { widgetId, connection, tool, input });
}

/** A connector tool the floating window's Tasks and Calendar views can use right now. */
export async function floatingSources(): Promise<WidgetTool[]> {
  if (!inTauri()) return [];
  return invoke("floating_sources");
}

/** One call from the floating window's Tasks or Calendar view; Rust allows only their tools. */
export async function floatingToolCall(
  connection: string,
  tool: string,
  input: unknown,
): Promise<GateOutcome> {
  if (!inTauri()) return { status: "error", result: "Connectors only work in the desktop app" };
  return invoke("floating_tool_call", { connection, tool, input });
}

/** One widget's place on the Dashboard: how many columns wide and rows tall (lib/dashboardLayout.ts). */
export interface DashboardTile {
  id: string;
  cols: number;
  rows: number;
  /** Removed from the grid with the button in Edit layout. */
  hidden?: boolean;
  /** The page it is on, 0 first. Layouts saved before there were pages don't have it. */
  page?: number;
}

/** The Dashboard's saved layout, in order. Empty until the user has changed it. */
export async function getDashboardLayout(): Promise<DashboardTile[]> {
  if (!inTauri()) return [];
  return invoke("get_dashboard_layout");
}

/** Saves the layout; what comes back is what was kept, with sizes in range. */
export async function setDashboardLayout(tiles: DashboardTile[]): Promise<DashboardTile[]> {
  if (!inTauri()) return tiles;
  return invoke("set_dashboard_layout", { tiles });
}

/** Hides or shows a widget's Connect card for one connector. Only the card is affected. */
export async function setWidgetPromptHidden(
  widgetId: string,
  connection: string,
  hidden: boolean,
): Promise<void> {
  if (!inTauri()) return;
  await invoke("set_widget_prompt_hidden", { widgetId, connection, hidden });
}

/** Where Interfacer's access to your calendars stands (macOS). */
export type CalendarAccess =
  "full-access" | "write-only" | "denied" | "restricted" | "not-determined" | "unsupported";

/** Whether Interfacer may read your calendars, without asking. */
export async function calendarAccessStatus(): Promise<CalendarAccess> {
  if (!inTauri()) return "unsupported";
  return invoke("calendar_access_status");
}

/**
 * Asks macOS to let Interfacer read your calendars. macOS shows its dialog the first time, and
 * lists Interfacer under Privacy & Security › Calendars from then on. Waits for the answer.
 */
export async function requestCalendarAccess(): Promise<CalendarAccess> {
  if (!inTauri()) return "unsupported";
  return invoke("request_calendar_access");
}

/** Opens System Settings at Privacy & Security › Calendars. */
export async function openCalendarPrivacySettings(): Promise<void> {
  if (!inTauri()) return;
  await invoke("open_calendar_privacy_settings");
}

/** Whether this page is the Home window. */
const inHome = () => location.hash === "#/home";

/** Keeps Home open while you sign in somewhere else, or lets it close again. */
export async function holdHome(hold: boolean): Promise<void> {
  if (inHome() && inTauri()) await invoke("home_hold", { hold });
}

/** Closes Home if this page is it (Escape pressed inside a widget). */
export async function escapeHome(): Promise<void> {
  if (inHome()) await closeHome();
}

/** Closes the Home window. */
export async function closeHome(): Promise<void> {
  if (inTauri()) await invoke("home_close");
}

/** The widgets the app can add for you (`STARTERS` in widgets.rs). */
export const STARTER_WIDGETS = [
  { id: "calendar", name: "Calendar" },
  { id: "active-projects", name: "Active projects" },
];

/**
 * Adds the example calendar and projects widgets, or only the one named. They still ask before
 * reading anything.
 */
export async function addStarterWidgets(only?: string): Promise<void> {
  if (inTauri()) await invoke("add_starter_widgets", only ? { only } : {});
}

/** A Claude Code session in the Code page's list (code_chats.rs). */
export interface CodeChatSummary {
  id: string;
  title: string;
  folder: string;
  project: string;
  branch: string | null;
  updated: string | null;
  /** Started somewhere other than the Claude desktop app. */
  fromTerminal: boolean;
}

export interface CodeChatEntry {
  role: "user" | "assistant" | "note";
  time: string | null;
  parts: Part[];
}

export interface CodeChatSession {
  summary: CodeChatSummary;
  entries: CodeChatEntry[];
  /** Where `entries` starts in the session; above 0 there are earlier ones. */
  start: number;
}

export type CodeChatTarget = "desktop" | "terminal";

export async function listCodeChats(): Promise<CodeChatSummary[]> {
  return inTauri() ? invoke("code_chats_list") : [];
}

/** The latest messages of a session, or those before `before`. */
export async function readCodeChat(id: string, before?: number): Promise<CodeChatSession> {
  if (!inTauri()) throw new Error("Code chats can only be read in the app.");
  return invoke("code_chats_read", { id, before: before ?? null });
}

export async function openCodeChat(id: string, target: CodeChatTarget): Promise<void> {
  if (inTauri()) await invoke("code_chats_open", { id, target });
}

export type CodeChatStatus = "busy" | "waiting" | "idle";

export interface CodeChatHit {
  id: string;
  snippet: string;
}

/** Sessions with a message holding every word of `query`. */
export async function searchCodeChats(query: string): Promise<CodeChatHit[]> {
  return inTauri() ? invoke("code_chats_search", { query }) : [];
}

/** What each running session is doing, by id. */
export async function codeChatStatuses(): Promise<Record<string, CodeChatStatus>> {
  return inTauri() ? invoke("code_chats_status") : {};
}

/** When each idle session last finished working, by id, in milliseconds. */
export async function codeChatsFinished(): Promise<Record<string, number>> {
  return inTauri() ? invoke("code_chats_finished") : {};
}

/** The finished sessions whose last reply asks you something, by id. */
export async function codeChatsAsking(): Promise<string[]> {
  return inTauri() ? invoke("code_chats_asking") : [];
}

export async function newCodeChat(folder: string, target: CodeChatTarget): Promise<void> {
  if (inTauri()) await invoke("code_chats_new", { folder, target });
}

/** What you've chosen for a code chat: kept by Interfacer, not in Claude Code's files. */
export interface CodeChatMark {
  pinned: boolean;
  /** The id of the project you added it to. */
  project?: string;
}

export async function codeChatMarks(): Promise<Record<string, CodeChatMark>> {
  return inTauri() ? invoke("code_chats_marks") : {};
}

export async function markCodeChat(id: string, mark: CodeChatMark): Promise<void> {
  if (inTauri()) await invoke("code_chats_mark", { id, mark });
}
