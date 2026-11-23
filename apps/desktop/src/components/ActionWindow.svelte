<script lang="ts">
  import { onMount } from "svelte";
  import ChatView from "./ChatView.svelte";
  import {
    continueInFloating,
    getSettings,
    onVoiceLevel,
    onVoiceState,
    onVoiceTranscript,
    quickHide,
    quickSetHeight,
    voiceCancel,
    voiceStop,
    type VoiceStateEvent,
  } from "../lib/backend";
  import { ACTION_TAG } from "../lib/quickThread";

  /** The chat this action made ("<library id>/<path>"); none until the request is sent. */
  let chatKey = $state<string | undefined>(undefined);
  /** Remounts the chat view for each new action. */
  let generation = $state(0);
  let view = $state<ChatView | undefined>(undefined);
  /** The reply is being written, or a tool call is waiting for you. */
  let busy = $state(false);
  let voice = $state<VoiceStateEvent>({ state: "idle", detail: null });
  const BARS = 28;
  let levels = $state<number[]>(Array(BARS).fill(0));
  let root: HTMLElement | undefined = $state(undefined);
  /** The provider and model the quick action setting names, read fresh for each request. */
  let preferred = $state<{ providerId: string; model: string } | null>(null);
  /** A spoken request waiting for the chat view to be ready for it. */
  let pending = $state<{ text: string; send: boolean } | null>(null);

  async function deliver(text: string) {
    let send = true;
    let chosen: { providerId: string; model: string } | null = null;
    try {
      const { voice } = (await getSettings()).settings;
      send = voice.autoSend;
      if (voice.actionProvider) {
        chosen = { providerId: voice.actionProvider, model: voice.actionModel };
      }
    } catch {
      // Settings can't be read: send, as that is the default.
    }
    // Speaking again while an action's chat is open is a reply in that same chat.
    if (chatKey && view) {
      const current = view;
      if (!send || busy) {
        current.draftText(text);
        current.focusComposer();
        return;
      }
      void current.sendText(text).then((ok) => {
        if (!ok) current.draftText(text);
      });
      return;
    }
    preferred = chosen;
    // Otherwise a spoken request is its own action, in its own chat.
    chatKey = undefined;
    generation++;
    pending = { text, send };
  }

  // Hand the request to the fresh chat view as soon as it exists.
  $effect(() => {
    if (!view || !pending) return;
    const { text, send } = pending;
    pending = null;
    if (!send) {
      view.draftText(text);
      return;
    }
    const current = view;
    void current.sendText(text).then((ok) => {
      // It couldn't be sent: leave it in the message box so nothing is lost.
      if (!ok) current.draftText(text);
    });
  });

  function onChatKey(key: string) {
    chatKey = key;
  }

  /** Forget the finished action, so the next one starts clean. */
  function reset() {
    chatKey = undefined;
    busy = false;
    pending = null;
    generation++;
  }

  function end() {
    // Ending stops a reply still being written; the chat stays in history either way.
    if (busy) view?.stopReply();
    void quickHide();
    reset();
  }

  function carryOn() {
    if (!chatKey || busy) return;
    const key = chatKey;
    void continueInFloating(key);
    reset();
  }

  function unattended(): boolean {
    return !document.hasFocus();
  }

  let errorTimer: ReturnType<typeof setTimeout> | undefined;

  function onVoice(event: VoiceStateEvent) {
    if (event.state === "listening" && voice.state !== "listening") {
      levels = Array(BARS).fill(0);
    }
    voice = event;
    clearTimeout(errorTimer);
    // The talk key opens this window without focus, so a tap, silence or a failure that leaves
    // nothing to show has to close it from here.
    if (
      event.state === "idle" &&
      event.detail &&
      ["cancelled", "silence", "too-short"].includes(event.detail) &&
      !chatKey
    ) {
      void quickHide();
    } else if (event.state === "error" && !chatKey) {
      errorTimer = setTimeout(() => {
        if (unattended()) void quickHide();
      }, 4000);
    }
  }

  onMount(() => {
    const stops: Array<() => void> = [];
    let gone = false;
    const keep = (p: Promise<() => void>) =>
      p.then((stop) => (gone ? stop() : stops.push(stop))).catch(() => {});
    keep(onVoiceState(onVoice));
    keep(onVoiceTranscript((text) => void deliver(text)));
    keep(onVoiceLevel((level) => (levels = [...levels.slice(1), level])));
    return () => {
      gone = true;
      clearTimeout(errorTimer);
      for (const stop of stops) stop();
    };
  });

  // Make the window as tall as the content.
  $effect(() => {
    if (!root) return;
    const el = root;
    const fit = () => void quickSetHeight(Math.ceil(el.getBoundingClientRect().height));
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    fit();
    return () => observer.disconnect();
  });

  function onkeydown(event: KeyboardEvent) {
    if (event.key !== "Escape") return;
    event.preventDefault();
    // Esc while listening throws the recording away; otherwise it ends the action.
    if (voice.state === "listening") void voiceCancel();
    else end();
  }

  const status = $derived(
    voice.state === "listening"
      ? voice.detail === "latched"
        ? "Listening… tap the key again to send"
        : "Listening… release the key to send"
      : voice.state === "transcribing"
        ? "Transcribing…"
        : voice.state === "error"
          ? (voice.detail ?? "Something went wrong")
          : null,
  );

  const newChat = { tags: [ACTION_TAG] };
