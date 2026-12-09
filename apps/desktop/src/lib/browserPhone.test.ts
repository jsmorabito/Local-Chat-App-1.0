// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { savePhone, savedPhone, siteOf } from "./browserPhone";

describe("browserPhone", () => {
  beforeEach(() => localStorage.clear());

  it("names a site by its host without www", () => {
    expect(siteOf("https://www.Example.com/a?b=1")).toBe("example.com");
    expect(siteOf("https://duckduckgo.com/?q=x")).toBe("duckduckgo.com");
    expect(siteOf("not an address")).toBeNull();
    expect(siteOf("about:blank")).toBeNull();
  });

  it("remembers a choice per site", () => {
    expect(savedPhone("duckduckgo.com")).toBeNull();
    savePhone("duckduckgo.com", true);
    savePhone("google.com", false);
    expect(savedPhone("duckduckgo.com")).toBe(true);
    expect(savedPhone("google.com")).toBe(false);
    expect(savedPhone(null)).toBeNull();
  });

  it("ignores a damaged store", () => {
    localStorage.setItem("local-chat.browser-phone-sites", "[1,2");
    expect(savedPhone("a.com")).toBeNull();
    savePhone("a.com", true);
    expect(savedPhone("a.com")).toBe(true);
    localStorage.setItem("local-chat.browser-phone-sites", JSON.stringify({ a: "yes", b: true }));
    expect(savedPhone("a")).toBeNull();
    expect(savedPhone("b")).toBe(true);
  });
});
