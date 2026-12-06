// The servers the app knows how to connect: the Discover tab in Settings › MCP, and the Connect
// card the assistant can offer in a chat. Rust reads the same JSON (`connections.rs`), so the
// assistant and the app always agree on what can be connected. Adding one only pre-fills the
// form or shows the card; nothing connects until the user says so.
import catalog from "./connectorCatalog.json";

/** What the Connect card asks for before connecting. */
export type CatalogNeeds =
  /** A folder, put into `args[arg]`. */
  | { type: "folder"; arg: number; label: string }
  /** A value the program needs in its environment (a file's path, say), kept in the keychain. */
  | {
      type: "env";
      env: string;
      label: string;
      placeholder?: string;
      /** Where to read how to get it, opened in the browser from the card. */
      helpUrl?: string;
      helpLabel?: string;
    }
  /**
   * A service that won't register apps by itself (Google): the user makes a sign-in client in its
   * console once and gives its ID and secret. `port` is the fixed port the client's redirect
   * address (`http://127.0.0.1:<port>/callback`) was registered with, and `scopes` what to ask for.
   */
  | {
      type: "oauth-client";
      scopes: string[];
      port: number;
      helpUrl?: string;
      helpLabel?: string;
    }
  /** The address of the user's own server, which differs for everyone (it becomes the `url`). */
  | { type: "url"; label: string; placeholder?: string }
  /** A secret sent as a header: `header: prefix + value`. Goes to the keychain, never the chat. */
  | {
      type: "token";
      header: string;
      prefix: string;
      label: string;
      /** Where the user makes the token, opened in the browser from the card. */
      createUrl?: string;
      createLabel?: string;
      /** Sign in with a short code instead (Rust runs it; see device_auth.rs). */
      device?: { clientId: string; codeUrl: string; tokenUrl: string; scope: string };
    };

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
  needs?: CatalogNeeds;
  /** The service's own website, where the card gets its icon (its server's address often has none). */
  site?: string;
  /** One line the Connect card shows under the field. */
  hint?: string;
  /** One account or workspace per connection, so it can be connected again under another name. */
  multiple?: boolean;
  /**
   * Set when a caller wants this service connected under its own name, such as a second Linear
   * for another workspace ("Linear (Fielder)"). The saved server then carries that name and is
   * found by it, not by the service's address.
   */
  instance?: string;
}

export const CONNECTOR_CATALOG: CatalogEntry[] = catalog as CatalogEntry[];

export function catalogEntry(id: string): CatalogEntry | undefined {
  return CONNECTOR_CATALOG.find((e) => e.id === id);
}

/** Whether a saved server looks like this catalog entry. */
export function matchesEntry(
  entry: CatalogEntry,
  server: { name: string; url?: string; command: string },
): boolean {
  // A named instance is found by its name alone, so a second one isn't taken for the first.
  if (entry.instance) return server.name.toLowerCase() === entry.instance.toLowerCase();
  // A service with one address is found by it. One the user types the address of, or a local
  // program, is found by its name.
  if (entry.kind === "url" && entry.url) return server.url === entry.url;
  return server.name.toLowerCase() === entry.name.toLowerCase();
}
