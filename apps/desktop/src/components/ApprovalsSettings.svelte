<script lang="ts">
  // What you chose "Always allow" or "Never allow" for in an approval prompt, with a way to take
  // each back (docs/decisions.md, "Approval refinements"). "Allow for this chat" isn't listed: it
  // lasts until you quit the app.
  import Button from "./ui/Button.svelte";
  import SettingRow from "./SettingRow.svelte";
  import SettingsCard from "./SettingsCard.svelte";
  import Notice from "./ui/Notice.svelte";
  import { href } from "../lib/router";
  import {
    getSettings,
    listApprovals,
    removeCommandPattern,
    setMcpTool,
    type ApprovalsGiven,
    type McpToolRef,
  } from "../lib/backend";

  let given = $state<ApprovalsGiven | null>(null);
  let error = $state<string | null>(null);
  // "Always allow" for commands is experimental: with it off, saved patterns aren't used.
  let patternsOn = $state(true);

  async function load() {
    try {
      patternsOn =
        (await getSettings().catch(() => null))?.settings.experimental?.alwaysAllowCommands !==
        false;
      given = await listApprovals();
    } catch (e) {
      error = `Couldn't read your approvals: ${e instanceof Error ? e.message : String(e)}`;
    }
  }
  void load();

  // Choices are also made in chats and on the Integrations page: look again when you come back.
  $effect(() => {
    const again = () => void load();
    window.addEventListener("focus", again);
    return () => window.removeEventListener("focus", again);
  });

  async function take(change: () => Promise<unknown>) {
    try {
      await change();
      error = null;
    } catch (e) {
      error = `Couldn't change that: ${e instanceof Error ? e.message : String(e)}`;
    }
    await load();
  }

  const refKey = (t: McpToolRef) => `${t.serverId}/${t.tool}`;
  const empty = $derived(
    !!given &&
      given.commandPatterns.length === 0 &&
      given.mcpAlways.length === 0 &&
      given.mcpNever.length === 0,
  );
</script>

<SettingsCard
  title="Approvals you've given"
  description="Choices you made in an approval prompt that last. Allowing for one chat isn't listed: it ends when you quit the app. Scheduled tasks and helpers can't ask you, so a command pattern you trusted lets their commands run too, in Accept edits."
>
  {#if error}
    <Notice tone="warning">{error}</Notice>
  {/if}
  {#if empty}
    <SettingRow title="Nothing yet">
      <span class="muted">Always allow and Never allow show up here.</span>
    </SettingRow>
  {/if}
  {#if !patternsOn && (given?.commandPatterns.length ?? 0) > 0}
    <Notice tone="warning">
      "Always allow" for commands is off, so these patterns aren't used and those commands ask
      again. Turn it on in <a href={href({ name: "settings", section: "general" })}
        >Settings › General › Experimental</a
      >.
    </Notice>
  {/if}
  {#each given?.commandPatterns ?? [] as pattern (pattern)}
    <SettingRow
      title={`Commands that start with ${pattern}`}
      description="Run without asking, as long as they have no ; & | < > ` $ or line breaks."
    >
      <Button size="sm" onclick={() => take(() => removeCommandPattern(pattern))}>Remove</Button>
    </SettingRow>
  {/each}
  {#each given?.mcpAlways ?? [] as t (refKey(t))}
    <SettingRow title={`${t.tool} (${t.serverName})`} description="Always allowed in Accept edits.">
      <Button
        size="sm"
        onclick={() => take(() => setMcpTool(t.serverId, t.tool, { trusted: false }))}
        >Remove</Button
      >
    </SettingRow>
  {/each}
  {#each given?.mcpNever ?? [] as t (refKey(t))}
    <SettingRow
      title={`${t.tool} (${t.serverName})`}
      description="Turned off: the assistant can't use it."
    >
      <Button
        size="sm"
        onclick={() => take(() => setMcpTool(t.serverId, t.tool, { enabled: true }))}
        >Turn on</Button
      >
    </SettingRow>
  {/each}
</SettingsCard>

<style>
  .muted {
    color: var(--color-text-muted);
    font-size: var(--font-size-sm);
  }
</style>
