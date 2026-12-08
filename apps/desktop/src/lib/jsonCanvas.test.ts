import { describe, expect, it } from "vitest";
import {
  EMPTY_CANVAS,
  START_SIZE,
  addImage,
  addText,
  fitSize,
  isImageNode,
  mergeCanvases,
  parseCanvas,
  raise,
  removeNode,
  serializeCanvas,
  updateNode,
  type Canvas,
} from "./jsonCanvas";

const node = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  type: "text",
  x: 0,
  y: 0,
  width: 100,
  height: 50,
  text: id,
  ...over,
});
const canvas = (...ids: string[]): Canvas => ({ nodes: ids.map((i) => node(i)), edges: [] });

describe("parseCanvas", () => {
  it("reads an empty file as an empty canvas", () => {
    expect(parseCanvas("")).toEqual(EMPTY_CANVAS());
    expect(parseCanvas("  \n")).toEqual(EMPTY_CANVAS());
  });

  it("refuses text that isn't a canvas, so it is left alone", () => {
    expect(parseCanvas("not json")).toBeNull();
    expect(parseCanvas("[]")).toBeNull();
    expect(parseCanvas("null")).toBeNull();
  });

  it("keeps fields it doesn't know and drops malformed nodes", () => {
    const text = JSON.stringify({
      nodes: [
        { id: "a", type: "group", x: 1, y: 2, width: 3, height: 4, label: "Box", color: "3" },
        { id: "b", type: "text", x: "left", y: 0, width: 1, height: 1 },
        "junk",
      ],
      edges: [{ id: "e", fromNode: "a", toNode: "a" }],
      extra: true,
    });
    const parsed = parseCanvas(text)!;
    expect(parsed.nodes).toHaveLength(1);
    expect(parsed.nodes[0]).toMatchObject({ label: "Box", color: "3" });
    expect(parsed.extra).toBe(true);
    expect(parsed.edges).toHaveLength(1);
  });

  it("round-trips through the tab-indented form", () => {
    const c = canvas("a", "b");
    expect(parseCanvas(serializeCanvas(c))).toEqual(c);
    expect(serializeCanvas(c)).toContain('\n\t"nodes"');
  });
});

describe("adding", () => {
  it("shrinks big images to fit and keeps small ones as they are", () => {
    expect(fitSize(1800, 900)).toEqual({ width: START_SIZE, height: START_SIZE / 2 });
    expect(fitSize(100, 80)).toEqual({ width: 100, height: 80 });
    expect(fitSize(0, 0)).toEqual({ width: START_SIZE, height: START_SIZE });
  });

  it("adds an image node centered where asked, with its own id", () => {
    const { canvas: next, node: n } = addImage(
      EMPTY_CANVAS(),
      "Canvas/attachments/a.png",
      { width: 200, height: 100 },
      { x: 500, y: 300 },
    );
    expect(next.nodes).toEqual([n]);
    expect(n).toMatchObject({ type: "file", file: "Canvas/attachments/a.png", x: 400, y: 250 });
    expect(n.id).toMatch(/^[0-9a-f]{16}$/);
    expect(isImageNode(n)).toBe(true);
  });

  it("nudges a node that would land exactly on another", () => {
    const first = addText(EMPTY_CANVAS(), "one", { x: 0, y: 0 });
    const second = addText(first.canvas, "two", { x: 0, y: 0 });
    expect(second.node.x).toBeGreaterThan(first.node.x);
    expect(second.node.y).toBeGreaterThan(first.node.y);
  });

  it("only counts picture files as images", () => {
    expect(isImageNode(node("a", { type: "file", file: "Notes/a.md" }))).toBe(false);
    expect(isImageNode(node("a", { type: "file", file: "x/Photo.JPG" }))).toBe(true);
    expect(isImageNode(node("a"))).toBe(false);
  });
});

describe("editing", () => {
  it("changes only the named node, and never its id", () => {
    const next = updateNode(canvas("a", "b"), "a", { x: 9, id: "z" });
    expect(next.nodes[0]).toMatchObject({ id: "a", x: 9 });
    expect(next.nodes[1]).toMatchObject({ id: "b", x: 0 });
    const same = canvas("a");
    expect(updateNode(same, "missing", { x: 1 })).toBe(same);
  });

  it("removes a node and the edges that end at it", () => {
    const c: Canvas = {
      nodes: canvas("a", "b", "c").nodes,
      edges: [
        { id: "1", fromNode: "a", toNode: "b" },
        { id: "2", fromNode: "b", toNode: "c" },
      ],
    };
    const next = removeNode(c, "a");
    expect(next.nodes.map((n) => n.id)).toEqual(["b", "c"]);
    expect(next.edges.map((e) => e.id)).toEqual(["2"]);
  });

  it("raises a node by moving it last", () => {
    expect(raise(canvas("a", "b", "c"), "a").nodes.map((n) => n.id)).toEqual(["b", "c", "a"]);
    const top = canvas("a", "b");
    expect(raise(top, "b")).toBe(top);
  });
});

describe("mergeCanvases", () => {
  const base = canvas("a", "b");

  it("keeps what you added and what was added elsewhere", () => {
    const mine = { ...base, nodes: [...base.nodes, node("mine")] };
    const disk = { ...base, nodes: [...base.nodes, node("theirs")] };
    expect(
      mergeCanvases(disk, mine, base)
        .nodes.map((n) => n.id)
        .sort(),
    ).toEqual(["a", "b", "mine", "theirs"]);
  });

  it("keeps a node you deleted deleted, and takes your version of one you moved", () => {
    const mine: Canvas = { ...base, nodes: [node("a", { x: 50 })] };
    const merged = mergeCanvases(base, mine, base);
    expect(merged.nodes).toHaveLength(1);
    expect(merged.nodes[0]).toMatchObject({ id: "a", x: 50 });
  });

  it("doesn't bring back a node someone else deleted", () => {
    const disk = canvas("a");
    expect(mergeCanvases(disk, base, base).nodes.map((n) => n.id)).toEqual(["a"]);
  });

  it("drops edges whose node is gone", () => {
    const disk: Canvas = { nodes: base.nodes, edges: [{ id: "e", fromNode: "a", toNode: "b" }] };
    const mine: Canvas = { nodes: [node("a")], edges: [] };
    expect(mergeCanvases(disk, mine, base).edges).toEqual([]);
  });
});
