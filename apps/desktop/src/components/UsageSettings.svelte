<script lang="ts">
  // What the app's model calls used: tokens and calls for today, the last 7 days and the last 30,
  // by model and by what the call was for (docs/decisions.md, "Insights and usage"). It reads a
  // log kept on this Mac, with no text in it.
  import Button from "./ui/Button.svelte";
  import Notice from "./ui/Notice.svelte";
  import PlanLimitsCard from "./PlanLimitsCard.svelte";
  import SettingRow from "./SettingRow.svelte";
  import SettingsCard from "./SettingsCard.svelte";
  import Switch from "./ui/Switch.svelte";
  import {
    clearUsageLog,
    setUsageLog,
    usageSummary,
    type UsagePeriod,
    type UsageSummary,
  } from "../lib/backend";

  const PURPOSES: Record<string, string> = {
    chat: "Chat replies",
    scheduled: "Scheduled tasks",
    subagent: "Subagents",
    helper: "Titles, checks and the reviewer",
    compaction: "Compaction",
  };
  const PERIODS = [
    { key: "today", label: "Today" },
    { key: "week", label: "Last 7 days" },
    { key: "month", label: "Last 30 days" },
  ] as const;

  let summary = $state<UsageSummary | null>(null);
  let error = $state<string | null>(null);
  let range = $state<(typeof PERIODS)[number]["key"]>("week");
  let on = $state(true);
  let clearing = $state(false);

  async function load() {
    try {
      summary = await usageSummary();
      on = summary.enabled;
      error = null;
    } catch (e) {
      error = `Couldn't read the usage log: ${e instanceof Error ? e.message : String(e)}`;
    }
  }
  void load();

  // Calls are made in other windows and in the background: look again when you come back.
  $effect(() => {
    const again = () => void load();
    window.addEventListener("focus", again);
    return () => window.removeEventListener("focus", again);
  });

  const period = $derived<UsagePeriod | null>(summary ? summary[range] : null);
  const nf = new Intl.NumberFormat();
  const tokens = (n: number) => nf.format(n);
  const peak = $derived(Math.max(1, ...(summary?.days ?? []).map((d) => d.input + d.output)));

  async function toggle(next: boolean) {
    try {
      await setUsageLog(next);
      error = null;
      await load();
    } catch (e) {
      on = !next;
      error = `Couldn't change that: ${e instanceof Error ? e.message : String(e)}`;
    }
  }

  async function clear() {
    clearing = true;
    try {
      await clearUsageLog();
      await load();
    } catch (e) {
      error = `Couldn't clear the usage log: ${e instanceof Error ? e.message : String(e)}`;
    } finally {
      clearing = false;
    }
  }
</script>

<h1>Usage</h1>
<PlanLimitsCard />

<p class="lede">
  Below are the tokens each model call used, as the provider reported them. It isn't a bill, and
  calls made outside Interfacer, such as in Claude Code, aren't counted. The log is kept on this Mac
  and holds no chat text, no chat names and no library names.
