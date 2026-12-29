<script lang="ts">
  // Choosing what to pin: search your chats, projects, artifacts and tasks, or paste a link.
  import { onMount } from "svelte";
  import Icon from "./Icon.svelte";
  import Modal from "./Modal.svelte";
  import { describeLink } from "../lib/links";
  import { addressFrom, pinKey, type Pin } from "../lib/pins";
  import { artifactPins, chatPins, projectPins, taskPins } from "../lib/pinSources";
  import { PIN_ICONS } from "../lib/pinIcons";

  let {
    pins,
    onToggle,
    onClose,
  }: { pins: Pin[]; onToggle: (pin: Pin) => void; onClose: () => void } = $props();

  /** How many of a kind are listed before you search for more. */
  const SHOWN = 6;

  let query = $state("");
  let name = $state("");
  let box = $state<HTMLInputElement>();
  /** null while a kind is still being read. */
  let groups = $state<{ label: string; found: Pin[] | null; failed?: boolean }[]>([
    { label: "Chats", found: null },
    { label: "Projects", found: null },
    { label: "Artifacts", found: null },
    { label: "Tasks", found: null },
  ]);

  onMount(() => {
    box?.focus();
    [chatPins, projectPins, artifactPins, taskPins].forEach(async (read, i) => {
      try {
        groups[i]!.found = await read();
      } catch {
        groups[i]!.found = [];
        groups[i]!.failed = true;
      }
    });
  });

  const pinned = $derived(new Set(pins.map(pinKey)));
  const address = $derived(addressFrom(query));
  const words = $derived(query.trim().toLowerCase());
  const matching = (found: Pin[]) =>
    words
      ? found.filter((p) => `${p.title} ${p.detail ?? ""}`.toLowerCase().includes(words))
      : found;

  function pinLink(event: Event) {
    event.preventDefault();
    if (!address) return;
    const { label, app } = describeLink(address);
    const title = name.trim() || label;
    // The app it is from, or its site; nothing if that would repeat the name.
    const from = app ?? new URL(address).hostname.replace(/^www\./, "");
    const link: Pin = {
      kind: "link",
      ref: address,
      title,
      ...(from === title ? {} : { detail: from }),
    };
    if (!pinned.has(pinKey(link))) onToggle(link);
    query = "";
    name = "";
    box?.focus();
  }

  /** Escape is for this dialog: without this, it also closes Home. */
  function keepEscape(e: KeyboardEvent) {
    if (e.key === "Escape") e.preventDefault();
  }
</script>

<Modal title="Pin to Home" {onClose}>
  <!-- It only listens for Escape from the controls inside it. -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="picker" onkeydown={keepEscape}>
    <input
      bind:this={box}
      bind:value={query}
      type="search"
      placeholder="Search, or paste a link"
      aria-label="Search, or paste a link"
      autocomplete="off"
    />
    {#if address}
      <form onsubmit={pinLink}>
        <input
          bind:value={name}
          type="text"
          placeholder="Name (optional)"
          aria-label="Name for the link"
          autocomplete="off"
        />
        <button type="submit" class="primary">Pin link</button>
      </form>
    {/if}
    <div class="results">
      {#each groups as group (group.label)}
        {@const found = group.found && matching(group.found)}
        {#if !found || found.length > 0 || group.failed}
          <section>
            <h3>{group.label}</h3>
            {#if !found}
              <p>Loading…</p>
            {:else if group.failed}
              <p>Couldn't read your {group.label.toLowerCase()}.</p>
            {:else}
              <ul>
                {#each words ? found : found.slice(0, SHOWN) as pin (pinKey(pin))}
                  {@const on = pinned.has(pinKey(pin))}
                  <li>
                    <button type="button" aria-pressed={on} onclick={() => onToggle(pin)}>
                      <Icon name={PIN_ICONS[pin.kind]} />
                      <span class="title">{pin.title}</span>
                      <span class="detail">{on ? "Pinned" : (pin.detail ?? "")}</span>
                    </button>
                  </li>
                {/each}
              </ul>
              {#if !words && found.length > SHOWN}
                <p>Search to see the other {found.length - SHOWN}.</p>
              {/if}
            {/if}
          </section>
        {/if}
      {/each}
    </div>
  </div>
</Modal>

<style>
  .picker {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }
  form {
    display: flex;
    gap: var(--space-2);
  }
  form input {
    flex: 1;
    min-width: var(--space-0);
  }
  input {
    min-height: var(--size-control);
    padding: var(--space-1) var(--space-3);
    font: inherit;
    font-size: var(--font-size-sm);
    color: var(--color-text);
    background: var(--color-bg);
    border: var(--border-width) solid var(--color-border-strong);
    border-radius: var(--radius-md);
  }
  .primary {
    padding: var(--space-1) var(--space-3);
    font: inherit;
    font-size: var(--font-size-sm);
    color: var(--color-on-accent);
    background: var(--color-accent);
    border: none;
    border-radius: var(--radius-md);
    cursor: pointer;
  }
  .results {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    max-height: var(--size-widget-height);
    overflow-y: auto;
  }
  h3 {
    margin: var(--space-0) var(--space-0) var(--space-1);
    font-size: var(--font-size-xs);
    font-weight: var(--font-weight-medium);
    color: var(--color-text-muted);
  }
  p {
    margin: var(--space-1) var(--space-2);
    font-size: var(--font-size-xs);
    color: var(--color-text-muted);
  }
  ul {
    margin: var(--space-0);
    padding: var(--space-0);
    list-style: none;
  }
  li button {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    width: 100%;
    min-height: var(--size-control);
    padding: var(--space-1) var(--space-2);
    font: inherit;
    font-size: var(--font-size-sm);
    color: var(--color-text);
    text-align: left;
    background: transparent;
    border: none;
    border-radius: var(--radius-md);
    cursor: pointer;
  }
  li button:hover {
    background: var(--color-bg-subtle);
  }
  li button[aria-pressed="true"] {
    background: var(--color-accent-subtle);
  }
  .title,
  .detail {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .title {
    flex: 1;
    min-width: var(--space-0);
  }
  .detail {
    min-width: var(--space-0);
    font-size: var(--font-size-xs);
    color: var(--color-text-muted);
  }
</style>
