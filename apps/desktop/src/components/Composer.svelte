<script lang="ts">
  import Icon from "./Icon.svelte";
  import type { Snippet } from "svelte";
  import type { AttachmentInfo } from "../lib/backend";
  import { sendableText, shouldSend } from "../lib/composer";
  import { isMac } from "../lib/shortcuts";
  import { redactText, type RedactionOptions } from "@local-chat/providers";
  import { formatSize } from "../lib/messageParts";
  import { countFindings, describeCounts } from "../lib/redaction";
  import {
    commandLength,
    expandCommand,
    filterCommands,
    slashQuery,
    type SlashCommand,
  } from "../lib/slashCommands";
  import SlashMenu from "./SlashMenu.svelte";

  interface Props {
    /** Controls shown inside the box, between attach and send (the side chat's model pickers). */
    tools?: Snippet;
    /** No fill, no shadow and a smaller corner: just the border, for a box inside a panel. */
    plain?: boolean;
    /** Return false (or a promise of false) to keep the text, for example when saving failed. */
    onSend: (text: string) => boolean | void | Promise<boolean | void>;
    disabled?: boolean;
    /** A reply is streaming: the button becomes Stop. */
    busy?: boolean;
    onStop?: () => void;
    /**
     * Sending is allowed while a reply runs: Enter calls `onSend`, and Cmd+Enter (Ctrl+Enter off
     * a Mac) calls
     * this instead (the chat holds the message until the reply is done).
     */
    onSendLater?: (text: string) => boolean | void | Promise<boolean | void>;
    /** Text to start with (a draft kept while the view was re-created). */
    initialText?: string;
    onTextChange?: (text: string) => void;
    /** Files attached to the message being written. */
    attachments?: AttachmentInfo[];
    onAttach?: () => void;
    onPasteFiles?: (files: File[]) => void;
    onRemoveAttachment?: (attachment: AttachmentInfo) => void;
    attaching?: boolean;
    /** Which secrets get hidden before sending, to say so while typing. */
    redaction?: RedactionOptions;
    /** While dictating: live microphone levels, drawn as a spectrum in place of the text. */
    voiceLevels?: number[] | null;
    /** Ends the dictation; the button while listening. */
    onVoiceStop?: () => void;
    /** While dictating: what has been heard so far (empty before the first words), shown in
     * italics after anything already typed until the finished text replaces it. */
    voiceText?: string | null;
    /** What the empty box says. */
    placeholder?: string;
    /** Starts dictation into this box: shows the mic button. */
    onVoiceStart?: () => void;
    /** Throws away the dictation in progress: a Cancel button beside Done. */
    onVoiceCancel?: () => void;
    /** Told when the box gains or loses the keyboard. Dictating hides the box without
     *  counting as losing it, and the box takes the keyboard back when dictation ends. */
    onFocusChange?: (focused: boolean) => void;
    /** Commands for the slash menu: type "/" in the empty box to pick one. None, no menu. */
    commands?: SlashCommand[];
  }
  let {
    onSend,
    disabled = false,
    busy = false,
    onStop,
    onSendLater,
    initialText = "",
    onTextChange,
    attachments = [],
    onAttach,
    onPasteFiles,
    onRemoveAttachment,
    attaching = false,
    redaction,
    voiceLevels = null,
    onVoiceStop,
    voiceText = null,
    placeholder = "Message",
    onVoiceStart,
    onVoiceCancel,
    onFocusChange,
    tools,
    plain = false,
    commands = [],
  }: Props = $props();
  const uid = $props.id();
  /** Dictating: the box shows the live transcript instead of the editable text. */
  const dictating = $derived(voiceLevels !== null || voiceText !== null);

  /** The box had the keyboard, counting the time it's hidden while dictating. */
  let focused = false;
  function setFocused(now: boolean) {
    if (now === focused) return;
    focused = now;
    onFocusChange?.(now);
  }
  // Give the keyboard back once dictation ends, so the next press of the talk key comes here too,
  // unless you moved to something else meanwhile: then the box has lost it.
  let wasDictating = false;
  $effect(() => {
    if (wasDictating && !dictating && focused) {
      queueMicrotask(() => {
        const now = document.activeElement;
        if (!now || now === document.body || now === field) field?.focus();
        else setFocused(false);
      });
    }
    wasDictating = dictating;
  });
  $effect(() => () => setFocused(false));

  /** The gear's settings are showing. */
  let toolsOpen = $state(false);
  let toolsEl: HTMLDivElement | undefined = $state(undefined);
  // svelte-ignore state_referenced_locally
  let text = $state(initialText);
  let sending = $state(false);
  // Say before sending which secrets the model won't see.
  const willHide = $derived(
    redaction && text.length < 200_000
      ? describeCounts(countFindings(redactText(text, redaction).findings))
      : "",
  );
  // A command that needs words after it ("/remember") isn't ready to send yet.
  const expansion = $derived(expandCommand(text, commands));
  const hasContent = $derived(
    expansion.kind !== "incomplete" && (sendableText(text) !== null || attachments.length > 0),
  );
  // While a reply runs, a message can still be sent when the chat can hold it (`onSendLater`).
  let canSend = $derived(
    !disabled && !sending && (!busy || !!onSendLater) && !attaching && hasContent,
  );

  let field: HTMLTextAreaElement | undefined = $state(undefined);

  // The slash menu: open while the box holds just "/" and a word that some command matches.
  let dismissed = $state(false);
  let active = $state(0);
  const matches = $derived.by(() => {
    const query = dismissed || dictating ? null : slashQuery(text);
    return query === null || commands.length === 0 ? [] : filterCommands(commands, query);
  });
  const menuOpen = $derived(matches.length > 0);
  const menuId = `slash-${uid}`;
  // The command at the start of the text, drawn in the accent colour. A text box can't colour part
  // of its text, so while there is one an identical copy sits behind the box, and the box's own
  // letters are hidden (its cursor and selection still show).
  const cmdLen = $derived(dictating ? 0 : commandLength(text, commands, menuOpen));
  let mirror: HTMLDivElement | undefined = $state(undefined);
  // A new word starts at the top of the list.
  $effect(() => {
    void matches;
    active = 0;
  });

  /** Do the command: an action runs at once; otherwise "/name " stays in the box to add words to. */
  function choose(command: SlashCommand) {
    text = command.insert !== undefined ? `/${command.name} ` : "";
    onTextChange?.(text);
    field?.focus();
    queueMicrotask(() => field?.setSelectionRange(text.length, text.length));
    command.run?.();
  }
  /** The newest levels that fit across the box. */
  const SPECTRUM_BARS = 40;

  /** Whether there is anything typed in the box. */
  export function hasText(): boolean {
    return text.trim().length > 0;
  }

  /** Move the keyboard to the box. */
  export function focus() {
    field?.focus();
  }

  /** What's typed in the box, trimmed; the box is left empty. */
  export function takeText(): string {
    const typed = text.trim();
    text = "";
    onTextChange?.("");
    return typed;
  }

  /** Put text in the box (after what is already there) and focus it, ready to edit or send. */
  export function draftText(added: string) {
    const trimmed = added.trim();
    if (!trimmed) return;
    text = text.trim() ? `${text.trimEnd()} ${trimmed}` : trimmed;
    onTextChange?.(text);
    field?.focus();
    // Put the cursor after the text.
    queueMicrotask(() => field?.setSelectionRange(text.length, text.length));
  }

  async function send(later = false) {
    if (!canSend) return;
    const typed = sendableText(text) ?? "";
    const value = expansion.kind === "expanded" ? expansion.text : typed;
    sending = true;
    try {
      const ok = await (later && busy && onSendLater ? onSendLater(value) : onSend(value));
      if (ok !== false) {
        text = "";
        onTextChange?.("");
      }
    } finally {
      sending = false;
    }
  }

  function onkeydown(event: KeyboardEvent) {
    if (menuOpen && !event.isComposing) {
      const n = matches.length;
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        active = (active + (event.key === "ArrowDown" ? 1 : n - 1)) % n;
        return;
      }
      if (event.key === "Enter" && !event.shiftKey && !event.altKey) {
        event.preventDefault();
        const picked = matches[active];
        if (picked) choose(picked);
        return;
      }
      if (event.key === "Escape") {
        // Closes the list, not the window behind it.
        event.preventDefault();
        event.stopPropagation();
        dismissed = true;
        return;
      }
    }
    // On a Mac, Ctrl+Enter opens the text field's context menu, so only Cmd+Enter holds a message.
    const mac = isMac();
    if (mac && event.ctrlKey && !event.metaKey && event.key === "Enter") return;
    if (shouldSend(event)) {
      event.preventDefault();
      send(mac ? event.metaKey : event.ctrlKey);
    }
  }

  function onpaste(event: ClipboardEvent) {
    const files = [...(event.clipboardData?.files ?? [])];
    if (files.length === 0 || !onPasteFiles) return;
    event.preventDefault();
    onPasteFiles(files);
  }
