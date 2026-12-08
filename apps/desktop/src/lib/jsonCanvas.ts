// JSON Canvas (https://jsoncanvas.org): the file format of the floating window's canvas, which
// Obsidian opens too. Only what the canvas needs is understood, but everything else in the file
// (other node types, edges, colors, fields it doesn't know) is kept as it was read.

export interface CanvasNode {
  id: string;
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Text nodes. */
  text?: string;
  /** File nodes: a path inside the chat folder. */
  file?: string;
  [key: string]: unknown;
}

export interface Canvas {
  nodes: CanvasNode[];
  edges: Record<string, unknown>[];
  [key: string]: unknown;
}

export const EMPTY_CANVAS = (): Canvas => ({ nodes: [], edges: [] });

/** Widest or tallest an image starts out on the canvas, so a screenshot doesn't fill it. */
export const START_SIZE = 360;
export const MIN_SIZE = 40;
const TEXT_SIZE = { width: 240, height: 120 };
/** How far each new node is nudged when one is already where it would go. */
const STEP = 28;

const isNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** A node id: 16 lowercase hex digits, the way Obsidian writes them. */
export function newId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** The file's canvas, or null when it isn't valid JSON Canvas (it is then left alone, not replaced). */
export function parseCanvas(text: string): Canvas | null {
  if (text.trim() === "") return EMPTY_CANVAS();
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const list = (v: unknown) => (Array.isArray(v) ? v : []);
  const nodes = list(obj.nodes).filter(
    (n): n is CanvasNode =>
      typeof n === "object" &&
      n !== null &&
      typeof (n as CanvasNode).id === "string" &&
      typeof (n as CanvasNode).type === "string" &&
      isNumber((n as CanvasNode).x) &&
      isNumber((n as CanvasNode).y) &&
      isNumber((n as CanvasNode).width) &&
      isNumber((n as CanvasNode).height),
  );
  const edges = list(obj.edges).filter(
    (e): e is Record<string, unknown> => typeof e === "object" && e !== null,
  );
  return { ...obj, nodes, edges };
}

/** Tabs, as Obsidian writes canvas files, so a save doesn't rewrite every line. */
export function serializeCanvas(canvas: Canvas): string {
  return JSON.stringify(canvas, null, "\t") + "\n";
}

const IMAGE_EXT = /\.(png|jpe?g|gif|webp)$/i;

export function isImageNode(node: CanvasNode): node is CanvasNode & { file: string } {
  return node.type === "file" && typeof node.file === "string" && IMAGE_EXT.test(node.file);
}

/** The size an image of this shape starts at: its own, shrunk to fit `START_SIZE`. */
export function fitSize(width: number, height: number): { width: number; height: number } {
  if (!(width > 0) || !(height > 0)) return { width: START_SIZE, height: START_SIZE };
  const scale = Math.min(1, START_SIZE / Math.max(width, height));
  return {
    width: Math.max(MIN_SIZE, Math.round(width * scale)),
    height: Math.max(MIN_SIZE, Math.round(height * scale)),
  };
}

/** Where a new node of this size goes: centered on `center`, nudged down and right while another
 *  node already has that corner. */
function place(
  canvas: Canvas,
  size: { width: number; height: number },
  center: { x: number; y: number },
): { x: number; y: number } {
  let x = Math.round(center.x - size.width / 2);
  let y = Math.round(center.y - size.height / 2);
  while (canvas.nodes.some((n) => n.x === x && n.y === y)) {
    x += STEP;
    y += STEP;
  }
  return { x, y };
}

function withNode(canvas: Canvas, node: CanvasNode): Canvas {
  return { ...canvas, nodes: [...canvas.nodes, node] };
}

/** A picture, as a file node. `file` is its path inside the chat folder. */
export function addImage(
  canvas: Canvas,
  file: string,
  natural: { width: number; height: number },
  center: { x: number; y: number },
): { canvas: Canvas; node: CanvasNode } {
  const size = fitSize(natural.width, natural.height);
  const node: CanvasNode = {
    id: newId(),
    type: "file",
    file,
    ...place(canvas, size, center),
    ...size,
  };
  return { canvas: withNode(canvas, node), node };
}

/** A text card. */
export function addText(
  canvas: Canvas,
  text: string,
  center: { x: number; y: number },
): { canvas: Canvas; node: CanvasNode } {
  const node: CanvasNode = {
    id: newId(),
    type: "text",
    text,
    ...place(canvas, TEXT_SIZE, center),
    ...TEXT_SIZE,
  };
  return { canvas: withNode(canvas, node), node };
}

/** Change a node's fields (position, size, text). A missing id changes nothing. */
export function updateNode(canvas: Canvas, id: string, change: Partial<CanvasNode>): Canvas {
  if (!canvas.nodes.some((n) => n.id === id)) return canvas;
  return {
    ...canvas,
    nodes: canvas.nodes.map((n) => (n.id === id ? { ...n, ...change, id: n.id } : n)),
  };
}

/** Take a node off, and any edge that ends at it. */
export function removeNode(canvas: Canvas, id: string): Canvas {
  return {
    ...canvas,
    nodes: canvas.nodes.filter((n) => n.id !== id),
    edges: canvas.edges.filter((e) => e.fromNode !== id && e.toNode !== id),
  };
}

/** Bring a node to the front: later nodes are drawn over earlier ones. */
export function raise(canvas: Canvas, id: string): Canvas {
  const node = canvas.nodes.find((n) => n.id === id);
  if (!node || canvas.nodes[canvas.nodes.length - 1] === node) return canvas;
  return { ...canvas, nodes: [...canvas.nodes.filter((n) => n.id !== id), node] };
}

/**
 * Combine a newer copy from disk with your own edits. `base` is the canvas as you last saved or
 * read it, which tells a node you added from one someone else deleted. Nodes in both take your
 * version; ones you added are kept; ones you deleted stay deleted; ones only the disk has
 * (added elsewhere) come in.
 */
export function mergeCanvases(disk: Canvas, mine: Canvas, base: Canvas): Canvas {
  const baseIds = new Set(base.nodes.map((n) => n.id));
  const mineById = new Map(mine.nodes.map((n) => [n.id, n]));
  const diskIds = new Set(disk.nodes.map((n) => n.id));
  const nodes = disk.nodes
    .filter((n) => mineById.has(n.id) || !baseIds.has(n.id))
    .map((n) => mineById.get(n.id) ?? n);
  for (const n of mine.nodes) if (!diskIds.has(n.id) && !baseIds.has(n.id)) nodes.push(n);
  const kept = new Set(nodes.map((n) => n.id));
  return {
    ...disk,
    nodes,
    edges: disk.edges.filter((e) => kept.has(String(e.fromNode)) && kept.has(String(e.toNode))),
  };
}
