<script lang="ts">
  import Button from "./ui/Button.svelte";
  import Notice from "./ui/Notice.svelte";
  import {
    addProvider,
    detectLocalServers,
    hasApiKey,
    providerKeyName,
    removeProvider,
    updateProvider,
    type DetectedServer,
    type ProviderConfig,
    type Settings,
  } from "../lib/backend";
  import ConfirmDialog from "./ConfirmDialog.svelte";
  import Badge from "./ui/Badge.svelte";
  import SettingsCard from "./SettingsCard.svelte";
  import { isPathModel, modelDisplayName } from "../lib/modelName";
  import { createProvider } from "../lib/providerFactory";
  import { canListModels, presetInfo } from "../lib/presets";
  import { href } from "../lib/router";
  import { listsOwnModels } from "../lib/replyTarget";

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
      if (listsOwnModels(p) && !triedLocal.has(p.id)) {
        triedLocal.add(p.id);
        void loadRowModels(p, true);
      }
    }
  });

  // Detect local models: finds servers already running on this computer and offers to add them.
  let detecting = $state(false);
  /** What the last detection found (null before it has run). */
  let detected = $state<DetectedServer[] | null>(null);

  /** The same address however it is spelled, so a saved provider matches what detection finds. */
  function sameAddress(url: string): string {
    return url.replace("127.0.0.1", "localhost").replace(/\/+$/, "");
  }

  /** Servers found that aren't saved as a provider yet. */
  const newServers = $derived(
    (detected ?? []).filter(
      (d) =>
        !providers.some(
          (p) => sameAddress(p.baseUrl || presetInfo(p.preset).baseUrl) === sameAddress(d.baseUrl),
        ),
    ),
  );

  async function detect() {
    detecting = true;
    error = null;
    notice = null;
    try {
      detected = await detectLocalServers();
      if (detected.length === 0)
        notice =
          "No local model servers found. Start Ollama, LM Studio or a llama.cpp server, then try again.";
      else if (newServers.length === 0) notice = "Everything running here is already added.";
    } catch (e) {
      error = `Couldn't look for local servers: ${e instanceof Error ? e.message : String(e)}`;
    } finally {
      detecting = false;
    }
  }

  async function addDetected(d: DetectedServer) {
    error = null;
    notice = null;
    try {
      onChange(
        await addProvider({
          label: d.label,
          preset: d.preset,
          // A named type already knows its address; a llama.cpp server is added by address.
          baseUrl: d.preset === "generic" ? d.baseUrl : null,
          // One model is the obvious default; with several, the user picks from the row.
          defaultModel: d.models.length === 1 ? d.models[0]! : null,
        }),
      );
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
  }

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
        useTools: p.useTools ?? null,
        allowedTools: p.allowedTools ?? null,
        lazyTools: p.lazyTools ?? null,
      });
      onChange(result.settings);
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
  }

  /** Where Edit and Add provider lead: the provider's own page. */
  function open(id: string) {
    location.hash = href({ name: "settings", section: "providers", item: id });
  }

  function host(p: ProviderConfig): string {
    const url = p.baseUrl || presetInfo(p.preset).baseUrl;
    try {
      return new URL(url).host;
    } catch {
      return url;
    }
  }

  let filter = $state("");
  const shown = $derived(
    providers.filter((p) => p.label.toLowerCase().includes(filter.trim().toLowerCase())),
  );

  /** The provider waiting for your yes before it is removed. */
  let removing = $state<ProviderConfig | null>(null);

  async function remove(p: ProviderConfig) {
    try {
      onChange(await removeProvider(p.id));
    } catch (e) {
      error = String(e);
    }
  }
</script>

