<script lang="ts">
  import { onMount } from "svelte";
  import ChatView from "./ChatView.svelte";
  import HorseOrb from "./HorseOrb.svelte";
  import {
    continueInFloating,
    getSettings,
    onVoiceLevel,
    onQuickClose,
    onVoicePartial,
    onVoiceState,
    onVoiceTranscript,
    quickHide,
    quickSetExpanded,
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
  const BARS = 56;
  let levels = $state<number[]>(Array(BARS).fill(0));
  /** What has been heard so far while dictating ("" before the first words); null otherwise. */
  let partial = $state<string | null>(null);
  /** The live transcript in the card: its last words, as the card stays small. */
  const LIVE_CHARS = 280;
  const cardPartial = $derived(
    partial && partial.length > LIVE_CHARS ? `…${partial.slice(-LIVE_CHARS)}` : partial,
  );
  let root: HTMLElement | undefined = $state(undefined);
  /** The last request to switch the window between card and chat, so the next waits for it. */
  let expanding: Promise<void> = Promise.resolve();
  /** The provider and model the quick action setting names, read fresh for each request. */
  let preferred = $state<{ providerId: string; model: string } | null>(null);
  /** A spoken request waiting for the chat view to be ready for it. */
  let pending = $state<{ text: string; send: boolean } | null>(null);
  /** A request has been made, so the full chat shows; until then only the compact listening card. */
  let started = $state(false);
  /** The key that talks, as its keycap, for the card's Stop hint. */
  let keycap = $state("⌥");
  const KEYCAPS: Record<string, string> = {
    "right-option": "⌥",
    "right-command": "⌘",
    "right-control": "⌃",
    fn: "fn",
  };

  async function deliver(text: string) {
    partial = null;
    started = true;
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
      // Anything already typed in the box goes with what you said, as the box showed it.
      const typed = current.takeDraft();
      const message = typed ? `${typed} ${text}` : text;
      void current.sendText(message).then((ok) => {
        if (!ok) current.draftText(message);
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
      // Leave it in the message box, focused, to read before pressing Send.
      view.draftText(text);
      view.focusComposer();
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
    started = false;
    generation++;
  }

  function end() {
    // Ending stops a reply still being written; the chat stays in history either way.
    if (busy) view?.stopReply();
    void quickHide();
    reset();
  }

  /** The model closed the window: it goes now, and the next action starts clean once the reply
   * that closed it has finished (ending it now would cut off its last words). */
  let closing = $state(false);
  function closeFromModel() {
    void quickHide();
    if (busy) closing = true;
    else reset();
  }
  $effect(() => {
    if (closing && !busy) {
      closing = false;
      reset();
    }
  });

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
      partial = "";
      // The model closed the window and its reply is still finishing: this is a new action, so
      // start it clean now (the old reply carries on and is saved) rather than wiping it later.
      if (closing) {
        closing = false;
        reset();
      }
      void getSettings()
        .then(({ settings }) => (keycap = KEYCAPS[settings.voice.triggerKey] ?? "⌥"))
        .catch(() => {});
    }
    voice = event;
    clearTimeout(errorTimer);
    // Transcribing keeps the live text up until the finished text replaces it.
    if (event.state === "idle" || event.state === "error") partial = null;
    // The talk key opens this window without focus, so a tap, silence or a failure that leaves
    // nothing to show has to close it from here.
    if (
      event.state === "idle" &&
      event.detail &&
      ["cancelled", "silence", "too-short", "typed"].includes(event.detail) &&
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
    keep(
      onQuickClose((label) => {
        if (label === "action") closeFromModel();
      }),
    );
    keep(onVoiceLevel((level) => (levels = [...levels.slice(1), level])));
    // A late preview after the recording ended would bring back text that's already final.
    keep(
      onVoicePartial((text) => {
        if (voice.state === "listening") partial = text;
      }),
    );
    return () => {
      gone = true;
      clearTimeout(errorTimer);
      for (const stop of stops) stop();
    };
  });

  // The listening card makes the window as tall as its content. Once a request is made the window
  // shows the chat at the size you last dragged it to, like the floating chat, and keeps it.
  $effect(() => {
    if (!root) return;
    const el = root;
    const expanded = started;
    let live = true;
    const fit = () => {
      if (live && !expanded) void quickSetHeight(Math.ceil(el.getBoundingClientRect().height));
    };
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    // Switch the window over first, so the card's height isn't ignored as the chat's. The switches
    // go one after another, so a quick start-then-end can't land in the wrong order.
    expanding = expanding.then(() => quickSetExpanded(expanded)).catch(() => {});
    void expanding.finally(fit);
    return () => {
      live = false;
      observer.disconnect();
    };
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

<div class="window" class:expanded={started} bind:this={root}>
  {#if !started}
    <!-- Just the voice, like a dictation pill: the chat appears once a request is made. -->
    <div class="card" data-tauri-drag-region="deep">
      <div class="stage" data-tauri-drag-region>
        {#if voice.state === "listening"}
          <svg class="big-wave" viewBox="0 0 {BARS * 4} 48" aria-hidden="true">
            {#each levels as level, i (i)}
              {@const h = 3 + level * 42}
              <rect x={i * 4 + 0.5} y={24 - h / 2} width="2.5" height={h} rx="1.25" />
            {/each}
          </svg>
        {/if}
        {#if cardPartial}
          <!-- What's been heard so far, in italics until it's final. -->
          <p class="live" aria-live="polite"><em>{cardPartial}</em></p>
        {/if}
        <span
          class="message"
          class:caption={voice.state === "listening" || !!cardPartial}
          class:busy={voice.state === "transcribing"}
          role="status">{status ?? "Quick action"}</span
        >
      </div>
      <div class="strip">
        <span class="mode"
          ><svg viewBox="0 0 24 24" aria-hidden="true"
            ><path
              d="M12 3C6.5 3 2 6.6 2 11c0 2.3 1.2 4.4 3.200 5.800-.2 1.500-.9 2.800-1.900 3.700 2.200-.1 4.100-.9 5.400-1.900.9.2 1.900.4 3.300.4 5.500 0 10-3.600 10-8S17.500 3 12 3z"
            /></svg
          >Default</span
        >
        <span class="spacer" data-tauri-drag-region></span>
        {#if voice.state === "listening"}
          <button type="button" class="action" onclick={() => voiceStop()}
            >Stop <kbd>{keycap}</kbd></button
          >
          <button type="button" class="action" onclick={() => voiceCancel()}
            >Cancel <kbd>esc</kbd></button
          >
        {:else}
          <button type="button" class="action" onclick={end}>Close <kbd>esc</kbd></button>
        {/if}
      </div>
    </div>
  {:else}
    <div class="bar" data-tauri-drag-region="deep">
      <!-- Room for the window's traffic lights, drawn by macOS over the corner. -->
      <span class="lights" aria-hidden="true"></span>
      {#if voice.state === "transcribing" || voice.state === "error"}
        <span
          class="dot"
          class:busy={voice.state === "transcribing"}
          class:bad={voice.state === "error"}
          aria-hidden="true"
        ></span>
      {/if}
      <!-- Always present, so changes to it are announced. -->
      <span class="status" role="status">{status ?? ""}</span>
      <span class="spacer" data-tauri-drag-region></span>
      {#if voice.state === "idle"}
        <span class="orb-slot"><HorseOrb working={busy} /></span>
      {/if}
      {#if voice.state === "listening" && voice.detail === "latched"}
        <button type="button" class="tool on" onclick={() => voiceStop()}>Done</button>
        <button type="button" class="tool" onclick={() => voiceCancel()}>Cancel</button>
      {/if}
      {#if chatKey}
        <button
          type="button"
          class="expand"
          aria-label="Continue in floating chat"
          title="Continue in floating chat"
          disabled={busy}
          onclick={carryOn}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5.5 3H13v7.5M13 3 3.5 12.5" /></svg>
        </button>
      {/if}
    </div>
  {/if}
  <div class="chat" hidden={!started}>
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
        voiceLevels={voice.state === "listening" ? levels : null}
        voiceText={partial}
        onVoiceStop={() => voiceStop()}
      />
    {/key}
  </div>
</div>

<style>
  .window {
    position: relative;
    overflow: hidden;
    background: var(--color-panel-glass);
  }
  /* With the chat showing, the page fills the window, whose size you set by dragging its edges. */
  .window.expanded {
    display: flex;
    flex-direction: column;
    height: 100%;
  }
  .window.expanded > .chat:not([hidden]) {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: var(--space-0);
  }
  /* The horse sits in the middle of the bar. */
  .orb-slot {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    pointer-events: none;
  }
  .chat[hidden] {
    display: none;
  }
  .card {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-3);
  }
  .stage {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    align-items: center;
    justify-content: center;
    min-height: var(--size-listen-stage);
    /* Keep clear of the traffic lights in the corner. */
    padding: var(--space-3) var(--size-quick-lights);
  }
  .big-wave {
    width: 100%;
    height: var(--size-wave-big);
    fill: var(--color-text);
    opacity: 0.8;
  }
  .message {
    font-size: var(--font-size-md);
    color: var(--color-text-muted);
  }
  .live {
    margin: var(--space-0);
    font-size: var(--font-size-md);
    line-height: var(--line-height-normal);
    color: var(--color-text-muted);
    text-align: center;
    overflow-wrap: anywhere;
  }
  .message.caption {
    font-size: var(--font-size-xs);
    color: var(--color-text-faint);
  }
  .message.busy {
    animation: pulse var(--duration-pulse-fast) ease-in-out infinite;
  }
  .strip {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    padding: var(--space-2) var(--space-3);
    font-size: var(--font-size-md);
    color: var(--color-text-muted);
    background: var(--color-bg-subtle);
    border-radius: var(--radius-lg);
  }
  .mode {
    display: inline-flex;
    align-items: center;
    gap: var(--space-3);
  }
  .mode svg {
    width: var(--size-icon-md);
    height: var(--size-icon-md);
    fill: var(--color-text-faint);
  }
  .action {
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
    padding: 0;
    font: inherit;
    color: inherit;
    background: none;
    border: 0;
    cursor: pointer;
  }
  .action:hover {
    color: var(--color-text);
  }
  kbd {
    padding: 0 var(--space-2);
    font: inherit;
    font-size: var(--font-size-sm);
    line-height: var(--line-height-normal);
    color: var(--color-text-muted);
    background: var(--color-surface);
    border-radius: var(--radius-sm);
  }
  /* The header floats over the top of the chat with nothing behind it: the messages scroll
     beneath it, fading out at the edge. */
  .bar {
    position: absolute;
    top: 0;
    right: 0;
    left: 0;
    z-index: var(--z-raised);
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-height: var(--size-quick-bar);
    padding: var(--space-0) var(--space-3);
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
  /* A round frosted button at the right of the header, like the horse orb. */
  .expand {
    display: grid;
    flex: none;
    place-items: center;
    width: var(--size-orb);
    height: var(--size-orb);
    padding: var(--space-0);
    color: var(--color-text);
    background: var(--color-orb-glass);
    backdrop-filter: blur(16px) saturate(1.6);
    border: none;
    border-radius: var(--radius-full);
    cursor: pointer;
  }
  .expand:disabled {
    opacity: 0.5;
    cursor: default;
  }
  .expand svg {
    width: var(--size-icon);
    height: var(--size-icon);
    fill: none;
    stroke: currentColor;
    stroke-width: 1.5;
    stroke-linecap: round;
    stroke-linejoin: round;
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
  @keyframes pulse {
    50% {
      opacity: 0.35;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .dot.busy,
    .message.busy {
      animation: none;
    }
  }
</style>
