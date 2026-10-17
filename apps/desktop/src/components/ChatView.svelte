<script lang="ts">
  import {
    chatsChanged,
    getSettings,
    listChats,
    onChatFileChanged,
    readChat,
    type Library,
  } from "../lib/backend";
  import { toItem } from "../lib/chatList";
  import {
    appendUserMessage,
    createChatFile,
    deleteChatFile,
    keyOf,
    moveChatFile,
    openChatFile,
    refFromKey,
    renameChatFile,
    type OpenChat,
  } from "../lib/chats";
  import { href } from "../lib/router";
  import { parseChat } from "@local-chat/chat-format";
  import Composer from "./Composer.svelte";

  interface Props {
    /** Route key "<library id>/<path>"; absent for a new, unsaved chat. */
    chatId?: string;
  }
  let { chatId }: Props = $props();

  let open = $state<OpenChat | null>(null);
  let libraries = $state<Library[]>([]);
  let loading = $state(false);
  let error = $state<string | null>(null);
  let notice = $state<string | null>(null);
  let saving = false;

  const messages = $derived(open?.chat.body.messages ?? []);
  const title = $derived(open?.chat.frontmatter.fields.title ?? "New chat");
  const readOnly = $derived(open?.chat.readOnly ?? false);
  const otherLibraries = $derived(libraries.filter((l) => l.id !== open?.ref.libraryId));

  $effect(() => {
    getSettings()
      .then((r) => (libraries = r.settings.libraries))
      .catch((e: unknown) => (error = String(e)));
    if (!chatId) return;
    const ref = refFromKey(chatId);
    if (!ref) {
      error = "That chat link isn't valid.";
      return;
    }
    loading = true;
    openChatFile(ref)
      .then((o) => (open = o))
      .catch((e: unknown) => (error = `Couldn't open this chat: ${String(e)}`))
      .finally(() => (loading = false));
  });

  // Live reload: when Obsidian or the plugin edits this chat's file, show the new contents.
  $effect(() => {
    let stop: (() => void) | undefined;
    let cancelled = false;
    void onChatFileChanged((change) => {
      const current = open;
      if (
        !current ||
        change.libraryId !== current.ref.libraryId ||
        change.path !== current.ref.path
      )
        return;
      if (change.kind === "removed") {
        notice =
          "This chat was moved or deleted outside Local Chat. Sending a message saves it again.";
        return;
      }
      // A save in progress merges outside changes itself.
      if (saving) return;
      void readChat(current.ref.libraryId, current.ref.path).then((file) => {
        if (!open || file.text === open.baseText) return; // our own write
        const { chat, warnings } = parseChat(file.text);
        open = {
          ...open,
          chat,
          warnings,
          modifiedMs: file.modifiedMs,
          version: file.version,
          baseText: file.text,
        };
        notice = "Updated with changes made outside Local Chat.";
      });
    }).then((unlisten) => {
      if (cancelled) unlisten();
      else stop = unlisten;
    });
    return () => {
      cancelled = true;
      stop?.();
    };
  });

  function go(key: string) {
    location.hash = href({ name: "chat", chatId: key });
  }

  async function send(text: string): Promise<boolean> {
    error = null;
    try {
      if (open) {
        saving = true;
        try {
          const saved = await appendUserMessage($state.snapshot(open) as OpenChat, text);
          const moved = saved.ref.path !== open.ref.path;
          open = saved;
          notice = saved.notice ?? null;
          if (moved) {
            chatsChanged();
            go(keyOf(saved.ref));
          } else if (saved.notice) {
            chatsChanged();
          }
        } finally {
          saving = false;
        }
        return true;
      }
      const library = libraries[0];
      if (!library) {
        notice = "Add a chat folder in Settings › Libraries to save chats.";
        return false;
      }
      const created = await createChatFile(library.id, { firstMessage: text });
      chatsChanged();
      go(keyOf(created.ref));
      return true;
    } catch (e) {
      error = `Couldn't save: ${String(e)}`;
      return false;
    }
  }

  async function rename(next: string) {
    if (!open || next.trim() === title || !next.trim()) return;
    try {
      const renamed = await renameChatFile($state.snapshot(open) as OpenChat, next);
      chatsChanged();
      go(keyOf(renamed.ref));
    } catch (e) {
      error = `Couldn't rename: ${String(e)}`;
    }
  }

  async function moveTo(libraryId: string) {
    if (!open || !libraryId) return;
    try {
      const moved = await moveChatFile($state.snapshot(open) as OpenChat, libraryId);
      chatsChanged();
      go(keyOf(moved.ref));
    } catch (e) {
      error = `Couldn't move: ${String(e)}`;
    }
  }

  async function remove() {
    if (!open) return;
    const ok = confirm(
      `Delete “${title}”? It moves to the library's .trash folder, where you can recover it.`,
    );
    if (!ok) return;
    try {
      // Attachments stay if another chat in the same thread still uses them.
      const me = toItem({
        libraryId: open.ref.libraryId,
        libraryLabel: "",
        path: open.ref.path,
        frontmatter: "",
        modifiedMs: null,
      });
      const thread =
        open.chat.frontmatter.fields.branch?.root ?? open.chat.frontmatter.fields.id ?? me.key;
      const list = await listChats();
      const shared = list.chats.some((c) => {
        const item = toItem(c);
        return item.thread === thread && item.key !== me.key;
      });
      await deleteChatFile($state.snapshot(open) as OpenChat, shared);
      chatsChanged();
      location.hash = href({ name: "chat" });
    } catch (e) {
      error = `Couldn't delete: ${String(e)}`;
    }
  }
