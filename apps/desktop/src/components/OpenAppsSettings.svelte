<script lang="ts">
  // Settings › Permissions › Open apps: whether the assistant can open apps (so a quick voice chat
  // can say "open Obsidian"), whether it does so without asking, and for which apps. Like the Mac
  // actions it has "Offer" and "Without asking". The choices change only through their own
  // commands, never a plain settings update (docs/permissions.md).
  import Button from "./ui/Button.svelte";
  import SegmentedControl from "./ui/SegmentedControl.svelte";
  import Switch from "./ui/Switch.svelte";
  import TextField from "./ui/TextField.svelte";
  import Notice from "./ui/Notice.svelte";
  import SettingRow from "./SettingRow.svelte";
  import SettingsCard from "./SettingsCard.svelte";
  import { addOpenApp, getSettings, removeOpenApp, setOpenApps } from "../lib/backend";

  let on = $state(false);
  let trusted = $state(false);
  let which = $state<"any" | "listed">("listed");
  let apps = $state<string[]>([]);
  let newApp = $state("");
  let error = $state<string | null>(null);
  // Bumped after each change, so a switch you flipped but then cancelled in the confirm window
  // is drawn again from the saved setting.
  let version = $state(0);
  // The switches are drawn once the saved choices are read, not first as "off" and then again.
  let loaded = $state(false);

  async function load() {
    try {
      const { tools } = (await getSettings()).settings;
      on = tools.openAppsOn;
      trusted = tools.openAppsTrusted;
      which = tools.openAppsAny ? "any" : "listed";
      apps = tools.openApps;
      version += 1;
      loaded = true;
    } catch (e) {
      error = `Couldn't read your settings: ${e instanceof Error ? e.message : String(e)}`;
    }
  }
  void load();

  async function change(action: () => Promise<unknown>) {
    try {
      await action();
      error = null;
    } catch (e) {
      error = `Couldn't change that: ${e instanceof Error ? e.message : String(e)}`;
    }
    await load();
  }

  const save = (nextOn: boolean, nextTrusted: boolean, nextWhich: string) =>
    change(() => setOpenApps(nextOn, nextTrusted, nextWhich === "any"));

  async function addApp() {
    const name = newApp.trim();
    if (!name) return;
    await change(() => addOpenApp(name));
    if (!error) newApp = "";
  }
</script>

<SettingsCard
  title="Open apps"
  description="Lets the assistant open an app, or an obsidian:// link, for example from a quick voice chat. It runs no shell. 'Without asking' skips the question in Accept edits and Auto; Manual, and web links, always ask."
>
  {#if error}
    <Notice tone="warning">{error}</Notice>
  {/if}
  {#if loaded}
    {#key version}
      <SettingRow
        title="Open apps"
        description="Off until you turn on Offer: the assistant isn't given the tool before."
        id="open-apps-on"
      >
        <div class="pair">
          <label class="small">
            <Switch
              id="open-apps-on"
              checked={on}
              label="Offer: Open apps"
              onchange={(v) => save(v, trusted, which)}
            />
            Offer
          </label>
          <label class="small" class:dim={!on}>
            <Switch
              checked={trusted}
              disabled={!on}
              label="Without asking: Open apps"
              onchange={(v) => save(on, v, which)}
            />
            Without asking
          </label>
        </div>
      </SettingRow>
      {#if on && trusted}
        <SettingRow
          title="Which apps"
          description="These open without asking. Any other app asks first."
        >
          <SegmentedControl
            label="Which apps"
            value={which}
            options={[
              { value: "any", label: "Any app" },
              { value: "listed", label: "Only these" },
            ]}
            onchange={(v) => save(on, trusted, v)}
          />
        </SettingRow>
        {#if which === "listed"}
          {#each apps as app (app)}
            <SettingRow title={app} description="Opens without asking, along with its own links.">
              <Button size="sm" onclick={() => change(() => removeOpenApp(app))}>Remove</Button>
            </SettingRow>
          {/each}
          <SettingRow
            title="Add an app"
            description="Type its name, such as Obsidian."
            id="open-apps-add"
          >
            <form
              class="add"
              onsubmit={(e) => {
                e.preventDefault();
                void addApp();
              }}
            >
              <TextField id="open-apps-add" bind:value={newApp} placeholder="Obsidian" />
              <Button size="sm" type="submit" disabled={!newApp.trim()}>Add</Button>
            </form>
          </SettingRow>
        {/if}
      {/if}
    {/key}
  {/if}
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
  .add {
    display: flex;
    gap: var(--space-2);
    align-items: center;
  }
</style>
