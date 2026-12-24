<script lang="ts">
  // How much of your Claude plan is used, as Claude Code's /usage shows it. It covers your whole
  // account, unlike the log below it on the Usage page. Asked when the page opens and on Refresh,
  // never on a timer. Nothing is shown without a subscription sign-in in Claude Code. The card
  // appears as soon as the sign-in is found, with room for three limits, so the page below it
  // doesn't move when Anthropic answers.
  import {
    claudePlanLimits,
    claudePlanSignIn,
    type PlanLimit,
    type PlanLimits,
  } from "../lib/backend";
  import Button from "./ui/Button.svelte";
  import SettingsCard from "./SettingsCard.svelte";

  let data = $state<PlanLimits | null>(null);
  let signIn = $state<{ plan: string | null } | null>(null);
  let error = $state<string | null>(null);
  let loading = $state(false);
  let answered = $state(false);

  async function load() {
    loading = true;
    try {
      data = await claudePlanLimits();
      error = null;
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      answered = true;
      loading = false;
    }
  }
  async function open() {
    try {
      signIn = await claudePlanSignIn();
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
    if (signIn) await load();
  }
  void open();

  function label({ kind, model }: PlanLimit): string {
    if (kind === "session") return "Session (5 hours)";
    if (kind === "weekly_all") return "Weekly · all models";
    if (model) return `Weekly · ${model}`;
    const words = kind.replaceAll("_", " ");
    return words.charAt(0).toUpperCase() + words.slice(1);
  }

  // The day is left out when the limit resets today.
  function resets(iso: string | null): string | null {
    const at = iso ? new Date(iso) : null;
    if (!at || Number.isNaN(at.getTime())) return null;
    const today = at.toDateString() === new Date().toDateString();
    const when = new Intl.DateTimeFormat(undefined, {
      ...(today ? {} : { weekday: "short", month: "short", day: "numeric" }),
      hour: "numeric",
      minute: "2-digit",
    }).format(at);
    return `Resets ${when}`;
  }

  const plan = $derived(data ? data.plan : signIn?.plan);
  const title = $derived(
    plan ? `Claude ${plan.charAt(0).toUpperCase() + plan.slice(1)} plan` : "Claude plan",
  );

  const message = $derived(
    error ??
      (!data
        ? "Loading…"
        : data.limits.length === 0
          ? "Anthropic didn't report any limits."
          : null),
  );
  // At least three rows, empty ones included, so the card keeps its height.
  const rows = $derived.by<(PlanLimit | null)[]>(() => {
    const limits = message || !data ? [] : data.limits;
    return Array.from({ length: Math.max(3, limits.length) }, (_, i) => limits[i] ?? null);
  });
  // `answered` with no data and no error: signed out since the page opened.
  const shown = $derived(error !== null || (signIn !== null && !(answered && data === null)));
</script>

{#if shown}
  <SettingsCard
    {title}
    description="How much of your plan's limits is used, across all your devices and apps."
  >
    <div class="body">
      {#if message}
        <p class="message" role={error ? "alert" : "status"}>{message}</p>
      {/if}
      <ul>
        {#each rows as limit, i (i)}
          {@const percent = Math.round(Math.min(100, Math.max(0, limit?.percent ?? 0)))}
          <li class={{ empty: !limit }} aria-hidden={!limit}>
            <div class="top">
              <span>{limit ? label(limit) : "\u00a0"}</span>
              <span class="percent">{limit ? `${percent}% used` : ""}</span>
            </div>
            <div
              class="track"
              role={limit ? "progressbar" : undefined}
              aria-label={limit ? label(limit) : undefined}
              aria-valuemin={limit ? 0 : undefined}
              aria-valuemax={limit ? 100 : undefined}
              aria-valuenow={limit ? percent : undefined}
            >
              <div class={["fill", limit?.severity]} style:width={`${percent}%`}></div>
            </div>
            <span class="reset">{(limit && resets(limit.resetsAt)) || "\u00a0"}</span>
          </li>
        {/each}
      </ul>
    </div>
    <div class="foot">
      <Button size="sm" {loading} onclick={load}>Refresh</Button>
    </div>
  </SettingsCard>
{/if}

<style>
  ul {
    margin: var(--space-0);
    padding: var(--space-3);
    list-style: none;
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }
  .top {
    display: flex;
    justify-content: space-between;
    gap: var(--space-2);
    margin-bottom: var(--space-1);
    font-size: var(--font-size-sm);
  }
  .percent,
  .reset,
  .message {
    color: var(--color-text-muted);
  }
  .reset {
    display: block;
    margin-top: var(--space-1);
    font-size: var(--font-size-sm);
  }
  .body {
    position: relative;
  }
  .empty {
    visibility: hidden;
  }
  .message {
    position: absolute;
    inset: var(--space-0);
    margin: var(--space-0);
    padding: var(--space-3);
    font-size: var(--font-size-sm);
  }
  .track {
    height: var(--space-2);
    overflow: hidden;
    background: var(--color-bg-subtle);
    border-radius: var(--radius-full);
  }
  .fill {
    height: 100%;
    background: var(--color-accent);
    border-radius: var(--radius-full);
  }
  .fill.warning {
    background: var(--color-warning);
  }
  .fill.critical {
    background: var(--color-danger);
  }
  .foot {
    display: flex;
    justify-content: flex-end;
    padding: var(--space-2) var(--space-3);
  }
</style>
