<script lang="ts">
  import Composer from "./Composer.svelte";

  interface ShellMessage {
    id: number;
    role: "user" | "assistant";
    text: string;
  }

  interface Props {
    chatId?: string;
  }
  let { chatId }: Props = $props();

  // Messages live only in memory until chats are files (task 3.2) and providers stream (3.4).
  let messages = $state<ShellMessage[]>([]);
  let nextId = 0;

  function send(text: string) {
    messages.push({ id: nextId++, role: "user", text });
  }
</script>

<section class="chat" aria-label="Chat">
  <div class="messages" role="log" aria-live="polite">
    {#if messages.length === 0}
      <div class="empty">
        <h1>{chatId ? "Chat" : "New chat"}</h1>
        <p>Messages appear here.</p>
      </div>
    {:else}
      {#each messages as message (message.id)}
        <article class="message {message.role}">
          <p>{message.text}</p>
        </article>
      {/each}
    {/if}
  </div>
  <div class="input">
    <Composer onSend={send} />
  </div>
</section>

<style>
  .chat {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: var(--space-0);
  }
  .messages {
    flex: 1;
    overflow-y: auto;
    padding: var(--space-6) var(--space-4);
  }
  .empty {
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
