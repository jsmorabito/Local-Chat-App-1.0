import { describe, expect, it } from "vitest";
import { cleanLink, describeLink } from "./links";

describe("links", () => {
  it("cleans what was typed into an address", () => {
    expect(cleanLink("linear.app/team/issue/PRO-1/x")).toBe(
      "https://linear.app/team/issue/PRO-1/x",
    );
    expect(cleanLink(" http://localhost:3000/a ")).toBe("http://localhost:3000/a");
    expect(cleanLink("not a link")).toBeNull();
    expect(cleanLink("word")).toBeNull();
    expect(cleanLink("javascript://x.y")).toBeNull();
  });

  it("names Linear and GitHub issues and falls back to the site", () => {
    expect(describeLink("https://linear.app/acme/issue/pro-268/fix-it")).toMatchObject({
      label: "PRO-268",
      app: "Linear",
    });
    expect(describeLink("https://github.com/o/repo/pull/12")).toMatchObject({
      label: "repo#12",
      app: "GitHub",
    });
    expect(describeLink("https://www.example.com/a")).toMatchObject({
      label: "example.com",
      app: null,
    });
  });
});
