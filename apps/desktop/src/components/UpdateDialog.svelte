<script lang="ts">
  // Checks for a newer version and, when you say so, installs it and restarts. Opened from the
  // help menu, and by itself at startup when a newer version is found (`initial`).
  import { checkForUpdate, installUpdate, onUpdateProgress, type UpdateInfo } from "../lib/backend";
  import { createScope } from "../lib/scope";
  import Markdown from "./Markdown.svelte";
  import Modal from "./Modal.svelte";

  interface Props {
    onClose: () => void;
    /** An update already found, so the dialog doesn't check again. */
    initial?: UpdateInfo;
  }
  let { onClose, initial }: Props = $props();

  type Phase = "checking" | "current" | "available" | "installing" | "error";
  // `initial` is only the starting point; later checks replace it.
  const start = (): UpdateInfo | null => initial ?? null;
  let info = $state<UpdateInfo | null>(start());
  let phase = $state<Phase>(start()?.version ? "available" : "checking");
  let error = $state<string | null>(null);
  let percent = $state<number | null>(null);

  async function check() {
    phase = "checking";
    error = null;
    try {
      info = await checkForUpdate();
      phase = info.version ? "available" : "current";
    } catch (e) {
      error = String(e);
      phase = "error";
    }
  }

  async function install() {
    phase = "installing";
    error = null;
    percent = null;
    try {
      await installUpdate();
    } catch (e) {
      error = String(e);
      phase = "error";
    }
  }

  $effect(() => {
    if (!initial?.version) void check();
  });

  $effect(() => {
    const scope = createScope();
    scope.keep(
      onUpdateProgress((p) => {
        percent = p.total ? Math.min(100, Math.round((p.downloaded / p.total) * 100)) : null;
      }),
    );
    return scope.dispose;
  });
</script>

<Modal title="Software update" {onClose}>
  <div class="update">
    {#if phase === "checking"}
      <p>Checking for updates…</p>
    {:else if phase === "current"}
      <p>You have the newest version{info?.current ? ` (${info.current})` : ""}.</p>
      <div class="actions"><button type="button" onclick={onClose}>Close</button></div>
    {:else if phase === "available" && info?.version}
      <p>
        <strong>Version {info.version}</strong> is available. You have {info.current}.
      </p>
      {#if info.notes}
        <div class="notes"><Markdown text={info.notes} /></div>
      {/if}
      <p class="hint">
        It downloads, checks its signature, replaces this app and restarts it. Your chats aren't
        touched.
      </p>
      <div class="actions">
        <button type="button" class="secondary" onclick={onClose}>Later</button>
        <button type="button" class="primary" onclick={() => void install()}
          >Update and restart</button
        >
      </div>
    {:else if phase === "installing"}
      <p>
        Updating{percent === null ? "…" : ` (${percent}%)`}
      </p>
      <progress max="100" value={percent ?? undefined}></progress>
      <p class="hint">The app restarts when it's done.</p>
    {:else}
      <p class="error" role="alert">{error}</p>
      <div class="actions">
        <button type="button" class="secondary" onclick={onClose}>Close</button>
        <button type="button" class="primary" onclick={() => void check()}>Try again</button>
      </div>
    {/if}
  </div>
</Modal>

<style>
  .update {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-width: 0;
  }
  p {
    margin: var(--space-0);
  }
  .notes {
    max-height: var(--size-update-notes-max);
    overflow-y: auto;
    padding: var(--space-3);
    font-size: var(--font-size-sm);
    background: var(--color-bg-subtle);
    border-radius: var(--radius-md);
  }
  .hint {
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
  }
  .error {
    color: var(--color-danger);
  }
  progress {
    width: 100%;
  }
  .actions {
    display: flex;
    justify-content: flex-end;
    gap: var(--space-2);
  }
  button {
    padding: var(--space-2) var(--space-4);
    font: inherit;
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
</style>
