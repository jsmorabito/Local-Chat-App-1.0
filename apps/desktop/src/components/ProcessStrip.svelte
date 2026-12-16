<script lang="ts">
  // The commands the assistant started in the background in this chat, with a Stop button for
  // each, so a server never runs without you seeing it (docs/decisions.md, "Process tool").
  // Shows nothing when none is running.
  import {
    listProcesses,
    onProcessesChanged,
    stopProcess,
    type BackgroundProcess,
  } from "../lib/backend";
  import { createScope } from "../lib/scope";
  import { toast } from "../lib/toast.svelte";
  import Button from "./ui/Button.svelte";

  let { chatKey }: { chatKey: string } = $props();

  let list = $state<BackgroundProcess[]>([]);
  const running = $derived(list.filter((p) => p.running));

  async function refresh(key: string) {
    const next = await listProcesses(key).catch(() => []);
    if (key === chatKey) list = next;
  }

  $effect(() => {
    const key = chatKey;
    list = [];
    void refresh(key);
    const scope = createScope();
    scope.keep(onProcessesChanged(() => void refresh(key)));
    // Seconds are counted by the app; ask again now and then so the times stay right.
    const timer = setInterval(() => void refresh(key), 15_000);
    scope.add(() => clearInterval(timer));
    return () => scope.dispose();
  });

  function span(seconds: number): string {
    if (seconds < 60) return `${seconds} s`;
    if (seconds < 3600) return `${Math.floor(seconds / 60)} min`;
    return `${Math.floor(seconds / 3600)} h ${Math.floor((seconds % 3600) / 60)} min`;
  }

  async function stop(p: BackgroundProcess) {
    try {
      await stopProcess(chatKey, p.id);
    } catch (e) {
      toast(`Couldn't stop it: ${e instanceof Error ? e.message : String(e)}`, { tone: "danger" });
    }
    await refresh(chatKey);
  }
</script>

{#if running.length > 0}
  <ul class="strip" aria-label="Running in the background">
    {#each running as p (p.id)}
      <li>
        <span class="text">
          <strong>{p.name}</strong>
          <span class="meta" title={p.command}>{p.command}</span>
        </span>
        <span class="time">{span(p.seconds)}</span>
        <Button size="sm" onclick={() => void stop(p)}>Stop</Button>
      </li>
    {/each}
  </ul>
{/if}

<style>
  .strip {
    margin: var(--space-0) var(--space-0) var(--space-2);
    padding: var(--space-0);
    list-style: none;
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
  }
  li {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    padding: var(--space-2) var(--space-3);
    font-size: var(--font-size-sm);
  }
  li + li {
    border-top: var(--border-width) solid var(--color-border);
  }
  .text {
    display: flex;
    flex: 1;
    gap: var(--space-2);
    align-items: baseline;
    min-width: var(--space-0);
  }
  .meta {
    overflow: hidden;
    color: var(--color-text-muted);
    font-family: var(--font-mono);
    font-size: var(--font-size-xs);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .time {
    flex: none;
    color: var(--color-text-muted);
  }
</style>
