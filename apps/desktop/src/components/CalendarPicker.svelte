<script lang="ts">
  // Which calendars Home and the floating window show. Chats still read them all.
  import { onMount } from "svelte";
  import Modal from "./Modal.svelte";
  import Switch from "./ui/Switch.svelte";
  import { getSettings, saveHiddenCalendars } from "../lib/backend";
  import { callTool } from "../lib/connectorData";

  interface Props {
    /** The connector that lists calendars. */
    connection: string;
    /** Called when the dialog closes after a change. */
    onclose: (changed: boolean) => void;
  }
  let { connection, onclose }: Props = $props();

  let calendars = $state<{ name: string; account: string }[] | null>(null);
  let hidden = $state<string[]>([]);
  let error = $state<string | null>(null);
  let changed = false;
  let saving = Promise.resolve();

  async function load() {
    try {
      const [answer, saved] = await Promise.all([
        callTool(connection, "calendar_calendars", { action: "read" }),
        getSettings(),
      ]);
      hidden = saved.settings.calendarsHidden ?? [];
      const records = (answer as { records?: { title?: unknown; source?: unknown }[] }).records;
      if (!Array.isArray(records)) throw new Error("The answer had no calendars in it.");
      // Events name their calendar and not its account, so one name is one choice.
      const found: Record<string, string[]> = {};
      for (const r of records) {
        if (typeof r.title !== "string") continue;
        const accounts = (found[r.title] ??= []);
        if (typeof r.source === "string" && !accounts.includes(r.source)) accounts.push(r.source);
      }
      calendars = Object.entries(found)
        .map(([name, accounts]) => ({ name, account: accounts.join(", ") }))
        .sort((a, b) => a.account.localeCompare(b.account) || a.name.localeCompare(b.name));
    } catch (e) {
      error = `Couldn't list your calendars: ${String(e)}`;
    }
  }

  function show(name: string, on: boolean) {
    hidden = on ? hidden.filter((h) => h !== name) : [...hidden, name];
    changed = true;
    const next = [...hidden];
    // One save at a time, so a quick second switch isn't lost under the first.
    saving = saving.then(async () => {
      try {
        await saveHiddenCalendars(next);
        error = null;
      } catch (e) {
        error = `Couldn't save: ${String(e)}`;
      }
    });
  }

  async function close() {
    await saving;
    onclose(changed);
  }

  onMount(() => void load());
</script>

<Modal title="Calendars" onClose={() => void close()}>
  <p class="quiet">Home and the floating window show events from these. Chats can read them all.</p>
  <p class="quiet">An event added to a calendar that is off is saved, but not shown.</p>
  {#if error}<p class="error" role="alert">{error}</p>{/if}
  {#if calendars}
    <ul>
      {#each calendars as c (c.name)}
        <li>
          <span>{c.name} <span class="quiet">{c.account}</span></span>
          <Switch
            label={c.name}
            checked={!hidden.includes(c.name)}
            onchange={(on) => show(c.name, on)}
          />
        </li>
      {/each}
    </ul>
  {:else if !error}
    <p class="quiet">Loading…</p>
  {/if}
</Modal>

<style>
  ul {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    margin: var(--space-0);
    padding: var(--space-0);
    list-style: none;
  }
  li {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-4);
  }
  .quiet {
    color: var(--color-text-muted);
  }
  .error {
    color: var(--color-danger);
  }
</style>
