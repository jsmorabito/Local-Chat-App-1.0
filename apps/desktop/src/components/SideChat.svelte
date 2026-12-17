<script lang="ts">
  import { onMount } from "svelte";
  import { chatLibraries, getSettings, trashChat } from "../lib/backend";
  import { refFromKey } from "../lib/chats";
  import type { EditResult, NoteEdit } from "../lib/sideChat";
  import { SIDE_CHAT_OFF, SIDE_CHAT_SAME, sideChatChoice } from "../lib/sideChat";
  import ChatView from "./ChatView.svelte";

  interface Props {
    /** What the view beside the chat holds right now, sent to the model with every reply. */
    context: () => string;
    /** The view's name, for the button and panel labels ("note", "tasks"). */
    label: string;
    /** Whether the open view has a side chat; when not, the button and panel are put away
     *  (the chat itself stays, so a reply in progress carries on). */
    visible?: boolean;
    /** Makes a change the chat suggested to the note beside it; absent when the view isn't a note. */
    onedit?: (edit: NoteEdit) => EditResult;
  }
  let { context, label, visible = true, onedit }: Props = $props();

  let open = $state(false);
  /** The chat being shown ("<library id>/<path>"); none means a new chat. */
  let chatKey = $state<string | undefined>(undefined);
  /** Remounts the chat view when a new chat is started. */
  let generation = $state(0);
  let chat = $state<ChatView | undefined>(undefined);

  /** Opens the side chat with highlighted text quoted in the message box, ready to add to. */
  export function ask(quote: string) {
    open = true;
    const quoted = quote
      .split("\n")
      .map((row) => `> ${row}`.trimEnd())
      .join("\n");
    // The chat view mounts first if this is the first time it opens.
    queueMicrotask(() => {
      chat?.draftText(quoted);
      chat?.focusComposer();
    });
  }

  /** Where side chats are saved (a chat folder's id, or "" for the first one), or not at all. */
  let choice = $state(SIDE_CHAT_SAME);
  /** Read again each time a side chat starts or the panel opens, so a change in Settings counts. */
  async function refreshChoice() {
    try {
      const { settings } = await getSettings();
      choice = sideChatChoice(settings, chatLibraries(settings.libraries));
    } catch {
      // Without the settings, side chats are saved with the others.
    }
  }
  onMount(() => void refreshChoice());

  /** The chat on screen was started while side chats were not being kept. */
  let dropThis = false;

  function onChatKey(key: string) {
    if (!chatKey) dropThis = choice === SIDE_CHAT_OFF;
    chatKey = key;
  }

  /** Moves a chat you are leaving to the trash. A reply still being written is stopped and given
   *  a moment to finish saving first, so it can't write the file again afterwards. */
  async function drop(key: string, view: ChatView | undefined) {
    const ref = refFromKey(key);
    if (!ref) return;
    if (view?.isReplying()) {
      view.stopReply();
      for (let waited = 0; view.isReplying() && waited < 3000; waited += 100) {
        await new Promise((done) => setTimeout(done, 100));
      }
      // The reply's last save follows the end of the stream.
      await new Promise((done) => setTimeout(done, 300));
    }
    try {
      await trashChat(ref.libraryId, ref.path, null, true);
    } catch {
      // Already gone: nothing to tidy.
    }
  }

  function newChat() {
    if (dropThis && chatKey) void drop(chatKey, chat);
    dropThis = false;
    chatKey = undefined;
    generation++;
    void refreshChoice();
  }

  function toggle() {
    open = !open;
    if (open) {
      queueMicrotask(() => chat?.focusComposer());
      if (!chatKey) void refreshChoice();
    }
  }

  /** Closes the panel if it is open; says whether it was (Escape closes it before the window). */
  export function close(): boolean {
    const was = open && visible;
    open = false;
    return was;
  }
</script>

<!-- The chat stays mounted while closed, so a reply in progress carries on. -->
<div
  class="side"
  hidden={!open || !visible}
  role="dialog"
  aria-label={`Side chat about your ${label}`}
