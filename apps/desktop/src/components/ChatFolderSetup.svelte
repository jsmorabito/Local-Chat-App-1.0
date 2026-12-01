<script lang="ts">
  import {
    chooseLibraryFolder,
    defaultChatFolder,
    getSettings,
    useDefaultChatFolder,
    chatLibraries,
  } from "../lib/backend";

  const DISMISSED_KEY = "local-chat:chat-folder-setup-dismissed";

  let visible = $state(false);
  let folder = $state("");
  let busy = $state(false);
  let error = $state<string | null>(null);

  function dismissedThisSession(): boolean {
    try {
      return sessionStorage.getItem(DISMISSED_KEY) === "1";
    } catch {
      return false;
    }
  }

  // First load: no chat folder yet, so offer the default one.
  $effect(() => {
    if (dismissedThisSession()) return;
    void Promise.all([getSettings(), defaultChatFolder()])
      .then(([{ settings }, path]) => {
        if (chatLibraries(settings.libraries).length === 0) {
          folder = path;
          visible = true;
        }
      })
      .catch(() => {
        // Settings errors show on the settings page; no prompt without them.
      });
  });

  async function run(action: () => Promise<unknown>) {
    busy = true;
    error = null;
    try {
      const result = await action();
      if (result !== null) visible = false; // null: the picker was cancelled
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      busy = false;
    }
  }

  function later() {
    try {
      sessionStorage.setItem(DISMISSED_KEY, "1");
    } catch {
      // Private mode: the prompt just returns on the next launch.
    }
    visible = false;
  }
</script>

{#if visible}
  <div class="backdrop">
    <div class="dialog" role="dialog" aria-modal="true" aria-labelledby="folder-setup-title">
      <h2 id="folder-setup-title">Where should chats be saved?</h2>
      <p>Chats are plain Markdown files, kept in a folder on this computer.</p>
      <p class="path"><code>{folder}</code></p>
      {#if error}
        <p class="error" role="alert">{error}</p>
      {/if}
      <div class="actions">
        <button class="primary" disabled={busy} onclick={() => run(useDefaultChatFolder)}>
          Keep this folder
        </button>
        <button disabled={busy} onclick={() => run(chooseLibraryFolder)}>Choose another…</button>
        <button class="link" disabled={busy} onclick={later}>Not now</button>
      </div>
      <p class="hint">You can add or change folders later in Settings › Libraries.</p>
    </div>
  </div>
{/if}

<style>
  /* Over everything in the window: the chat pane comes later on the page, so without this its
     greeting and message box draw over the dialog and take its clicks. */
  .backdrop {
    position: fixed;
    inset: var(--space-0);
    z-index: var(--z-modal);
    display: grid;
    place-items: center;
    background: var(--color-overlay);
  }
  .dialog {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    width: min(100%, var(--size-content-max));
    max-width: calc(var(--size-content-max) / 1.5);
    padding: var(--space-5);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-md);
  }
  h2,
  p {
    margin: var(--space-0);
  }
  .path code {
    font-family: var(--font-mono);
    font-size: var(--font-size-sm);
    word-break: break-all;
  }
  .error {
    color: var(--color-danger);
  }
  .hint {
    font-size: var(--font-size-xs);
    color: var(--color-text-muted);
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }
  button {
    padding: var(--space-1) var(--space-3);
    font: inherit;
    font-size: var(--font-size-sm);
    color: var(--color-text);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    cursor: pointer;
  }
  button.primary {
    color: var(--color-on-accent);
    background: var(--color-accent);
    border-color: var(--color-accent);
  }
  button.link {
    border: none;
    background: transparent;
    color: var(--color-text-muted);
  }
</style>
