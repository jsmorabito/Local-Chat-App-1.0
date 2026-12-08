// @vitest-environment jsdom
// The floating window's canvas: images and notes put on it are saved as a JSON Canvas file.
import { clearMocks } from "@tauri-apps/api/mocks";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseCanvas, serializeCanvas, type Canvas } from "../lib/jsonCanvas";
import { fakeFs, type FakeFs } from "../test-support/fake-fs";
import CanvasPad from "./CanvasPad.svelte";

let fs: FakeFs;

/** jsdom never loads images, so every picture is 200 × 100. */
class SizedImage {
  naturalWidth = 200;
  naturalHeight = 100;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  set src(_: string) {
    queueMicrotask(() => this.onload?.());
  }
}

const png = (name = "shot.png") =>
  new File([new Uint8Array([1, 2, 3])], name, { type: "image/png" });
const SAVED = { timeout: 3000 };

const pasteFiles = (...files: File[]) =>
  fireEvent.paste(document.body, { clipboardData: { files, getData: () => "" } });

const saved = (): Canvas | null => {
  const text = fs.canvas.get("lib-1");
  return text === undefined ? null : parseCanvas(text);
};

const node = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  type: "file",
  file: "Canvas/attachments/a.png",
  x: 0,
  y: 0,
  width: 200,
  height: 100,
  ...over,
});

beforeEach(() => {
  vi.stubGlobal("Image", SizedImage);
  // jsdom has no ResizeObserver, which the board uses to learn its size.
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  fs = fakeFs();
});
afterEach(() => {
  cleanup();
  clearMocks();
  vi.unstubAllGlobals();
});

