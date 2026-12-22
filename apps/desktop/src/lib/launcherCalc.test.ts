import { describe, expect, it } from "vitest";
import { calculate, evaluate, needsRates } from "./launcherCalc";

describe("launcher calculator", () => {
  it("does sums with the usual order", () => {
    expect(evaluate("2 + 3 * 4")).toBe(14);
    expect(evaluate("(2 + 3) * 4")).toBe(20);
    expect(evaluate("2^3^2")).toBe(512);
    expect(evaluate("-2^2")).toBe(-4);
    expect(evaluate("1,000 x 3")).toBe(3000);
    expect(calculate("0.1 + 0.2")?.copy).toBe("0.3");
  });

  it("does percentages", () => {
    expect(calculate("18% of 240")?.copy).toBe("43.2");
    expect(calculate("200 + 10%")?.copy).toBe("220");
    expect(calculate("200 - 10%")?.copy).toBe("180");
  });

  it("converts units and temperatures", () => {
    expect(calculate("5 km in mi")?.label).toBe("= 3.10685596119 mi");
    expect(calculate("2 hours to min")?.copy).toBe("120");
    expect(calculate("100 c in f")?.label).toBe("= 212 °F");
    expect(calculate("5 km in kg")).toBeNull();
  });

  it("converts currency only once it has rates", () => {
    expect(needsRates("$20 to eur")).toBe(true);
    expect(needsRates("5 km in mi")).toBe(false);
    expect(calculate("$20 to eur")).toBeNull();
    expect(calculate("20 usd to eur", { EUR: 1, USD: 1.25 })?.label).toBe("= 16.00 EUR");
  });

  it("keeps large whole numbers exact", () => {
    expect(calculate("9999999*9999999")?.copy).toBe("99999980000001");
  });

  it("reads pounds as money beside money, and degree signs", () => {
    const rates = { EUR: 1, GBP: 0.8 };
    expect(calculate("20 pounds to euros", rates)?.copy).toBe("25.00");
    expect(calculate("20 eur to pounds", rates)?.copy).toBe("16.00");
    expect(calculate("100 °F to °C")?.label).toBe("= 37.7777777778 °C");
  });

  it("says nothing about words, lone numbers, dates and broken sums", () => {
    for (const text of [
      "slack",
      "2026",
      "2026-12-22",
      "1/",
      "3 + cats",
      "1/0",
      "log in",
      "0x10",
      "12/22/2026",
      "555-1234",
    ]) {
      expect(calculate(text), text).toBeNull();
    }
  });
});
