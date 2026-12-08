<script lang="ts">
  // A canvas to hold things for a while: paste or drop images (or type a note) and they stay
  // here, like a clipboard you can see. It is a JSON Canvas file in your first chat folder, so
  // Obsidian opens the same board. Pan by dragging the background or scrolling, zoom with a
  // pinch or ⌘ and scroll, drag a card to move it, drag its corner to resize it.
  import { onMount, untrack } from "svelte";
  import {
    canvasAddImage,
    canvasRead,
    canvasReadImage,
    canvasRemoveImage,
    canvasWrite,
    chatLibraries,
    getSettings,
  } from "../lib/backend";
  import {
    EMPTY_CANVAS,
    MIN_SIZE,
    addImage,
    addText,
    isImageNode,
    mergeCanvases,
    parseCanvas,
    raise,
    removeNode,
    serializeCanvas,
    updateNode,
    type Canvas,
    type CanvasNode,
  } from "../lib/jsonCanvas";

  export type CanvasCommand = { name: "text" | "image" | "fit" | "clear"; n: number };

  interface Props {
    /** The window's last request (a new card, add an image…); each one has a new `n`. */
    command?: CanvasCommand;
  }
  let { command = { name: "fit", n: 0 } }: Props = $props();
  // A request made before this view was shown is not for it.
  let seen = untrack(() => command.n);

  /** How long after a change the canvas is saved. */
  const SAVE_DELAY_MS = 400;
  const MIN_ZOOM = 0.1;
  const MAX_ZOOM = 4;
  /** Pasted images have no real name; these get a dated one, as Obsidian names them. */
  const GENERIC_NAME = /^(image|unnamed|untitled|blob)(\.\w+)?$/i;

  let canvas = $state.raw<Canvas>(EMPTY_CANVAS());
  let selected = $state<string | null>(null);
  /** The text card being edited. */
  let editing = $state<string | null>(null);
  let library = $state<string | undefined>(undefined);
  let ready = $state(false);
  /** The file exists but isn't a canvas this view understands, so it is left as it is. */
  let blocked = $state(false);
  let problem = $state<string | null>(null);
  /** Pan and zoom: a canvas point (x, y) is drawn at view.x + x * zoom on screen. */
  let view = $state({ x: 0, y: 0, zoom: 1 });
  let surface: HTMLDivElement | undefined = $state(undefined);
  let size = $state({ width: 0, height: 0 });
  /** Each image's data URL, by its path in the chat folder; failed marks one that can't be read. */
  let pictures = $state<Record<string, string | "failed">>({});
  /** Whether something is being dragged over the canvas, to show where it will land. */
  let dropping = $state(false);
  /** Set once the canvas is loaded, until the board has a size to fit it into. */
  let needsFit = $state(false);

  let version: string | undefined;
  /** The canvas as last read or saved, to tell what changed from what someone else changed. */
  let base: Canvas = EMPTY_CANVAS();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let chain: Promise<void> = Promise.resolve();
  /** The text the file holds when it was last read or written, to skip saves that change nothing. */
  let savedText: string | undefined;

  const empty = $derived(ready && canvas.nodes.length === 0);
  const selectedNode = $derived(canvas.nodes.find((n) => n.id === selected));

  /** The middle of what you see, in canvas points: where a pasted card lands. */
  function center(): { x: number; y: number } {
    return {
      x: (size.width / 2 - view.x) / view.zoom,
      y: (size.height / 2 - view.y) / view.zoom,
    };
  }

  async function load() {
    try {
      const { settings } = await getSettings();
      library = chatLibraries(settings.libraries)[0]?.id;
    } catch {
      library = undefined;
    }
    if (!library) {
      problem = "Add a chat folder in Settings to keep the canvas.";
      blocked = true;
      ready = true;
      return;
    }
    try {
      const file = await canvasRead(library);
      if (file) {
        const parsed = parseCanvas(file.text);
        if (!parsed) {
          problem = "Canvas/Clipboard.canvas isn't a JSON Canvas file, so it is left as it is.";
          blocked = true;
        } else {
          canvas = parsed;
          base = parsed;
          version = file.version;
          savedText = file.text;
        }
      }
    } catch (e) {
      problem = `Couldn't open the canvas: ${String(e)}`;
      blocked = true;
    }
    ready = true;
    needsFit = true;
  }

  async function saveNow() {
    if (!library || !ready || blocked) return;
    const mine = canvas;
    const text = serializeCanvas(mine);
    if (text === savedText || (savedText === undefined && mine.nodes.length === 0)) return;
    try {
      const result = await canvasWrite(library, text, version);
      if (result.status === "written") {
        version = result.version;
        savedText = text;
        base = mine;
      } else if (result.current) {
        // It changed on disk while you were working: bring both together and save again.
        const disk = parseCanvas(result.current.text);
        if (!disk) {
          problem = "The canvas file was changed elsewhere and isn't valid now, so it isn't saved.";
          blocked = true;
          return;
        }
        version = result.current.version;
        savedText = result.current.text;
        canvas = mergeCanvases(disk, canvas, base);
        base = disk;
        problem = null;
        scheduleSave();
      } else {
        // It was deleted: write it out again.
        version = undefined;
        savedText = undefined;
        scheduleSave();
      }
    } catch (e) {
      problem = `Couldn't save the canvas: ${String(e)}`;
    }
  }

  function scheduleSave() {
    clearTimeout(timer);
    timer = setTimeout(flush, SAVE_DELAY_MS);
  }

  /** Save now, after any save already running. */
  export function flush(): Promise<void> {
    clearTimeout(timer);
    chain = chain.then(saveNow);
    return chain;
  }

  function change(next: Canvas) {
    canvas = next;
    scheduleSave();
  }

  /** Images already asked for, so a card is read once. */
  const requested = new Set<string>();
  // Each image is read once, when its card first shows.
  $effect(() => {
    const lib = library;
    if (!lib) return;
    for (const node of canvas.nodes) {
      if (!isImageNode(node)) continue;
      const path = node.file;
      if (requested.has(path) || untrack(() => pictures[path] !== undefined)) continue;
      requested.add(path);
      void canvasReadImage(lib, path)
        .then((data) => {
          pictures[path] = `data:${data.type};base64,${data.base64}`;
        })
        .catch(() => {
          pictures[path] = "failed";
        });
    }
  });

  // ── Putting things on the canvas ──────────────────────────────────────────────────────

  function readAsBase64(file: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
      reader.onerror = () => reject(reader.error ?? new Error("Couldn't read the file"));
      reader.readAsDataURL(file);
    });
  }

  /** An image's own size; zero when it can't be measured (the card then starts square). */
  function measure(url: string): Promise<{ width: number; height: number }> {
    return new Promise((resolve) => {
      const img = new Image();
      const done = (width: number, height: number) => resolve({ width, height });
      const wait = setTimeout(() => done(0, 0), 2000);
      img.onload = () => {
        clearTimeout(wait);
        done(img.naturalWidth, img.naturalHeight);
      };
      img.onerror = () => {
        clearTimeout(wait);
        done(0, 0);
      };
      img.src = url;
    });
  }

  function nameFor(file: File): string {
    if (file.name && !GENERIC_NAME.test(file.name)) return file.name;
    const t = new Date();
    const p = (n: number) => String(n).padStart(2, "0");
    const ext = file.type === "image/jpeg" ? "jpg" : (file.type.split("/")[1] ?? "png");
    return (
      `Pasted image ${t.getFullYear()}-${p(t.getMonth() + 1)}-${p(t.getDate())} ` +
      `${p(t.getHours())}-${p(t.getMinutes())}-${p(t.getSeconds())}.${ext}`
    );
  }

  /** Adds each image as a card around `at` (the middle of the view by default). */
  async function addImages(files: File[], at = center()) {
    const lib = library;
    if (!lib || blocked || !ready) return;
    problem = null;
    for (const file of files) {
      try {
        const base64 = await readAsBase64(file);
        const stored = await canvasAddImage(lib, nameFor(file), base64);
        const url = `data:${stored.type};base64,${base64}`;
        pictures[stored.path] = url;
        const natural = await measure(url);
        const added = addImage(canvas, stored.path, natural, at);
        change(added.canvas);
        selected = added.node.id;
      } catch (e) {
        problem = `Couldn't add ${file.name || "the image"}: ${String(e)}`;
      }
    }
  }

  function addNote(text = "", at = center()) {
    if (blocked || !ready) return;
    const added = addText(canvas, text, at);
    change(added.canvas);
    selected = added.node.id;
    // An empty card opens ready to type in; one made from pasted text is just placed.
    if (text === "") editing = added.node.id;
  }

  function onpaste(event: ClipboardEvent) {
    const target = event.target as HTMLElement | null;
    // Pasting into a card you are typing in is ordinary text editing.
    if (target?.closest("textarea, input")) return;
    const data = event.clipboardData;
    if (!data) return;
    const images = Array.from(data.files).filter((f) => f.type.startsWith("image/"));
    if (images.length > 0) {
      event.preventDefault();
      void addImages(images);
      return;
    }
    const text = data.getData("text/plain");
    if (text.trim() !== "") {
      event.preventDefault();
      addNote(text);
    }
  }

  function pointAt(event: { clientX: number; clientY: number }) {
    const box = surface?.getBoundingClientRect();
    const x = (event.clientX - (box?.left ?? 0) - view.x) / view.zoom;
    const y = (event.clientY - (box?.top ?? 0) - view.y) / view.zoom;
    // An event without a position (a drop some systems send) lands in the middle of the view.
    return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : center();
  }

  const hasFiles = (event: DragEvent) =>
    Array.from(event.dataTransfer?.types ?? []).includes("Files");

  function ondragover(event: DragEvent) {
    if (!hasFiles(event)) return;
    event.preventDefault();
    dropping = true;
  }

  function ondrop(event: DragEvent) {
    dropping = false;
    if (!hasFiles(event)) return;
    event.preventDefault();
    const images = Array.from(event.dataTransfer?.files ?? []).filter((f) =>
      f.type.startsWith("image/"),
    );
    if (images.length === 0) {
      problem = "Only images can be dropped on the canvas.";
      return;
    }
    void addImages(images, pointAt(event));
  }

  let picker: HTMLInputElement | undefined = $state(undefined);

  // ── Taking things off, and copying them back ───────────────────────────────────────────

  async function remove(id: string) {
    const node = canvas.nodes.find((n) => n.id === id);
    if (!node) return;
    const next = removeNode(canvas, id);
    if (selected === id) selected = null;
    if (editing === id) editing = null;
    change(next);
    if (isImageNode(node) && library && !next.nodes.some((n) => n.file === node.file)) {
      // The canvas is saved without the card first, so it never points at an image that is gone.
      // A save that hit a change made elsewhere is merged and tried once more; if it still
      // isn't on disk, the image stays where it is.
      await flush();
      if (savedText !== serializeCanvas(canvas)) await flush();
      if (savedText !== serializeCanvas(canvas)) {
        problem ??=
          "The card was taken off, but its image was kept because the canvas isn't saved.";
        return;
      }
      try {
        await canvasRemoveImage(library, node.file);
        delete pictures[node.file];
        requested.delete(node.file);
      } catch (e) {
        problem = `Couldn't move the image to the trash: ${String(e)}`;
      }
    }
  }

  async function clear() {
    for (const node of [...canvas.nodes]) await remove(node.id);
  }

  /** Any picture as PNG, the one image format every app takes from the clipboard. */
  async function asPng(url: string): Promise<Blob> {
    const response = await fetch(url);
    const blob = await response.blob();
    if (blob.type === "image/png") return blob;
    const bitmap = await createImageBitmap(blob);
    const flat = document.createElement("canvas");
    flat.width = bitmap.width;
    flat.height = bitmap.height;
    flat.getContext("2d")?.drawImage(bitmap, 0, 0);
    return await new Promise((resolve, reject) =>
      flat.toBlob(
        (b) => (b ? resolve(b) : reject(new Error("Couldn't convert the image"))),
        "image/png",
      ),
    );
  }

  async function copy(node: CanvasNode) {
    problem = null;
    try {
      if (isImageNode(node)) {
        const url = pictures[node.file];
        if (!url || url === "failed") throw new Error("the image isn't loaded");
        await navigator.clipboard.write([new ClipboardItem({ "image/png": asPng(url) })]);
      } else if (typeof node.text === "string") {
        await navigator.clipboard.writeText(node.text);
      }
    } catch (e) {
      problem = `Couldn't copy it: ${String(e)}`;
    }
  }

  // ── The view ───────────────────────────────────────────────────────────────────────────

  /** Shows every card, as large as fits (never larger than life). */
  function fit() {
    if (canvas.nodes.length === 0) {
      view = { x: size.width / 2, y: size.height / 2, zoom: 1 };
      return;
    }
    const left = Math.min(...canvas.nodes.map((n) => n.x));
    const top = Math.min(...canvas.nodes.map((n) => n.y));
    const right = Math.max(...canvas.nodes.map((n) => n.x + n.width));
    const bottom = Math.max(...canvas.nodes.map((n) => n.y + n.height));
    const margin = 32;
    const zoom = Math.min(
      1,
      Math.max(
        MIN_ZOOM,
        Math.min(
          (size.width - margin * 2) / Math.max(1, right - left),
          (size.height - margin * 2) / Math.max(1, bottom - top),
        ),
      ),
    );
    view = {
      zoom,
      x: size.width / 2 - ((left + right) / 2) * zoom,
      y: size.height / 2 - ((top + bottom) / 2) * zoom,
    };
  }

  function zoomAt(factor: number, at: { x: number; y: number }) {
    const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, view.zoom * factor));
    const k = zoom / view.zoom;
    view = { zoom, x: at.x - (at.x - view.x) * k, y: at.y - (at.y - view.y) * k };
  }

  function onwheel(event: WheelEvent) {
    event.preventDefault();
    if (editing) return;
    const box = surface?.getBoundingClientRect();
    if (event.ctrlKey || event.metaKey) {
      // A pinch on a trackpad arrives as ⌃ and scroll.
      zoomAt(Math.exp(-event.deltaY * 0.01), {
        x: event.clientX - (box?.left ?? 0),
        y: event.clientY - (box?.top ?? 0),
      });
    } else {
      view = { ...view, x: view.x - event.deltaX, y: view.y - event.deltaY };
    }
  }

  // Scrolling must be able to cancel the page's own scroll, which a plain handler can't.
  $effect(() => {
    const el = surface;
    if (!el) return;
    el.addEventListener("wheel", onwheel, { passive: false });
    return () => el.removeEventListener("wheel", onwheel);
  });

  // ── Dragging ───────────────────────────────────────────────────────────────────────────

  type Drag =
    | { kind: "pan"; x: number; y: number; from: { x: number; y: number } }
    | { kind: "move"; id: string; x: number; y: number; from: { x: number; y: number } }
    | {
        kind: "resize";
        id: string;
        x: number;
        y: number;
        from: { width: number; height: number };
        ratio: number | null;
      };
  let drag: Drag | null = null;
  let moved = false;

  function begin(event: PointerEvent, next: Drag) {
    drag = next;
    moved = false;
    (event.currentTarget as Element).setPointerCapture?.(event.pointerId);
  }

  function onSurfaceDown(event: PointerEvent) {
    if (event.button !== 0 || event.target !== event.currentTarget) return;
    selected = null;
    editing = null;
    begin(event, {
      kind: "pan",
      x: event.clientX,
      y: event.clientY,
      from: { x: view.x, y: view.y },
    });
  }

  function onNodeDown(event: PointerEvent, node: CanvasNode) {
    if (event.button !== 0 || editing === node.id) return;
    event.stopPropagation();
    selected = node.id;
    editing = null;
    // Focus stays on the surface, so ⌘C and Delete reach it.
    surface?.focus({ preventScroll: true });
    if (canvas.nodes[canvas.nodes.length - 1]?.id !== node.id) change(raise(canvas, node.id));
    begin(event, {
      kind: "move",
      id: node.id,
      x: event.clientX,
      y: event.clientY,
      from: { x: node.x, y: node.y },
    });
  }

  function onHandleDown(event: PointerEvent, node: CanvasNode) {
    if (event.button !== 0) return;
    event.stopPropagation();
    begin(event, {
      kind: "resize",
      id: node.id,
      x: event.clientX,
      y: event.clientY,
      from: { width: node.width, height: node.height },
      // A picture keeps its shape; a text card is free.
      ratio: isImageNode(node) ? node.width / node.height : null,
    });
  }

  function onPointerMove(event: PointerEvent) {
    if (!drag) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    if (Math.abs(dx) + Math.abs(dy) > 2) moved = true;
    if (drag.kind === "pan") {
      view = { ...view, x: drag.from.x + dx, y: drag.from.y + dy };
    } else if (drag.kind === "move") {
      canvas = updateNode(canvas, drag.id, {
        x: Math.round(drag.from.x + dx / view.zoom),
        y: Math.round(drag.from.y + dy / view.zoom),
      });
    } else {
      let width = Math.max(MIN_SIZE, Math.round(drag.from.width + dx / view.zoom));
      let height = Math.max(MIN_SIZE, Math.round(drag.from.height + dy / view.zoom));
      if (drag.ratio) {
        height = Math.max(MIN_SIZE, Math.round(width / drag.ratio));
        width = Math.round(height * drag.ratio);
      }
      canvas = updateNode(canvas, drag.id, { width, height });
    }
  }

  function onPointerUp() {
    if (drag && drag.kind !== "pan" && moved) scheduleSave();
    drag = null;
  }

  function onSurfaceDouble(event: MouseEvent) {
    if (event.target === event.currentTarget) addNote("", pointAt(event));
  }

  function onKeydown(event: KeyboardEvent) {
    if (editing) return;
    const node = selectedNode;
    if (event.key === "Escape" && selected) {
      // Esc first lets go of the card; only then does it close the window.
      event.stopPropagation();
      selected = null;
    } else if (node && (event.key === "Delete" || event.key === "Backspace")) {
      event.preventDefault();
      void remove(node.id);
    } else if (node && (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "c") {
      event.preventDefault();
      void copy(node);
    }
  }

  function startEditing(node: CanvasNode) {
    if (node.type === "text") {
      selected = node.id;
      editing = node.id;
    }
  }

  function focusOnMount(el: HTMLElement) {
    el.focus();
  }

  function onEditKey(event: KeyboardEvent) {
    if (event.key === "Escape") {
      // Esc finishes the edit, not the window.
      event.stopPropagation();
      event.preventDefault();
      (event.currentTarget as HTMLElement).blur();
    }
  }

  function finishEditing(node: CanvasNode, text: string) {
    editing = null;
    if (text === node.text) return;
    // An empty card is not kept.
    if (text.trim() === "") void remove(node.id);
    else change(updateNode(canvas, node.id, { text }));
  }

  // The first fit waits until the board has been measured.
  $effect(() => {
    if (needsFit && ready && size.width > 0 && size.height > 0) {
      needsFit = false;
      untrack(fit);
    }
  });

  // Requests from the window's + button and ⌘K panel.
  $effect(() => {
    if (command.n === seen) return;
    seen = command.n;
    if (command.name === "text") addNote();
    else if (command.name === "image") picker?.click();
    else if (command.name === "fit") fit();
    else if (command.name === "clear") void clear();
  });

  onMount(() => {
    void load();
    document.addEventListener("paste", onpaste);
    return () => {
      document.removeEventListener("paste", onpaste);
      // Whatever is waiting to be saved goes out now; the window may be about to close.
      void flush();
    };
  });
</script>

<div class="pad">
  <!-- The board: dragging the background pans it, and it takes keys while it has focus. -->
  <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
  <div
    class="surface"
    class:dropping
    role="application"
    aria-label="Canvas. Paste or drop images here."
    tabindex="0"
    bind:this={surface}
    bind:clientWidth={size.width}
    bind:clientHeight={size.height}
    onpointerdown={onSurfaceDown}
    onpointermove={onPointerMove}
    onpointerup={onPointerUp}
    onpointercancel={onPointerUp}
    ondblclick={onSurfaceDouble}
    onkeydown={onKeydown}
    {ondragover}
    ondragleave={() => (dropping = false)}
    {ondrop}
    style:background-position="{view.x}px {view.y}px"
    style:background-size="{view.zoom * 24}px {view.zoom * 24}px"
  >
    <div class="world" style:transform="translate({view.x}px, {view.y}px) scale({view.zoom})">
      {#each canvas.nodes as node (node.id)}
        {@const picture = isImageNode(node) ? pictures[node.file] : undefined}
        <div
          class="node"
          class:image={isImageNode(node)}
          class:selected={selected === node.id}
          role="group"
          aria-label={isImageNode(node) ? `Image ${node.file.split("/").pop()}` : "Note card"}
          style:left="{node.x}px"
          style:top="{node.y}px"
          style:width="{node.width}px"
          style:height="{node.height}px"
          onpointerdown={(e) => onNodeDown(e, node)}
          ondblclick={() => startEditing(node)}
        >
          {#if isImageNode(node)}
            {#if picture && picture !== "failed"}
              <img src={picture} alt="" draggable="false" />
            {:else}
              <span class="missing">{picture === "failed" ? "Image missing" : "Loading…"}</span>
            {/if}
          {:else if node.type === "text"}
            {#if editing === node.id}
              <textarea
                class="edit"
                aria-label="Note text"
                value={node.text ?? ""}
                use:focusOnMount
                onblur={(e) => finishEditing(node, e.currentTarget.value)}
                onkeydown={onEditKey}
                onpointerdown={(e) => e.stopPropagation()}></textarea>
            {:else}
              <p class="text">{node.text}</p>
            {/if}
          {:else}
            <span class="missing">{node.type}</span>
          {/if}
          {#if selected === node.id && editing !== node.id}
            <span class="handle" role="presentation" onpointerdown={(e) => onHandleDown(e, node)}
            ></span>
          {/if}
        </div>
      {/each}
    </div>
    {#if selectedNode && editing !== selectedNode.id}
      <div
        class="tools"
        role="toolbar"
        aria-label="Card actions"
        style:left="{view.x + selectedNode.x * view.zoom}px"
        style:top="{view.y + selectedNode.y * view.zoom}px"
      >
        {#if isImageNode(selectedNode) || selectedNode.type === "text"}
          <button type="button" onclick={() => void copy(selectedNode)}>Copy</button>
        {/if}
        <button type="button" onclick={() => void remove(selectedNode.id)}>Delete</button>
      </div>
    {/if}
    {#if empty && !problem}
      <p class="hint">Paste or drop images here, or double-click to add a note.</p>
    {/if}
  </div>
  {#if problem}
    <p class="problem" role="alert">
      {problem}
      <button type="button" onclick={() => (problem = null)}>Dismiss</button>
    </p>
  {/if}
  <input
    bind:this={picker}
    class="file"
    type="file"
    accept="image/png,image/jpeg,image/gif,image/webp"
    multiple
    tabindex="-1"
    aria-label="Add images"
    onchange={(e) => {
      void addImages(Array.from(e.currentTarget.files ?? []));
      e.currentTarget.value = "";
    }}
  />
</div>

<style>
  .pad {
    position: relative;
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: var(--space-0);
  }
  /* The board draws a faint grid that pans and zooms with the cards. */
  .surface {
    position: relative;
    flex: 1;
    min-height: var(--space-0);
    overflow: hidden;
    touch-action: none;
    outline: none;
    background-image: radial-gradient(var(--color-border-strong) 1px, transparent 1px);
    cursor: grab;
    user-select: none;
  }
  .surface:active {
    cursor: grabbing;
  }
  .surface:focus-visible {
    outline: var(--border-width-medium) solid var(--color-focus-ring);
    outline-offset: calc(var(--border-width-medium) * -1);
  }
  .surface.dropping {
    background-color: var(--color-accent-subtle);
  }
  .world {
    position: absolute;
    top: var(--space-0);
    left: var(--space-0);
    width: var(--space-0);
    height: var(--space-0);
    transform-origin: 0 0;
  }
  .node {
    position: absolute;
    box-sizing: border-box;
    overflow: visible;
    cursor: default;
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-sm);
    box-shadow: var(--shadow-sm);
  }
  .node.selected {
    border-color: var(--color-accent);
    box-shadow: 0 0 0 var(--border-width-medium) var(--color-accent);
  }
  .node img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: fill;
    border-radius: inherit;
    pointer-events: none;
  }
  .node.image {
    background: var(--color-bg-subtle);
  }
  .text,
  .edit {
    box-sizing: border-box;
    width: 100%;
    height: 100%;
    margin: var(--space-0);
    padding: var(--space-2) var(--space-3);
    overflow: auto;
    font: inherit;
    font-size: var(--font-size-sm);
    line-height: var(--line-height-normal);
    color: var(--color-text);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    user-select: text;
  }
  .edit {
    resize: none;
    background: var(--color-surface);
    border: none;
    border-radius: inherit;
    outline: none;
  }
  .missing {
    display: flex;
    align-items: center;
    justify-content: center;
    height: 100%;
    font-size: var(--font-size-xs);
    color: var(--color-text-faint);
  }
  /* The corner you drag to resize. */
  .handle {
    position: absolute;
    right: calc(var(--space-2) * -1);
    bottom: calc(var(--space-2) * -1);
    width: var(--space-4);
    height: var(--space-4);
    cursor: nwse-resize;
    background: var(--color-accent);
    border: var(--border-width-medium) solid var(--color-surface);
    border-radius: var(--radius-full);
  }
  /* Copy and Delete, just above the chosen card. */
  .tools {
    position: absolute;
    z-index: var(--z-raised);
    display: flex;
    gap: var(--space-1);
    padding: var(--space-1);
    background: var(--color-glass-menu);
    border: var(--border-width) solid var(--color-glass-outline);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-md);
    transform: translateY(calc(-100% - var(--space-2)));
  }
  .tools button {
    padding: var(--space-1) var(--space-2);
    font: inherit;
    font-size: var(--font-size-xs);
    color: var(--color-text);
    cursor: pointer;
    background: none;
    border: none;
    border-radius: var(--radius-sm);
  }
  .tools button:hover {
    background: var(--color-glass-hover);
  }
  .hint {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    margin: var(--space-0);
    padding: var(--space-4);
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
    text-align: center;
    pointer-events: none;
  }
  .problem {
    position: absolute;
    right: var(--space-3);
    bottom: var(--space-3);
    left: var(--space-3);
    margin: var(--space-0);
    padding: var(--space-2) var(--space-3);
    font-size: var(--font-size-sm);
    color: var(--color-danger);
    background: var(--color-danger-subtle);
    border-radius: var(--radius-md);
  }
  .problem button {
    margin-left: var(--space-2);
    padding: var(--space-0);
    font: inherit;
    color: inherit;
    text-decoration: underline;
    cursor: pointer;
    background: none;
    border: none;
  }
  .file {
    display: none;
  }
</style>
