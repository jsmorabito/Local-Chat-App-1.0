import { describe, expect, it } from "vitest";
import { toneOf } from "./tone";

describe("toneOf", () => {
  it("wants dark text on pale colours and light text on deep ones", () => {
    expect(toneOf("#ffffff")).toBe("light");
    expect(toneOf("#f5f5dc")).toBe("light");
    expect(toneOf("#000000")).toBe("dark");
    expect(toneOf("#1f2021")).toBe("dark");
    expect(toneOf("#2a2a8f")).toBe("dark");
  });
});
