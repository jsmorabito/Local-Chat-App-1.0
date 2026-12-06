// How the connectors list is organised (Settings › Integrations): connections to the same service
// under different names ("Linear (Fielder)", "Linear (Discourse Graphs)") sit together, each row
// says how it signs in, and the ones that need you are easy to find.
import type { McpServer } from "./backend";
import { CONNECTOR_CATALOG } from "./connectorCatalog";

/** The service's own name, without a qualifier: "Linear (Fielder)" is "Linear". */
export function baseName(name: string): string {
  return name.replace(/\s*[(\-–:].*$/, "").trim() || name.trim();
}

export interface ConnectorGroup {
  /** Stable for the list: the service's base name, or the server's id when it is alone. */
  key: string;
  /** The service's name, for the heading of a group of several. */
  label: string;
  servers: McpServer[];
}

/** The catalog entry a name is exactly, if it is one. */
const catalogNamed = (name: string) =>
  CONNECTOR_CATALOG.find((e) => e.name.toLowerCase() === name.trim().toLowerCase());

/**
 * What a server is grouped by: the service's name, so two accounts of it sit together. A name that
 * is itself a different catalog entry ("Google Calendar (local server)" next to "Google Calendar")
 * is another way to reach it, not another account, and stands alone.
 */
function groupKey(name: string): string {
  const exact = catalogNamed(name);
  const base = catalogNamed(baseName(name));
  if (exact && base && exact.id !== base.id) return `catalog:${exact.id}`;
  return baseName(name).toLowerCase();
}

/**
 * Servers in the order given, with those that share a service name gathered under the first of
 * them. A server on its own is a group of one, which the list shows as a plain row.
 */
export function groupConnectors(servers: McpServer[]): ConnectorGroup[] {
  const byBase = new Map<string, McpServer[]>();
  for (const s of servers) {
    const key = groupKey(s.name);
    byBase.set(key, [...(byBase.get(key) ?? []), s]);
  }
  const out: ConnectorGroup[] = [];
  const done = new Set<string>();
  for (const s of servers) {
    const key = groupKey(s.name);
    const members = byBase.get(key)!;
    if (members.length === 1) {
      out.push({ key: s.id, label: s.name, servers: [s] });
    } else if (!done.has(key)) {
      done.add(key);
      out.push({ key, label: baseName(members[0]!.name), servers: members });
    }
  }
  return out;
}

/** How the connector reaches its service, in a word, for the list's "Connects by" line. */
export function accessLabel(s: McpServer): string {
  if (!s.url) return "Local program";
  return (s.headerNames ?? []).length > 0 ? "Token" : "Sign-in";
}

/** Turned on, but not working or waiting for you to sign in. */
export function needsAttention(s: McpServer): boolean {
  return s.enabled && (s.status?.needsAuth === true || s.status?.state === "failed");
}

export function attentionCount(servers: McpServer[]): number {
  return servers.filter(needsAttention).length;
}
