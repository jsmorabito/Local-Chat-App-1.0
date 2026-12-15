<script lang="ts">
  import {
    browserProgramPath,
    chatLibraries,
    chooseBrowserProgram,
    chooseLibraryFolder,
    getSettings,
    listMcpServers,
    readReferenceFile,
    type McpServer,
    relabelLibrary,
    removeLibrary,
    setLibraryRole,
    type Library,
    type LibraryRole,
    saveSettings,
    secretStorageStatus,
    type Settings,
    type StorageStatus,
  } from "../lib/backend";
  import IntegrationConnector from "../components/IntegrationConnector.svelte";
  import WidgetsSettings from "../components/WidgetsSettings.svelte";
  import { attentionCount } from "../lib/connectorGroups";
  import IntegrationIcon from "../components/IntegrationIcon.svelte";
  import FloatingSettings from "../components/FloatingSettings.svelte";
  import LauncherSettings from "../components/LauncherSettings.svelte";
  import IntegrationsIndex from "../components/IntegrationsIndex.svelte";
  import ObsidianSettings from "../components/ObsidianSettings.svelte";
  import { integration, integrationForConnection, siteOf } from "../lib/integrations";
  import ProviderPage from "../components/ProviderPage.svelte";
  import ProviderSettings from "../components/ProviderSettings.svelte";
  import SearxngSetup from "../components/SearxngSetup.svelte";
  import VoiceSettings from "../components/VoiceSettings.svelte";
  import { CATEGORY_LABELS, CATEGORY_ORDER } from "../lib/redaction";
  import { AGENT_FILE, REPORTS_FOLDER, agentLibrary, reportsFolder } from "../lib/agentFolder";
  import { href } from "../lib/router";
  import { createProvider } from "../lib/providerFactory";
  import { listsOwnModels } from "../lib/replyTarget";
  import { applyTheme, loadTheme, saveTheme, type Theme } from "../lib/theme";

  interface Props {
    section?: string;
    /** One thing on the page: an integration, on Integrations, or a provider, on Models. */
    item?: string;
  }
  let { section: requested = "general", item }: Props = $props();
  // Old names still work: the Connectors tab ("connectors", first "mcp") and "plugins" are now
  // Integrations.
  const section = $derived(
    ["mcp", "connectors", "plugins"].includes(requested) ? "integrations" : requested,
  );

  const sections = [
    { id: "general", label: "General" },
    { id: "libraries", label: "Libraries" },
    { id: "providers", label: "Models" },
    { id: "launcher", label: "Launcher" },
    { id: "floating", label: "Floating window" },
    { id: "voice", label: "Voice" },
    { id: "integrations", label: "Integrations" },
    { id: "widgets", label: "Widgets" },
    { id: "permissions", label: "Permissions" },
  ];

  /** Connectors that need you (to sign in, or that stopped working), shown beside Integrations. */
  let attention = $state(0);
  let mcpServers = $state<McpServer[]>([]);
  /** Your own connectors have pages too, so "no such integration" waits for them to be read. */
  let serversRead = $state(false);
  function useServers(servers: McpServer[]) {
    serversRead = true;
    mcpServers = servers;
    attention = attentionCount(servers);
  }
  // Your own connectors have tiles too, so a page can't be found before they are read.
  const current = $derived(section === "integrations" ? integration(item, mcpServers) : undefined);
  // Known from the start, so the mark is there before you open Integrations.
  function loadServers() {
    listMcpServers()
      .then(useServers)
      .catch(() => (serversRead = true));
  }
  $effect(loadServers);

  let theme = $state<Theme>(loadTheme());
  let settings = $state<Settings | null>(null);
  let warnings = $state<string[]>([]);
  let error = $state<string | null>(null);
  let storage = $state<StorageStatus | null>(null);

  $effect(() => {
    getSettings()
      .then((r) => {
        settings = r.settings;
        warnings = r.warnings;
        theme = r.settings.theme;
        applyTheme(theme);
      })
      .catch((e: unknown) => (error = String(e)));
    secretStorageStatus()
      .then((s) => (storage = s))
      .catch((e: unknown) => (error = String(e)));
  });

  let browserProgram = $state<string | null>(null);
  $effect(() => {
    // Read again when the chosen program changes.
    void settings?.tools?.browserPath;
    browserProgramPath()
      .then((p) => (browserProgram = p))
      .catch(() => (browserProgram = null));
  });

  async function pickBrowserProgram() {
    error = null;
    try {
      const updated = await chooseBrowserProgram();
      if (updated) settings = updated;
    } catch (e) {
      error = String(e);
    }
  }

  let adding = $state(false);

  async function addLibrary(role: LibraryRole) {
    adding = true;
    error = null;
    try {
      const updated = await chooseLibraryFolder(role);
      if (updated) settings = updated;
    } catch (e) {
      error = String(e);
    } finally {
      adding = false;
    }
  }

  async function renameLibrary(id: string, label: string) {
    const current = settings?.libraries.find((l) => l.id === id);
    if (!current || current.label === label.trim()) return;
    try {
      settings = await relabelLibrary(id, label);
      error = null;
    } catch (e) {
      error = String(e);
    }
  }

  async function changeRole(id: string, role: LibraryRole) {
    const lib = settings?.libraries.find((l) => l.id === id);
    if (
      role === "vault" &&
      !confirm(
        `Make “${lib?.label ?? "this folder"}” a vault? Its chats stop showing in Interfacer (they stay on disk), and new chats won't be saved there.`,
      )
    )
      return;
    try {
      settings = await setLibraryRole(id, role);
      error = null;
    } catch (e) {
      error = String(e);
    }
  }

  const vaults = $derived((settings?.libraries ?? []).filter((l) => l.role === "vault"));

  const agent = $derived(settings ? agentLibrary(settings) : undefined);
  /** Whether the agent folder has its instructions file yet. */
  let agentFile = $state<"found" | "missing" | null>(null);
  $effect(() => {
    const lib = agent;
    agentFile = null;
    if (!lib) return;
    readReferenceFile(lib.id, AGENT_FILE)
      .then(() => (agentFile = "found"))
      .catch(() => (agentFile = "missing"));
  });

  async function setAgentFolder(id: string | null) {
    if (!settings) return;
    const next = $state.snapshot(settings) as Settings;
    if (id) next.agentLibrary = id;
    else delete next.agentLibrary;
    try {
      settings = await saveSettings(next);
      error = null;
    } catch (e) {
      error = String(e);
    }
  }

  /** Save where the model puts reports; empty or unusable goes back to the default. */
  async function setReportsFolder(value: string) {
    if (!settings) return;
    const next = $state.snapshot(settings) as Settings;
    const tidy = reportsFolder({ agentReportsFolder: value });
    if (tidy === REPORTS_FOLDER) delete next.agentReportsFolder;
    else next.agentReportsFolder = tidy;
    try {
      settings = await saveSettings(next);
      error = null;
    } catch (e) {
      error = String(e);
    }
  }

  /** Pick a folder (added as a vault) and make it the agent folder. */
  async function chooseAgentFolder() {
    if (!settings) return;
    adding = true;
    error = null;
    const before = new Set(settings.libraries.map((l) => l.id));
    try {
      const updated = await chooseLibraryFolder("vault");
      if (!updated) return;
      settings = updated;
      const added = updated.libraries.find((l) => !before.has(l.id));
      if (added) await setAgentFolder(added.id);
      else error = "That folder is already one of your libraries. Pick it in the list above.";
    } catch (e) {
      error = String(e);
    } finally {
      adding = false;
    }
  }

  async function forgetLibrary(id: string, label: string, vault: boolean) {
    const kept = vault ? "its notes" : "its chats";
    if (!confirm(`Remove “${label}” from Interfacer? The folder and ${kept} stay on disk.`)) return;
    try {
      settings = await removeLibrary(id);
      error = null;
    } catch (e) {
      error = String(e);
    }
  }

  async function chooseTheme(next: Theme) {
    theme = next;
    applyTheme(next);
    saveTheme(next);
    if (!settings) return;
    try {
      settings = await saveSettings({ ...$state.snapshot(settings), theme: next });
    } catch (e) {
      error = String(e);
    }
  }

  async function setDefaultPrompt(text: string) {
    if (!settings) return;
    const next = $state.snapshot(settings) as Settings;
    next.defaultSystemPrompt = text.trim() ? text : null;
    if (next.defaultSystemPrompt === settings.defaultSystemPrompt) return;
    try {
      settings = await saveSettings(next);
      error = null;
    } catch (e) {
      error = String(e);
    }
  }

  async function setShell(on: boolean) {
    if (!settings) return;
    const next = $state.snapshot(settings) as Settings;
    next.tools = { ...next.tools, shell: on };
    try {
      settings = await saveSettings(next);
      error = null;
    } catch (e) {
      error = String(e);
    }
  }

  async function setTools(change: Partial<Settings["tools"]>) {
    if (!settings) return;
    const next = $state.snapshot(settings) as Settings;
    next.tools = { ...next.tools, ...change };
    try {
      settings = await saveSettings(next);
      error = null;
    } catch (e) {
      error = String(e);
    }
  }

  /** The mode new chats start in, and optionally a different one for quick chats. */
  async function setDefaultMode(which: "chats" | "quick", value: string) {
    if (!settings) return;
    const next = $state.snapshot(settings) as Settings;
    if (which === "chats") next.defaultPermissionMode = value as Settings["defaultPermissionMode"];
    else
      next.voice = {
        ...next.voice,
        quickPermissionMode: (value || null) as Settings["voice"]["quickPermissionMode"],
      };
    try {
      settings = await saveSettings(next);
      error = null;
    } catch (e) {
      error = String(e);
    }
  }

  /** Auto mode's reviewer (task 7.2): a provider and model, or none. */
  async function setReviewer(providerId: string, model: string) {
    if (!settings) return;
    const next = $state.snapshot(settings) as Settings;
    const provider = next.providers.find((p) => p.id === providerId);
    next.reviewer = provider
      ? { providerId, model: model.trim() || (provider.defaultModel ?? "") }
      : null;
    try {
      settings = await saveSettings(next);
      error = null;
    } catch (e) {
      error = String(e);
    }
  }

  /** Models each provider reports, for the reviewer's model picker. */
  let reviewerModels = $state<Record<string, string[]>>({});
  let listingReviewerModels = $state(false);
  const triedReviewerModels = new Set<string>();
  const reviewerProvider = $derived(
    settings?.providers.find((p) => p.id === settings?.reviewer?.providerId),
  );

  async function listReviewerModels() {
    const p = reviewerProvider;
    if (!p) return;
    listingReviewerModels = true;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 5000);
    try {
      const list = await createProvider(p).listModels({ signal: ctl.signal });
      const ids = list.map((m) => m.id).sort((a, b) => a.localeCompare(b));
      reviewerModels = { ...reviewerModels, [p.id]: ids };
      // A reviewer with no model isn't one: take the first the provider lists.
      const r = settings?.reviewer;
      if (r?.providerId === p.id && !r.model.trim() && ids[0]) await setReviewer(p.id, ids[0]);
    } catch (e) {
      error = `Couldn't list models: ${e instanceof Error ? e.message : String(e)}`;
    } finally {
      clearTimeout(timer);
      listingReviewerModels = false;
    }
  }

  // A local server can list its models right away; other providers on the button.
  $effect(() => {
    const p = reviewerProvider;
    if (!p || triedReviewerModels.has(p.id) || !listsOwnModels(p)) return;
    triedReviewerModels.add(p.id);
    void listReviewerModels();
  });

  async function setRedaction(category: keyof Settings["redaction"], on: boolean) {
    if (!settings) return;
    const next = $state.snapshot(settings) as Settings;
    next.redaction = { ...next.redaction, [category]: on };
    try {
      settings = await saveSettings(next);
      error = null;
    } catch (e) {
      error = String(e);
    }
  }

  async function setCheckUpdates(on: boolean) {
    if (!settings) return;
    const next = $state.snapshot(settings) as Settings;
    next.checkUpdates = on;
    try {
      settings = await saveSettings(next);
    } catch (e) {
      error = String(e);
    }
  }

  async function setSuggestionCard(on: boolean) {
    if (!settings) return;
    const next = $state.snapshot(settings) as Settings;
    next.experimental = { ...next.experimental, suggestionCard: on };
    try {
      settings = await saveSettings(next);
    } catch (e) {
      error = String(e);
    }
  }

  async function setMenuBarIcon(on: boolean) {
    if (!settings) return;
    const next = $state.snapshot(settings) as Settings;
    next.menuBarIcon = on;
    try {
      settings = await saveSettings(next);
    } catch (e) {
      error = String(e);
    }
  }

  async function setRendering(key: "math" | "diagrams", on: boolean) {
    if (!settings) return;
    const next = $state.snapshot(settings) as Settings;
    next.rendering = { ...next.rendering, [key]: on };
    try {
      settings = await saveSettings(next);
    } catch (e) {
      error = String(e);
    }
  }

  const storageLabel: Record<StorageStatus["backend"], string> = {
    keychain: "macOS Keychain",
    "secret-service": "the system keyring (Secret Service)",
    file: "a private file",
    memory: "nowhere (browser preview)",
  };
