<script lang="ts">
  import Notice from "./ui/Notice.svelte";
  // One provider's page (Settings › Models › a provider, or a new one): where it connects, which
  // model it uses, and which tools it may send. The list of providers is ProviderSettings.
  import {
    addProvider,
    claudeCodeStatus,
    deleteApiKey,
    hasApiKey,
    listTools,
    providerKeyName,
    setApiKey,
    updateProvider,
    type ClaudeCodeStatus,
    type ProviderConfig,
    type Settings,
    type ToolInfo,
  } from "../lib/backend";
  import { isPathModel, modelDisplayName } from "../lib/modelName";
  import { PRESETS, canListModels, presetInfo } from "../lib/presets";
  import { createProvider } from "../lib/providerFactory";
  import { href } from "../lib/router";
  import SettingRow from "./SettingRow.svelte";
  import SettingsCard from "./SettingsCard.svelte";
  import ToolPicker from "./ToolPicker.svelte";

  interface Props {
    settings: Settings;
    /** The provider's id, or "new" to add one. */
    providerId: string;
    onChange: (settings: Settings) => void;
  }
  let { settings, providerId, onChange }: Props = $props();

  const providers = $derived(settings.providers);
  const isNew = $derived(providerId === "new");
  const existing = $derived<ProviderConfig | null>(
    providers.find((p) => p.id === providerId) ?? null,
  );

  let error = $state<string | null>(null);
  let notice = $state<string | null>(null);

  let preset = $state("openai");
  let label = $state("");
  let baseUrl = $state("");
  let key = $state("");
  let hasKey = $state(false);
  let model = $state("");
  /** Tools: automatic, always (all of them), only the selected ones, or never. */
  let tools = $state<"auto" | "on" | "selected" | "off">("auto");
  let allowed = $state<string[]>([]);
  /** Send a short list of tools and load each one when the model asks. */
  let lazy = $state(false);
  /** The tools the app has now, looked up when the picker is first needed. */
  let available = $state<ToolInfo[] | null>(null);
  let models = $state<string[]>([]);
  let loadingModels = $state(false);
  let saving = $state(false);

  // Fill the form from the provider once it is there (settings may arrive after the page opens).
  let loadedFor: string | null = null;
  $effect(() => {
    if (loadedFor === providerId) return;
    const p = existing;
    if (!isNew && !p) return;
    loadedFor = providerId;
    preset = p?.preset ?? "openai";
    label = p?.label ?? "";
    baseUrl = p?.baseUrl ?? "";
    model = p?.defaultModel ?? "";
    tools =
      p?.useTools === undefined ? "auto" : !p.useTools ? "off" : p.allowedTools ? "selected" : "on";
    allowed = p?.allowedTools ? [...p.allowedTools] : [];
    lazy = p?.lazyTools === true;
    key = "";
    models = [];
    error = null;
    notice = null;
    if (p) {
      hasApiKey(providerKeyName(p.id))
        .then((has) => (hasKey = has))
        .catch(() => (hasKey = false));
    }
  });

  const info = $derived(presetInfo(preset));
  const viaClaudeCode = $derived(preset === "claude-code");

  /** Whether the user's Claude Code is installed, looked up when that type is chosen. */
  let claudeStatus = $state<ClaudeCodeStatus | null>(null);
  $effect(() => {
    if (!viaClaudeCode) return;
    claudeStatus = null;
    claudeCodeStatus()
      .then((s) => (claudeStatus = s))
      .catch(() => (claudeStatus = { path: null, version: null }));
  });

  $effect(() => {
    if (tools !== "selected" || available !== null) return;
    listTools()
      .then((list) => (available = list))
      .catch(() => (available = []));
  });

  /** A llama.cpp server names its model by file path: show the file's name instead. */
  const pathModels = $derived(isPathModel(model) || models.some(isPathModel));
  const pathChoices = $derived([...new Set([...(model ? [model] : []), ...models])]);

  function back() {
    location.hash = href({ name: "settings", section: "providers" });
  }

  async function save(event: SubmitEvent) {
    event.preventDefault();
    if (saving) return;
    saving = true;
    error = null;
    notice = null;
    const input = {
      label: label.trim() || info.label,
      preset,
      // Claude Code is a program on this computer: it has no address and no key.
      baseUrl: viaClaudeCode ? null : baseUrl.trim() || null,
      defaultModel: model.trim() || null,
      useTools: tools === "auto" ? null : tools !== "off",
      allowedTools: tools === "selected" ? allowed : null,
      lazyTools: lazy && tools !== "off" ? true : null,
    };
    try {
      let id: string;
      let stay = false;
      if (isNew) {
        const before = new Set(providers.map((p) => p.id));
        const next = await addProvider(input);
        const added = next.providers.find((p) => !before.has(p.id));
        if (!added) throw new Error("The provider wasn't added");
        id = added.id;
        onChange(next);
      } else {
        id = providerId;
        const result = await updateProvider(id, input);
        onChange(result.settings);
        if (result.keyCleared) {
          hasKey = false;
          if (!key) {
            // The notice is for this page, so stay on it.
            stay = true;
            notice =
              "This provider now sends requests to a different address, so its saved key was deleted. Enter the key again.";
          }
        }
      }
      if (key) {
        await setApiKey(providerKeyName(id), key);
        hasKey = true;
      }
      key = "";
      if (!stay) back();
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      saving = false;
    }
  }

  async function forgetKey() {
    if (!existing) return;
    try {
      await deleteApiKey(providerKeyName(existing.id));
      hasKey = false;
    } catch (e) {
      error = String(e);
    }
  }

  async function fetchModels() {
    if (!existing) return;
    loadingModels = true;
    error = null;
    try {
      const list = await createProvider(existing).listModels();
      models = list.map((m) => m.id).sort((a, b) => a.localeCompare(b));
      if (models.length === 0) notice = "The provider returned no models; type a model id instead.";
    } catch (e) {
      error = `Couldn't fetch models: ${e instanceof Error ? e.message : String(e)}`;
    } finally {
      loadingModels = false;
    }
  }
