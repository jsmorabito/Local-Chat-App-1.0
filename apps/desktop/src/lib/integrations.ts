// The optional features on Settings › Integrations: each is off until the user turns it on, and
// has a tile on the page and a page of its own. They are built in; this is a list, not an API.
import type { Settings } from "./backend";

export type IntegrationIcon = "vault" | "search" | "globe" | "terminal";

export interface Integration {
  id: string;
  name: string;
  /** One line on its tile. */
  summary: string;
  /** What it does, at the top of its page. */
  about: string;
  icon: IntegrationIcon;
  /** Its own website, where the app looks for a favicon. The drawn icon shows until one is found. */
  site?: string;
  enabled: (settings: Settings) => boolean;
}

export const INTEGRATIONS: Integration[] = [
  {
    id: "obsidian",
    name: "Obsidian",
    summary: "Open and edit your vault notes in the floating note",
    about:
      "Open notes from your Obsidian vaults in the floating note and edit them there. You choose which vaults the app may open, and the assistant can't read them.",
    icon: "vault",
    site: "https://obsidian.md",
    enabled: (s) => s.obsidian?.enabled ?? false,
  },
  {
    id: "web-search",
    name: "Web search",
    summary: "Let the assistant search the web through your own SearXNG",
    about:
      "The assistant can search the web through a SearXNG search engine that you run. It asks the first time a chat searches.",
    icon: "search",
    site: "https://docs.searxng.org",
    enabled: (s) => s.tools?.webSearch ?? false,
  },
  {
    id: "browser",
    name: "Browser",
    summary: "Let the assistant open and read web pages in a private browser",
    about:
      "The assistant can open and read pages in a private Ladybird browser with nothing of yours in it. It asks before it opens a page, and every time before it clicks or types.",
    icon: "globe",
    site: "https://ladybird.org",
    enabled: (s) => s.tools?.browser ?? false,
  },
  {
    id: "shell",
    name: "Shell commands",
    summary: "Let the assistant run commands you approve",
    about:
      "The assistant can run shell commands in one of your library folders. Each command is shown to you and runs only after you allow it.",
    icon: "terminal",
    enabled: (s) => s.tools?.shell ?? false,
  },
];

export function integration(id: string | undefined): Integration | undefined {
  return INTEGRATIONS.find((i) => i.id === id);
}