</script>

<svelte:window {onkeydown} />

<div class="window" bind:this={root}>
  <div class="bar" data-tauri-drag-region="deep">
    <!-- Room for the window's traffic lights, drawn by macOS over the corner. -->
    <span class="lights" aria-hidden="true"></span>
    {#if voice.state === "listening"}
      <svg class="wave" viewBox="0 0 {BARS * 4} 16" aria-hidden="true">
        {#each levels as level, i (i)}
          {@const h = 2 + level * 14}
          <rect x={i * 4 + 0.5} y={8 - h / 2} width="2.5" height={h} rx="1.25" />
        {/each}
      </svg>
    {:else if voice.state === "transcribing" || voice.state === "error"}
      <span
        class="dot"
        class:busy={voice.state === "transcribing"}
        class:bad={voice.state === "error"}
        aria-hidden="true"
      ></span>
    {/if}
    <span class="status" role="status">{status ?? "Quick action"}</span>
    <span class="spacer" data-tauri-drag-region></span>
    {#if voice.state === "listening" && voice.detail === "latched"}
      <button type="button" class="tool on" onclick={() => voiceStop()}>Done</button>
      <button type="button" class="tool" onclick={() => voiceCancel()}>Cancel</button>
    {/if}
  </div>
  {#key `${generation}:${chatKey ?? ""}`}
    <ChatView
      bind:this={view}
      chatId={chatKey}
      quick
      action
      {onChatKey}
      {newChat}
      {preferred}
      onBusy={(b) => (busy = b)}
    />
  {/key}
  {#if chatKey}
    <div class="footer">
      <button type="button" class="end" onclick={end}>{busy ? "Stop and end" : "End chat"}</button>
      <button type="button" class="primary" disabled={busy} onclick={carryOn}
        >Continue in floating chat</button
      >
    </div>
  {/if}
</div>

<style>
  .window {
    overflow: hidden;
    background: var(--color-panel-glass);
  }
  .bar {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-height: var(--size-quick-bar);
    padding: var(--space-0) var(--space-3);
    border-bottom: var(--border-width) solid var(--color-border);
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
  }
  .lights {
    flex: none;
    width: var(--size-quick-lights);
    align-self: stretch;
  }
  .spacer {
    flex: 1;
    align-self: stretch;
  }
  .wave {
    width: var(--size-wave-width);
    height: var(--size-icon);
    fill: var(--color-danger);
  }
  .dot {
    width: var(--space-2);
    height: var(--space-2);
    border-radius: var(--radius-full);
    background: var(--color-text-faint);
  }
  .dot.busy {
    background: var(--color-accent);
    animation: pulse var(--duration-pulse-fast) ease-in-out infinite;
  }
  .dot.bad {
    background: var(--color-warning);
  }
  .tool {
    padding: var(--space-1) var(--space-2);
    font: inherit;
    font-size: var(--font-size-xs);
    color: var(--color-text-muted);
    background: none;
    border: var(--border-width) solid transparent;
    border-radius: var(--radius-sm);
    cursor: pointer;
  }
  .tool:hover {
    color: var(--color-text);
    background: var(--color-bg-subtle);
  }
  .tool.on {
    color: var(--color-accent);
    background: var(--color-accent-subtle);
  }
  .footer {
    display: flex;
    justify-content: flex-end;
    gap: var(--space-2);
    padding: var(--space-3);
    border-top: var(--border-width) solid var(--color-border);
  }
  .footer button {
    padding: var(--space-2) var(--space-4);
    font: inherit;
    font-size: var(--font-size-sm);
    color: var(--color-text);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border-strong);
    border-radius: var(--radius-md);
    cursor: pointer;
  }
  .footer button.primary {
    color: var(--color-on-accent);
    background: var(--color-accent);
    border-color: var(--color-accent);
  }
  .footer button:disabled {
    opacity: 0.5;
    cursor: default;
  }
  @keyframes pulse {
    50% {
      opacity: 0.35;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .dot.busy {
      animation: none;
    }
  }
</style>
