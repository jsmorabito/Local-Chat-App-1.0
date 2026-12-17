<script lang="ts">
  // The built-in browser, as the content of a side panel tab. The page itself is a native web view
  // that Rust lays over the empty box below; this component keeps it where the box is, and hides
  // it while another tab is shown or the panel is gone.
  import { browserPaneBounds, browserPaneHide } from "../lib/backend";

  interface Props {
    /** The browser's tab is the one on screen. */
    active: boolean;
    /** Changes each time the browser is opened, so the web view is put back in place. */
    opened?: number;
  }
  let { active, opened = 0 }: Props = $props();

  let view = $state<HTMLDivElement | null>(null);

  // Report the box's place whenever it appears or changes size.
  $effect(() => {
    const box = view;
    void opened;
    if (!active || !box) {
      void browserPaneHide().catch(() => {});
      return;
    }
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

  // Leaving the screen this lives on (the panel closing): the web view must not stay on top.
  $effect(() => () => void browserPaneHide().catch(() => {}));
</script>

<div class="view" bind:this={view} hidden={!active}>
  <p class="empty">Nothing is open yet. Ask the assistant to open a page.</p>
</div>

<style>
  /* Empty: the native web view is drawn over this box. */
  .view {
    flex: 1;
    min-height: 0;
  }
  .view[hidden] {
    display: none;
  }
  .empty {
    margin: var(--space-8) var(--space-4);
    text-align: center;
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
  }
</style>
