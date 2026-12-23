<script lang="ts">
  // What a first launch needs: a folder for chats, and an agent folder, which is required.
  import { untrack } from "svelte";
  import { agentLibrary } from "../lib/agentFolder";
  import Modal from "./Modal.svelte";
  import {
    chooseLibraryFolder,
    defaultChatFolder,
    getSettings,
    useDefaultChatFolder,
    chatLibraries,
    LIBRARIES_CHANGED,
    saveSettings,
    type Library,
    type Settings,
  } from "../lib/backend";

  const DISMISSED_KEY = "local-chat:chat-folder-setup-dismissed";

  /** Which question is showing, if any. */
  let step = $state<"chats" | "agent" | null>(null);
  let libraries = $state<Library[]>([]);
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

  /** Asks for what is still missing: a chat folder (which can wait), then an agent folder. */
  async function next() {
    const { settings } = await getSettings();
    libraries = settings.libraries;
    if (chatLibraries(libraries).length === 0 && !dismissedThisSession()) {
      folder = await defaultChatFolder();
      step = "chats";
    } else step = agentLibrary(settings) ? null : "agent";
  }

  $effect(() => {
    const check = () => {
      // While answering, `run` asks again itself.
      if (busy) return;
      void next().catch(() => {
        // Settings errors show on the settings page; no prompt without them.
      });
    };
    untrack(check);
    // Removing the agent folder in Settings brings the question back.
    window.addEventListener(LIBRARIES_CHANGED, check);
    return () => window.removeEventListener(LIBRARIES_CHANGED, check);
  });

  async function run(action: () => Promise<unknown>) {
    busy = true;
    error = null;
    try {
      const result = await action();
      if (result !== null) await next(); // null: the picker was cancelled
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      busy = false;
    }
  }

  async function useAsAgent(id: string) {
    const { settings } = await getSettings();
    const changed = $state.snapshot(settings) as Settings;
    changed.agentLibrary = id;
    return saveSettings(changed);
  }

  /** Picks a folder, added as a vault, and makes it the agent folder. */
  async function chooseAgentFolder() {
    const before = new Set(libraries.map((l) => l.id));
    const updated = await chooseLibraryFolder("vault");
    if (!updated) return null;
    const added = updated.libraries.find((l) => !before.has(l.id));
    if (!added) throw new Error("That folder is already one of your folders. Pick it above.");
    return useAsAgent(added.id);
  }

  function later() {
    try {
      sessionStorage.setItem(DISMISSED_KEY, "1");
    } catch {
      // Private mode: the prompt just returns on the next launch.
    }
    void next().catch(() => (step = null));
  }
</script>

{#if step === "chats"}
  <Modal title="Where should chats be saved?" onClose={later}>
    <div class="setup">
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
  </Modal>
{:else if step === "agent"}
  <Modal title="Choose your agent folder" required>
    <div class="setup">
      <p>
        It holds your checklist and the files the models make. Its AGENTS.md, if it has one, is read
        with every reply.
      </p>
      {#if error}
        <p class="error" role="alert">{error}</p>
      {/if}
      <div class="actions">
        {#each libraries as lib (lib.id)}
          <button disabled={busy} title={lib.path} onclick={() => run(() => useAsAgent(lib.id))}>
            Use {lib.label}
          </button>
        {/each}
        <button class="primary" disabled={busy} onclick={() => run(chooseAgentFolder)}>
          Choose a folder…
        </button>
      </div>
      <p class="hint">You can change it later in Settings › Libraries.</p>
    </div>
  </Modal>
{/if}

<style>
  .setup {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }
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
