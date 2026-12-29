<script lang="ts">
  // Import skills and memory from other tools into the agent folder (docs/decisions.md, "Import
  // from other agents"). It lists what it finds and copies nothing until you pick and confirm.
  // A memory file goes to the message box as a request to the assistant, so you approve each
  // change to its memory.
  import Modal from "./Modal.svelte";
  import Button from "./ui/Button.svelte";
  import Notice from "./ui/Notice.svelte";
  import {
    importAgentSkills,
    readAgentImportMemory,
    scanAgentImport,
    type ImportMemory,
    type ImportResult,
    type ImportScan,
  } from "../lib/backend";
  import { memoryImportPrompt } from "../lib/agentImport";
  import { NEW_CHAT, getDraft, setDraft } from "../lib/drafts";
  import { href } from "../lib/router";

  let { onClose, onImported }: { onClose: () => void; onImported?: () => void } = $props();

  let scan = $state<ImportScan | null>(null);
  let error = $state<string | null>(null);
  let picked = $state<Record<string, boolean>>({});
  let working = $state(false);
  let results = $state<ImportResult[] | null>(null);

  async function load() {
    try {
      scan = await scanAgentImport();
      error = null;
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
  }
  void load();

  const ids = $derived(
    (scan?.skills ?? []).filter((s) => !s.exists && picked[s.id]).map((s) => s.id),
  );
  const nothing = $derived(!!scan && scan.skills.length === 0 && scan.memory.length === 0);

  async function copy() {
    working = true;
    try {
      results = await importAgentSkills(ids);
      error = null;
      picked = {};
      onImported?.();
      await load();
    } catch (e) {
      error = `Couldn't import: ${e instanceof Error ? e.message : String(e)}`;
    } finally {
      working = false;
    }
  }

  async function merge(file: ImportMemory) {
    try {
      const read = await readAgentImportMemory(file.id);
      // Keep what is already typed in a new chat: the request goes after it.
      const draft = getDraft(NEW_CHAT);
      const request = memoryImportPrompt({ ...read, name: file.name, tool: file.tool });
      setDraft(NEW_CHAT, {
        text: draft.text.trim() ? `${draft.text.trimEnd()}\n\n${request}` : request,
        attachments: draft.attachments,
      });
      onClose();
      location.hash = href({ name: "chat" });
    } catch (e) {
      error = `Couldn't read ${file.name}: ${e instanceof Error ? e.message : String(e)}`;
    }
  }

  const size = (bytes: number) =>
    bytes < 1024 ? `${bytes} bytes` : `${Math.round(bytes / 1024)} KB`;
</script>

<Modal title="Import from other tools" {onClose} wide>
  <div class="body">
    {#if error}
      <Notice tone="warning">{error}</Notice>
    {/if}
    {#if !scan && !error}
      <p class="muted">Looking…</p>
    {/if}
    {#if nothing}
      <p class="muted">
        Nothing found. Interfacer looks in the folders Claude Code, Codex, Cursor and Hermes keep
        their skills and instructions in.
      </p>
    {/if}
    {#if results}
      <section aria-label="What was imported">
        <h3 class="text-title">Imported</h3>
        <ul class="list">
          {#each results as r (r.id)}
            <li>
              <strong>{r.name}</strong>
              <span class="muted">{r.status}: {r.message}</span>
            </li>
          {/each}
        </ul>
      </section>
    {/if}
    {#if scan && scan.skills.length > 0}
      <section aria-label="Skills">
        <h3 class="text-title">Skills</h3>
        <p class="muted">
          Picked skills are copied into your agent folder's Skills folder. One that is already there
          is never replaced. Copying doesn't run anything.
        </p>
        <ul class="list">
          {#each scan.skills as s (s.id)}
            <li>
              <label>
                <input
                  type="checkbox"
                  disabled={s.exists}
                  checked={!!picked[s.id]}
                  onchange={(e) => (picked[s.id] = e.currentTarget.checked)}
                />
                <span class="what">
                  <strong>{s.name}</strong>
                  <span class="muted">{s.tool} · {s.path}</span>
                  {#if s.description}<span class="muted">{s.description}</span>{/if}
                  {#if s.exists}
                    <span class="note text-meta"
                      >Skipped: a skill with this name is already there.</span
                    >
                  {:else}
                    <span class="note text-meta"
                      >Copies {s.files} {s.files === 1 ? "file" : "files"}.</span
                    >
                  {/if}
                  {#if s.scripts}
                    <span class="note warn text-meta"
                      >Includes scripts. Copying doesn't run them, and running one asks first.</span
                    >
                  {/if}
                  {#if s.skipped.length > 0}
                    <span class="note text-meta">Left out: {s.skipped.join(", ")}</span>
                  {/if}
                </span>
              </label>
            </li>
          {/each}
        </ul>
        <div class="actions">
          <Button variant="primary" disabled={ids.length === 0} loading={working} onclick={copy}>
            {ids.length === 0
              ? "Import skills"
              : `Import ${ids.length} ${ids.length === 1 ? "skill" : "skills"}`}
          </Button>
        </div>
      </section>
    {/if}
    {#if scan && scan.memory.length > 0}
      <section aria-label="Memory">
        <h3 class="text-title">Memory</h3>
        <p class="muted">
          Memory has a size limit and every change to it asks you, so a file is never copied over
          it. Merging puts a request in a new chat's message box that quotes the file. Read it, send
          it, and approve each change the assistant makes.
        </p>
        <ul class="list">
          {#each scan.memory as m (m.id)}
            <li class="row">
              <span class="what">
                <strong>{m.name}</strong>
                <span class="muted">{m.tool} · {m.path} · {size(m.bytes)}</span>
              </span>
              <Button size="sm" onclick={() => merge(m)}>Merge into memory…</Button>
            </li>
          {/each}
        </ul>
      </section>
    {/if}
  </div>
</Modal>

<style>
  .body {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }
  h3 {
    margin: var(--space-0) var(--space-0) var(--space-1);
  }
  p {
    margin: var(--space-0);
  }
  .muted {
    color: var(--color-text-muted);
    font-size: var(--font-size-sm);
  }
  .list {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    margin: var(--space-2) var(--space-0);
    padding: var(--space-0);
    list-style: none;
  }
  .list label,
  .row {
    display: flex;
    align-items: flex-start;
    gap: var(--space-2);
  }
  .row {
    justify-content: space-between;
    align-items: center;
  }
  .what {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    min-width: var(--space-0);
  }
  .note {
    color: var(--color-text-muted);
  }
  .note.warn {
    color: var(--color-warning);
  }
  .actions {
    display: flex;
    justify-content: flex-end;
  }
</style>
