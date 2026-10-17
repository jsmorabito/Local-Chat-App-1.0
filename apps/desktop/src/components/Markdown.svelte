<script lang="ts">
  import { openLink } from "../lib/backend";
  import { renderMarkdown } from "../lib/markdown";
  import { renderDiagrams, renderMath } from "../lib/richRender";

  interface Props {
    text: string;
    /** Math and diagrams, from settings (both off by default). */
    rendering?: { math: boolean; diagrams: boolean };
    /** The text is still arriving: diagrams wait until it is complete. */
    streaming?: boolean;
  }
  let { text, rendering, streaming = false }: Props = $props();

  const math = $derived(rendering?.math ?? false);
  const diagrams = $derived(rendering?.diagrams ?? false);
  const html = $derived(renderMarkdown(text, { math, diagrams }));
  let root: HTMLDivElement | undefined = $state();

  $effect(() => {
    void html;
    if (!root) return;
    if (math) void renderMath(root).catch(() => {});
    if (diagrams && !streaming) void renderDiagrams(root).catch(() => {});
  });

  async function copy(button: HTMLElement) {
    const code = button.closest(".code-block")?.querySelector("code")?.textContent ?? "";
    try {
      await navigator.clipboard.writeText(code);
      button.textContent = "Copied";
    } catch {
      button.textContent = "Couldn't copy";
    }
    setTimeout(() => (button.textContent = "Copy"), 1500);
  }

  // Links and copy buttons come from rendered HTML, so clicks are handled here.
  function onclick(event: MouseEvent) {
    const target = event.target as HTMLElement | null;
    const button = target?.closest<HTMLElement>("[data-copy-code]");
    if (button) {
      event.preventDefault();
      void copy(button);
      return;
    }
    const link = target?.closest("a");
    if (link) {
      // Never navigate the app window; open web links in the browser.
      event.preventDefault();
      if (link.hasAttribute("data-external")) void openLink(link.getAttribute("href") ?? "");
    }
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="markdown" bind:this={root} {onclick}>
  <!-- eslint-disable-next-line svelte/no-at-html-tags -- sanitized in renderMarkdown -->
  {@html html}
</div>

<style>
  .markdown {
    line-height: var(--line-height-normal);
    overflow-wrap: anywhere;
  }
  .markdown :global(:first-child) {
    margin-top: var(--space-0);
  }
  .markdown :global(:last-child) {
    margin-bottom: var(--space-0);
  }
  .markdown :global(p),
  .markdown :global(ul),
  .markdown :global(ol),
  .markdown :global(blockquote),
  .markdown :global(table) {
    margin: var(--space-0) var(--space-0) var(--space-3);
  }
  .markdown :global(ul),
  .markdown :global(ol) {
    padding-left: var(--space-6);
  }
  .markdown :global(h1),
  .markdown :global(h2),
  .markdown :global(h3),
  .markdown :global(h4) {
    margin: var(--space-4) var(--space-0) var(--space-2);
    font-weight: var(--font-weight-semibold);
    line-height: var(--line-height-tight);
  }
  .markdown :global(h1) {
    font-size: var(--font-size-xl);
  }
  .markdown :global(h2) {
    font-size: var(--font-size-lg);
  }
  .markdown :global(h3),
  .markdown :global(h4) {
    font-size: var(--font-size-md);
  }
  .markdown :global(a) {
    color: var(--color-accent);
  }
  .markdown :global(blockquote) {
    padding-left: var(--space-3);
    color: var(--color-text-muted);
    border-left: var(--border-width-strong) solid var(--color-border-strong);
  }
  .markdown :global(table) {
    border-collapse: collapse;
  }
  .markdown :global(th),
  .markdown :global(td) {
    padding: var(--space-1) var(--space-2);
    border: var(--border-width) solid var(--color-border);
  }
  .markdown :global(:not(pre) > code) {
    padding: var(--space-0) var(--space-1);
    font-family: var(--font-mono);
    font-size: var(--font-size-sm);
    color: var(--color-code-text);
    background: var(--color-code-bg);
    border-radius: var(--radius-sm);
  }
  .markdown :global(.image-placeholder) {
    color: var(--color-text-muted);
  }
  .markdown :global(.code-block) {
    margin: var(--space-0) var(--space-0) var(--space-3);
    background: var(--color-code-bg);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    overflow: hidden;
  }
  .markdown :global(.code-head) {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: var(--space-1) var(--space-2) var(--space-1) var(--space-3);
    font-size: var(--font-size-xs);
    color: var(--color-text-muted);
    border-bottom: var(--border-width) solid var(--color-border);
  }
  .markdown :global(.code-copy) {
    padding: var(--space-0) var(--space-2);
    font: inherit;
    color: inherit;
    background: transparent;
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-sm);
    cursor: pointer;
  }
  .markdown :global(pre) {
    margin: var(--space-0);
    padding: var(--space-3);
    overflow-x: auto;
  }
  .markdown :global(pre code) {
    font-family: var(--font-mono);
    font-size: var(--font-size-sm);
    line-height: var(--line-height-normal);
    color: var(--color-code-text);
  }
  .markdown :global(.math-display) {
    margin: var(--space-0) var(--space-0) var(--space-3);
    overflow-x: auto;
  }
  .markdown :global(.diagram) {
    margin: var(--space-0) var(--space-0) var(--space-3);
  }
  .markdown :global(.diagram-figure) {
    overflow-x: auto;
  }
  .markdown :global(.diagram-source) {
    padding: var(--space-3);
    background: var(--color-code-bg);
    border-radius: var(--radius-md);
  }
  .markdown :global(.diagram-error) {
    margin: var(--space-0) var(--space-0) var(--space-2);
    font-size: var(--font-size-sm);
    color: var(--color-danger);
  }
  .markdown :global(.hljs-keyword),
  .markdown :global(.hljs-built_in),
  .markdown :global(.hljs-literal),
  .markdown :global(.hljs-selector-tag) {
    color: var(--color-syntax-keyword);
  }
  .markdown :global(.hljs-string),
  .markdown :global(.hljs-regexp),
  .markdown :global(.hljs-addition) {
    color: var(--color-syntax-string);
  }
  .markdown :global(.hljs-number),
  .markdown :global(.hljs-symbol) {
    color: var(--color-syntax-number);
  }
  .markdown :global(.hljs-comment),
  .markdown :global(.hljs-quote),
  .markdown :global(.hljs-deletion),
  .markdown :global(.hljs-meta) {
    color: var(--color-syntax-comment);
  }
  .markdown :global(.hljs-title),
  .markdown :global(.hljs-section) {
    color: var(--color-syntax-title);
  }
  .markdown :global(.hljs-type),
  .markdown :global(.hljs-class),
  .markdown :global(.hljs-variable.language_) {
    color: var(--color-syntax-type);
  }
  .markdown :global(.hljs-attr),
  .markdown :global(.hljs-attribute),
  .markdown :global(.hljs-property),
  .markdown :global(.hljs-name) {
    color: var(--color-syntax-attr);
  }
</style>