{#if error}
  <Notice tone="danger">{error}</Notice>
{/if}
{#if notice}
  <Notice tone="warning">{notice}</Notice>
{/if}

{#if providers.length === 0}
  <p class="hint">No providers yet. Add one to get replies.</p>
{:else if providers.length > 3}
  <input
    class="filter"
    type="search"
    placeholder="Filter by name…"
    aria-label="Filter providers"
    autocomplete="off"
    bind:value={filter}
  />
{/if}

<SettingsCard
  title={`${providers.length} ${providers.length === 1 ? "provider" : "providers"}`}
  add={{ label: "Add provider", onclick: () => open("new") }}
>
  {#each shown as p (p.id)}
    <div class="provider">
      <div class="summary">
        <strong>{p.label}</strong>
        {#if providers[0]?.id === p.id && providers.length > 1}
          <span title="New chats start on this provider. You can switch in any chat."
            ><Badge tone="accent">Default for new chats</Badge></span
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
            {p.defaultModel ? `Model: ${modelDisplayName(p.defaultModel)}` : "No model chosen"} ·
            {#if presetInfo(p.preset).local && !keys[p.id]}
              No key (not usually needed)
            {:else}
              <span class="dot" class:on={keys[p.id]} aria-hidden="true"></span>{keys[p.id]
                ? "Key saved"
                : "No key"}
            {/if}
            {#if p.useTools !== undefined}
              · Tools {!p.useTools
                ? "off"
                : p.allowedTools
                  ? `${p.allowedTools.length} selected`
                  : "always on"}{p.lazyTools && p.useTools ? ", on demand" : ""}
            {/if}
          </span>
        {/if}
      </div>
      <div class="model-row">
        <span class="meta">Default model</span>
        {#if (rowModels[p.id]?.length ?? 0) > 0 || isPathModel(p.defaultModel ?? "")}
          <select
            aria-label={`Default model for ${p.label}`}
            value={p.defaultModel ?? ""}
            onchange={(e) => setDefaultModel(p, e.currentTarget.value)}
          >
            <option value="">Choose a model…</option>
            {#if p.defaultModel && !rowModels[p.id]?.includes(p.defaultModel)}
              <option value={p.defaultModel}>{modelDisplayName(p.defaultModel)}</option>
            {/if}
            {#each rowModels[p.id] ?? [] as m (m)}
              <option value={m}>{modelDisplayName(m)}</option>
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
          <Button size="sm" loading={rowLoading[p.id]} onclick={() => loadRowModels(p)}>
            {rowLoading[p.id] ? "Looking…" : "List models"}
          </Button>
        {/if}
      </div>
      <div class="actions">
        <button
          type="button"
          class="secondary small"
          aria-label={`Edit ${p.label}`}
          onclick={() => open(p.id)}>Edit</button
        >
        <button
          type="button"
          class="secondary danger small"
          aria-label={`Remove ${p.label}`}
          onclick={() => (removing = p)}>Remove</button
        >
      </div>
    </div>
  {:else}
    <p class="none">No providers match.</p>
  {/each}
</SettingsCard>

<div class="actions">
  <Button loading={detecting} onclick={detect}>
    {detecting ? "Looking…" : "Detect local models"}
  </Button>
</div>
{#if newServers.length > 0}
  <p class="hint">Found on this computer:</p>
  <ul class="providers">
    {#each newServers as d (d.baseUrl)}
      <li>
        <div class="summary">
          <strong>{d.label}</strong>
          <span class="meta">{new URL(d.baseUrl).host}</span>
          <span class="meta">
            {#if d.models.length === 0}
              Running, but no models yet
            {:else if d.models.length === 1}
              Model: {modelDisplayName(d.models[0]!)}
            {:else}
              {d.models.length} models
            {/if}
          </span>
        </div>
        <div class="actions">
          <button type="button" onclick={() => addDetected(d)}>Add</button>
        </div>
      </li>
    {/each}
  </ul>
{/if}

{#if removing}
  {@const target = removing}
  <ConfirmDialog
    title={`Remove “${target.label}”?`}
    confirmLabel="Remove provider"
    cancelLabel="Keep provider"
    danger
    onCancel={() => (removing = null)}
    onConfirm={() => {
      void remove(target);
      removing = null;
    }}
  >
    <p>Its saved API key is deleted too.</p>
  </ConfirmDialog>
{/if}

<style>
  .providers {
    display: flex;
    flex-direction: column;
    margin: var(--space-0) var(--space-0) var(--space-4);
    padding: var(--space-0);
    list-style: none;
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
  }
  .providers li {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
    padding: var(--space-3) var(--space-4);
  }
  .provider {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
    padding: var(--space-3) var(--space-4);
  }
  .filter {
    width: 100%;
    margin-bottom: var(--space-2);
  }
  .none {
    margin: var(--space-0);
    padding: var(--space-3) var(--space-4);
    color: var(--color-text-muted);
  }
  .providers li + li {
    border-top: var(--border-width) solid var(--color-border);
  }
  .dot {
    display: inline-block;
    width: var(--space-2);
    height: var(--space-2);
    margin-right: var(--space-1);
    background: var(--color-border-strong);
    border-radius: var(--radius-full);
  }
  .dot.on {
    background: var(--color-success);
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
  }
  input,
  select {
    min-height: var(--size-control);
    padding: var(--space-1) var(--space-3);
    font: inherit;
    font-size: var(--font-size-sm);
    font-weight: var(--font-weight-regular);
    color: var(--color-text);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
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
  button:hover:not(:disabled, .secondary) {
    background: var(--color-accent-hover);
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
</style>
