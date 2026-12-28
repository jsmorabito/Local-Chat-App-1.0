import { describe, expect, it } from "vitest";
import { parseProject, serializeProject } from "@local-chat/chat-format";
import { parseResource, webAddress, writeResource } from "./resources";

describe("a project's links", () => {
  it("takes web addresses only", () => {
    expect(webAddress("design.penpot.app/#/workspace?a=1")).toBe(
      "https://design.penpot.app/#/workspace?a=1",
    );
    for (const bad of ["", "javascript:alert(1)", "file:///etc/passwd", "penpot", "a b.com"])
      expect(webAddress(bad)).toBeNull();
  });

  it("keeps a title and address through a Markdown link", () => {
    const link = { url: webAddress("https://x.com/a(1)")!, title: "Screens [v2]" };
    expect(parseResource(writeResource(link))).toEqual({ url: link.url, title: "Screens  v2" });
    expect(parseResource("https://www.example.com/a")?.title).toBe("example.com");
  });

  it("takes a server on your own computer, or with a port", () => {
    expect(webAddress("localhost:9001/#/workspace")).toBe("http://localhost:9001/#/workspace");
    expect(webAddress("http://localhost:9001/")).toBe("http://localhost:9001/");
    expect(webAddress("penpot.example.com:9001/x")).toBe("https://penpot.example.com:9001/x");
    expect(webAddress("http://penpot/")).toBe("http://penpot/");
  });

  it("never writes over links it can't read", () => {
    const note = "---\nname: A\nresources:\n  - Penpot: https://a.com\n---\n";
    const { project } = parseProject(note, "a");
    const out = serializeProject({ ...project, resources: ["https://b.com"] }, note);
    expect(out).toContain("Penpot: https://a.com");
    expect(out).not.toContain("b.com");
  });

  it("leaves a value it can't read in the note", () => {
    const note = "---\nname: A\nresources:\n  a: b\n---\n";
    const { project } = parseProject(note, "a");
    expect(project.resources).toBeUndefined();
    expect(serializeProject({ ...project, description: "x" }, note)).toContain("a: b");
  });
});