</script>

{#if !isNew && !existing}
  <h1>Provider</h1>
  <p class="hint">There is no provider with that id. It may have been removed.</p>
{:else}
  <h1>{isNew ? "New provider" : label || existing?.label}</h1>

  {#if error}
    <Notice tone="danger">{error}</Notice>
  {/if}
  {#if notice}
    <Notice tone="warning">{notice}</Notice>
  {/if}

  <form onsubmit={save} aria-label={isNew ? "New provider" : "Edit provider"}>
    <SettingsCard title="Connection">
      <SettingRow title="Type" id="provider-type">
        <select id="provider-type" bind:value={preset}>
          {#each PRESETS as option (option.id)}
            <option value={option.id}>{option.label}</option>
          {/each}
        </select>
      </SettingRow>
      <SettingRow title="Name" id="provider-name">
        <input id="provider-name" bind:value={label} placeholder={info.label} maxlength="80" />
      </SettingRow>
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
            Uses your own Claude Code, signed in with your Claude plan: Interfacer never sees your
            login. Replies count against your plan's limits, and an
            <code>ANTHROPIC_API_KEY</code> in your environment is ignored so the plan is used.
          </p>
          <p class="hint">
            It can use your tools (notes and your connectors, like the Task App). Each call goes
            through your permission gate and shows in the chat like any other, so you still approve
            changes. Claude Code's own file and shell tools stay off. Auto mode runs as Manual with
            it.
          </p>
        </div>
      {:else}
        <SettingRow
          title={`Base URL${preset === "generic" ? "" : " (optional)"}`}
          id="provider-base-url"
        >
          <input
            id="provider-base-url"
            bind:value={baseUrl}
            placeholder={info.baseUrl || "https://example.com/v1"}
            required={preset === "generic"}
            inputmode="url"
            autocomplete="off"
            spellcheck="false"
          />
        </SettingRow>
        <SettingRow
          title={`API key${info.local ? " (usually not needed)" : ""}`}
          description={hasKey ? "A key is saved. Paste a new one to replace it." : undefined}
          id="provider-key"
        >
          {#if hasKey}
            <button type="button" class="secondary small" onclick={forgetKey}
              >Delete the saved key</button
            >
          {/if}
          <input
            id="provider-key"
            type="password"
            bind:value={key}
            autocomplete="off"
            spellcheck="false"
            placeholder="Paste the key"
          />
        </SettingRow>
        {#if preset === "anthropic"}
          <p class="hint">
            Get a key at console.anthropic.com. Claude Max, Ultra and Team plans include monthly API
            credits for a linked Console organization. To use your plan's own limits instead, add
            "Claude Code".
          </p>
        {/if}
        <p class="hint">
          Keys are kept by the system keychain. Changing the base URL deletes the saved key, so a
          key is never sent somewhere it wasn't entered for.
        </p>
      {/if}
    </SettingsCard>

    <SettingsCard title="Model">
      {#if pathModels}
        <SettingRow title="Default model" id="provider-model">
          <select id="provider-model" bind:value={model}>
            <option value="">Choose a model…</option>
            {#each pathChoices as id (id)}
              <option value={id}>{modelDisplayName(id)}</option>
            {/each}
          </select>
        </SettingRow>
      {:else}
        <SettingRow title="Default model" id="provider-model">
          <input
            id="provider-model"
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
        </SettingRow>
      {/if}
      {#if existing && canListModels(existing.preset)}
        <button type="button" class="secondary" onclick={fetchModels} disabled={loadingModels}>
          {loadingModels ? "Fetching models…" : "Fetch models"}
        </button>
        {#if models.length > 0}
          <p class="hint">{models.length} models found; pick one in the model field.</p>
        {/if}
      {:else if isNew}
        <p class="hint">Save first to fetch the model list.</p>
      {/if}
    </SettingsCard>

    {#if !viaClaudeCode}
      <SettingsCard title="Tools">
        <SettingRow title="Send tools" id="provider-tools">
          <select id="provider-tools" bind:value={tools}>
            <option value="auto">Automatic</option>
            <option value="on">Always on (all tools)</option>
            <option value="selected">Selected tools…</option>
            <option value="off">Off</option>
          </select>
        </SettingRow>
        <p class="hint">
          Tools let the model use your connected apps and notes. Their definitions are sent with
          every message and can run to over a hundred thousand tokens, more than a small local model
          can read. Automatic turns them off for local servers unless the model is known to use
          them.
        </p>
        {#if tools === "selected"}
          <ToolPicker {available} bind:allowed />
        {/if}
        {#if tools !== "off"}
          <SettingRow title="Load tools as needed" id="provider-lazy">
            <input id="provider-lazy" type="checkbox" class="switch" bind:checked={lazy} />
          </SettingRow>
          <p class="hint">
            Sends the model a short list of its tools instead of every definition, and gives it a
            <code>load_tools</code> tool to fetch the ones it uses. This keeps small models within their
            context. The model needs one extra step the first time it uses a tool.
          </p>
        {/if}
      </SettingsCard>
    {/if}

    <div class="actions">
      <button type="submit" disabled={saving}>{saving ? "Saving…" : "Save"}</button>
      <button type="button" class="secondary" onclick={back}>Cancel</button>
    </div>
  </form>
{/if}

<style>
  h1 {
    margin-top: var(--space-0);
    font-size: var(--font-size-xl);
    font-weight: var(--font-weight-semibold);
  }
  form {
    display: flex;
    flex-direction: column;
    max-width: var(--size-content-max);
  }
  .hint {
    margin: var(--space-0);
    padding: var(--space-3) var(--space-4);
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
  }
  .hint.ok {
    color: var(--color-success);
  }
  .claude-note {
    display: flex;
    flex-direction: column;
  }
  .claude-note code,
  .hint code {
    font-family: var(--font-mono);
  }
  .actions {
    display: flex;
    gap: var(--space-2);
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
  .notice {
    padding: var(--space-2) var(--space-3);
    border-radius: var(--radius-md);
    font-size: var(--font-size-sm);
  }
  .notice.warning {
    color: var(--color-warning);
    background: var(--color-warning-subtle);
  }
</style>
