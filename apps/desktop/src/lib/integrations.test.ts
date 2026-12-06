import { describe, expect, it } from "vitest";
import { CONNECTOR_CATALOG } from "./connectorCatalog";
import type { McpServer } from "./backend";
import {
  ADD_CUSTOM_ID,
  allIntegrations,
  INTEGRATIONS,
  integration,
  integrationForConnection,
  needsYou,
  serversOf,
} from "./integrations";

describe("integrations", () => {
  it("has a tile for every connector in the catalog, except the local Google alternative", () => {
    const ids = new Set(INTEGRATIONS.map((i) => i.connector).filter(Boolean));
    for (const entry of CONNECTOR_CATALOG) {
      if (entry.id === "google-calendar-local") continue;
      expect(ids.has(entry.id), entry.id).toBe(true);
    }
  });

  it("gives each integration a unique id", () => {
    const ids = INTEGRATIONS.map((i) => i.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("connectors on the Integrations page", () => {
  const server = (name: string, over: Partial<McpServer> = {}): McpServer => ({
    id: `id-${name}`,
    name,
    command: "",
    args: [],
    envNames: [],
    url: "https://example.com/mcp",
    enabled: true,
    status: { id: `id-${name}`, name, state: "connected", tools: [] },
    ...over,
  });
  const linear = (name: string) => server(name, { url: "https://mcp.linear.app/mcp" });
  const ids = (servers: McpServer[]) => allIntegrations(servers).map((i) => i.id);

  it("has a page for every catalog entry: a tile, or a way to reach a service on its tile", () => {
    const reachable = new Set(
      INTEGRATIONS.flatMap((i) => [i.connector, ...(i.alternatives ?? [])]).filter(Boolean),
    );
    for (const entry of CONNECTOR_CATALOG) expect(reachable.has(entry.id), entry.id).toBe(true);
  });

  it("always ends with the tile that adds your own connector", () => {
    expect(allIntegrations([]).at(-1)).toMatchObject({
      id: ADD_CUSTOM_ID,
      name: "Add custom connector",
    });
  });

  it("keeps every account of a service on its tile, and the local alternative on Google Calendar's", () => {
    const servers = [
      linear("Linear (Fielder)"),
      linear("Linear (Discourse Graphs)"),
      server("Google Calendar (local server)", { url: undefined, command: "npx" }),
    ];
    expect(ids(servers).filter((id) => id.startsWith("custom-") && id !== ADD_CUSTOM_ID)).toEqual(
      [],
    );
    expect(serversOf(integration("linear")!, servers).map((s) => s.name)).toEqual([
      "Linear (Fielder)",
      "Linear (Discourse Graphs)",
    ]);
    expect(serversOf(integration("google-calendar")!, servers).map((s) => s.name)).toEqual([
      "Google Calendar (local server)",
    ]);
  });

  it("finds an Apple Calendar added by hand under another name", () => {
    const hand = server("My calendar", {
      url: undefined,
      command: "npx",
      args: ["-y", "mcp-server-apple-events"],
    });
    expect(serversOf(integration("apple-calendar")!, [hand])).toEqual([hand]);
  });

  it("gives a connector that is none of those a tile and a page of its own", () => {
    const mine = server("Mine");
    const servers = [linear("Linear"), mine];
    expect(ids(servers)).toContain("custom-id-Mine");
    const page = integration("custom-id-Mine", servers)!;
    expect(page.name).toBe("Mine");
    expect(serversOf(page, servers)).toEqual([mine]);
    expect(page.enabled({} as never, servers)).toBe(true);
    // The Add tile lists the ones that belong to no service, and not Linear's.
    expect(serversOf(integration(ADD_CUSTOM_ID)!, servers)).toEqual([mine]);
    // Gone once it is removed.
    expect(integration("custom-id-Mine", [linear("Linear")])).toBeUndefined();
  });

  it("says which need you: signed out or not working, only when on", () => {
    const signedOut = linear("Linear");
    signedOut.status = { id: "x", name: "Linear", state: "failed", needsAuth: true, tools: [] };
    expect(needsYou(integration("linear")!, [signedOut])).toBe(true);
    expect(needsYou(integration("linear")!, [{ ...signedOut, enabled: false }])).toBe(false);
    expect(needsYou(integration("linear")!, [linear("Linear")])).toBe(false);
    expect(needsYou(integration("notion")!, [signedOut])).toBe(false);
    expect(needsYou(integration(ADD_CUSTOM_ID)!, [signedOut])).toBe(false);
  });

  it("finds the page for the name a widget calls a connector", () => {
    const servers = [linear("Linear (Fielder)"), server("Mine")];
    expect(integrationForConnection("Linear (Fielder)", servers)?.id).toBe("linear");
    expect(integrationForConnection("mine", servers)?.id).toBe("custom-id-Mine");
    // Not saved yet: the catalog's page to connect it.
    expect(integrationForConnection("Notion", [])?.id).toBe("notion");
    expect(integrationForConnection("Nothing", [])).toBeUndefined();
  });
});