</p>
{#if error}<Notice tone="danger">{error}</Notice>{/if}

<SettingsCard title="Totals">
  <div class="ranges" role="group" aria-label="Period">
    {#each PERIODS as p (p.key)}
      <button type="button" aria-pressed={range === p.key} onclick={() => (range = p.key)}
        >{p.label}</button
      >
    {/each}
  </div>
  {#if period}
    {#if period.calls === 0}
      <p class="empty">No calls in this period.</p>
    {:else}
      <dl class="totals">
        <div>
          <dt>Calls</dt>
          <dd>{tokens(period.calls)}</dd>
        </div>
        <div>
          <dt>Input tokens</dt>
          <dd>{tokens(period.input)}</dd>
        </div>
        <div>
          <dt>Output tokens</dt>
          <dd>{tokens(period.output)}</dd>
        </div>
      </dl>
      {#if period.unknown > 0}
        <p class="note">
          {tokens(period.unknown)}
          {period.unknown === 1 ? "call" : "calls"} didn't report tokens, so they aren't in these totals.
        </p>
      {/if}
    {/if}
  {/if}
</SettingsCard>

{#if period && period.calls > 0}
  <SettingsCard title="By model">
    <table>
      <thead><tr><th>Model</th><th>Calls</th><th>Input</th><th>Output</th></tr></thead>
      <tbody>
        {#each period.byModel as r (r.name)}
          <tr>
            <td>{r.name}</td><td>{tokens(r.calls)}</td><td>{tokens(r.input)}</td><td
              >{tokens(r.output)}</td
            >
          </tr>
        {/each}
      </tbody>
    </table>
  </SettingsCard>
  <SettingsCard title="By what the call was for">
    <table>
      <thead><tr><th>Purpose</th><th>Calls</th><th>Input</th><th>Output</th></tr></thead>
      <tbody>
        {#each period.byPurpose as r (r.name)}
          <tr>
            <td>{PURPOSES[r.name] ?? r.name}</td><td>{tokens(r.calls)}</td><td>{tokens(r.input)}</td
            ><td>{tokens(r.output)}</td>
          </tr>
        {/each}
      </tbody>
    </table>
  </SettingsCard>
{/if}

{#if summary && summary.days.some((d) => d.calls > 0)}
  <SettingsCard title="Last 30 days">
    <ul class="bars" aria-label="Tokens per day, oldest first">
      {#each summary.days as d (d.day)}
        {@const total = d.input + d.output}
        <li title={`${d.day}: ${tokens(total)} tokens, ${tokens(d.calls)} calls`}>
          <span class="bar" style:height={`${Math.max(total > 0 ? 4 : 0, (total / peak) * 100)}%`}
          ></span>
          <span class="sr">{d.day}: {tokens(total)} tokens</span>
        </li>
      {/each}
    </ul>
  </SettingsCard>
{/if}

<SettingsCard title="The log">
  <SettingRow
    id="usage-log"
    title="Keep a usage log"
    description="Turn this off to stop counting. What is already there stays until you clear it. Nothing is sent anywhere."
  >
    <Switch id="usage-log" bind:checked={on} onchange={toggle} label="Keep a usage log" />
  </SettingRow>
  <SettingRow
    title="Clear usage log"
    description="Deletes every count. The log also drops its oldest lines when it passes about 10 MB."
  >
    <Button size="sm" loading={clearing} onclick={clear}>Clear</Button>
  </SettingRow>
</SettingsCard>

<style>
  h1 {
    margin-top: var(--space-0);
    font-size: var(--font-size-xl);
    font-weight: var(--font-weight-semibold);
  }
  .lede,
  .note,
  .empty {
    color: var(--color-text-muted);
    font-size: var(--font-size-sm);
  }
  .note,
  .empty {
    margin: var(--space-2) var(--space-3);
  }
  .ranges {
    display: flex;
    gap: var(--space-1);
    padding: var(--space-2) var(--space-3);
  }
  .ranges button {
    padding: var(--space-1) var(--space-3);
    font: inherit;
    color: var(--color-text);
    background: transparent;
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-sm);
    cursor: pointer;
  }
  .ranges button[aria-pressed="true"] {
    color: var(--color-accent);
    border-color: var(--color-accent);
  }
  .totals {
    display: flex;
    gap: var(--space-6);
    margin: var(--space-0);
    padding: var(--space-2) var(--space-3);
  }
  dt {
    color: var(--color-text-muted);
    font-size: var(--font-size-sm);
  }
  dd {
    margin: var(--space-0);
    font-size: var(--font-size-lg);
    font-weight: var(--font-weight-semibold);
  }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: var(--font-size-sm);
  }
  th,
  td {
    padding: var(--space-2) var(--space-3);
    text-align: right;
  }
  th:first-child,
  td:first-child {
    text-align: left;
  }
  th {
    color: var(--color-text-muted);
    font-weight: var(--font-weight-regular);
  }
  .bars {
    display: flex;
    align-items: flex-end;
    gap: var(--space-1);
    height: var(--size-composer-max);
    margin: var(--space-0);
    padding: var(--space-3);
    list-style: none;
  }
  .bars li {
    display: flex;
    flex: 1;
    align-items: flex-end;
    height: 100%;
  }
  .bar {
    width: 100%;
    background: var(--color-accent);
    border-radius: var(--radius-sm);
  }
  .sr {
    position: absolute;
    width: var(--border-width);
    height: var(--border-width);
    overflow: hidden;
    clip-path: inset(50%);
  }
</style>
