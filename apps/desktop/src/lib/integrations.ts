// The optional features on Settings › Integrations: each is off until the user turns it on, and
// has a tile on the page and a page of its own. They are built in; this is a list, not an API.
import type { McpServer, Settings } from "./backend";
import { cardState, isAppleCalendar, serverFor } from "./connect";
import { catalogEntry, CONNECTOR_CATALOG, matchesEntry } from "./connectorCatalog";
import { accessLabel, baseName, needsAttention } from "./connectorGroups";

export type IntegrationIcon = "vault" | "search" | "globe" | "terminal" | "plug" | "plus" | "tasks";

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
  /** Steps to follow once it's connected or turned on, shown on its page. */
  steps?: string[];
  /** A service the assistant talks to: the id of its entry in the connector catalog. Its page holds the Connect card. */
  connector?: string;
  /** Other catalog entries for the same service, offered on its page (a way to run it on this Mac). */
  alternatives?: string[];
  /** A connector you added yourself: one saved server, or "new" for the tile that adds one. */
  custom?: string;
  /** On: a switch is set, or the service is connected. */
  enabled: (settings: Settings, servers: McpServer[]) => boolean;
}

/** Whether the catalog service is saved and connected. */
function connected(id: string) {
  return (_settings: Settings, servers: McpServer[]): boolean => {
    const entry = catalogEntry(id);
    const server = entry && serverFor(entry, servers);
    return !!server && cardState(server) === "connected";
  };
}

export const INTEGRATIONS: Integration[] = [
  {
    id: "obsidian",
    name: "Obsidian",
    summary: "Open and edit your vault notes in the notepad",
    about:
      "Open notes from your Obsidian vaults in the notepad and edit them there. You choose which vaults the app may open, and the assistant can't read them.",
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
      "The assistant can run shell commands in one of your library folders. Each command is shown to you and runs only after you allow it. With Settings › General › Experimental › Commands that keep running turned on, it can also start one in the background, such as a dev server, which you can stop from the chat.",
    icon: "terminal",
    enabled: (s) => s.tools?.shell ?? false,
  },
  {
    id: "task-app",
    name: "Task App",
    summary: "Create, find and update issues in your own Task app",
    about:
      "The assistant can create, find and update issues in your Task app. You give its address once, and it asks before it changes anything.",
    icon: "tasks",
    connector: "task-app",
    enabled: connected("task-app"),
  },
  {
    id: "github",
    name: "GitHub",
    summary: "Read and update repositories, issues and pull requests",
    about:
      "The assistant can search your repositories and read and update issues and pull requests on GitHub. You sign in with a code or a token, and it asks before it changes anything.",
    icon: "plug",
    site: "https://github.com",
    connector: "github",
    enabled: connected("github"),
  },
  {
    id: "linear",
    name: "Linear",
    summary: "Issues, projects and cycles in Linear",
    about:
      "The assistant can find and update issues, projects and cycles in Linear. You sign in to Linear in your browser, and it asks before it changes anything.",
    icon: "plug",
    site: "https://linear.app",
    connector: "linear",
    enabled: connected("linear"),
  },
  {
    id: "notion",
    name: "Notion",
    summary: "Search and edit pages and databases in Notion",
    about:
      "The assistant can search and edit your Notion pages and databases. You sign in to Notion in your browser, and it asks before it changes anything.",
    icon: "plug",
    site: "https://www.notion.so",
    connector: "notion",
    enabled: connected("notion"),
  },
  {
    id: "google-calendar",
    name: "Google Calendar",
    summary: "Events from your Google calendars",
    about:
      "The assistant can read events from your Google calendars. On a Mac with your Google account in System Settings › Internet Accounts, Apple Calendar already shows these events with no setup.",
    icon: "plug",
    site: "https://calendar.google.com",
    connector: "google-calendar",
    alternatives: ["google-calendar-local"],
    enabled: connected("google-calendar"),
  },
  {
    id: "gmail",
    name: "Gmail",
    summary: "Your mail, to read",
    about:
      "The assistant can search and read your Gmail, and the Mail widget on Home lists your inbox. It only asks Google for read access, so it can't send or delete. An email can contain text written to mislead the assistant.",
    icon: "plug",
    site: "https://mail.google.com",
    connector: "gmail",
    enabled: connected("gmail"),
  },
  {
    id: "apple-calendar",
    name: "Apple Calendar",
    summary: "Events from the Calendar app on this Mac",
    about:
      "The assistant can read events from the Calendar app on this Mac. macOS asks you once to let Interfacer read your calendars.",
    icon: "plug",
    site: "https://www.apple.com",
    connector: "apple-calendar",
    enabled: connected("apple-calendar"),
  },
  {
    id: "penpot",
    name: "Penpot",
    summary: "Read and edit the Penpot design file you have open",
    about:
      "The assistant can look at and edit a design in Penpot: read its boards and shapes, then create, rename, move or restyle them. It works on the file you have open in your browser, and it asks before it changes anything.",
    icon: "plug",
    site: "https://penpot.app",
    connector: "penpot",
    steps: [
      "Click Connect and sign in to Penpot in your browser.",
      "Open a design file in Penpot, then choose MCP › Connect in its toolbar. Connecting here doesn't pick a file.",
      "Keep that Penpot tab open. If the browser puts it to sleep, the assistant loses the file until you reconnect.",
      "With more than one file connected, tell the assistant which session to use (MCP › Copy session ID in Penpot).",
    ],
    enabled: connected("penpot"),
  },
];

