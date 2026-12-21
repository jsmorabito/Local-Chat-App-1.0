<script lang="ts">
  // Settings › Permissions › Mac actions: small things the assistant can do on this computer, such
  // as muting or running a shortcut. Each group has "Offer" (the tools exist) and "Without asking"
  // (they run unasked in Accept edits and Auto). The choices change only through their own
  // command, never a plain settings update (docs/permissions.md).
  import Switch from "./ui/Switch.svelte";
  import Notice from "./ui/Notice.svelte";
  import SettingRow from "./SettingRow.svelte";
  import SettingsCard from "./SettingsCard.svelte";
  import {
    getSettings,
    listMacActionGroups,
    setMacAction,
    type MacActionGroup,
    type Settings,
  } from "../lib/backend";

  let groups = $state<MacActionGroup[]>([]);
  // Bumped after each change, so a switch you flipped but then cancelled in the confirm window
  // is drawn again from the saved setting.
  let version = $state(0);
  let actions = $state<Settings["tools"]["macActions"]>({});
  let error = $state<string | null>(null);

  async function load() {
    try {
      // Both are read before either is shown, so the list is drawn once, not twice.
      const [found, saved] = await Promise.all([listMacActionGroups(), getSettings()]);
      groups = found;
      actions = saved.settings.tools.macActions ?? {};
      version += 1;
    } catch (e) {
      error = `Couldn't read your settings: ${e instanceof Error ? e.message : String(e)}`;
    }
  }
  void load();

  async function change(group: string, on: boolean, trusted: boolean) {
    try {
      await setMacAction(group, on, trusted);
      error = null;
    } catch (e) {
      error = `Couldn't change that: ${e instanceof Error ? e.message : String(e)}`;
    }
    await load();
  }
</script>

<SettingsCard
  title="Mac actions"
  description="Things the assistant can do on this computer, such as muting or running a shortcut, for example from a quick voice chat. Each group is off until you turn it on. 'Without asking' skips the question in Accept edits and Auto; Manual always asks. macOS may ask you to allow Local Chat the first time."
>
  {#if error}
    <Notice tone="warning">{error}</Notice>
  {/if}
  {#key version}
    {#each groups as g (g.id)}
      {@const on = actions[g.id]?.on ?? false}
      {@const trusted = actions[g.id]?.trusted ?? false}
      <SettingRow title={g.label} description={g.description} id={`mac-${g.id}`}>
        <div class="pair">
          <label class="small" class:dim={!on}>
            <Switch
              id={`mac-${g.id}`}
              checked={on}
              label={`Offer: ${g.label}`}
              onchange={(v) => change(g.id, v, trusted)}
            />
            Offer
          </label>
          <label class="small" class:dim={!on}>
            <Switch
              checked={trusted}
              disabled={!on}
              label={`Without asking: ${g.label}`}
              onchange={(v) => change(g.id, on, v)}
            />
            Without asking
          </label>
        </div>
      </SettingRow>
    {/each}
  {/key}
</SettingsCard>

<style>
  .pair {
    display: flex;
    gap: var(--space-4);
    align-items: center;
  }
  .small {
    display: flex;
    gap: var(--space-2);
    align-items: center;
    font-size: var(--font-size-sm);
  }
  .dim {
    color: var(--color-text-muted);
  }
</style>