describe("CanvasPad", () => {
  it("starts empty and says how to add things", async () => {
    render(CanvasPad);
    expect(await screen.findByText(/Paste or drop images here/)).toBeTruthy();
    expect(fs.canvas.size).toBe(0);
  });

  it("puts a pasted image on the canvas and saves it as a file node", async () => {
    const { container } = render(CanvasPad);
    await screen.findByText(/Paste or drop/);
    await pasteFiles(png());
    await waitFor(() => expect(container.querySelector("img")).toBeTruthy());
    await waitFor(() => expect(saved()?.nodes).toHaveLength(1), SAVED);
    const [added] = saved()!.nodes;
    expect(added).toMatchObject({ type: "file", file: "Canvas/attachments/shot.png" });
    // The image is stored beside the canvas, and the card keeps the picture's shape.
    expect(fs.images.has("lib-1/Canvas/attachments/shot.png")).toBe(true);
    expect(added!.width / added!.height).toBe(2);
    expect(screen.queryByText(/Paste or drop/)).toBeNull();
  });

  it("names a pasted screenshot by the time it was pasted", async () => {
    render(CanvasPad);
    await screen.findByText(/Paste or drop/);
    await pasteFiles(png("image.png"));
    await waitFor(() => expect(saved()?.nodes).toHaveLength(1), SAVED);
    expect(saved()!.nodes[0]!.file).toMatch(/^Canvas\/attachments\/Pasted image \d{4}-\d\d-\d\d /);
  });

  it("makes a card from pasted text", async () => {
    render(CanvasPad);
    await screen.findByText(/Paste or drop/);
    await fireEvent.paste(document.body, {
      clipboardData: { files: [], getData: () => "remember this" },
    });
    expect(await screen.findByText("remember this")).toBeTruthy();
    await waitFor(() => expect(saved()?.nodes[0]).toMatchObject({ type: "text" }), SAVED);
    expect(saved()!.nodes[0]!.text).toBe("remember this");
  });

  it("draws the images of a canvas you already have, and keeps what it doesn't know", async () => {
    fs.canvas.set(
      "lib-1",
      serializeCanvas({
        nodes: [
          node("a"),
          { id: "g", type: "group", label: "Box", x: 5, y: 5, width: 50, height: 50 },
        ],
        edges: [],
        note: "kept",
      }),
    );
    fs.images.set("lib-1/Canvas/attachments/a.png", "AQID");
    const { container } = render(CanvasPad);
    await waitFor(() =>
      expect(container.querySelector("img")?.getAttribute("src")).toBe(
        "data:image/png;base64,AQID",
      ),
    );
    // Moving the card keeps the group and the unknown field in the file.
    const card = screen.getByRole("group", { name: /Image a.png/ });
    await fireEvent.pointerDown(card, { button: 0, clientX: 10, clientY: 10, pointerId: 1 });
    await fireEvent.pointerMove(card.parentElement!.parentElement!, {
      clientX: 60,
      clientY: 40,
      pointerId: 1,
    });
    await fireEvent.pointerUp(card.parentElement!.parentElement!, { pointerId: 1 });
    await waitFor(
      () => expect(saved()?.nodes.find((n) => n.id === "a")?.x).toBeGreaterThan(0),
      SAVED,
    );
    expect(saved()!.nodes.find((n) => n.id === "g")).toMatchObject({ label: "Box" });
    expect(saved()!.note).toBe("kept");
  });

  it("deletes a card: the canvas is saved without it, then the image goes to the trash", async () => {
    fs.canvas.set("lib-1", serializeCanvas({ nodes: [node("a")], edges: [] }));
    fs.images.set("lib-1/Canvas/attachments/a.png", "AQID");
    const user = userEvent.setup();
    render(CanvasPad);
    const card = await screen.findByRole("group", { name: /Image a.png/ });
    await fireEvent.pointerDown(card, { button: 0, pointerId: 1 });
    await user.click(await screen.findByRole("button", { name: "Delete" }));
    await waitFor(() => expect(saved()?.nodes).toEqual([]), SAVED);
    await waitFor(() => expect(fs.images.size).toBe(0));
    const order = fs.calls.map((c) => c.cmd);
    expect(order.lastIndexOf("canvas_write")).toBeLessThan(order.indexOf("canvas_remove_image"));
  });

  it("keeps the image when the canvas could not be saved without its card", async () => {
    fs.canvas.set("lib-1", serializeCanvas({ nodes: [node("a")], edges: [] }));
    fs.images.set("lib-1/Canvas/attachments/a.png", "AQID");
    const user = userEvent.setup();
    render(CanvasPad);
    const card = await screen.findByRole("group", { name: /Image a.png/ });
    await fireEvent.pointerDown(card, { button: 0, pointerId: 1 });
    // Every save is met by a change made elsewhere, so the canvas never reaches the disk.
    let n = 0;
    const again = () => {
      fs.canvas.set("lib-1", serializeCanvas({ nodes: [node("a"), node(`x${n++}`)], edges: [] }));
      fs.beforeNextCanvasWrite(again);
    };
    fs.beforeNextCanvasWrite(again);
    await user.click(await screen.findByRole("button", { name: "Delete" }));
    expect((await screen.findByRole("alert", undefined, SAVED)).textContent).toMatch(
      /image was kept/,
    );
    expect(fs.images.has("lib-1/Canvas/attachments/a.png")).toBe(true);
  });

  it("merges instead of overwriting a canvas that appeared after it loaded", async () => {
    render(CanvasPad);
    await screen.findByText(/Paste or drop/);
    // Obsidian makes the canvas after this window found none.
    fs.canvas.set("lib-1", serializeCanvas({ nodes: [node("theirs")], edges: [] }));
    await pasteFiles(png());
    await waitFor(() => expect(saved()?.nodes).toHaveLength(2), SAVED);
    expect(saved()!.nodes.map((x) => x.id)).toContain("theirs");
  });

  it("leaves a file that isn't a canvas alone", async () => {
    fs.canvas.set("lib-1", "this is not json");
    render(CanvasPad);
    expect((await screen.findByRole("alert")).textContent).toMatch(/isn't a JSON Canvas file/);
    await pasteFiles(png());
    await new Promise((r) => setTimeout(r, 600));
    expect(fs.canvas.get("lib-1")).toBe("this is not json");
    expect(fs.calls.some((c) => c.cmd === "canvas_add_image")).toBe(false);
  });

  it("merges with a copy that changed on disk instead of overwriting it", async () => {
    fs.canvas.set("lib-1", serializeCanvas({ nodes: [node("a")], edges: [] }));
    fs.images.set("lib-1/Canvas/attachments/a.png", "AQID");
    render(CanvasPad);
    await screen.findByRole("group", { name: /Image a.png/ });
    // Another app adds a card just before this one saves its own.
    fs.beforeNextCanvasWrite(() =>
      fs.canvas.set(
        "lib-1",
        serializeCanvas({ nodes: [node("a"), node("theirs", { x: 500 })], edges: [] }),
      ),
    );
    await pasteFiles(png());
    await waitFor(() => expect(saved()?.nodes).toHaveLength(3), SAVED);
    expect(
      saved()!
        .nodes.map((n) => n.id)
        .includes("theirs"),
    ).toBe(true);
  });

  it("adds a note card where you double-click, and keeps its text", async () => {
    const user = userEvent.setup();
    render(CanvasPad);
    const board = await screen.findByRole("application");
    await user.dblClick(board);
    const field = await screen.findByRole("textbox", { name: "Note text" });
    await user.type(field, "call back");
    await user.tab();
    await waitFor(() => expect(saved()?.nodes[0]?.text).toBe("call back"), SAVED);
  });

  it("refuses a dropped file that isn't an image", async () => {
    render(CanvasPad);
    const board = await screen.findByRole("application");
    const file = new File(["x"], "a.txt", { type: "text/plain" });
    await fireEvent.drop(board, { dataTransfer: { types: ["Files"], files: [file] } });
    expect((await screen.findByRole("alert")).textContent).toMatch(/Only images/);
  });

  it("puts a dropped image on the canvas", async () => {
    const { container } = render(CanvasPad);
    const board = await screen.findByRole("application");
    await screen.findByText(/Paste or drop/);
    await fireEvent.drop(board, { dataTransfer: { types: ["Files"], files: [png("drop.png")] } });
    await waitFor(() => expect(container.querySelector("img")).toBeTruthy());
    await waitFor(() => expect(saved()?.nodes[0]?.file).toBe("Canvas/attachments/drop.png"), SAVED);
  });
});
