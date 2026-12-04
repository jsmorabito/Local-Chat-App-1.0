import { describe, expect, it } from "vitest";
import { CONNECTOR_CATALOG } from "./connectorCatalog";
import { INTEGRATIONS } from "./integrations";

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
