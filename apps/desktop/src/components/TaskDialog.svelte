<script lang="ts">
  // "Create task" on highlighted text in the floating note: asks which task app and team, and a
  // few details, then makes the issue and hands it back to be linked in the note.
  import { onMount } from "svelte";
  import { getSettings, openRouteInMainWindow } from "../lib/backend";
  import { sourcesOf } from "../lib/connectorData";
  import type { Issue } from "../lib/issues";
  import { LOCAL_TASKS, writers } from "../lib/taskList";
  import {
    TRIAGE,
    createIssue,
    detailsFrom,
    loadTeams,
    titleFrom,
    type Team,
  } from "../lib/taskCreate";
  import Modal from "./Modal.svelte";

  interface Props {
    /** The highlighted words the task starts from. */
    quote: string;
    onClose: () => void;
    onCreated: (issue: Issue) => void;
  }
  let { quote, onClose, onCreated }: Props = $props();

  const TEAM_KEY = "notes.taskTeam";
  const PRIORITIES = ["No priority", "Urgent", "High", "Medium", "Low"];

  let apps = $state<string[]>([]);
  let app = $state("");
  let teams = $state<Team[]>([]);
  let team = $state("");
  // svelte-ignore state_referenced_locally
  let title = $state(titleFrom(quote));
  // svelte-ignore state_referenced_locally
  let description = $state(detailsFrom(quote));
  let priority = $state(0);
  let dueDate = $state("");
  let assignToMe = $state(true);
  let loading = $state(true);
  let saving = $state(false);
  let error = $state<string | null>(null);
  let titleField: HTMLInputElement | undefined = $state();

  onMount(() => {
    void (async () => {
      try {
        apps = [...new Set(writers(await sourcesOf()).map((w) => w.connection))];
        const { settings } = await getSettings();
        const preferred = settings.taskAddTo;
        app =
          typeof preferred === "string" && preferred !== LOCAL_TASKS && apps.includes(preferred)
            ? preferred
            : (apps[0] ?? "");
      } catch (e) {
        error = String(e);
      }
      if (!app) loading = false;
    })();
  });

  // Teams are read again when another task app is chosen.
  $effect(() => {
    const connection = app;
    if (!connection) return;
    loading = true;
    // The last app's teams don't apply to this one.
    teams = [];
    team = "";
    let current = true;
    void (async () => {
      try {
        const list = await loadTeams(connection);
        if (!current) return;
        teams = list;
        const last = localStorage.getItem(`${TEAM_KEY}.${connection}`);
        // Without a saved choice, the first real team (Triage, listed first, is for when you pick it).
        team =
          list.find((t) => t.value === last)?.value ??
          list.find((t) => t.value !== TRIAGE)?.value ??
          list[0]?.value ??
          "";
        error = null;
      } catch (e) {
        if (current)
          error = `Couldn't read the teams: ${e instanceof Error ? e.message : String(e)}`;
      } finally {
        if (current) loading = false;
      }
    })();
    return () => {
      current = false;
    };
  });

  $effect(() => {
    if (!loading) titleField?.focus();
  });

  const ready = $derived(!!app && !!team && !!title.trim() && !saving && !loading);

  /** Connectors are signed in on the Integrations page, in the main window. */
  async function reconnect() {
    try {
      await openRouteInMainWindow("#/settings/integrations");
      onClose();
    } catch (e) {
      error = String(e);
    }
  }

  async function create() {
    if (!ready) return;
    saving = true;
    error = null;
    try {
      const issue = await createIssue(app, {
        title,
        team,
        priority,
        description,
        assignToMe,
        dueDate,
      });
      localStorage.setItem(`${TEAM_KEY}.${app}`, team);
      onCreated(issue);
    } catch (e) {
      error = `Couldn't create the task: ${e instanceof Error ? e.message : String(e)}`;
      saving = false;
    }
  }
</script>

<Modal title="Create task" {onClose}>
  {#if apps.length === 0 && !loading}
    <p class="hint">
      No task app is connected. Connect Task App or Linear in Settings › Integrations, then try
      again.
    </p>
    {#if error}<p class="error" role="alert">{error}</p>{/if}
    <div class="actions">
      <button type="button" class="primary" onclick={reconnect}>Open Integrations</button>
      <button type="button" onclick={onClose}>Close</button>
    </div>
  {:else}
    <form
      onsubmit={(e) => {
        e.preventDefault();
        void create();
      }}
    >
      <label class="field">
        <span>Title</span>
        <input bind:this={titleField} bind:value={title} autocomplete="off" />
      </label>
      {#if apps.length > 1}
        <label class="field">
          <span>Task app</span>
          <select bind:value={app}>
            {#each apps as name (name)}
              <option value={name}>{name}</option>
            {/each}
          </select>
        </label>
      {/if}
      <label class="field">
        <span>Team</span>
        <select bind:value={team} disabled={loading || teams.length === 0}>
          {#if loading}
            <option value="">Loading…</option>
          {/if}
          {#each teams as t (t.value)}
            <option value={t.value}>{"  ".repeat(t.depth)}{t.name}</option>
          {/each}
        </select>
      </label>
      <div class="row">
        <label class="field">
          <span>Priority</span>
          <select bind:value={priority}>
            {#each PRIORITIES as name, i (name)}
              <option value={i}>{name}</option>
            {/each}
          </select>
        </label>
        <label class="field">
          <span>Due</span>
          <input type="date" bind:value={dueDate} />
        </label>
      </div>
      <label class="field">
        <span>Description</span>
        <textarea bind:value={description} rows="3"></textarea>
      </label>
      <label class="check">
        <input type="checkbox" bind:checked={assignToMe} />
        Assign to me
      </label>
      {#if error}<p class="error" role="alert">{error}</p>{/if}
      <div class="actions">
        <button type="submit" class="primary" disabled={!ready}>
          {saving ? "Creating…" : "Create task"}
        </button>
        <button type="button" onclick={onClose}>Cancel</button>
      </div>
    </form>
  {/if}
</Modal>

<style>
  form {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }
  .field {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: var(--space-1);
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
  }
  .row {
    display: flex;
    gap: var(--space-3);
  }
  input:not([type="checkbox"]),
  select,
  textarea {
    min-width: var(--space-0);
    padding: var(--space-1) var(--space-2);
    font: inherit;
    color: var(--color-text);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-sm);
  }
  textarea {
    resize: vertical;
    line-height: var(--line-height-normal);
  }
  .check {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    font-size: var(--font-size-sm);
  }
  .hint {
    margin: var(--space-0);
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
  }
  .error {
    margin: var(--space-0);
    font-size: var(--font-size-sm);
    color: var(--color-danger);
  }
  .actions {
    display: flex;
    gap: var(--space-2);
  }
  .actions button {
    padding: var(--space-1) var(--space-3);
    font: inherit;
    font-size: var(--font-size-sm);
    color: var(--color-text);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    cursor: pointer;
  }
  .actions button.primary {
    color: var(--color-on-accent);
    background: var(--color-accent);
    border-color: var(--color-accent);
  }
  .actions button:disabled {
    color: var(--color-text-faint);
    background: var(--color-bg-subtle);
    border-color: var(--color-border);
    cursor: default;
  }
</style>
