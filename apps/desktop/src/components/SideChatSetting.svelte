<script lang="ts">
  // Whether the floating window's side chat is kept, and in which chat folder. Each change is saved
  // at once; the page reads the settings again first, so it can't overwrite a change made elsewhere.
  import {
    chatLibraries,
    getSettings,
    saveSettings,
    type Library,
    type Settings,
  } from "../lib/backend";
  import { SIDE_CHAT_OFF, SIDE_CHAT_SAME, sideChatChoice } from "../lib/sideChat";
  import SettingRow from "./SettingRow.svelte";
  import SettingsCard from "./SettingsCard.svelte";

  let choice = $state(SIDE_CHAT_SAME);
  let folders = $state<Library[]>([]);
  let error = $state<string | null>(null);

  $effect(() => {
    getSettings()
      .then(({ settings }) => {
        folders = chatLibraries(settings.libraries);
        choice = sideChatChoice(settings, folders);
      })
      .catch((e: unknown) => (error = String(e)));
  });

  async function save(value: string) {
    choice = value;
    try {
      const next = $state.snapshot((await getSettings()).settings) as Settings;
      if (value === SIDE_CHAT_SAME) delete next.sideChatSave;
      else next.sideChatSave = value;
      await saveSettings(next);
      error = null;
    } catch (e) {
      error = String(e);
    }
  }
</script>

<SettingsCard title="Side chat">
  <SettingRow
    id="side-chat-save"
    title="Save side chats"
    description="The chat beside your note or tasks. Chats you don't keep move to the folder's .trash when you start a new side chat."
  >
    <select id="side-chat-save" value={choice} onchange={(e) => save(e.currentTarget.value)}>
      <option value={SIDE_CHAT_SAME}>With my other chats</option>
      {#each folders as lib (lib.id)}
        <option value={lib.id}>In {lib.label}</option>
      {/each}
      <option value={SIDE_CHAT_OFF}>Don't keep them</option>
    </select>
  </SettingRow>
  {#if error}<p class="error" role="alert">{error}</p>{/if}
</SettingsCard>

<style>
  .error {
    margin: var(--space-0);
    padding: var(--space-3) var(--space-4);
    color: var(--color-danger);
  }
</style>
