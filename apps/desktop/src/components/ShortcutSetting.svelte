<script lang="ts">
  import Notice from "./ui/Notice.svelte";
  // One shortcut setting: loads it, shows its field, saves a change, and says when the system
  // wouldn't give the app that shortcut. Both shortcuts are saved with the voice settings, so one
  // saved before the launcher existed keeps working.
  import {
    getSettings,
    saveSettings,
    voiceStatus,
    type Settings,
    type VoiceStatus,
  } from "../lib/backend";
  import SettingRow from "./SettingRow.svelte";
  import ShortcutField from "./ShortcutField.svelte";

  interface Props {
    /** Which saved shortcut this is. */
    setting: "launcherShortcut" | "panelShortcut";
    id: string;
    label: string;
    /** What Reset puts back. */
    fallback: string;
    /** How the app's complaint about this shortcut names it, to show only that one. */
    named: string;
  }
  let { setting, id, label, fallback, named }: Props = $props();

  let settings = $state<Settings | null>(null);
  let status = $state<VoiceStatus | null>(null);
  let error = $state<string | null>(null);

  async function refresh() {
    try {
      status = await voiceStatus();
    } catch (e) {
      error = String(e);
    }
  }

  $effect(() => {
    getSettings()
      .then((r) => (settings = r.settings))
      .catch((e: unknown) => (error = String(e)));
    void refresh();
  });

  /** Saves the shortcut; the old one stays (with the error shown) if it isn't accepted. */
  async function save(accelerator: string) {
    if (!settings) return;
    try {
      // Read again first, so a change made elsewhere on the page (web search) isn't overwritten.
      const next = $state.snapshot((await getSettings()).settings) as Settings;
      next.voice = { ...next.voice, [setting]: accelerator };
      settings = await saveSettings(next);
      error = null;
      await refresh();
    } catch (e) {
      error = String(e);
    }
  }

  /** The app says when a shortcut couldn't be taken (another app may have it). */
  // When both shortcuts fail the app reports one line for each; this page shows its own.
  const problem = $derived(
    status?.error?.split("\n").find((line) => line.includes(`${named} shortcut`)) ?? null,
  );
</script>

{#if error}
  <div class="notice-row"><Notice tone="danger">{error}</Notice></div>
{/if}
{#if settings}
  <SettingRow
    {id}
    title={label}
    description="Works from any app. Press Record, then the keys you want, with ⌘, Ctrl or Alt held. Esc cancels. You can also type one, like Alt+Space. If Spotlight or Raycast already uses it, pick another. The launcher and the floating window can't share one."
  >
    <ShortcutField {id} {label} value={settings.voice[setting]} {fallback} onsave={save} />
  </SettingRow>
  {#if problem}
    <div class="notice-row"><p class="notice warning" role="alert">{problem}</p></div>
  {/if}
{/if}

<style>
  .notice-row {
    padding: var(--space-3) var(--space-4);
  }
  .notice {
    margin: var(--space-0);
    padding: var(--space-2) var(--space-3);
    font-size: var(--font-size-sm);
    border-radius: var(--radius-md);
  }
  .notice.warning {
    color: var(--color-warning);
    background: var(--color-warning-subtle);
  }
</style>
