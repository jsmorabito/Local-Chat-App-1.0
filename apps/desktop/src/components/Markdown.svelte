<script lang="ts">
  import { iconSvg } from "../lib/icons";
  import { openInMainWindow, openLink, openRouteInMainWindow } from "../lib/backend";
  import type { SidebarItem } from "../lib/chatList";
  import {
    chatIndex,
    chatIndexAge,
    forgetChatIndex,
    freshChats,
    resolveChat,
  } from "../lib/chatLinks";
  import { stateIcon, type Issue } from "../lib/issues";
  import { renderMarkdown } from "../lib/markdown";
  import { href } from "../lib/router";
  import { renderDiagrams, renderMath } from "../lib/richRender";

  interface Props {
    text: string;
    /** Math and diagrams, from settings (both off by default). */
    rendering?: { math: boolean; diagrams: boolean };
    /** The text is still arriving: diagrams wait until it is complete. */
    streaming?: boolean;
    /** Issues the chat's tool results mention, so an issue link can show its status and title. */
    issues?: Map<string, Issue>;
    /** Called with the rendered element each time it is drawn (the docs add anchors and callouts). */
    decorate?: (root: HTMLElement) => void;
  }
  let { text, rendering, streaming = false, issues, decorate }: Props = $props();

  const math = $derived(rendering?.math ?? false);
  const diagrams = $derived(rendering?.diagrams ?? false);
  const html = $derived(renderMarkdown(text, { math, diagrams }));
  let root: HTMLDivElement | undefined = $state();

  $effect(() => {
    void html;
    if (!root) return;
    decorate?.(root);
    if (math) void renderMath(root).catch(() => {});
    if (diagrams && !streaming) void renderDiagrams(root).catch(() => {});
    // The chip under the pointer was just replaced, and a removed element never says the pointer
    // left; the card would stay up.
    card = null;
    void chipChats(root);
    chipTasks(root, issues);
  });

  const TASK_ICON = iconSvg("circle-check", "chip-icon");
  /** An issue in a task app: `…/issue/TAS-4`. */
  const TASK_HREF = /\/issue\/([A-Za-z][A-Za-z0-9]*-\d+)\/?(?:[?#].*)?$/;

  /**
   * Links to an issue become chips like Linear's: its status icon, identifier and title when the
   * chat's tool results have them, else the link's own words. Clicking opens it in the browser.
   * A chip drawn before the issue was known is drawn again once it is.
   */
  function chipTasks(el: HTMLElement, known: Map<string, Issue> | undefined) {
    for (const link of el.querySelectorAll<HTMLAnchorElement>("a[data-external]")) {
      const href = link.getAttribute("href") ?? "";
      const id = TASK_HREF.exec(href)?.[1]?.toUpperCase();
      if (!id) continue;
      const issue = known?.get(id);
      const stamp = issue ? `${issue.title}|${issue.state?.type}|${issue.state?.color}` : "";
      if (link.dataset.taskStamp === stamp && link.classList.contains("task-chip")) continue;
      // The link's own words, kept from the first time so a redraw still has them.
      link.dataset.words ??= link.textContent?.trim() ?? "";
      const words = link.dataset.words;
      link.dataset.taskStamp = stamp;
      link.classList.add("task-chip");
      link.innerHTML = issue ? stateIcon(issue.state?.type, issue.state?.color) : TASK_ICON;
      const ident = document.createElement("span");
      ident.className = "chip-id";
      ident.textContent = id;
      link.append(ident);
      // The title from the task app; without it the link's words, unless they're just the id or
      // the address.
      const title = issue?.title ?? (words === href || words.toUpperCase() === id ? "" : words);
      if (title) {
        const t = document.createElement("span");
        t.className = "chip-title";
        t.textContent = ` ${title}`;
        link.append(t);
      }
      link.setAttribute("aria-label", `Open task: ${title ? `${id} ${title}` : id}`);
    }
  }

  /** Chats by key, for the hover card. */
  let chats = new Map<string, SidebarItem>();
  const CHAT_ICON = iconSvg("message-square", "chip-icon");

  /** A link the chat list didn't know is re-checked against a fresh list once it's this old (a
   * chat made a moment ago). */
  const RECHECK_MS = 1000;

  /** Links to saved chats become chips that open them; other wikilinks read as plain text. */
  async function chipChats(el: HTMLElement) {
    const links = [...el.querySelectorAll<HTMLAnchorElement>("a[data-wikilink]")];
    if (links.length === 0) return;
    // Drawn at once from a fresh list, so a streaming reply's chips don't flash as plain text.
    const missed = chip(links, freshChats() ?? (await chatIndex()));
    if (missed.length > 0 && chatIndexAge() > RECHECK_MS) {
      forgetChatIndex();
      chip(missed, await chatIndex());
    }
  }

  /** Turns the links that name saved chats into chips; returns the ones that don't. */
  function chip(links: HTMLAnchorElement[], items: SidebarItem[]): HTMLAnchorElement[] {
    const missed: HTMLAnchorElement[] = [];
    for (const link of links) {
      if (!link.isConnected) continue;
      const chat = resolveChat(link.dataset.wikilink ?? "", items);
      if (!chat) {
        missed.push(link);
        continue;
      }
      chats.set(chat.key, chat);
      link.dataset.chatKey = chat.key;
      link.classList.add("chat-chip");
      link.setAttribute("role", "link");
      link.setAttribute("tabindex", "0");
      link.setAttribute("aria-label", `Open chat: ${chat.title}`);
      const title = document.createElement("span");
      title.className = "chip-title";
      title.textContent = chat.title;
      link.innerHTML = CHAT_ICON;
      link.append(title);
    }
    return missed;
  }

  const inQuickWindow = () => document.documentElement.classList.contains("quick-window");

  function openChat(key: string) {
    card = null;
    // The small windows hand the chat to the main window; the main window just goes there.
    if (inQuickWindow()) void openInMainWindow(key).catch(() => {});
    else location.hash = href({ name: "chat", chatId: key });
  }

  /** The chat under the pointer (or keyboard focus), and where to show its card. */
  let card = $state<{ chat: SidebarItem; x: number; y: number; above: boolean } | null>(null);
  const CARD_WIDTH = 260;
  const CARD_ROOM = 120;

  function showCard(chip: HTMLElement) {
    const chat = chats.get(chip.dataset.chatKey ?? "");
    if (!chat) return;
    const r = chip.getBoundingClientRect();
    const x = Math.max(8, Math.min(r.left, window.innerWidth - CARD_WIDTH - 8));
    const above = r.bottom + CARD_ROOM > window.innerHeight && r.top > CARD_ROOM;
    card = { chat, x, y: above ? r.top - 6 : r.bottom + 6, above };
  }

  function chipAt(event: Event): HTMLElement | null {
    return (event.target as HTMLElement | null)?.closest<HTMLElement>("[data-chat-key]") ?? null;
  }

  const when = (ms: number) =>
    ms
      ? new Date(ms).toLocaleString(undefined, {
          month: "short",
          day: "numeric",
          hour: "numeric",
          minute: "2-digit",
        })
      : "";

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
    const chip = target?.closest<HTMLElement>("[data-chat-key]");
    if (chip) {
      event.preventDefault();
      openChat(chip.dataset.chatKey!);
      return;
    }
    const link = target?.closest("a");
    if (link) {
      // Never navigate the app window; open web links in the browser.
      event.preventDefault();
      const to = link.getAttribute("href") ?? "";
      if (link.hasAttribute("data-external")) void openLink(to);
      else if (link.hasAttribute("data-app-route")) {
        // A page of Settings: the small windows hand it to the main window.
        if (inQuickWindow()) void openRouteInMainWindow(to).catch(() => {});
        else location.hash = to;
      }
    }
  }

  /**
   * Moves the card to the end of the page. The message list fades out at its edges with a mask,
   * which would also fade or cut off a card that sits near or past those edges.
   */
  function toBody(node: HTMLElement) {
    document.body.appendChild(node);
    return { destroy: () => node.remove() };
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div
  class="markdown"
  bind:this={root}
  {onclick}
  onmouseover={(e) => {
    const chip = chipAt(e);
    if (chip) showCard(chip);
  }}
  onmouseout={(e) => {
    if (chipAt(e) && !chipAt({ target: e.relatedTarget } as Event)) card = null;
  }}
  onfocusin={(e) => {
    const chip = chipAt(e);
    if (chip) showCard(chip);
  }}
  onfocusout={() => (card = null)}
  onkeydown={(e) => {
    const chip = chipAt(e);
    if (chip && (e.key === "Enter" || e.key === " ")) {
      e.preventDefault();
      openChat(chip.dataset.chatKey!);
    }
  }}
>
  <!-- eslint-disable-next-line svelte/no-at-html-tags -- sanitized in renderMarkdown -->
  {@html html}
</div>
{#if card}
  <!-- Like Linear's issue card: what the chip opens, before you click. -->
  <div
    use:toBody
    class="chat-card"
    class:above={card.above}
    role="tooltip"
    style:left="{card.x}px"
    style:top="{card.y}px"
  >
    <p class="card-meta text-meta">{card.chat.libraryLabel}</p>
    <p class="card-title">{card.chat.title}</p>
    <p class="card-foot text-meta">
      {#if card.chat.updated}<span>Updated {when(card.chat.updated)}</span>{/if}
      <span>{inQuickWindow() ? "Click to open in the main window" : "Click to open"}</span>
    </p>
  </div>
{/if}

<style>
  /* A chat the reply links to: a soft chip, like Linear's issue references. */
  .markdown :global(.chat-chip),
  .markdown :global(.task-chip) {
    display: inline;
    padding: var(--size-chip-pad);
    color: var(--color-text);
    text-decoration: none;
    background: var(--color-bg-subtle);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-sm);
    cursor: pointer;
    box-decoration-break: clone;
    -webkit-box-decoration-break: clone;
  }
  .markdown :global(.chat-chip:hover),
  .markdown :global(.chat-chip:focus-visible),
  .markdown :global(.task-chip:hover),
  .markdown :global(.task-chip:focus-visible) {
    border-color: var(--color-border-strong);
    outline: none;
  }
  .markdown :global(.chip-icon) {
    display: inline-block;
    width: var(--size-chip-icon);
    height: var(--size-chip-icon);
    margin-right: var(--size-chip-gap);
    vertical-align: -0.12em;
    fill: none;
    stroke: var(--color-text-muted);
    stroke-width: 1.4;
    stroke-linejoin: round;
  }
  .markdown :global(.chip-id) {
    color: var(--color-text-muted);
  }
  /* A wikilink to anything but a chat reads as its words. */
  .markdown :global(a.wikilink:not(.chat-chip)) {
    color: inherit;
    text-decoration: none;
  }
  .chat-card {
    position: fixed;
    z-index: var(--z-popover);
    width: var(--size-chat-card);
    padding: var(--space-3);
    font-size: var(--font-size-sm);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-lg);
    pointer-events: none;
  }
  .chat-card.above {
    transform: translateY(-100%);
  }
  .chat-card p {
    margin: var(--space-0);
  }
  .card-meta {
    color: var(--color-text-faint);
  }
  .card-title {
    margin-top: var(--space-1) !important;
    font-weight: var(--font-weight-medium);
    color: var(--color-text);
    overflow-wrap: anywhere;
  }
  .card-foot {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: var(--space-2);
    margin-top: var(--space-2) !important;
    padding-top: var(--space-2);
    color: var(--color-text-muted);
    border-top: var(--border-width) solid var(--color-border);
  }
  .markdown {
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
  .markdown :global(h4),
  .markdown :global(h5),
  .markdown :global(h6) {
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
  /* The smallest headings stay the size of the text around them: weight marks them. */
  .markdown :global(h5),
  .markdown :global(h6) {
    font-size: inherit;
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
