<script lang="ts">
  // The built-in browser's pane, beside the chat. The page itself is a native web view that Rust
  // lays over the empty box below; this component keeps it where the box is.
  import { browserPaneBounds, browserPaneHide, onBrowserPane } from "../lib/backend";
  import { createScope } from "../lib/scope";

  interface Props {
    /** Told when the pane opens or closes, so the page can make room for it. */
    onopen?: (open: boolean) => void;
    /** Told the width you dragged the pane's edge to, in pixels. */
    onresize?: (width: number) => void;
  }
  let { onopen, onresize }: Props = $props();

  /** The chat keeps at least this much, and the pane at least this much of the window. */
  const MIN_CHAT = 360;
  const MIN_PANE = 320;
  let dragging = false;

  function drag(e: PointerEvent) {
    if (!dragging) return;
    const width = window.innerWidth - e.clientX;
    onresize?.(Math.max(MIN_PANE, Math.min(width, window.innerWidth - MIN_CHAT)));
  }

  let open = $state(false);
  let view = $state<HTMLDivElement | null>(null);

  function show(next: boolean) {
    open = next;
    onopen?.(next);
  }

  $effect(() => {
    const scope = createScope();
    scope.keep(onBrowserPane((now) => show(now)));
    // Leaving the screen this pane lives on (Settings, say): the web view must not stay on top.
    scope.add(() => {
      onopen?.(false);
      void browserPaneHide().catch(() => {});
    });
    return () => scope.dispose();
  });

  // Report the box's place whenever it appears or changes size.
  $effect(() => {
    const box = view;
    if (!box) return;
    const report = () => {
      const r = box.getBoundingClientRect();
      void browserPaneBounds(r.left, r.top, r.width, r.height).catch(() => {});
    };
    report();
    const observer = new ResizeObserver(report);
    observer.observe(box);
    window.addEventListener("resize", report);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", report);
    };
  });

  function close() {
    show(false);
    void browserPaneHide().catch(() => {});
  }
</script>

{#if open}
  <aside class="pane" aria-label="Browser">
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      class="grip"
      title="Drag to resize"
      onpointerdown={(e) => {
        dragging = true;
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onpointermove={drag}
      onpointerup={() => (dragging = false)}
      onpointercancel={() => (dragging = false)}
    ></div>
    <header>
      <span class="title">Browser</span>
      <button type="button" class="close" aria-label="Close the browser" onclick={close}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
      </button>
    </header>
    <div class="view" bind:this={view}></div>
  </aside>
{/if}

<style>
  .pane {
    position: relative;
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    height: 100%;
    background: var(--color-surface);
    border-left: var(--border-width) solid var(--color-border);
  }
  /* A strip on the pane's left edge to drag. */
  .grip {
    position: absolute;
    inset: var(--space-0) auto var(--space-0) calc(var(--space-1) * -1);
    z-index: var(--z-raised);
    width: calc(var(--space-1) * 2);
    cursor: col-resize;
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: var(--space-2) var(--space-3);
    border-bottom: var(--border-width) solid var(--color-border);
  }
  .title {
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
  }
  .close {
    display: grid;
    place-items: center;
    width: var(--space-6);
    height: var(--space-6);
    padding: var(--space-0);
    color: var(--color-text-muted);
    background: none;
    border: none;
    border-radius: var(--radius-md);
    cursor: pointer;
  }
  .close:hover {
    color: var(--color-text);
    background: var(--color-bg-subtle);
  }
  svg {
    width: var(--size-icon-md);
    height: var(--size-icon-md);
    fill: none;
    stroke: currentColor;
    stroke-width: var(--size-icon-stroke);
    stroke-linecap: round;
  }
  /* Empty: the native web view is drawn over this box. */
  .view {
    flex: 1;
    min-height: 0;
  }
</style>
