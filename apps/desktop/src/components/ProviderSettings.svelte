<script lang="ts">
  import {
    addProvider,
    claudeCodeStatus,
    deleteApiKey,
    hasApiKey,
    providerKeyName,
    removeProvider,
    setApiKey,
    updateProvider,
    type ClaudeCodeStatus,
    type ProviderConfig,
    type Settings,
  } from "../lib/backend";
  import { createProvider } from "../lib/providerFactory";
  import { PRESETS, canListModels, presetInfo } from "../lib/presets";
  import { LOCAL_PRESETS } from "../lib/replyTarget";

  interface Props {
    settings: Settings;
    onChange: (settings: Settings) => void;
  }
  let { settings, onChange }: Props = $props();

  const providers = $derived(settings.providers);

  /** Whether each provider has a key stored (the key itself never comes back). */
  let keys = $state<Record<string, boolean>>({});
  let error = $state<string | null>(null);
  let notice = $state<string | null>(null);

  $effect(() => {
    for (const p of providers) {
      if (p.id in keys) continue;
      hasApiKey(providerKeyName(p.id))
        .then((has) => (keys = { ...keys, [p.id]: has }))
        .catch(() => (keys = { ...keys, [p.id]: false }));
    }
  });

  /** Models each provider reports, for the picker on its row (fetched on request or, for a local
   *  server, automatically). */
  let rowModels = $state<Record<string, string[]>>({});
  let rowLoading = $state<Record<string, boolean>>({});
  const triedLocal = new Set<string>();

  async function loadRowModels(p: ProviderConfig, quiet = false) {
    rowLoading = { ...rowLoading, [p.id]: true };
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 5000);
    try {
      const list = await createProvider(p).listModels({ signal: ctl.signal });
      rowModels = {
        ...rowModels,
        [p.id]: list.map((m) => m.id).sort((a, b) => a.localeCompare(b)),
      };
      if (list.length === 0 && !quiet) notice = `${p.label} reported no models; type a model id.`;
    } catch (e) {
      // A local server that isn't running is normal; only say so when the user asked.
      if (!quiet) error = `Couldn't fetch models: ${e instanceof Error ? e.message : String(e)}`;
    } finally {
      clearTimeout(timer);
      rowLoading = { ...rowLoading, [p.id]: false };
    }
  }

  // A local server can list its models right away, so the choice is already there to pick from.
  $effect(() => {
    for (const p of providers) {
      if (LOCAL_PRESETS.includes(p.preset) && !triedLocal.has(p.id)) {
        triedLocal.add(p.id);
        void loadRowModels(p, true);
      }
    }
  });

  /** Set (or clear) a provider's default model from its row, without opening the form. */
  async function setDefaultModel(p: ProviderConfig, value: string) {
    const next = value.trim();
    if (next === (p.defaultModel ?? "")) return;
    error = null;
    notice = null;
    try {
      const result = await updateProvider(p.id, {
        label: p.label,
        preset: p.preset,
        baseUrl: p.baseUrl ?? null,
        defaultModel: next || null,
      });
      onChange(result.settings);
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
  }

  // The form, for a new provider (editing === "new") or an existing one (its id).
  let editing = $state<string | null>(null);
  let preset = $state("openai");
  let label = $state("");
  let baseUrl = $state("");
  let key = $state("");
  let model = $state("");
  let models = $state<string[]>([]);
  let loadingModels = $state(false);
  let saving = $state(false);

  const info = $derived(presetInfo(preset));
  const viaClaudeCode = $derived(preset === "claude-code");
  /** Whether the user's Claude Code is installed, looked up when that type is chosen. */
  let claudeStatus = $state<ClaudeCodeStatus | null>(null);
  $effect(() => {
    if (!editing || !viaClaudeCode) return;
    claudeStatus = null;
    claudeCodeStatus()
      .then((s) => (claudeStatus = s))
      .catch(() => (claudeStatus = { path: null, version: null }));
  });
  const editingProvider = $derived(providers.find((p) => p.id === editing) ?? null);

  function startAdd() {
    editing = "new";
    preset = "openai";
    label = "";
    baseUrl = "";
    key = "";
    model = "";
    models = [];
    error = null;
    notice = null;
  }

  function startEdit(p: ProviderConfig) {
    editing = p.id;
    preset = p.preset;
    label = p.label;
    baseUrl = p.baseUrl ?? "";
    key = "";
    model = p.defaultModel ?? "";
    models = [];
    error = null;
    notice = null;
  }

  function cancel() {
    editing = null;
    key = "";
  }

  function host(p: ProviderConfig): string {
    const url = p.baseUrl || presetInfo(p.preset).baseUrl;
    try {
      return new URL(url).host;
    } catch {
      return url;
    }
  }

  async function save(event: SubmitEvent) {
    event.preventDefault();
    if (saving || !editing) return;
    saving = true;
    error = null;
    notice = null;
    const input = {
      label: label.trim() || info.label,
      preset,
      // Claude Code is a program on this computer: it has no address and no key.
      baseUrl: viaClaudeCode ? null : baseUrl.trim() || null,
      defaultModel: model.trim() || null,
    };
    try {
      let id: string;
      if (editing === "new") {
        const before = new Set(providers.map((p) => p.id));
        const next = await addProvider(input);
        const added = next.providers.find((p) => !before.has(p.id));
        if (!added) throw new Error("The provider wasn't added");
        id = added.id;
        onChange(next);
        keys = { ...keys, [id]: false };
      } else {
        id = editing;
        const result = await updateProvider(id, input);
        onChange(result.settings);
        if (result.keyCleared) {
          keys = { ...keys, [id]: false };
          if (!key)
            notice =
              "This provider now sends requests to a different address, so its saved key was deleted. Enter the key again.";
        }
      }
      if (key) {
        await setApiKey(providerKeyName(id), key);
        keys = { ...keys, [id]: true };
      }
      key = "";
      editing = null;
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      saving = false;
    }
  }

  async function forgetKey(p: ProviderConfig) {
    try {
      await deleteApiKey(providerKeyName(p.id));
      keys = { ...keys, [p.id]: false };
    } catch (e) {
      error = String(e);
    }
  }

  async function remove(p: ProviderConfig) {
    if (!confirm(`Remove “${p.label}”? Its saved API key is deleted too.`)) return;
    try {
      onChange(await removeProvider(p.id));
      if (editing === p.id) editing = null;
    } catch (e) {
      error = String(e);
    }
  }

  async function fetchModels() {
    if (!editingProvider) return;
    loadingModels = true;
    error = null;
    try {
      const list = await createProvider(editingProvider).listModels();
      models = list.map((m) => m.id).sort((a, b) => a.localeCompare(b));
      if (models.length === 0) notice = "The provider returned no models; type a model id instead.";
    } catch (e) {
      error = `Couldn't fetch models: ${e instanceof Error ? e.message : String(e)}`;
    } finally {
      loadingModels = false;
    }
  }
</script>

{#if error}
  <p class="notice danger" role="alert">{error}</p>
{/if}
{#if notice}
  <p class="notice warning" role="status">{notice}</p>
{/if}

{#if providers.length === 0 && editing === null}
  <p class="hint">No providers yet. Add one to get replies.</p>
{/if}

<ul class="providers">
  {#each providers as p, index (p.id)}
    <li>
      <div class="summary">
        <strong>{p.label}</strong>
        {#if index === 0 && providers.length > 1}
          <span class="badge" title="New chats start on this provider. You can switch in any chat."
            >Default for new chats</span
          >
        {/if}
        {#if p.preset === "claude-code"}
          <span class="meta">Runs the Claude Code on this Mac · uses your Claude login</span>
          <span class="meta">
            {p.defaultModel ? `Model: ${p.defaultModel}` : "Claude Code's own default model"} · Text only
            for now
          </span>
        {:else}
          <span class="meta">{presetInfo(p.preset).label} · {host(p)}</span>
          <span class="meta">
            {p.defaultModel ? `Model: ${p.defaultModel}` : "No model chosen"} ·
            {#if presetInfo(p.preset).local && !keys[p.id]}
              No key (not usually needed)
            {:else}
              {keys[p.id] ? "Key saved" : "No key"}
            {/if}
          </span>
        {/if}
      </div>
      <div class="model-row">
        <span class="meta">Default model</span>
        {#if (rowModels[p.id]?.length ?? 0) > 0}
          <select
            aria-label={`Default model for ${p.label}`}
            value={p.defaultModel ?? ""}
            onchange={(e) => setDefaultModel(p, e.currentTarget.value)}
          >
            <option value="">Choose a model…</option>
            {#if p.defaultModel && !rowModels[p.id]?.includes(p.defaultModel)}
              <option value={p.defaultModel}>{p.defaultModel}</option>
            {/if}
            {#each rowModels[p.id] ?? [] as m (m)}
              <option value={m}>{m}</option>
            {/each}
          </select>
        {:else}
          <input
            aria-label={`Default model for ${p.label}`}
            value={p.defaultModel ?? ""}
            placeholder="Model id"
            autocomplete="off"
            spellcheck="false"
            onchange={(e) => setDefaultModel(p, e.currentTarget.value)}
          />
        {/if}
        {#if canListModels(p.preset)}
          <button
            type="button"
            class="secondary"
            disabled={rowLoading[p.id]}
            onclick={() => loadRowModels(p)}
          >
            {rowLoading[p.id] ? "Looking…" : "List models"}
          </button>
        {/if}
      </div>
      <div class="actions">
        <button type="button" class="secondary" onclick={() => startEdit(p)}>Edit</button>
        <button type="button" class="secondary danger" onclick={() => remove(p)}>Remove</button>
      </div>
    </li>
  {/each}
</ul>

{#if editing === null}
  <button type="button" onclick={startAdd}>Add provider</button>
{:else}
  <form
    class="provider-form"
    onsubmit={save}
    aria-label={editing === "new" ? "New provider" : "Edit provider"}
  >
    <label>
      <span>Type</span>
      <select bind:value={preset}>
        {#each PRESETS as option (option.id)}
          <option value={option.id}>{option.label}</option>
        {/each}
      </select>
    </label>
    <label>
      <span>Name</span>
      <input bind:value={label} placeholder={info.label} maxlength="80" />
    </label>
    {#if viaClaudeCode}
      <div class="claude-note" role="status">
        {#if claudeStatus === null}
          <p class="hint">Looking for Claude Code…</p>
        {:else if claudeStatus.path}
          <p class="hint ok">
            Found Claude Code{claudeStatus.version ? ` (${claudeStatus.version})` : ""} at
            <code>{claudeStatus.path}</code>.
          </p>
        {:else}
          <p class="notice warning">
            Claude Code wasn't found. Install it from claude.com/claude-code, then run
            <code>claude</code> once in a terminal and sign in with your Claude plan.
          </p>
        {/if}
        <p class="hint">
          Uses your own Claude Code, signed in with your Claude plan: Local Chat never sees your
          login. Replies count against your plan's limits, and an
          <code>ANTHROPIC_API_KEY</code> in your environment is ignored so the plan is used.
        </p>
        <p class="hint">
          It can use your tools (notes and your MCP servers, like the Task App). Each call goes
          through your permission gate and shows in the chat like any other, so you still approve
          changes. Claude Code's own file and shell tools stay off. Auto mode runs as Manual with
          it.
        </p>
      </div>
    {:else}
      <label>
        <span>Base URL{preset === "generic" ? "" : " (optional)"}</span>
        <input
          bind:value={baseUrl}
          placeholder={info.baseUrl || "https://example.com/v1"}
          required={preset === "generic"}
          inputmode="url"
          autocomplete="off"
          spellcheck="false"
        />
      </label>
      <label>
        <span>API key{info.local ? " (usually not needed)" : ""}</span>
        <input
          type="password"
          bind:value={key}
          autocomplete="off"
          spellcheck="false"
          placeholder={editingProvider && keys[editingProvider.id]
            ? "Saved. Type a new key to replace it"
            : "Paste the key"}
        />
      </label>
      {#if editingProvider && keys[editingProvider.id]}
        <button type="button" class="secondary link" onclick={() => forgetKey(editingProvider!)}>
          Delete the saved key
        </button>
      {/if}
      {#if preset === "anthropic"}
        <p class="hint">
          Get a key at console.anthropic.com. Claude Max, Ultra and Team plans include monthly API
          credits for a linked Console organization. To use your plan's own limits instead, add
          "Claude Code (your Claude plan)".
        </p>
      {/if}
    {/if}
    <label>
      <span>Default model</span>
      <input
        bind:value={model}
        list="provider-models"
        placeholder="Model id, for example gpt-4.1"
        autocomplete="off"
        spellcheck="false"
      />
      <datalist id="provider-models">
        {#each models as m (m)}
          <option value={m}></option>
        {/each}
      </datalist>
    </label>
    {#if editingProvider && canListModels(editingProvider.preset)}
      <button type="button" class="secondary" onclick={fetchModels} disabled={loadingModels}>
        {loadingModels ? "Fetching models…" : "Fetch models"}
      </button>
      {#if models.length > 0}
        <p class="hint">{models.length} models found; pick one in the model field.</p>
      {/if}
    {:else if editing === "new"}
      <p class="hint">Save first to fetch the model list.</p>
    {/if}
    <p class="hint">
      Keys are kept by the system keychain. Changing the base URL deletes the saved key, so a key is
      never sent somewhere it wasn't entered for.
    </p>
    <div class="actions">
      <button type="submit" disabled={saving}>{saving ? "Saving…" : "Save"}</button>
      <button type="button" class="secondary" onclick={cancel}>Cancel</button>
    </div>
  </form>
{/if}

<style>
  .providers {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    margin: var(--space-0) var(--space-0) var(--space-4);
    padding: var(--space-0);
    list-style: none;
  }
  .providers li {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
    padding: var(--space-3) var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
  }
  .summary {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    min-width: var(--space-0);
  }
  .meta,
  .hint {
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
  }
  .hint {
    margin: var(--space-0);
  }
  .actions {
    display: flex;
    gap: var(--space-2);
  }
  .badge {
    align-self: flex-start;
    padding: var(--space-0) var(--space-2);
    font-size: var(--font-size-xs);
    color: var(--color-accent);
    background: var(--color-accent-subtle);
    border-radius: var(--radius-full);
  }
  .claude-note {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
  .claude-note .hint {
    margin: var(--space-0);
  }
  .hint.ok {
    color: var(--color-success);
  }
  .claude-note code {
    font-family: var(--font-mono);
    font-size: var(--font-size-xs);
    word-break: break-all;
  }
  .model-row {
    display: flex;
    flex: 1 1 100%;
    align-items: center;
    gap: var(--space-2);
    order: 3;
  }
  .model-row select,
  .model-row input {
    flex: 1;
    min-width: var(--space-0);
    padding: var(--space-1) var(--space-2);
    font: inherit;
    font-size: var(--font-size-sm);
    color: var(--color-text);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-sm);
  }
  .provider-form {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    max-width: var(--size-content-max);
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
  }
  .provider-form label {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    font-size: var(--font-size-sm);
    font-weight: var(--font-weight-medium);
  }
  input,
  select {
    padding: var(--space-1) var(--space-2);
    font: inherit;
    font-weight: var(--font-weight-regular);
    color: var(--color-text);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-sm);
  }
  button {
    align-self: flex-start;
    padding: var(--space-1) var(--space-3);
    font: inherit;
    font-size: var(--font-size-sm);
    color: var(--color-on-accent);
    background: var(--color-accent);
    border: none;
    border-radius: var(--radius-md);
    cursor: pointer;
  }
  button:disabled {
    background: var(--color-border-strong);
    cursor: default;
  }
  button.secondary {
    color: var(--color-text);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
  }
  button.danger {
    color: var(--color-danger);
  }
  button.link {
    padding: var(--space-0);
    color: var(--color-danger);
    background: transparent;
    border: none;
  }
  .notice {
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
</style>
