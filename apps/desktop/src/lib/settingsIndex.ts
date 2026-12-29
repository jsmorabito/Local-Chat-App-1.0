// What the Settings search looks through: each setting, the page it is on, and other words you
// might type for it. Add a line here when a setting is added.
export interface SettingEntry {
  label: string;
  section: string;
  /** Sub-page, for an integration. */
  item?: string;
  /** The page's name, shown beside the result. */
  page: string;
  /** Other words people use for it. */
  words?: string;
}

export const SETTINGS_INDEX: SettingEntry[] = [
  { label: "Theme", section: "general", page: "General", words: "dark light appearance color" },
  { label: "Math formulas", section: "general", page: "General", words: "tex latex" },
  { label: "Mermaid diagrams", section: "general", page: "General", words: "draw chart" },
  { label: "Check for updates", section: "general", page: "General", words: "version upgrade" },
  { label: "Menu bar icon", section: "general", page: "General", words: "tray status" },
  {
    label: "Merge title bar",
    section: "general",
    page: "General",
    words: "linux window buttons traffic lights",
  },
  { label: "Suggest a task", section: "general", page: "General", words: "experimental card" },
  {
    label: "Scheduled tasks",
    section: "general",
    page: "General",
    words: "experimental beta cron",
  },
  {
    label: "Helpers for side tasks",
    section: "general",
    page: "General",
    words: "experimental beta subagents delegate",
  },
  {
    label: "Load connector tools on demand",
    section: "general",
    page: "General",
    words: "tools connectors mcp speed context tokens slow",
  },
  {
    label: "Summarize long chats",
    section: "general",
    page: "General",
    words: "experimental beta compaction context",
  },
  {
    label: "Commands that keep running",
    section: "general",
    page: "General",
    words: "experimental beta background process dev server",
  },
  {
    label: "Always allow for commands",
    section: "general",
    page: "General",
    words: "experimental beta approval pattern",
  },
  {
    label: "Code chats",
    section: "general",
    page: "General",
    words: "experimental claude code sessions terminal",
  },
  {
    label: "Open code chats in",
    section: "general",
    page: "General",
    words: "experimental claude app desktop terminal default",
  },
  { label: "Dashboard", section: "general", page: "General", words: "experimental widgets hide" },
  {
    label: "Channels",
    section: "general",
    page: "General",
    words: "experimental everything hide sidebar",
  },
  {
    label: "Default system prompt",
    section: "general",
    page: "General",
    words: "instructions custom",
  },
  {
    label: "Hide secrets before sending",
    section: "general",
    page: "General",
    words: "redact privacy keys tokens cards",
  },
  { label: "Agent folder", section: "libraries", page: "Libraries", words: "instructions" },
  { label: "Reports folder", section: "libraries", page: "Libraries", words: "files output" },
  { label: "Chat folders", section: "libraries", page: "Libraries", words: "library save" },
  { label: "Vaults", section: "libraries", page: "Libraries", words: "obsidian notes" },
  { label: "Providers", section: "providers", page: "Models", words: "api key model openai" },
  { label: "API keys", section: "providers", page: "Models", words: "keychain secret" },
  {
    label: "Check setup",
    section: "general",
    page: "General",
    words: "doctor diagnose problems troubleshoot health report test connection",
  },
  {
    label: "Usage",
    section: "usage",
    page: "Usage",
    words: "tokens calls insights spend log statistics claude plan limits quota",
  },
  {
    label: "Skills",
    section: "skills",
    page: "Skills",
    words: "instructions prompts new skill create SKILL.md",
  },
  {
    label: "Starting permission mode",
    section: "permissions",
    page: "Permissions",
    words: "manual accept edits plan auto bypass",
  },
  {
    label: "Auto mode reviewer",
    section: "permissions",
    page: "Permissions",
    words: "provider model approve",
  },
  { label: "Web search", section: "integrations", item: "web-search", page: "Integrations" },
  {
    label: "Browser",
    section: "integrations",
    item: "browser",
    page: "Integrations",
    words: "ladybird webdriver pane",
  },
  {
    label: "Shell commands",
    section: "integrations",
    item: "shell",
    page: "Integrations",
    words: "terminal run",
  },
  { label: "Obsidian", section: "integrations", item: "obsidian", page: "Integrations" },
  {
    label: "Connectors",
    section: "integrations",
    page: "Integrations",
    words: "mcp linear slack servers",
  },
  { label: "Widgets", section: "widgets", page: "Widgets", words: "access tools" },
  {
    label: "Launcher shortcut",
    section: "launcher",
    page: "Launcher",
    words: "hotkey keyboard apps",
  },
  { label: "File search", section: "launcher", page: "Launcher", words: "files home spotlight" },
  { label: "Quicklinks", section: "launcher", page: "Launcher", words: "keyword github linear" },
  {
    label: "Floating window shortcut",
    section: "floating",
    page: "Floating window",
    words: "hotkey keyboard panel",
  },
  { label: "New task", section: "floating", page: "Floating window", words: "task connector" },
  {
    label: "Sync checklist with Task App",
    section: "floating",
    page: "Floating window",
    words: "checklist task app",
  },
  {
    label: "Hold to talk",
    section: "voice",
    page: "Voice",
    words: "dictation microphone key",
  },
  { label: "Quick action", section: "voice", page: "Voice", words: "send automatically" },
  { label: "Speech to text", section: "voice", page: "Voice", words: "whisper transcription" },
];

/** The entries that match every word you typed, in the order they appear in the index. */
export function searchSettings(query: string): SettingEntry[] {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return [];
  return SETTINGS_INDEX.filter((e) => {
    const text = `${e.label} ${e.page} ${e.words ?? ""}`.toLowerCase();
    return terms.every((t) => text.includes(t));
  });
}