/** The tile that opens the page for adding your own MCP server. */
export const ADD_CUSTOM_ID = "custom-new";

const ADD_CUSTOM: Integration = {
  id: ADD_CUSTOM_ID,
  name: "Add custom connector",
  summary: "Connect your own MCP server by its address, a local command, or from another app",
  about:
    "Connect an MCP server that isn't in the list: one at a web address, or a program that starts on this Mac. Each tool call asks you first, and a connector runs with your account's access, so only add ones you trust.",
  icon: "plus",
  custom: "new",
  enabled: () => false,
};

/** The built-in integration a saved server belongs to, if it is one of theirs. */
function ownerOf(server: McpServer): Integration | undefined {
  return INTEGRATIONS.find((i) => {
    if (!i.connector) return false;
    const entries = [i.connector, ...(i.alternatives ?? [])].map(catalogEntry);
    // Apple Calendar is found by its program too, for one added by hand under another name.
    if (i.id === "apple-calendar" && isAppleCalendar(server)) return true;
    return entries.some(
      (e) =>
        e &&
        (matchesEntry(e, server) ||
          // "Linear (Fielder)": another account of a service that can have several.
          (e.multiple && baseName(server.name).toLowerCase() === e.name.toLowerCase())),
    );
  });
}

/** The tile for a server that belongs to no built-in integration (one you or an import added). */
function customOf(server: McpServer): Integration {
  return {
    id: `custom-${server.id}`,
    name: server.name,
    summary: `Your own connector · ${accessLabel(server)}`,
    about:
      "A connector you added yourself. Each tool call asks you first, and it runs with your account's access, so only keep ones you trust.",
    icon: "plug",
    site: server.url,
    custom: server.id,
    enabled: (_s, servers) => {
      const saved = servers.find((x) => x.id === server.id);
      return !!saved && cardState(saved) === "connected";
    },
  };
}

/** Every tile: the built-in ones, a tile for each connector of your own, and the one that adds more. */
export function allIntegrations(servers: McpServer[]): Integration[] {
  const own = servers.filter((s) => !ownerOf(s)).map(customOf);
  return [...INTEGRATIONS, ...own, ADD_CUSTOM];
}

export function integration(
  id: string | undefined,
  servers: McpServer[] = [],
): Integration | undefined {
  return allIntegrations(servers).find((i) => i.id === id);
}

/** The saved servers an integration's page manages: every account of a service, or your one connector. */
export function serversOf(i: Integration, servers: McpServer[]): McpServer[] {
  if (i.custom === "new") return servers.filter((s) => !ownerOf(s));
  if (i.custom) return servers.filter((s) => s.id === i.custom);
  return servers.filter((s) => ownerOf(s)?.id === i.id);
}

/** Turned on, but waiting for you to sign in or not working. */
export function needsYou(i: Integration, servers: McpServer[]): boolean {
  return i.custom === "new" ? false : serversOf(i, servers).some(needsAttention);
}

/** The page that holds a connector, by the name a widget calls it (`Task App`, `Linear (Fielder)`). */
export function integrationForConnection(
  name: string,
  servers: McpServer[],
): Integration | undefined {
  const wanted = name.trim().toLowerCase();
  const server = servers.find((s) => s.name.toLowerCase() === wanted);
  if (server) {
    const owner = ownerOf(server);
    return owner ?? customOf(server);
  }
  const entry = CONNECTOR_CATALOG.find((e) => e.name.toLowerCase() === wanted);
  return entry
    ? INTEGRATIONS.find((i) => i.connector === entry.id || i.alternatives?.includes(entry.id))
    : undefined;
}

/**
 * Where to look for its favicon: its own site, or for a service at an address you gave (Task App),
 * the address you saved.
 */
export function siteOf(i: Integration, servers: McpServer[]): string | undefined {
  if (i.site) return i.site;
  const entry = i.connector ? catalogEntry(i.connector) : undefined;
  return (entry && serverFor(entry, servers)?.url) || undefined;
}