</script>

<section class="chat" aria-label="Chat">
  {#if open}
    <header>
      <input
        class="title"
        aria-label="Chat title"
        value={title}
        disabled={readOnly}
        onchange={(e) => rename(e.currentTarget.value)}
        onkeydown={(e) => e.key === "Enter" && e.currentTarget.blur()}
      />
      {#if otherLibraries.length > 0 && !readOnly}
        <select aria-label="Move to library" onchange={(e) => moveTo(e.currentTarget.value)}>
          <option value="">Move to…</option>
          {#each otherLibraries as lib (lib.id)}
            <option value={lib.id}>{lib.label}</option>
          {/each}
        </select>
      {/if}
      {#if !readOnly}
        <button type="button" class="danger" onclick={remove}>Delete</button>
      {/if}
    </header>
  {/if}

  {#if readOnly}
    <p class="notice warning" role="status">
      This chat was saved by a newer version of the format. It's shown read-only so nothing in it is
      lost.
    </p>
  {/if}
  {#if error}
    <p class="notice danger" role="alert">{error}</p>
  {/if}
  {#if notice}
    <p class="notice warning" role="status">
      {notice} <a href={href({ name: "settings", section: "libraries" })}>Open Libraries</a>
    </p>
  {/if}

  <div class="messages" role="log" aria-live="polite">
    {#if loading}
      <p class="empty-hint">Loading…</p>
    {:else if messages.length === 0}
      <div class="empty">
        <h1>{chatId ? title : "New chat"}</h1>
        <p>Messages appear here.</p>
      </div>
    {:else}
      {#each messages as message, i (message.meta?.id ?? i)}
        <article class="message {message.role}">
          <p>{message.text}</p>
        </article>
      {/each}
    {/if}
  </div>
  <div class="input">
    <Composer onSend={send} disabled={readOnly || loading} />
  </div>
</section>

<style>
  .chat {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: var(--space-0);
  }
  header {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    padding: var(--space-2) var(--space-4);
    border-bottom: var(--border-width) solid var(--color-border);
  }
  .title {
    flex: 1;
    min-width: var(--space-0);
    padding: var(--space-1) var(--space-2);
    font: inherit;
    font-weight: var(--font-weight-semibold);
    color: var(--color-text);
    background: transparent;
    border: var(--border-width) solid transparent;
    border-radius: var(--radius-sm);
  }
  .title:hover,
  .title:focus {
    border-color: var(--color-border);
  }
  select,
  button {
    padding: var(--space-1) var(--space-2);
    font: inherit;
    font-size: var(--font-size-sm);
    color: var(--color-text);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    cursor: pointer;
  }
  button.danger {
    color: var(--color-danger);
  }
  .notice {
    margin: var(--space-2) var(--space-4) var(--space-0);
    padding: var(--space-2) var(--space-3);
    border-radius: var(--radius-md);
    font-size: var(--font-size-sm);
  }
  .notice.warning {
    color: var(--color-warning);
    background: var(--color-warning-subtle);
  }
  .notice.danger {
    color: var(--color-danger);
    background: var(--color-danger-subtle);
  }
  .notice a {
    color: inherit;
  }
  .messages {
    flex: 1;
    overflow-y: auto;
    padding: var(--space-6) var(--space-4);
  }
  .empty,
  .empty-hint {
    max-width: var(--size-content-max);
    margin: var(--space-12) auto;
    text-align: center;
    color: var(--color-text-muted);
  }
  .empty h1 {
    font-size: var(--font-size-xl);
    font-weight: var(--font-weight-semibold);
    color: var(--color-text);
  }
  .message {
    max-width: var(--size-content-max);
    margin: var(--space-0) auto var(--space-4);
    padding: var(--space-3) var(--space-4);
    border-radius: var(--radius-lg);
  }
  .message.user {
    background: var(--color-message-user);
  }
  .message.assistant {
    background: var(--color-message-assistant);
  }
  .message p {
    margin: var(--space-0);
    white-space: pre-wrap;
  }
  .input {
    width: 100%;
    max-width: var(--size-content-max);
    margin: var(--space-0) auto;
    padding: var(--space-0) var(--space-4) var(--space-4);
  }
</style>
