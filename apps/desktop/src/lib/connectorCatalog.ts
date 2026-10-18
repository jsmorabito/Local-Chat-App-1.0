/** Servers the Discover tab offers. Adding one only pre-fills the form; nothing connects until saved. */
export interface CatalogEntry {
  id: string;
  name: string;
  description: string;
  kind: "url" | "command";
  url?: string;
  command?: string;
  args?: string[];
  /** Shown above the form when the entry needs something from the user first. */
  note?: string;
}

export const CONNECTOR_CATALOG: CatalogEntry[] = [
  {
    id: "task-app",
    name: "Task App",
    description: "Create, find and update issues in your own Task app.",
    kind: "command",
    command: "pnpm",
    args: ["--silent", "--dir", "/Users/you/Task-App-1.0", "mcp"],
    note: "Change the folder in the arguments to where Task-App-1.0 lives, and start its database first (pnpm db:up).",
  },
  {
    id: "linear",
    name: "Linear",
    description: "Issues, projects and cycles in Linear.",
    kind: "url",
    url: "https://mcp.linear.app/mcp",
  },
  {
    id: "notion",
    name: "Notion",
    description: "Search and edit pages and databases in Notion.",
    kind: "url",
    url: "https://mcp.notion.com/mcp",
  },
  {
    id: "github",
    name: "GitHub",
    description: "Repositories, issues and pull requests.",
    kind: "url",
    url: "https://api.githubcopilot.com/mcp/",
    note: "Needs a personal access token: add the header Authorization: Bearer <token>.",
  },
];

/** Whether a saved server looks like this catalog entry. */
export function matchesEntry(
  entry: CatalogEntry,
  server: { name: string; url?: string; command: string },
): boolean {
  if (entry.kind === "url") return server.url === entry.url;
  return server.name.toLowerCase() === entry.name.toLowerCase();
}
