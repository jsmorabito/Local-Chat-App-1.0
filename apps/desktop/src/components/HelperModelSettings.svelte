<script lang="ts">
  // The Helper model setting (docs/decisions.md, "Helper model"): the model for background work.
  import Button from "./ui/Button.svelte";
  import SettingRow from "./SettingRow.svelte";
  import SettingsCard from "./SettingsCard.svelte";
  import Notice from "./ui/Notice.svelte";
  import { saveSettings, type Settings } from "../lib/backend";
  import { createProvider } from "../lib/providerFactory";
  import { listsOwnModels } from "../lib/replyTarget";

  interface Props {
    settings: Settings;
    onChange: (settings: Settings) => void;
  }
  let { settings, onChange }: Props = $props();

  let error = $state<string | null>(null);
  let listing = $state(false);
  let models = $state<Record<string, string[]>>({});
  const tried = new Set<string>();

  // A choice whose provider was removed counts as none.
  const stored = $derived(settings.helperModel ?? null);
  const provider = $derived(settings.providers.find((p) => p.id === stored?.providerId));
  const chosen = $derived(provider ? stored : null);
  const ids = $derived(provider ? (models[provider.id] ?? []) : []);

  async function set(providerId: string, model: string) {
    const next = $state.snapshot(settings) as Settings;
    const p = next.providers.find((x) => x.id === providerId);
    next.helperModel = p ? { providerId, model: model.trim() || (p.defaultModel ?? "") } : null;
    try {
      onChange(await saveSettings(next));
      error = null;
    } catch (e) {
      error = `Couldn't save: ${e instanceof Error ? e.message : String(e)}`;
    }
  }

  async function list() {
    const p = provider;
    if (!p) return;
    listing = true;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 5000);
    try {
      const found = await createProvider(p).listModels({ signal: ctl.signal });
      const sorted = found.map((m) => m.id).sort((a, b) => a.localeCompare(b));
      models = { ...models, [p.id]: sorted };
      // A helper with no model isn't one: take the first the provider lists.
      if (chosen?.providerId === p.id && !chosen.model.trim() && sorted[0])
        await set(p.id, sorted[0]);
    } catch (e) {
      error = `Couldn't list models: ${e instanceof Error ? e.message : String(e)}`;
    } finally {
      clearTimeout(timer);
      listing = false;
    }
  }

  // The provider was removed: forget the choice, so the setting file doesn't keep naming it.
  let cleared = false;
  $effect(() => {
    if (stored && !provider && !cleared) {
      cleared = true;
      void set("", "");
    }
  });

  // A local server can list its models right away; other providers on the button.
  $effect(() => {
    const p = provider;
    if (!p || tried.has(p.id) || !listsOwnModels(p)) return;
    tried.add(p.id);
    void list();
  });
</script>

<SettingsCard
  title="Helper model"
  description="A second model for background work: it writes the summary of an old part of a long chat, and does the work when the assistant hands a task to a helper. A smaller, faster model is usually enough. Replies you read, scheduled tasks and Auto's reviewer don't use it. Without one, the chat's own model does this work."
>
  {#if error}
    <Notice tone="warning">{error}</Notice>
  {/if}
  <SettingRow
    id="helper-provider"
    title="Provider"
    description={chosen ? undefined : "Pick a provider to choose the model for background work."}
  >
    <select
      id="helper-provider"
      value={chosen?.providerId ?? ""}
      onchange={(e) => set(e.currentTarget.value, "")}
    >
      <option value="">No helper model (use the chat's model)</option>
      {#each settings.providers as p (p.id)}
        <option value={p.id}>{p.label}</option>
      {/each}
    </select>
  </SettingRow>
  {#if chosen}
    <SettingRow
      id="helper-model"
      title="Model"
      description="This model is sent text from your chats, and the notes, files and search results a helper reads for a task, even in a chat that uses a local model. Pick a provider you trust with all of it. Secrets are hidden from it the same way as for any other model, but notes themselves are not."
    >
      {#if ids.length > 0}
        <select
          id="helper-model"
          value={chosen.model}
          onchange={(e) => set(chosen.providerId, e.currentTarget.value)}
        >
          {#if chosen.model && !ids.includes(chosen.model)}
            <option value={chosen.model}>{chosen.model}</option>
          {/if}
          {#each ids as m (m)}
            <option value={m}>{m}</option>
          {/each}
        </select>
      {:else}
        <input
          id="helper-model"
          value={chosen.model}
          autocomplete="off"
          spellcheck="false"
          onchange={(e) => set(chosen.providerId, e.currentTarget.value)}
        />
      {/if}
      <Button size="sm" loading={listing} onclick={list}>
        {listing ? "Looking…" : "List models"}
      </Button>
    </SettingRow>
  {/if}
</SettingsCard>
