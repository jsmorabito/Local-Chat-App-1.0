// The Connect card's logic (in-chat connections): which tool calls show a card, the server a
// card adds, and how the chat continues once it's connected. The card itself is
// ConnectCard.svelte; Rust decides whether an offer may be shown at all (connections.rs).
import type { Message, ToolPart } from "@local-chat/chat-format";
import {
  requestCalendarAccess,
  type CalendarAccess,
  type McpServer,
  type McpServerInput,
  type OAuthClient,
} from "./backend";
import { catalogEntry, matchesEntry, type CatalogEntry } from "./connectorCatalog";

export const OFFER_TOOL = "offer_connection";

export interface Offer {
  entry: CatalogEntry;
  /** What connecting would let the assistant do, in its words. */
  reason: string | null;
}

/** The Connect card a tool call shows: only an offer Rust accepted, for a service it knows. */
export function offerOf(part: ToolPart): Offer | null {
  if (part.name !== OFFER_TOOL || part.meta.status !== "ok") return null;
  const input = (part.input ?? {}) as Record<string, unknown>;
  const entry = typeof input.id === "string" ? catalogEntry(input.id) : undefined;
  if (!entry) return null;
  const reason =
    typeof input.reason === "string" && input.reason.trim() ? input.reason.trim() : null;
  return { entry, reason };
}

/** The server a card added before (or one the user added in Settings), if any. */
export function serverFor(entry: CatalogEntry, servers: McpServer[]): McpServer | undefined {
  return servers.find((s) => matchesEntry(entry, s));
}

/** What the card asks Rust to add, with what the user filled in (a folder or a token). */
export function serverInput(entry: CatalogEntry, value: string): McpServerInput {
  const filled = value.trim();
  if (entry.kind === "url") {
    const needs = entry.needs;
    return {
      name: entry.instance ?? entry.name,
      url: needs?.type === "url" ? filled : (entry.url ?? null),
      ...(needs?.type === "token" && filled
        ? { headers: { [needs.header]: `${needs.prefix}${filled}` } }
        : {}),
    };
  }
  const args = [...(entry.args ?? [])];
  if (entry.needs?.type === "folder" && filled) args[entry.needs.arg] = filled;
  return {
    name: entry.instance ?? entry.name,
    command: entry.command ?? "",
    args,
    ...(entry.needs?.type === "env" && filled ? { env: { [entry.needs.env]: filled } } : {}),
  };
}

/**
 * The service signs in with a short code in the browser (GitHub), once the app is registered
 * with it; until then the card asks for a token.
 */
export function usesDevice(entry: CatalogEntry): boolean {
  return entry.needs?.type === "token" && !!entry.needs.device?.clientId.trim();
}

/** The card can't connect until its field is filled in (none for a code sign-in). */
export function ready(entry: CatalogEntry, value: string, pasting = false, secret = ""): boolean {
  if (usesDevice(entry) && !pasting) return true;
  // A client you made needs both its ID and its secret.
  if (entry.needs?.type === "oauth-client") return value.trim() !== "" && secret.trim() !== "";
  // An address has to look like one, so a stray word isn't saved as a server.
  if (entry.needs?.type === "url") return /^https?:\/\/\S+$/i.test(value.trim());
  return !entry.needs || value.trim().length > 0;
}

/** The sign-in client to use for an entry that asks for one, from what the user filled in. */
export function oauthClient(
  entry: CatalogEntry,
  clientId: string,
  clientSecret: string,
): OAuthClient | undefined {
  const needs = entry.needs;
  if (needs?.type !== "oauth-client") return undefined;
  return {
    clientId: clientId.trim(),
    ...(clientSecret.trim() ? { clientSecret: clientSecret.trim() } : {}),
    scopes: needs.scopes,
    port: needs.port,
  };
}

/** Where a server stands, as the card shows it. */
export type CardState = "connected" | "needs-sign-in" | "failed" | "connecting" | "off";

export function cardState(server: McpServer): CardState {
  if (!server.enabled) return "off";
  const s = server.status;
  if (!s) return "connecting";
  if (s.needsAuth) return "needs-sign-in";
  if (s.state === "connected") return "connected";
  if (s.state === "failed") return "failed";
  if (s.state === "disabled") return "off";
  return "connecting";
}

/** The message the chat sends by itself once the user connected from a card. */
export function continueMessage(name: string): string {
  return `I connected ${name}. Go ahead with what I asked.`;
}

/**
 * Whether connecting from the card in message `index` should carry the chat on: only while the
 * user hasn't written anything after it (then they've moved on, and their request isn't re-run).
 */
export function mayContinue(messages: Pick<Message, "role">[], index: number): boolean {
  return (
    index >= 0 &&
    index < messages.length &&
    !messages.slice(index + 1).some((m) => m.role === "user")
  );
}

/** What to say when macOS won't let Local Chat read the calendars. */
export const CALENDAR_DENIED =
  "Local Chat isn't allowed to read your calendars. Turn it on in System Settings › Privacy & Security › Calendars, then try again.";

/** Apple Calendar reads the Mac's calendars, which macOS only allows once Local Chat has asked. */
export const usesCalendar = (entry: { id: string }) => entry.id === "apple-calendar";

/** Whether a saved connector is Apple Calendar (started from the catalog entry, or by hand). */
export function isAppleCalendar(server: Pick<McpServer, "name" | "args">): boolean {
  return (
    server.name.trim().toLowerCase() === "apple calendar" ||
    (server.args ?? []).some((a) => a.includes("mcp-server-apple-events"))
  );
}

/**
 * Asks macOS for access to the calendars (it shows its dialog the first time) and says whether
 * Local Chat has it. Where there is nothing to ask (not a Mac), carries on and lets the connector
 * say what is wrong.
 */
export async function calendarAccessGranted(): Promise<boolean> {
  const answer = await requestCalendarAccess();
  return answer === "full-access" || answer === "unsupported";
}

/** What to tell the user about where calendar access stands, or null when nothing is wrong. */
export function calendarAccessNote(status: CalendarAccess | null): string | null {
  switch (status) {
    case "not-determined":
      return "Local Chat hasn't asked macOS to read your calendars yet, so Apple Calendar can't show any events.";
    case "denied":
      return "macOS isn't letting Local Chat read your calendars. Turn it on in Privacy & Security › Calendars.";
    case "restricted":
      return "Calendar access is restricted on this Mac, so Local Chat can't read your calendars.";
    case "write-only":
      return "Local Chat can add calendar events but not read them. Turn on full access in Privacy & Security › Calendars.";
    default:
      return null;
  }
}
