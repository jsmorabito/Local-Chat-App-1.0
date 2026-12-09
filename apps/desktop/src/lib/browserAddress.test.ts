import { describe, expect, it } from "vitest";
import { looksLocal, pageAddress } from "./browserAddress";

describe("pageAddress", () => {
  it("keeps a full address as typed", () => {
    expect(pageAddress(" https://example.com/a?b=1 ")).toBe("https://example.com/a?b=1");
    expect(pageAddress("http://example.com")).toBe("http://example.com");
  });

  it("puts https in front of a bare name", () => {
    expect(pageAddress("example.com")).toBe("https://example.com");
    expect(pageAddress("docs.example.co.uk/path#top")).toBe("https://docs.example.co.uk/path#top");
    expect(pageAddress("example.com:8080/x")).toBe("https://example.com:8080/x");
  });

  it("does not turn other text into an address", () => {
    expect(pageAddress("")).toBeNull();
    expect(pageAddress("cats")).toBeNull();
    expect(pageAddress("how do cats purr.com")).toBeNull();
    expect(pageAddress("javascript:alert(1)")).toBeNull();
    expect(pageAddress("file:///etc/passwd")).toBeNull();
    expect(pageAddress("mailto:a@b.com")).toBeNull();
  });
});

describe("looksLocal", () => {
  it("spots places on this computer or network without a dotted name", () => {
    expect(looksLocal("localhost")).toBe(true);
    expect(looksLocal("localhost:3000/app")).toBe(true);
    expect(looksLocal("intranet:8080")).toBe(true);
    expect(looksLocal("nas:5000/files")).toBe(true);
  });

  it("leaves words, addresses and searches alone", () => {
    expect(looksLocal("cats")).toBe(false);
    expect(looksLocal("example.com:8080")).toBe(false);
    expect(looksLocal("localhost is a word")).toBe(false);
    expect(looksLocal("rust: a language")).toBe(false);
    expect(looksLocal("")).toBe(false);
  });
});