>
  <div class="head">
    <span class="title">Side chat</span>
    <button
      type="button"
      class="small"
      aria-label="New side chat"
      title="New chat"
      onclick={newChat}
    >
      <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10" /></svg>
    </button>
    <button
      type="button"
      class="small"
      aria-label="Close side chat"
      title="Close"
      onclick={() => (open = false)}
    >
      <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 4 8 8M12 4l-8 8" /></svg>
    </button>
  </div>
  <div class="chat">
    {#key `${generation}:${chatKey ?? ""}`}
      <ChatView
        bind:this={chat}
        chatId={chatKey}
        quick
        side
        onNoteEdit={onedit}
        saveTo={choice === SIDE_CHAT_OFF || choice === SIDE_CHAT_SAME ? undefined : choice}
        {context}
        {onChatKey}
      />
    {/key}
  </div>
</div>
<button
  type="button"
  class="launch"
  hidden={!visible}
  aria-label={open ? "Close side chat" : `Ask about your ${label}`}
  aria-expanded={open}
  title={`Side chat about your ${label}`}
  onclick={toggle}
>
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path
      d="M3 3.5h10a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H8l-3 2.5v-2.5H3a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1z"
    />
  </svg>
</button>

<style>
  .side {
    position: absolute;
    right: var(--space-3);
    bottom: calc(var(--size-side-chat-button) + var(--space-5));
    z-index: var(--z-popover);
    display: flex;
    flex-direction: column;
    width: min(var(--size-side-chat-width), calc(100% - var(--space-6)));
    height: min(var(--size-side-chat-height), calc(100% - var(--size-quick-bar) - var(--space-12)));
    overflow: hidden;
    background: var(--color-glass-menu);
    backdrop-filter: blur(var(--size-blur-menu)) saturate(1.6);
    border: var(--border-width) solid var(--color-glass-outline);
    border-radius: var(--radius-panel);
    box-shadow: var(--shadow-lg);
  }
  .side[hidden] {
    display: none;
  }
  .head {
    display: flex;
    flex: none;
    align-items: center;
    gap: var(--space-1);
    padding: var(--space-2) var(--space-2) var(--space-2) var(--space-3);
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
  }
  .title {
    flex: 1;
    font-weight: var(--font-weight-medium);
    color: var(--color-text);
  }
  .small {
    display: flex;
    align-items: center;
    justify-content: center;
    width: var(--space-6);
    height: var(--space-6);
    color: inherit;
    background: none;
    border: none;
    border-radius: var(--radius-md);
    cursor: pointer;
  }
  .small:hover {
    color: var(--color-text);
    background: var(--color-glass-hover);
  }
  .small svg,
  .launch svg {
    width: var(--size-icon);
    height: var(--size-icon);
    fill: none;
    stroke: currentColor;
    stroke-linecap: round;
    stroke-linejoin: round;
    stroke-width: var(--size-icon-stroke);
  }
  /* The header here is this panel's own, a plain row, so the messages start right under it. */
  .chat {
    --quick-header-room: var(--size-none);
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: var(--space-0);
  }
  /* Its messages start right under the header, so they fade in only a little at the top. */
  .chat :global(.chat.boxed .messages) {
    mask-image: var(--size-fade-boxed-flush);
  }
  .launch[hidden] {
    display: none;
  }
  /* The same round glass button as the window's view button. It is put away, like the others,
     until the pointer is over the window (FloatingChat decides; it stays while the panel is open). */
  .launch {
    position: absolute;
    right: var(--space-3);
    bottom: var(--space-3);
    z-index: var(--z-popover);
    display: flex;
    align-items: center;
    justify-content: center;
    width: var(--size-side-chat-button);
    height: var(--size-side-chat-button);
    padding: var(--space-0);
    color: var(--color-text-muted);
    background: var(--color-glass);
    backdrop-filter: blur(var(--size-blur-glass)) saturate(1.6);
    border: var(--border-width) solid var(--color-glass-outline);
    border-radius: var(--radius-full);
    box-shadow: var(--shadow-glass);
    cursor: pointer;
    opacity: 0;
    pointer-events: none;
    transition:
      color var(--duration-fast),
      background var(--duration-fast),
      opacity var(--duration-normal);
  }
  .launch:hover,
  .launch[aria-expanded="true"] {
    color: var(--color-text);
    background: var(--color-glass-lift);
  }
</style>