</script>

<svelte:window
  onpointerdowncapture={(e) => {
    if (toolsOpen && !toolsEl?.contains(e.target as Node)) toolsOpen = false;
  }}
/>

<form
  class="composer"
  class:plain
  onsubmit={(e) => {
    e.preventDefault();
    send();
  }}
>
  {#if attachments.length > 0}
    <ul class="chips" aria-label="Attachments">
      {#each attachments as a (a.link)}
        <li>
          <span class="chip-name">{a.name}</span>
          <span class="chip-size">{formatSize(a.size)}</span>
          {#if onRemoveAttachment}
            <button
              type="button"
              class="chip-remove"
              aria-label={`Remove ${a.name}`}
              disabled={sending}
              onclick={() => onRemoveAttachment(a)}>×</button
            >
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
  {#if willHide}
    <p class="will-hide" role="status">Hidden from the model when sent: {willHide}</p>
  {/if}
  {#if menuOpen}
    <SlashMenu
      id={menuId}
      commands={matches}
      {active}
      onpick={choose}
      onhover={(i) => (active = i)}
    />
  {/if}
  <div class="field">
    {#if dictating}
      <!-- What you typed stays as it is; what's being said follows in italics until it's final.
           The waveform is in the row below, beside Done. -->
      <div class="dictation">
        <p class="live" aria-live="polite">
          {#if text.trim()}<span class="typed">{text.trim()}</span>{" "}{/if}{#if voiceText}<em
              >{voiceText}</em
            >{:else}<em class="waiting">{voiceLevels ? "Listening…" : "Transcribing…"}</em>{/if}
        </p>
      </div>
    {/if}
    <div class="input" hidden={dictating}>
      {#if cmdLen > 0}
        <div class="mirror" aria-hidden="true" bind:this={mirror}>
          <span class="cmd">{text.slice(0, cmdLen)}</span>{text.slice(cmdLen)}{"\u200b"}
        </div>
      {/if}
      <textarea
        class:has-cmd={cmdLen > 0}
        onscroll={() => {
          if (mirror && field) mirror.scrollTop = field.scrollTop;
        }}
        hidden={dictating}
        bind:this={field}
        bind:value={text}
        {onkeydown}
        {onpaste}
        onfocus={() => setFocused(true)}
        onblur={() => {
          if (!dictating) setFocused(false);
        }}
        oninput={() => {
          dismissed = false;
          onTextChange?.(text);
        }}
        role={menuOpen ? "combobox" : undefined}
        aria-expanded={menuOpen ? true : undefined}
        aria-controls={menuOpen ? menuId : undefined}
        aria-autocomplete={menuOpen ? "list" : undefined}
        aria-activedescendant={menuOpen ? `${menuId}-${active}` : undefined}
        rows="1"
        {placeholder}
        aria-label="Message"
        {disabled}></textarea>
    </div>
  </div>
  <!-- Under the text: attach on the left, the one filled button (send, or stop) on the right. -->
  <div class="row">
    {#if onAttach}
      <button
        type="button"
        class="icon attach"
        aria-label="Attach files"
        title="Attach files"
        disabled={disabled || busy || attaching}
        onclick={onAttach}
      >
        {#if attaching}…{:else}
          <Icon name="plus" />
        {/if}
      </button>
    {/if}
    {#if tools}
      <!-- A gear that opens the chat's other settings (provider, model, mode) above the box. -->
      <div class="tools" bind:this={toolsEl}>
        <button
          type="button"
          class="icon gear"
          aria-label="Chat settings"
          title="Chat settings"
          aria-haspopup="true"
          aria-expanded={toolsOpen}
          onclick={() => (toolsOpen = !toolsOpen)}
        >
          <Icon name="settings" />
        </button>
        {#if toolsOpen}
          <div class="tools-pop" role="group" aria-label="Chat settings">{@render tools()}</div>
        {/if}
      </div>
    {/if}
    <span class="spacer"></span>
    <!-- While listening: the live waveform on the right, next to Cancel and Done, like Claude's. -->
    {#if voiceLevels}
      <svg
        class="spectrum"
        viewBox="0 0 {SPECTRUM_BARS * 4} 16"
        preserveAspectRatio="none"
        role="img"
        aria-label="Listening"
      >
        {#each voiceLevels.slice(-SPECTRUM_BARS) as level, i (i)}
          {@const h = 2 + level * 14}
          <rect x={i * 4 + 0.5} y={8 - h / 2} width="2.5" height={h} rx="1.25" />
        {/each}
      </svg>
    {/if}
    {#if onVoiceStart && !dictating && !busy}
      <button
        type="button"
        class="icon mic"
        aria-label="Dictate"
        title="Dictate"
        {disabled}
        onclick={onVoiceStart}
      >
        <Icon name="mic" />
      </button>
    {/if}
    {#if voiceLevels && onVoiceStop}
      {#if onVoiceCancel}
        <button type="button" class="done" onclick={onVoiceCancel}>Cancel</button>
      {/if}
      <button type="button" class="done" onclick={onVoiceStop}>Done</button>
    {:else if busy && onStop}
      {#if canSend}
        <button
          type="submit"
          class="round send"
          aria-label="Send"
          title="Send: redirects the reply"
        >
          <Icon name="arrow-up" />
        </button>
      {/if}
      <button type="button" class="round stop" aria-label="Stop" title="Stop" onclick={onStop}>
        <Icon name="square" size="var(--size-icon-stop)" />
      </button>
    {:else}
      <button type="submit" class="round send" aria-label="Send" title="Send" disabled={!canSend}>
        <Icon name="arrow-up" />
      </button>
    {/if}
  </div>
</form>

<style>
  .composer {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    padding: var(--space-2);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-composer);
    box-shadow: var(--shadow-md);
    cursor: text;
  }
  /* Inside a panel the box is only a border, so it takes the panel's own fill. */
  .composer.plain {
    background: transparent;
    border-radius: var(--radius-md);
    box-shadow: none;
  }
  /* The gear stays at the left of the row; the attach, dictate and send buttons go to the right. */
  .tools {
    position: relative;
    flex: none;
  }
  .composer.plain .attach {
    order: 1;
  }
  .composer.plain .round {
    order: 2;
  }
  .tools-pop {
    position: absolute;
    bottom: calc(100% + var(--space-2));
    left: var(--space-0);
    z-index: var(--z-popover);
    padding: var(--space-1);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-lg);
  }
  .tools-pop :global(.model-bar) {
    flex-direction: column;
    align-items: flex-start;
  }
  .composer:focus-within {
    border-color: var(--color-border-strong);
  }
  .field {
    display: flex;
  }
  .row {
    display: flex;
    align-items: center;
    gap: var(--space-1);
  }
  .spacer {
    flex: 1;
  }
  /* The box and, when a command is typed, its coloured copy, stacked in one cell. */
  .input {
    display: grid;
    flex: 1;
    min-width: var(--space-0);
  }
  .input[hidden] {
    display: none;
  }
  .input > * {
    grid-area: 1 / 1;
  }
  .mirror {
    max-height: var(--size-composer-max);
    padding: var(--space-1) var(--space-2);
    overflow: hidden;
    font: inherit;
    color: var(--color-text);
    white-space: pre-wrap;
    overflow-wrap: break-word;
    pointer-events: none;
  }
  .cmd {
    color: var(--color-accent);
  }
  textarea.has-cmd,
  textarea.has-cmd:disabled {
    color: transparent;
    -webkit-text-fill-color: transparent;
    caret-color: var(--color-text);
  }
  textarea {
    flex: 1;
    resize: none;
    field-sizing: content;
    min-height: var(--size-composer-min);
    max-height: var(--size-composer-max);
    padding: var(--space-1) var(--space-2);
    font: inherit;
    color: var(--color-text);
    background: transparent;
    border: none;
    outline: none;
  }
  textarea::placeholder {
    color: var(--color-text-faint);
  }
  button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: var(--size-control);
    padding: var(--space-1) var(--space-3);
    font: inherit;
    font-size: var(--font-size-sm);
    font-weight: var(--font-weight-medium);
    color: var(--color-text);
    background: transparent;
    border: none;
    border-radius: var(--radius-md);
    cursor: pointer;
  }
  /* Quiet icon buttons: no border, a soft fill on hover. */
  button.icon {
    width: var(--size-control);
    padding: var(--space-0);
    color: var(--color-text-muted);
    border-radius: var(--radius-full);
  }
  button.icon:hover:not(:disabled),
  button.done:hover {
    color: var(--color-text);
    background: var(--color-bg-subtle);
  }
  button.icon:disabled {
    color: var(--color-text-faint);
    cursor: default;
  }
  /* The one filled button: send, and stop in the same place while a reply is written. */
  button.round {
    width: var(--size-control);
    padding: var(--space-0);
    color: var(--color-on-accent);
    background: var(--color-accent);
    border-radius: var(--radius-full);
  }
  button.round:hover:not(:disabled) {
    background: var(--color-accent-hover);
  }
  button.round:disabled {
    color: var(--color-text-faint);
    background: var(--color-bg-subtle);
    cursor: default;
  }
  button.stop :global(svg) {
    fill: currentColor;
    stroke: none;
  }
  /* The words heard so far, where the text would be. */
  .dictation {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: var(--space-0);
    min-height: var(--size-composer-min);
    padding: var(--space-1) var(--space-2);
  }
  .spectrum {
    flex-shrink: 1;
    width: var(--size-wave-width);
    min-width: var(--space-0);
    height: var(--size-icon);
    margin-right: var(--space-1);
    fill: var(--color-text-muted);
  }
  .live {
    max-height: var(--size-composer-max);
    margin: var(--space-0);
    overflow-y: auto;
    overflow-wrap: anywhere;
  }
  .live em {
    color: var(--color-text-muted);
  }
  .live .waiting {
    color: var(--color-text-faint);
  }
  .will-hide {
    margin: var(--space-0);
    padding: var(--space-0) var(--space-2);
    font-size: var(--font-size-xs);
    color: var(--color-success);
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
    margin: var(--space-0);
    padding: var(--space-0);
    list-style: none;
  }
  .chips li {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    padding: var(--space-1) var(--space-2);
    font-size: var(--font-size-sm);
    background: var(--color-bg-subtle);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
  }
  .chip-size {
    color: var(--color-text-muted);
  }
  .chip-remove {
    min-height: var(--space-0);
    padding: var(--space-0) var(--space-1);
    color: var(--color-text-muted);
    background: transparent;
  }
  /* In the quick windows the composer is a soft pill, like Claude Duet's (not the side chat's, which is `plain`). */
  :global(html.quick-window) .composer:not(.plain) {
    /* The one padding that the pill's radius below is worked out from. */
    --composer-pad-y: var(--space-1);
    padding: var(--composer-pad-y) var(--space-2);
    /* Frosted glass, so the messages scrolling underneath are blurred out. */
    background: var(--color-orb-glass);
    backdrop-filter: blur(var(--size-blur-glass)) saturate(1.6);
    border-color: transparent;
    /* A pill for one line. Taller, it keeps the same corners: a full radius would grow with the
       height and turn a long message into an oval. */
    border-radius: calc(var(--size-control) / 2 + var(--composer-pad-y) + var(--border-width));
    box-shadow: none;
  }
  /* The blinking cursor is enough of a focus cue here. */
  :global(html.quick-window) .composer:not(.plain):focus-within {
    border-color: transparent;
  }
  /* The buttons stay level with the last line as the text grows, like Messages and Claude. */
  :global(html.quick-window) .composer:not(.plain) {
    flex-flow: row wrap;
    align-items: flex-end;
  }
  /* Attachments and the redaction note keep their own line above the pill's row. */
  :global(html.quick-window) .composer:not(.plain) .chips,
  :global(html.quick-window) .composer:not(.plain) .will-hide {
    flex-basis: 100%;
    order: -2;
  }
  :global(html.quick-window) .composer:not(.plain) .field {
    flex: 1;
    min-width: var(--space-0);
  }
  :global(html.quick-window) .composer:not(.plain) textarea,
  :global(html.quick-window) .composer:not(.plain) .dictation {
    min-height: var(--size-control);
  }
  /* About six lines, then it scrolls, so a long paste can't fill the small window. */
  :global(html.quick-window) .composer:not(.plain) textarea {
    max-height: var(--size-composer-max-quick);
    overscroll-behavior: contain;
    scrollbar-width: thin;
  }
  :global(html.quick-window) .composer:not(.plain) .row {
    display: contents;
  }
  :global(html.quick-window) .composer:not(.plain) .spacer {
    display: none;
  }
  :global(html.quick-window) .composer:not(.plain) .attach {
    order: -1;
  }
</style>
