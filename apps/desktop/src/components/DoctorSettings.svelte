<script lang="ts">
  // "Check setup" (docs/decisions.md): looks over the setup and lists what needs attention, with a
  // link to the page where each is fixed. The check makes no request and changes nothing.
  // "Test connections" asks each model provider for its model list, only when you click it.
  import Button from "./ui/Button.svelte";
  import Notice from "./ui/Notice.svelte";
  import SettingRow from "./SettingRow.svelte";
  import SettingsCard from "./SettingsCard.svelte";
  import {
    gather,
    checkLines,
    reportText,
    testConnections,
    type Inputs,
    type Line,
  } from "../lib/doctor";
  import { href } from "../lib/router";

  let inputs = $state<Inputs | null>(null);
  let lines = $state<Line[] | null>(null);
  let tested = $state<Line[]>([]);
  let running = $state(false);
  let testing = $state(false);
  let error = $state<string | null>(null);
  let copied = $state(false);

  const all = $derived([...(lines ?? []), ...tested]);
  const LABEL = { ok: "OK", attention: "Needs attention", problem: "Problem" } as const;

  async function run() {
    running = true;
    error = null;
    tested = [];
    try {
      inputs = await gather();
      lines = checkLines(inputs);
    } catch (e) {
      error = `Couldn't check the setup: ${e instanceof Error ? e.message : String(e)}`;
    } finally {
      running = false;
    }
  }

  async function test() {
    if (!inputs) return;
    testing = true;
    try {
      tested = await testConnections(inputs.settings);
    } finally {
      testing = false;
    }
  }

  async function copy() {
    if (!inputs) return;
    try {
      await navigator.clipboard.writeText(reportText(all, inputs.probe, inputs.settings));
      copied = true;
      setTimeout(() => (copied = false), 2000);
    } catch (e) {
      error = `Couldn't copy: ${e instanceof Error ? e.message : String(e)}`;
    }
  }

  const problems = $derived(all.filter((l) => l.level === "problem").length);
  const attention = $derived(all.filter((l) => l.level === "attention").length);
</script>

<SettingsCard
  title="Check setup"
  description="Looks over your libraries, models, agent folder and integrations, and says what needs attention. It only looks: it changes nothing and sends nothing."
>
  <SettingRow title="Run the check" description="Takes a moment. Nothing leaves your Mac.">
    <Button size="sm" loading={running} onclick={run}>{lines ? "Check again" : "Check"}</Button>
  </SettingRow>
  {#if error}<Notice tone="danger">{error}</Notice>{/if}
  {#if lines}
    <p class="summary" role="status">
      {#if problems + attention === 0}
        Everything looks fine.
      {:else}
        {problems} {problems === 1 ? "problem" : "problems"}, {attention} to look at.
      {/if}
    </p>
    <ul class="lines" aria-label="Results">
      {#each all as l (l.id)}
        <li class={l.level}>
          <span class="badge">{LABEL[l.level]}</span>
          <span class="text">
            <strong>{l.title}</strong>
            <span class="detail">{l.detail}</span>
          </span>
          {#if l.section && l.level !== "ok"}
            <Button
              variant="link"
              size="sm"
              href={href({ name: "settings", section: l.section, item: l.item })}>Open</Button
            >
          {/if}
        </li>
      {/each}
    </ul>
    <SettingRow
      title="Test connections"
      description="Asks each model provider for its list of models. That sends it the key you already stored, and nothing else. One request each."
    >
      <Button size="sm" loading={testing} onclick={test}>Test connections</Button>
    </SettingRow>
    <SettingRow
      title="Copy report"
      description="Plain text for a bug report: versions, and each line above. It names libraries and models by label, never by path, address, key, chat title or file name."
    >
      <Button size="sm" onclick={copy}>{copied ? "Copied" : "Copy report"}</Button>
    </SettingRow>
  {/if}
</SettingsCard>

<style>
  .summary {
    margin: var(--space-2) var(--space-3);
    color: var(--color-text-muted);
    font-size: var(--font-size-sm);
  }
  .lines {
    margin: var(--space-0);
    padding: var(--space-0);
    list-style: none;
  }
  li {
    display: flex;
    align-items: baseline;
    gap: var(--space-3);
    padding: var(--space-2) var(--space-3);
    border-top: var(--border-width) solid var(--color-border);
  }
  .badge {
    flex: none;
    min-width: var(--size-status-badge);
    font-size: var(--font-size-xs);
    color: var(--color-text-muted);
  }
  .problem .badge {
    color: var(--color-danger);
  }
  .attention .badge {
    color: var(--color-warning);
  }
  .text {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: var(--space-0);
  }
  .detail {
    color: var(--color-text-muted);
    font-size: var(--font-size-sm);
  }
</style>
