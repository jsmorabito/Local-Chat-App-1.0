<script lang="ts">
  import { href } from "../lib/router";
  import { applyTheme, loadTheme, saveTheme, type Theme } from "../lib/theme";

  interface Props {
    section?: string;
  }
  let { section = "general" }: Props = $props();

  const sections = [
    { id: "general", label: "General" },
    { id: "libraries", label: "Libraries" },
    { id: "providers", label: "Providers" },
    { id: "permissions", label: "Permissions" },
  ];

  let theme = $state<Theme>(loadTheme());
  $effect(() => {
    applyTheme(theme);
    saveTheme(theme);
  });
</script>

<div class="settings">
  <nav aria-label="Settings sections">
    <a href={href({ name: "chat" })} class="back">← Back to chat</a>
    <ul>
      {#each sections as s (s.id)}
        <li>
          <a
            href={href({ name: "settings", section: s.id })}
            aria-current={section === s.id ? "page" : undefined}
          >
            {s.label}
          </a>
        </li>
      {/each}
    </ul>
  </nav>

  <main>
    {#if section === "general"}
      <h1>General</h1>
      <fieldset>
        <legend>Theme</legend>
        {#each ["system", "light", "dark"] as const as option (option)}
          <label>
            <input type="radio" name="theme" value={option} bind:group={theme} />
            {option === "system" ? "Match system" : option === "light" ? "Light" : "Dark"}
          </label>
        {/each}
      </fieldset>
      <p class="hint"><a href={href({ name: "styleguide" })}>View design tokens</a></p>
    {:else if section === "libraries"}
      <h1>Libraries</h1>
      <p class="hint">Chat folders are added here in task 3.1.</p>
    {:else if section === "providers"}
      <h1>Providers</h1>
      <p class="hint">
        Provider accounts and API keys are set up here in task 3.6. Keys are stored in the system
        keychain.
      </p>
    {:else if section === "permissions"}
      <h1>Permissions</h1>
      <p class="hint">
        New chats start in <strong>Manual</strong> mode: the app asks before every write, delete or shell
        command.
      </p>
    {:else}
      <h1>Not found</h1>
      <p class="hint">There is no settings section called “{section}”.</p>
    {/if}
  </main>
</div>

<style>
  .settings {
    display: grid;
    grid-template-columns: var(--size-sidebar) minmax(0, 1fr);
    height: 100%;
  }
  nav {
    padding: var(--space-4);
    background: var(--color-bg-subtle);
    border-right: var(--border-width) solid var(--color-border);
  }
  .back {
    display: block;
    margin-bottom: var(--space-4);
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
    text-decoration: none;
  }
  ul {
    list-style: none;
    margin: var(--space-0);
    padding: var(--space-0);
  }
  li a {
    display: block;
    padding: var(--space-1) var(--space-2);
    border-radius: var(--radius-sm);
    color: var(--color-text);
    text-decoration: none;
  }
  li a[aria-current="page"] {
    background: var(--color-accent-subtle);
  }
  main {
    padding: var(--space-8);
    max-width: var(--size-content-max);
    overflow-y: auto;
  }
  h1 {
    margin-top: var(--space-0);
    font-size: var(--font-size-xl);
    font-weight: var(--font-weight-semibold);
  }
  fieldset {
    display: flex;
    gap: var(--space-4);
    padding: var(--space-3) var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
  }
  legend {
    padding: var(--space-0) var(--space-1);
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
  }
  .hint {
    color: var(--color-text-muted);
  }
  .hint a {
    color: var(--color-accent);
  }
</style>
