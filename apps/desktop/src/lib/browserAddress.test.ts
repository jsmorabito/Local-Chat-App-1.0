import { describe, expect, it } from "vitest";
import { pageAddress } from "./browserAddress";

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
