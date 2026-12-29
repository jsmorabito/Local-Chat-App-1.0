import { describe, expect, it } from "vitest";
import { addressFrom, parsePins, toggled, type Pin } from "./pins";

const chat: Pin = { kind: "chat", ref: "lib-1/a.md", title: "A", id: "x" };

describe("saved pins", () => {
  it("keeps the ones that are pins, once each", () => {
    const saved = [
      chat,
      { ...chat, title: "Again" },
      { kind: "note", ref: "n", title: "N" },
      { kind: "link", ref: "", title: "No address" },
      null,
      "text",
    ];
    expect(parsePins(saved)).toEqual([chat]);
    expect(parsePins(undefined)).toEqual([]);
  });

  it("pins something, and unpins it the second time", () => {
    const link: Pin = { kind: "link", ref: "https://example.com/", title: "Example" };
    expect(toggled([chat], link)).toEqual([chat, link]);
    expect(toggled([chat, link], link)).toEqual([chat]);
  });
});

describe("an address typed into the picker", () => {
  it("takes a web address, with or without https", () => {
    expect(addressFrom(" https://linear.app/x/issue/AB-1 ")).toBe(
      "https://linear.app/x/issue/AB-1",
    );
    expect(addressFrom("example.com/docs")).toBe("https://example.com/docs");
  });

  it("leaves words and other kinds of address for the search", () => {
    for (const typed of ["", "roadmap", "two words", "javascript:alert(1)", "file:///etc/hosts"]) {
      expect(addressFrom(typed), typed).toBeNull();
    }
  });
});