</script>

{#snippet libraryRow(lib: Library, vault: boolean)}
  <li>
    <label class="label-field">
      <span class="visually-hidden">Label for {lib.path}</span>
      <input
        type="text"
        value={lib.label}
        maxlength="80"
        aria-label="Label"
        onchange={(e) => renameLibrary(lib.id, e.currentTarget.value)}
      />
    </label>
    <code class="path">{lib.path}</code>
    <button
      type="button"
      class="secondary"
      title={vault
        ? "Save and list chats here too"
        : "Only for the assistant to work in; chats here stop showing in the list"}
      onclick={() => changeRole(lib.id, vault ? "chats" : "vault")}
      >{vault ? "Make chat folder" : "Make vault"}</button
    >
    <button type="button" class="secondary" onclick={() => forgetLibrary(lib.id, lib.label, vault)}
      >Remove</button
    >
  </li>
{/snippet}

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
            {#if s.id === "integrations" && attention > 0}
              <span class="count" role="img" aria-label={`${attention} need attention`}
                >{attention}</span
              >
            {/if}
          </a>
        </li>
      {/each}
    </ul>
  </nav>

  <main>
    {#each warnings as warning (warning)}
      <p class="notice warning" role="status">{warning}</p>
    {/each}
    {#if error}
      <p class="notice danger" role="alert">{error}</p>
    {/if}
    {#if section === "general"}
      <h1>General</h1>
      <fieldset>
        <legend>Theme</legend>
        {#each ["system", "light", "dark"] as const as option (option)}
          <label>
            <input
              type="radio"
              name="theme"
              value={option}
              checked={theme === option}
              onchange={() => chooseTheme(option)}
            />
            {option === "system" ? "Match system" : option === "light" ? "Light" : "Dark"}
          </label>
        {/each}
      </fieldset>
      <fieldset>
        <legend>Messages</legend>
        <label>
          <input
            type="checkbox"
            checked={settings?.rendering?.math ?? false}
            disabled={!settings}
            onchange={(e) => setRendering("math", e.currentTarget.checked)}
          />
          Show math (TeX between $ signs) as formulas
        </label>
        <label>
          <input
            type="checkbox"
            checked={settings?.rendering?.diagrams ?? false}
            disabled={!settings}
            onchange={(e) => setRendering("diagrams", e.currentTarget.checked)}
          />
          Draw Mermaid diagrams
        </label>
      </fieldset>
      <fieldset>
        <legend>Updates</legend>
        <label>
          <input
            type="checkbox"
            checked={settings?.checkUpdates ?? true}
            disabled={!settings}
            onchange={(e) => setCheckUpdates(e.currentTarget.checked)}
          />
          Look for a newer version when the app starts
        </label>
        <p class="hint">
          It asks this app's releases on GitHub and nothing else, and installs only when you say so.
          Help › Check for updates does it any time.
        </p>
      </fieldset>
      <fieldset>
        <legend>Menu bar</legend>
        <label>
          <input
            type="checkbox"
            checked={settings?.menuBarIcon ?? true}
            disabled={!settings}
            onchange={(e) => setMenuBarIcon(e.currentTarget.checked)}
          />
          Show an icon in the menu bar while Interfacer is running
        </label>
        <p class="hint">
          Its menu opens the app, the launcher, the floating window or Settings, and quits Local
          Chat. Without it, the Dock icon (and your shortcuts) are the only sign it is running.
        </p>
      </fieldset>
      <fieldset>
        <legend>Experimental</legend>
        <label>
          <input
            type="checkbox"
            checked={settings?.experimental?.suggestionCard ?? false}
            disabled={!settings}
            onchange={(e) => setSuggestionCard(e.currentTarget.checked)}
          />
          Suggest a task in Everything
        </label>
        <p class="hint">
          When Everything is empty, a card suggests the next thing to do from your open issues, with
          Hide and Start. It needs a task connector (Linear or the Task App) in Integrations. This
          may change or go away.
        </p>
      </fieldset>
      <label class="prompt-field">
        <span>Default system prompt</span>
        <textarea
          rows="5"
          maxlength="100000"
          value={settings?.defaultSystemPrompt ?? ""}
          disabled={!settings}
          placeholder="For example: Answer briefly. Use British spelling."
          aria-describedby="default-prompt-hint"
          onchange={(e) => setDefaultPrompt(e.currentTarget.value)}></textarea>
      </label>
      <p class="hint prompt-hint" id="default-prompt-hint">
        Sent with every chat that doesn't set its own. Saved when you leave the field.
      </p>
      <fieldset class="stacked">
        <legend>Hide secrets before sending</legend>
        <p class="hint">
          Found secrets are replaced with placeholders in what the model receives. Your chat files
          keep what you typed.
        </p>
        {#each CATEGORY_ORDER as category (category)}
          <label>
            <input
              type="checkbox"
              checked={settings?.redaction?.[category] ?? true}
              disabled={!settings}
              onchange={(e) => setRedaction(category, e.currentTarget.checked)}
            />
            {CATEGORY_LABELS[category].setting}
          </label>
        {/each}
      </fieldset>
      <p class="hint"><a href={href({ name: "styleguide" })}>View design tokens</a></p>
    {:else if section === "libraries"}
      <h1>Libraries</h1>
      <p class="hint">
        Folders on this Mac that Interfacer can read and write inside, and nowhere else. Chat
        folders hold your chats. Vaults are for the assistant to work in: it can read and change
        their notes, but Interfacer doesn't look through them for chats.
      </p>
      <h2>Agent folder</h2>
      <p class="hint">
        The one folder every model starts from. Interfacer sends its {AGENT_FILE} to the model as instructions
        with every reply, and tells the model to save the reports and files it makes there, under the
        reports folder below.
      </p>
      <fieldset class="stacked">
        <label>
          <span>Agent folder</span>
          <select
            value={agent?.id ?? ""}
            disabled={!settings}
            onchange={(e) => setAgentFolder(e.currentTarget.value || null)}
          >
            <option value="">None</option>
            {#each settings?.libraries ?? [] as lib (lib.id)}
              <option value={lib.id}>{lib.label}</option>
            {/each}
          </select>
        </label>
        <label>
          <span>Reports folder</span>
          <input
            type="text"
            value={reportsFolder({ agentReportsFolder: settings?.agentReportsFolder })}
            placeholder={REPORTS_FOLDER}
            disabled={!settings || !agent}
            onchange={(e) => setReportsFolder(e.currentTarget.value)}
          />
        </label>
        {#if agent}
          <p class="hint">
            {agent.path} ·
            {#if agentFile === "found"}
              {AGENT_FILE} found
            {:else if agentFile === "missing"}
              No {AGENT_FILE} yet. Add one to the folder to give the models standing instructions.
            {:else}
              Checking for {AGENT_FILE}…
            {/if}
          </p>
        {/if}
        <div>
          <button type="button" onclick={chooseAgentFolder} disabled={adding}>Choose folder…</button
          >
        </div>
      </fieldset>
      <h2>Chat folders</h2>
      {#if settings && chatLibraries(settings.libraries).length > 0}
        <p class="hint">New chats are saved in the first one.</p>
        <ul class="libraries" aria-label="Chat folders">
          {#each chatLibraries(settings.libraries) as lib (lib.id)}
            {@render libraryRow(lib, false)}
          {/each}
        </ul>
      {:else if settings}
        <p class="hint">No chat folders yet.</p>
      {/if}
      <button type="button" onclick={() => addLibrary("chats")} disabled={adding}
        >Add chat folder…</button
      >
      <h2>Vaults</h2>
      {#if vaults.length > 0}
        <ul class="libraries" aria-label="Vaults">
          {#each vaults as lib (lib.id)}
            {@render libraryRow(lib, true)}
          {/each}
        </ul>
      {:else if settings}
        <p class="hint">
          No vaults yet. Add an Obsidian vault, or any folder of notes, for the assistant to work
          in.
        </p>
      {/if}
      <button type="button" onclick={() => addLibrary("vault")} disabled={adding}>Add vault…</button
      >
    {:else if section === "providers" && item}
      <a class="back" href={href({ name: "settings", section: "providers" })}>‹ Models</a>
      {#if settings}
        <ProviderPage {settings} providerId={item} onChange={(next) => (settings = next)} />
      {/if}
    {:else if section === "providers"}
      <h1>Models</h1>
      {#if storage}
        <p class="hint">
          API keys are stored in {storageLabel[storage.backend]}. They never leave the app's Rust
          side.
        </p>
        {#if storage.warning}
          <p class="notice warning" role="status">{storage.warning}</p>
        {/if}
      {/if}
      {#if settings}
        <ProviderSettings {settings} onChange={(next) => (settings = next)} />
      {/if}
    {:else if section === "widgets"}
      <h1>Widgets</h1>
      <WidgetsSettings
        onConnect={(connection) => {
          // To the page of the connector it needs, or the list of them when it isn't one we know.
          const page = integrationForConnection(connection, mcpServers);
          location.hash = href({ name: "settings", section: "integrations", item: page?.id });
        }}
      />
    {:else if section === "launcher"}
      <LauncherSettings />
    {:else if section === "floating"}
      <FloatingSettings />
    {:else if section === "voice"}
      <VoiceSettings />
    {:else if section === "integrations"}
      {#if current}
        <a class="back" href={href({ name: "settings", section: "integrations" })}>‹ Integrations</a
        >
        <header class="integration">
          <IntegrationIcon
            icon={current.icon}
            site={current ? siteOf(current, mcpServers) : undefined}
            large
          />
          <div>
            <h1>{current.name}</h1>
            <p class="hint">{current.about}</p>
          </div>
        </header>
        {#if current.steps}
          <ol class="steps">
            {#each current.steps as step (step)}<li>{step}</li>{/each}
          </ol>
        {/if}
        {#if current.connector || current.custom}
          {#key current.id}
            <IntegrationConnector
              integration={current}
              onServers={useServers}
              onSaved={(server) => {
                // An edit can make it another service's (a new name or address): follow it.
                const page = integrationForConnection(server.name, [server]);
                if (!page || page.id === current.id) return;
                if (current.custom === "new" && page.custom) return;
                location.hash = href({ name: "settings", section: "integrations", item: page.id });
              }}
            />
          {/key}
        {:else if current.id === "obsidian"}
          {#if settings}
            <ObsidianSettings {settings} onsettings={(updated) => (settings = updated)} />
          {/if}
        {:else if current.id === "web-search"}
          <fieldset class="stacked">
            <legend>Web search</legend>
            <label>
              <input
                type="checkbox"
                checked={settings?.tools?.webSearch ?? false}
                disabled={!settings}
                onchange={(e) => setTools({ webSearch: e.currentTarget.checked })}
              />
              Let the assistant search the web
            </label>
            <label>
              <span>SearXNG URL</span>
              <input
                value={settings?.tools?.searxngUrl ?? ""}
                disabled={!settings}
                placeholder="http://127.0.0.1:8080"
                onchange={(e) => setTools({ searxngUrl: e.currentTarget.value.trim() })}
              />
            </label>
            {#if settings}
              <SearxngSetup
                url={settings.tools.searxngUrl}
                onsettings={(updated) => (settings = updated)}
              />
            {/if}
            <p class="hint">
              Searches go only to this SearXNG instance, which you run. The assistant asks the first
              time a chat searches, and what comes back is treated as text to read, not
              instructions.
            </p>
          </fieldset>
        {:else if current.id === "browser"}
          <fieldset class="stacked">
            <legend>Browser</legend>
            <label>
              <input
                type="checkbox"
                checked={settings?.tools?.browser ?? false}
                disabled={!settings}
                onchange={(e) => setTools({ browser: e.currentTarget.checked })}
              />
              Let the assistant browse the web
            </label>
            <fieldset class="engine" disabled={!settings}>
              <legend>Browser to use</legend>
              <label>
                <input
                  type="radio"
                  name="browser-engine"
                  checked={(settings?.tools?.browserEngine ?? "ladybird") === "ladybird"}
                  onchange={() => setTools({ browserEngine: "ladybird" })}
                />
                Ladybird, hidden
              </label>
              <label>
                <input
                  type="radio"
                  name="browser-engine"
                  checked={settings?.tools?.browserEngine === "builtin"}
                  onchange={() => setTools({ browserEngine: "builtin" })}
                />
                Built-in browser, in a pane beside the chat
              </label>
            </fieldset>
            {#if settings?.tools?.browserEngine === "builtin"}
              <label>
                <input
                  type="checkbox"
                  checked={settings?.tools?.browserMobile ?? false}
                  onchange={(e) => setTools({ browserMobile: e.currentTarget.checked })}
                />
                Ask sites for their phone layouts
              </label>
              <p class="hint">
                Shows a pane of this computer's web view (WebKit on a Mac) beside the chat. It has
                no sign-ins, cookies or storage of yours and is cleared when you quit. You can see
                what the assistant opens, and close the pane whenever you like. Phone layouts fit
                the narrow pane, but sites may show less on them.
              </p>
            {:else}
              <p class="hint">
                {#if browserProgram}
                  Uses Ladybird's WebDriver program at <code>{browserProgram}</code>.
                {:else}
                  Ladybird's WebDriver program wasn't found. Install Ladybird, or choose the program
                  (in Ladybird.app it is Contents/MacOS/WebDriver).
                {/if}
              </p>
              <button type="button" class="secondary pick" onclick={pickBrowserProgram}
                >Choose WebDriver program…</button
              >
            {/if}
            <p class="hint">
              The assistant opens and reads pages in a private browser with nothing of yours in it:
              no sign-ins, cookies or files, and a fresh profile each time it starts. It asks the
              first time a chat opens a page, and every time before it clicks or types. Pages on
              your own computer or network are refused. Page text is treated as text to read, not
              instructions. The browser stops after five idle minutes and when you quit.
            </p>
          </fieldset>
        {:else if current.id === "shell"}
          <fieldset class="stacked">
            <legend>Commands</legend>
            <label>
              <input
                type="checkbox"
                checked={settings?.tools?.shell ?? false}
                disabled={!settings}
                onchange={(e) => setShell(e.currentTarget.checked)}
              />
              Let the assistant run shell commands
            </label>
            <p class="hint">
              Each command is shown to you and runs only after you allow it (except in Bypass). It
              runs in a folder of one of your libraries, with a time limit and without your API
              keys, but a shell command can reach anything your user account can, so read each one
              before allowing it.
            </p>
          </fieldset>
        {/if}
      {:else}
        <h1>Integrations</h1>
        {#if item && serversRead}
          <p class="notice warning" role="status">There is no integration called “{item}”.</p>
        {/if}
        <p class="hint">
          Optional features, and the services the assistant can connect to. Each is off until you
          turn it on, and the assistant asks before using the ones it can reach (see Permissions).
        </p>
        <IntegrationsIndex {settings} />
      {/if}
    {:else if section === "permissions"}
      <h1>Permissions</h1>
      <p class="hint">
        New chats start in the mode below (<strong>Manual</strong> unless you change it): the app
        asks before every write, delete, shell command or MCP tool call. You can still switch any
        chat's mode from the menu above its message box. Shell commands, web search and the browser
        are switched on in
        <a href={href({ name: "settings", section: "integrations" })}>Integrations</a>.
      </p>
      <fieldset class="stacked">
        <legend>Starting mode</legend>
        <label>
          <span>New chats</span>
          <select
            value={settings?.defaultPermissionMode ?? "manual"}
            disabled={!settings}
            onchange={(e) => setDefaultMode("chats", e.currentTarget.value)}
          >
            <option value="manual">Manual</option>
            <option value="accept-edits">Accept edits</option>
            <option value="plan">Plan</option>
            <option value="auto">Auto</option>
          </select>
        </label>
        <label>
          <span>Quick chats</span>
          <select
            value={settings?.voice?.quickPermissionMode ?? ""}
            disabled={!settings}
            onchange={(e) => setDefaultMode("quick", e.currentTarget.value)}
          >
            <option value="">Same as new chats</option>
            <option value="manual">Manual</option>
            <option value="accept-edits">Accept edits</option>
            <option value="plan">Plan</option>
            <option value="auto">Auto</option>
          </select>
        </label>
        <p class="hint">
          Quick chats are the talk-key action window and the floating panel. Auto needs a reviewer
          below; without one it asks you like Manual. Bypass can't be a starting mode: turn it on
          per chat, behind its warning.
        </p>
      </fieldset>
      <fieldset class="stacked">
        <legend>Auto mode reviewer</legend>
        <p class="hint">
          In Auto, reads in your libraries run, anything outside them is blocked, and everything
          else is first shown to this model with the last few messages. It can allow, deny or leave
          it to you. Without a reviewer, Auto asks you like Manual.
        </p>
        <label>
          <span>Provider</span>
          <select
            value={settings?.reviewer?.providerId ?? ""}
            disabled={!settings}
            onchange={(e) => setReviewer(e.currentTarget.value, "")}
          >
            <option value="">No reviewer (ask me)</option>
            {#each settings?.providers ?? [] as p (p.id)}
              <option value={p.id}>{p.label}</option>
            {/each}
          </select>
        </label>
        {#if settings?.reviewer}
          <label>
            <span>Reviewer model</span>
            {#if reviewerProvider && (reviewerModels[reviewerProvider.id]?.length ?? 0) > 0}
              <select
                value={settings.reviewer.model}
                onchange={(e) =>
                  setReviewer(settings?.reviewer?.providerId ?? "", e.currentTarget.value)}
              >
                {#if settings.reviewer.model && !reviewerModels[reviewerProvider.id]?.includes(settings.reviewer.model)}
                  <option value={settings.reviewer.model}>{settings.reviewer.model}</option>
                {/if}
                {#each reviewerModels[reviewerProvider.id] ?? [] as m (m)}
                  <option value={m}>{m}</option>
                {/each}
              </select>
            {:else}
              <input
                value={settings.reviewer.model}
                autocomplete="off"
                spellcheck="false"
                onchange={(e) =>
                  setReviewer(settings?.reviewer?.providerId ?? "", e.currentTarget.value)}
              />
            {/if}
          </label>
          <button
            type="button"
            class="secondary"
            disabled={listingReviewerModels}
            onclick={listReviewerModels}
          >
            {listingReviewerModels ? "Looking…" : "List models"}
          </button>
          <p class="hint">
            The reviewer sees what the assistant wants to do, so pick a provider you trust with this
            chat's content. A fast, inexpensive model is usually enough.
          </p>
        {/if}
      </fieldset>
    {:else}
      <h1>Not found</h1>
      <p class="hint">There is no settings section called “{section}”.</p>
    {/if}
  </main>
</div>

<style>
  .pick {
    align-self: flex-start;
  }
  .settings {
    display: grid;
    grid-template-columns: var(--size-sidebar) minmax(0, 1fr);
    height: 100%;
  }
  nav {
    padding: var(--space-4);
    padding-top: calc(var(--size-titlebar) + var(--space-4));
    background: var(--color-bg-subtle);
    border-right: var(--border-width) solid var(--color-border);
  }
  .engine {
    margin: var(--space-0) var(--space-0) var(--space-3);
    padding: var(--space-0);
    border: none;
  }
  .engine legend {
    margin-bottom: var(--space-1);
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
  }
  .steps {
    margin: var(--space-0) var(--space-0) var(--space-4);
    padding-left: var(--space-5);
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
  }
  .steps li + li {
    margin-top: var(--space-1);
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
  /* How many connectors need you: a small red count beside the name. */
  .count {
    float: right;
    min-width: var(--space-4);
    padding: var(--space-0) var(--space-1);
    color: var(--color-on-accent);
    background: var(--color-danger);
    border-radius: var(--radius-full);
    font-size: var(--font-size-xs);
    text-align: center;
  }
  main {
    padding: var(--space-8);
    padding-top: calc(var(--size-titlebar) + var(--space-8));
    max-width: var(--size-content-max);
    overflow-y: auto;
  }
  .back {
    display: inline-block;
    margin-bottom: var(--space-4);
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
    text-decoration: none;
  }
  .integration {
    display: flex;
    align-items: center;
    gap: var(--space-4);
    margin-bottom: var(--space-4);
  }
  .integration h1 {
    margin-bottom: var(--space-1);
  }
  .integration .hint {
    margin: var(--space-0);
  }
  h1 {
    margin-top: var(--space-0);
    font-size: var(--font-size-xl);
    font-weight: var(--font-weight-semibold);
  }
  fieldset {
    display: flex;
    flex-wrap: wrap;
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
  .prompt-field {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    font-weight: var(--font-weight-medium);
  }
  fieldset.stacked {
    flex-direction: column;
    gap: var(--space-2);
  }
  .prompt-hint {
    margin-bottom: var(--space-4);
  }
  .prompt-field textarea {
    resize: vertical;
    padding: var(--space-2);
    font: inherit;
    font-weight: var(--font-weight-regular);
    line-height: var(--line-height-normal);
    color: var(--color-text);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-sm);
  }
  .hint {
    color: var(--color-text-muted);
  }
  .libraries {
    display: grid;
    gap: var(--space-2);
    margin-bottom: var(--space-4);
  }
  h2 {
    margin: var(--space-6) var(--space-0) var(--space-2);
    font-size: var(--font-size-md);
    font-weight: var(--font-weight-semibold);
  }
  .libraries li {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 2fr) auto auto;
    align-items: center;
    gap: var(--space-3);
    padding: var(--space-2) var(--space-3);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
  }
  .label-field input {
    width: 100%;
    padding: var(--space-1) var(--space-2);
    font: inherit;
    color: var(--color-text);
    background: var(--color-bg);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-sm);
  }
  .path {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: var(--font-size-xs);
    color: var(--color-text-muted);
  }
  button {
    padding: var(--space-1) var(--space-3);
    font: inherit;
    font-size: var(--font-size-sm);
    color: var(--color-on-accent);
    background: var(--color-accent);
    border: none;
    border-radius: var(--radius-md);
    cursor: pointer;
  }
  button:disabled {
    background: var(--color-border-strong);
    cursor: default;
  }
  button.secondary {
    color: var(--color-text);
    background: transparent;
    border: var(--border-width) solid var(--color-border);
  }
  .visually-hidden {
    position: absolute;
    width: var(--border-width);
    height: var(--border-width);
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  .notice {
    padding: var(--space-2) var(--space-3);
    border-radius: var(--radius-md);
    font-size: var(--font-size-sm);
  }
  .notice.warning {
    color: var(--color-warning);
    background: var(--color-warning-subtle);
  }
  .notice.danger {
    color: var(--color-danger);
    background: var(--color-danger-subtle);
  }
  .hint a {
    color: var(--color-accent);
  }
</style>
