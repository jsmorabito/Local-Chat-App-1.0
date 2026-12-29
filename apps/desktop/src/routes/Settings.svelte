<script lang="ts">
  import Button from "../components/ui/Button.svelte";
  import Icon from "../components/Icon.svelte";
  import type { IconName } from "../lib/icons";
  import Notice from "../components/ui/Notice.svelte";
  import {
    DEFAULT_SETTINGS,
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
    type Library,
    type LibraryRole,
    EXPERIMENTS_CHANGED,
    NO_EXPERIMENTS,
    saveSettings,
    secretStorageStatus,
    type Experimental,
    type Settings,
    type StorageStatus,
  } from "../lib/backend";
  import ConfirmDialog from "../components/ConfirmDialog.svelte";
  import SettingRow from "../components/SettingRow.svelte";
  import SkillsSettings from "../components/SkillsSettings.svelte";
  import UsageSettings from "../components/UsageSettings.svelte";
  import DoctorSettings from "../components/DoctorSettings.svelte";
  import SettingsCard from "../components/SettingsCard.svelte";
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
  import ImportFromTools from "../components/ImportFromTools.svelte";
  import ApprovalsSettings from "../components/ApprovalsSettings.svelte";
  import OpenAppsSettings from "../components/OpenAppsSettings.svelte";
  import MacActionsSettings from "../components/MacActionsSettings.svelte";
  import { codeChats } from "../lib/codeChats.svelte";
  import { isMac } from "../lib/shortcuts";
  import { EXPERIMENTS } from "../lib/experiments";
  import HelperModelSettings from "../components/HelperModelSettings.svelte";
  import SearxngSetup from "../components/SearxngSetup.svelte";
  import VoiceSettings from "../components/VoiceSettings.svelte";
  import { CATEGORY_LABELS, CATEGORY_ORDER } from "../lib/redaction";
  import { AGENT_FILE, REPORTS_FOLDER, agentLibrary, reportsFolder } from "../lib/agentFolder";
  import { href } from "../lib/router";
  import { searchSettings } from "../lib/settingsIndex";
  import { createProvider } from "../lib/providerFactory";
  import { listsOwnModels } from "../lib/replyTarget";
  import { HELP_ICON_CHANGED, saveHelpOrb } from "../lib/helpIcon";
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

  /** The nav, grouped so related pages sit together. Labels match the page titles. */
  const groups = [
    {
      label: "App",
      sections: [
        { id: "general", label: "General" },
        { id: "libraries", label: "Libraries" },
        { id: "usage", label: "Usage" },
      ],
    },
    {
      label: "Assistant",
      sections: [
        { id: "providers", label: "Models" },
        { id: "skills", label: "Skills" },
        { id: "permissions", label: "Permissions" },
        { id: "integrations", label: "Integrations" },
        { id: "widgets", label: "Widgets" },
      ],
    },
    {
      label: "Quick access",
      sections: [
        { id: "launcher", label: "Launcher" },
        { id: "floating", label: "Floating window" },
        { id: "voice", label: "Voice" },
      ],
    },
  ];

  // Each page's icon, as path data on a 24-pixel grid (circles are drawn with arcs).
  /** The Lucide icon of each section, beside its name in the list. */
  const ICONS: Record<string, IconName> = {
    general: "sliders-horizontal",
    libraries: "folder",
    providers: "cpu",
    usage: "chart-no-axes-column",
    skills: "sparkles",
    permissions: "shield",
    integrations: "plug",
    widgets: "layout-grid",
    launcher: "search",
    floating: "panel-top",
    voice: "mic",
  };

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

  /** An error for the banner: what didn't happen, then the reason the system gave. */
  function failed(e: unknown, what = "That change wasn't saved."): string {
    const reason = (e instanceof Error ? e.message : String(e)).replace(/^Error:\s*/, "").trim();
    return reason ? `${what} ${reason}` : what;
  }

  /** Shows "Saved" for a moment after a change is kept, so you know it took. */
  let saved = $state(false);
  let savedTimer: ReturnType<typeof setTimeout> | undefined;
  function flashSaved() {
    saved = true;
    clearTimeout(savedTimer);
    savedTimer = setTimeout(() => (saved = false), 2000);
  }
  $effect(() => () => clearTimeout(savedTimer));
  async function persist(next: Settings): Promise<Settings> {
    const result = await saveSettings(next);
    flashSaved();
    return result;
  }

  /** A change waiting for your yes: it is hard to undo, or it widens what the assistant can do. */
  type Ask =
    | { kind: "forget"; id: string; label: string; vault: boolean }
    | { kind: "shell" }
    | { kind: "reset-general" };
  let ask = $state<Ask | null>(null);

  let query = $state("");
  const results = $derived(searchSettings(query));

  /** Puts every General option back, after asking (it clears your default system prompt too). */
  async function resetGeneral() {
    if (!settings) return;
    const d = DEFAULT_SETTINGS;
    const next = {
      ...($state.snapshot(settings) as Settings),
      theme: d.theme,
      rendering: { ...d.rendering },
      checkUpdates: d.checkUpdates,
      menuBarIcon: d.menuBarIcon,
      mergeTitleBar: false,
      experimental: { ...d.experimental },
      defaultSystemPrompt: d.defaultSystemPrompt,
      redaction: { ...d.redaction },
    };
    try {
      theme = d.theme;
      applyTheme(theme);
      saveTheme(theme);
      settings = await persist(next);
      error = null;
    } catch (e) {
      error = failed(e);
    }
  }

  /** The starting modes back to Manual for new chats and "same as new chats" for quick ones. */
  async function resetModes() {
    if (!settings) return;
    const next = $state.snapshot(settings) as Settings;
    next.defaultPermissionMode = DEFAULT_SETTINGS.defaultPermissionMode;
    next.voice = { ...next.voice, quickPermissionMode: null };
    try {
      settings = await persist(next);
      error = null;
    } catch (e) {
      error = failed(e);
    }
  }

  let theme = $state<Theme>(loadTheme());
  let settings = $state<Settings | null>(null);
  let warnings = $state<string[]>([]);
  let error = $state<string | null>(null);
  let storage = $state<StorageStatus | null>(null);
  const modesChanged = $derived(
    (settings?.defaultPermissionMode ?? "manual") !== DEFAULT_SETTINGS.defaultPermissionMode ||
      (settings?.voice?.quickPermissionMode ?? null) !== null,
  );

  $effect(() => {
    getSettings()
      .then((r) => {
        settings = r.settings;
        warnings = r.warnings;
        theme = r.settings.theme;
        applyTheme(theme);
      })
      .catch((e: unknown) => (error = failed(e, "Couldn't load your settings.")));
    secretStorageStatus()
      .then((s) => (storage = s))
      .catch((e: unknown) => (error = failed(e, "Couldn't check where API keys are stored.")));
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
      if (updated) {
        settings = updated;
        flashSaved();
      }
    } catch (e) {
      error = failed(e);
    }
  }

  let adding = $state(false);

  async function addLibrary(role: LibraryRole) {
    adding = true;
    error = null;
    try {
      const updated = await chooseLibraryFolder(role);
      if (updated) {
        settings = updated;
        flashSaved();
      }
    } catch (e) {
      error = failed(e);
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
      flashSaved();
    } catch (e) {
      error = failed(e);
    }
  }

  const vaults = $derived((settings?.libraries ?? []).filter((l) => l.role === "vault"));

  const agent = $derived(settings ? agentLibrary(settings) : undefined);
  let importing = $state(false);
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
      settings = await persist(next);
      error = null;
    } catch (e) {
      error = failed(e);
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
      settings = await persist(next);
      error = null;
    } catch (e) {
      error = failed(e);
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
      error = failed(e);
    } finally {
      adding = false;
    }
  }

  function forgetLibrary(id: string, label: string, vault: boolean) {
    ask = { kind: "forget", id, label, vault };
  }

  async function removeConfirmedLibrary(id: string) {
    try {
      settings = await removeLibrary(id);
      error = null;
      flashSaved();
    } catch (e) {
      error = failed(e);
    }
  }

  async function chooseTheme(next: Theme) {
    theme = next;
    applyTheme(next);
    saveTheme(next);
    if (!settings) return;
    try {
      settings = await persist({ ...$state.snapshot(settings), theme: next });
    } catch (e) {
      error = failed(e);
    }
  }

  async function setDefaultPrompt(text: string) {
    if (!settings) return;
    const next = $state.snapshot(settings) as Settings;
    next.defaultSystemPrompt = text.trim() ? text : null;
    if (next.defaultSystemPrompt === settings.defaultSystemPrompt) return;
    try {
      settings = await persist(next);
      error = null;
    } catch (e) {
      error = failed(e);
    }
  }

  async function setShell(on: boolean) {
    if (!settings) return;
    const next = $state.snapshot(settings) as Settings;
    next.tools = { ...next.tools, shell: on };
    try {
      settings = await persist(next);
      error = null;
    } catch (e) {
      error = failed(e);
    }
  }

  async function setTools(change: Partial<Settings["tools"]>) {
    if (!settings) return;
    const next = $state.snapshot(settings) as Settings;
    next.tools = { ...next.tools, ...change };
    try {
      settings = await persist(next);
      error = null;
    } catch (e) {
      error = failed(e);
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
      settings = await persist(next);
      error = null;
    } catch (e) {
      error = failed(e);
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
      settings = await persist(next);
      error = null;
    } catch (e) {
      error = failed(e);
    }
  }

  /** Models each provider reports, for the reviewer's model picker. */
  let reviewerModels = $state<Record<string, string[]>>({});
  let listingReviewerModels = $state(false);
  const triedReviewerModels = new Set<string>();
  const reviewerProvider = $derived(
    settings?.providers.find((p) => p.id === settings?.reviewer?.providerId),
  );
  /**
   * Why the reviewer's provider couldn't list its models. It is kept apart from the page banner:
   * the list is asked for as soon as Settings opens, on any page, so a server that is off would
   * otherwise show a red bar over General. The Models and Permissions pages show it instead.
   */
  let reviewerModelsFailure = $state<{ providerId: string; reason: string } | null>(null);
  const reviewerProblem = $derived(
    reviewerProvider && reviewerModelsFailure?.providerId === reviewerProvider.id
      ? { provider: reviewerProvider, reason: reviewerModelsFailure.reason }
      : null,
  );

  async function listReviewerModels() {
    const p = reviewerProvider;
    if (!p) return;
    listingReviewerModels = true;
    reviewerModelsFailure = null;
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
      const reason = (e instanceof Error ? e.message : String(e)).replace(/^Error:\s*/, "").trim();
      reviewerModelsFailure = { providerId: p.id, reason };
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
      settings = await persist(next);
      error = null;
    } catch (e) {
      error = failed(e);
    }
  }

  async function setCheckUpdates(on: boolean) {
    if (!settings) return;
    const next = $state.snapshot(settings) as Settings;
    next.checkUpdates = on;
    try {
      settings = await persist(next);
    } catch (e) {
      error = failed(e);
    }
  }

  async function setMergeTitleBar(on: boolean) {
    if (!settings) return;
    const next = $state.snapshot(settings) as Settings;
    next.mergeTitleBar = on;
    try {
      settings = await persist(next);
    } catch (e) {
      error = failed(e);
    }
  }

  async function setExperiment(key: keyof Experimental, on: boolean) {
    if (!settings) return;
    const next = $state.snapshot(settings) as Settings;
    next.experimental = { ...NO_EXPERIMENTS, ...next.experimental, [key]: on };
    try {
      settings = await persist(next);
      window.dispatchEvent(new Event(EXPERIMENTS_CHANGED));
    } catch (e) {
      error = failed(e);
    }
  }

  async function setCodeChatsOpenIn(value: string) {
    if (!settings) return;
    const next = $state.snapshot(settings) as Settings;
    next.codeChatsOpenIn = value === "desktop" || value === "terminal" ? value : undefined;
    try {
      settings = await persist(next);
      // The sidebar follows at once.
      codeChats.openIn = next.codeChatsOpenIn;
    } catch (e) {
      error = failed(e);
    }
  }

  async function setHelpOrb(on: boolean) {
    if (!settings) return;
    const next = $state.snapshot(settings) as Settings;
    next.helpOrb = on;
    try {
      settings = await persist(next);
      saveHelpOrb(on);
      window.dispatchEvent(new Event(HELP_ICON_CHANGED));
    } catch (e) {
      error = failed(e);
    }
  }

  async function setMenuBarIcon(on: boolean) {
    if (!settings) return;
    const next = $state.snapshot(settings) as Settings;
    next.menuBarIcon = on;
    try {
      settings = await persist(next);
    } catch (e) {
      error = failed(e);
    }
  }

  async function setRendering(key: "math" | "diagrams", on: boolean) {
    if (!settings) return;
    const next = $state.snapshot(settings) as Settings;
    next.rendering = { ...next.rendering, [key]: on };
    try {
      settings = await persist(next);
    } catch (e) {
      error = failed(e);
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
  <div class="library">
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
      class="secondary small"
      aria-label={`Remove ${lib.label}`}
      onclick={() => forgetLibrary(lib.id, lib.label, vault)}>Remove</button
    >
  </div>
{/snippet}

<div class="settings">
  <nav aria-label="Settings sections">
    <a href={href({ name: "chat" })} class="back">← Back to chat</a>
    <input
      type="search"
      class="search"
      bind:value={query}
      placeholder="Search settings"
      aria-label="Search settings"
      autocomplete="off"
    />
    {#if query.trim()}
      <ul aria-label="Search results" class="results">
        {#each results as r (r.label)}
          <li>
            <a
              href={href({ name: "settings", section: r.section, item: r.item })}
              onclick={() => (query = "")}>{r.label}<span class="where text-meta">{r.page}</span></a
            >
          </li>
        {:else}
          <li class="none">Nothing matches “{query.trim()}”.</li>
        {/each}
      </ul>
    {:else}
      {#each groups as group (group.label)}
        <h2 class="group">{group.label}</h2>
        <ul aria-label={group.label}>
          {#each group.sections as s (s.id)}
            <li>
              <a
                href={href({ name: "settings", section: s.id })}
                aria-current={section === s.id ? "page" : undefined}
              >
                <Icon name={ICONS[s.id] ?? "file"} class="nav-icon" />
                {s.label}
                {#if s.id === "providers" && reviewerProblem}
                  <span class="count" role="img" aria-label="1 needs attention">1</span>
                {:else if s.id === "integrations" && attention > 0}
                  <span class="count" role="img" aria-label={`${attention} need attention`}
                    >{attention}</span
                  >
                {/if}
              </a>
            </li>
          {/each}
        </ul>
      {/each}
    {/if}
  </nav>

  <main>
    <div class="page">
      {#each warnings as warning (warning)}
        <Notice tone="warning">{warning}</Notice>
      {/each}
      {#if error}
        <p class="notice danger sticky" role="alert">{error}</p>
      {/if}
      <div class="status" role="status">
        {#if saved}<span class="saved">Saved</span>{/if}
      </div>
      {#if section === "general"}
        <h1 class="text-large-title">General</h1>
        <SettingsCard>
          <SettingRow
            id="theme"
            title="Theme"
            description="Match your system, or always use light or dark."
          >
            <select
              id="theme"
              aria-describedby="theme-description"
              value={theme}
              onchange={(e) => chooseTheme(e.currentTarget.value as Theme)}
            >
              <option value="system">Match system</option>
              <option value="light">Light</option>
              <option value="dark">Dark</option>
            </select>
          </SettingRow>
          <SettingRow
            id="help-orb"
            title="Glass orb help button"
            description="The help and settings button is a glass orb with glowing lights drifting inside it, instead of the turning solid."
          >
            <input
              id="help-orb"
              type="checkbox"
              class="switch"
              aria-describedby="help-orb-description"
              checked={settings?.helpOrb ?? false}
              disabled={!settings}
              onchange={(e) => setHelpOrb(e.currentTarget.checked)}
            />
          </SettingRow>
        </SettingsCard>
        <SettingsCard title="Messages" description="How replies are drawn.">
          <SettingRow
            id="rendering-math"
            title="Show math as formulas"
            description="TeX between $ signs is drawn as a formula."
          >
            <input
              id="rendering-math"
              type="checkbox"
              class="switch"
              aria-describedby="rendering-math-description"
              checked={settings?.rendering?.math ?? false}
              disabled={!settings}
              onchange={(e) => setRendering("math", e.currentTarget.checked)}
            />
          </SettingRow>
          <SettingRow
            id="rendering-diagrams"
            title="Draw Mermaid diagrams"
            description="Mermaid code blocks are shown as diagrams."
          >
            <input
              id="rendering-diagrams"
              type="checkbox"
              class="switch"
              aria-describedby="rendering-diagrams-description"
              checked={settings?.rendering?.diagrams ?? false}
              disabled={!settings}
              onchange={(e) => setRendering("diagrams", e.currentTarget.checked)}
            />
          </SettingRow>
        </SettingsCard>
        <SettingsCard title="App" description="Updates and the menu bar.">
          <SettingRow
            id="check-updates"
            title="Look for a newer version at start"
            description="Asks this app's GitHub releases and nothing else. It installs only when you say so."
          >
            <input
              id="check-updates"
              type="checkbox"
              class="switch"
              aria-describedby="check-updates-description"
              checked={settings?.checkUpdates ?? true}
              disabled={!settings}
              onchange={(e) => setCheckUpdates(e.currentTarget.checked)}
            />
          </SettingRow>
          {#if navigator.userAgent.includes("Linux")}
            <SettingRow
              id="merge-title-bar"
              title="Merge title bar"
              description="Puts red, yellow and green window buttons in the app's top row instead of a separate title bar. Takes effect when Interfacer next starts."
            >
              <input
                id="merge-title-bar"
                type="checkbox"
                class="switch"
                aria-describedby="merge-title-bar-description"
                checked={settings?.mergeTitleBar ?? false}
                disabled={!settings}
                onchange={(e) => setMergeTitleBar(e.currentTarget.checked)}
              />
            </SettingRow>
          {/if}
          <SettingRow
            id="menu-bar-icon"
            title="Menu bar icon"
            description="Its menu opens the app, the launcher, the floating window or Settings, and quits Interfacer."
          >
            <input
              id="menu-bar-icon"
              type="checkbox"
              class="switch"
              aria-describedby="menu-bar-icon-description"
              checked={settings?.menuBarIcon ?? true}
              disabled={!settings}
              onchange={(e) => setMenuBarIcon(e.currentTarget.checked)}
            />
          </SettingRow>
        </SettingsCard>
        <SettingsCard
          title="Experimental"
          description="Features still being tried out. Each is off until you turn it on, and may change or go away."
        >
          {#each EXPERIMENTS as item (item.key)}
            <SettingRow id={item.id} title={item.title} description={item.description}>
              <input
                id={item.id}
                type="checkbox"
                class="switch"
                aria-describedby="{item.id}-description"
                checked={settings?.experimental?.[item.key] ?? NO_EXPERIMENTS[item.key]}
                disabled={!settings}
                onchange={(e) => setExperiment(item.key, e.currentTarget.checked)}
              />
            </SettingRow>
            {#if item.key === "codeChats" && settings?.experimental?.codeChats}
              <SettingRow
                id="code-chats-open-in"
                title="Open code chats in"
                description="Where a code chat goes when you click it, in the sidebar, on Home or in a project."
              >
                <select
                  id="code-chats-open-in"
                  aria-describedby="code-chats-open-in-description"
                  value={settings.codeChatsOpenIn ?? ""}
                  onchange={(e) => setCodeChatsOpenIn(e.currentTarget.value)}
                >
                  <option value="">Interfacer</option>
                  {#if isMac()}<option value="desktop">Claude app</option>{/if}
                  <option value="terminal">Terminal</option>
                </select>
              </SettingRow>
            {/if}
          {/each}
        </SettingsCard>
        <SettingsCard
          title="Tools"
          description="Every tool's description is sent with every message, and connectors have many. This holds a connector's tools back until the assistant needs them, so replies start faster."
        >
          <SettingRow
            id="tool-loading"
            title="Load connector tools on demand"
            description="Automatic does it only when connector tools are big. The assistant's own tools are always sent. Behind the scenes (in a chat's ⋯ menu) shows what a chat sends."
          >
            <select
              id="tool-loading"
              aria-describedby="tool-loading-description"
              value={settings?.tools?.toolLoading ?? "auto"}
              disabled={!settings}
              onchange={(e) =>
                setTools({
                  toolLoading: e.currentTarget.value as Settings["tools"]["toolLoading"],
                })}
            >
              <option value="auto">Automatic</option>
              <option value="always">Always</option>
              <option value="off">Never: send every tool</option>
            </select>
          </SettingRow>
        </SettingsCard>
        <SettingsCard title="Instructions" description="Text the assistant gets with every chat.">
          <SettingRow
            wide
            id="default-prompt"
            title="Default system prompt"
            description="Sent with every chat that doesn't set its own. Saved when you leave the field."
          >
            <textarea
              id="default-prompt"
              rows="5"
              maxlength="100000"
              value={settings?.defaultSystemPrompt ?? ""}
              disabled={!settings}
              placeholder="For example: Answer briefly. Use British spelling."
              aria-describedby="default-prompt-description"
              onchange={(e) => setDefaultPrompt(e.currentTarget.value)}></textarea>
          </SettingRow>
        </SettingsCard>
        <SettingsCard
          title="Hide secrets before sending"
          description="Found secrets are replaced with placeholders in what the model receives. Your chat files keep what you typed."
        >
          {#each CATEGORY_ORDER as category (category)}
            <SettingRow id={`redact-${category}`} title={CATEGORY_LABELS[category].setting}>
              <input
                id={`redact-${category}`}
                type="checkbox"
                class="switch"
                checked={settings?.redaction?.[category] ?? true}
                disabled={!settings}
                onchange={(e) => setRedaction(category, e.currentTarget.checked)}
              />
            </SettingRow>
          {/each}
        </SettingsCard>
        <DoctorSettings />
        <p>
          <button type="button" class="secondary" onclick={() => (ask = { kind: "reset-general" })}
            >Reset General to defaults…</button
          >
        </p>
      {:else if section === "libraries"}
        <h1 class="text-large-title">Libraries</h1>
        <p class="hint">
          Folders on this Mac that Interfacer can read and write in, and nowhere else. Chat folders
          hold your chats. Vaults are folders of notes for the assistant to work in. They don't show
          up in your chat list.
        </p>
        <SettingsCard
          title="Agent"
          description={`The folder every model starts from. Its ${AGENT_FILE} is sent as instructions with every reply, the model saves the reports it makes in the reports folder inside it, and what it learns about the work and about you is kept in its Memory folder. Without an agent folder, nothing is remembered between chats.`}
        >
          <SettingRow
            id="agent-folder"
            title="Agent folder"
            description={agent
              ? `${agent.path} · ${
                  agentFile === "found"
                    ? `${AGENT_FILE} found`
                    : agentFile === "missing"
                      ? `No ${AGENT_FILE} yet. Add one to give the models standing instructions.`
                      : `Checking for ${AGENT_FILE}…`
                }`
              : undefined}
          >
            <select
              id="agent-folder"
              value={agent?.id ?? ""}
              disabled={!settings}
              onchange={(e) => setAgentFolder(e.currentTarget.value || null)}
            >
              <!-- It is required, so there is no going back to none. -->
              {#if !agent}
                <option value="" disabled>Choose one…</option>
              {/if}
              {#each settings?.libraries ?? [] as lib (lib.id)}
                <option value={lib.id}>{lib.label}</option>
              {/each}
            </select>
            <button
              type="button"
              class="secondary small"
              onclick={chooseAgentFolder}
              disabled={adding}>Choose folder…</button
            >
          </SettingRow>
          <SettingRow
            id="import-from-tools"
            title="Import from other tools"
            description={agent
              ? "Copy skills, and merge memory, from Claude Code, Codex, Cursor or Hermes. Nothing is copied until you pick it."
              : "Choose an agent folder first."}
          >
            <button
              type="button"
              id="import-from-tools"
              class="secondary small"
              disabled={!agent}
              onclick={() => (importing = true)}>Import…</button
            >
          </SettingRow>
          <SettingRow
            id="reports-folder"
            title="Reports folder"
            description={agent
              ? undefined
              : "Reports are saved inside the agent folder. Choose one first."}
          >
            <input
              id="reports-folder"
              type="text"
              value={reportsFolder({ agentReportsFolder: settings?.agentReportsFolder })}
              placeholder={REPORTS_FOLDER}
              disabled={!settings || !agent}
              onchange={(e) => setReportsFolder(e.currentTarget.value)}
            />
          </SettingRow>
        </SettingsCard>
        {#if importing}
          <ImportFromTools onClose={() => (importing = false)} />
        {/if}
        {#if settings}
          <SettingsCard
            title="Chat folders"
            description="New chats are saved in the first one."
            add={{
              label: "Add chat folder…",
              onclick: () => addLibrary("chats"),
              disabled: adding,
            }}
          >
            {#each chatLibraries(settings?.libraries ?? []) as lib (lib.id)}
              {@render libraryRow(lib, false)}
            {:else}
              <p class="empty">No chat folders yet.</p>
            {/each}
          </SettingsCard>
          <SettingsCard
            title="Vaults"
            description="Folders of notes for the assistant to work in."
            add={{ label: "Add vault…", onclick: () => addLibrary("vault"), disabled: adding }}
          >
            {#each vaults as lib (lib.id)}
              {@render libraryRow(lib, true)}
            {:else}
              <p class="empty">
                No vaults yet. Add an Obsidian vault, or any folder of notes, for the assistant to
                work in.
              </p>
            {/each}
          </SettingsCard>
        {/if}
      {:else if section === "providers" && item}
        <a class="back" href={href({ name: "settings", section: "providers" })}>‹ Models</a>
        {#if settings}
          <ProviderPage {settings} providerId={item} onChange={(next) => (settings = next)} />
        {/if}
      {:else if section === "providers"}
        <h1 class="text-large-title">Models</h1>
        {#if storage}
          <p class="hint">
            API keys are stored in {storageLabel[storage.backend]}. They never leave the app's Rust
            side.
          </p>
          {#if storage.warning}
            <Notice tone="warning">{storage.warning}</Notice>
          {/if}
        {/if}
        {#if reviewerProblem}
          {@const { provider, reason } = reviewerProblem}
          <Notice tone="warning">
            Auto mode's reviewer can't reach {provider.label}. {reason}
            {#snippet actions()}
              <Button size="sm" loading={listingReviewerModels} onclick={listReviewerModels}
                >Try again</Button
              >
              <Button
                size="sm"
                href={href({ name: "settings", section: "providers", item: provider.id })}
                >Open {provider.label}</Button
              >
              <Button size="sm" href={href({ name: "settings", section: "permissions" })}
                >Change reviewer</Button
              >
            {/snippet}
          </Notice>
        {/if}
        {#if settings}
          <ProviderSettings {settings} onChange={(next) => (settings = next)} />
          <HelperModelSettings {settings} onChange={(next) => (settings = next)} />
        {/if}
      {:else if section === "usage"}
        <UsageSettings />
      {:else if section === "skills"}
        {#if settings}
          <SkillsSettings {settings} creating={item === "new"} onSaved={flashSaved} />
        {/if}
      {:else if section === "widgets"}
        <h1 class="text-large-title">Widgets</h1>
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
          <a class="back" href={href({ name: "settings", section: "integrations" })}
            >‹ Integrations</a
          >
          <header class="integration">
            <IntegrationIcon
              icon={current.icon}
              site={current ? siteOf(current, mcpServers) : undefined}
              large
            />
            <div>
              <h1 class="text-large-title">{current.name}</h1>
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
                  location.hash = href({
                    name: "settings",
                    section: "integrations",
                    item: page.id,
                  });
                }}
              />
            {/key}
          {:else if current.id === "obsidian"}
            {#if settings}
              <ObsidianSettings {settings} onsettings={(updated) => (settings = updated)} />
            {/if}
          {:else if current.id === "web-search"}
            <SettingsCard>
              <SettingRow
                id="web-search-on"
                title="Let the assistant search the web"
                description="Searches go only to the SearXNG instance below, which you run. The assistant asks the first time a chat searches, and what comes back is treated as text to read, not instructions."
              >
                <input
                  id="web-search-on"
                  type="checkbox"
                  class="switch"
                  aria-describedby="web-search-on-description"
                  checked={settings?.tools?.webSearch ?? false}
                  disabled={!settings}
                  onchange={(e) => setTools({ webSearch: e.currentTarget.checked })}
                />
              </SettingRow>
              <SettingRow id="searxng-url" title="SearXNG URL">
                <input
                  id="searxng-url"
                  value={settings?.tools?.searxngUrl ?? ""}
                  disabled={!settings}
                  placeholder="http://127.0.0.1:8080"
                  onchange={(e) => setTools({ searxngUrl: e.currentTarget.value.trim() })}
                />
              </SettingRow>
            </SettingsCard>
            {#if settings}
              <SearxngSetup
                url={settings.tools.searxngUrl}
                onsettings={(updated) => (settings = updated)}
              />
            {/if}
          {:else if current.id === "browser"}
            <SettingsCard>
              <SettingRow
                id="browser-on"
                title="Let the assistant browse the web"
                description="It opens and reads pages in a private browser. It asks the first time a chat opens a page, and every time before it clicks or types."
              >
                <input
                  id="browser-on"
                  type="checkbox"
                  class="switch"
                  aria-describedby="browser-on-description"
                  checked={settings?.tools?.browser ?? false}
                  disabled={!settings}
                  onchange={(e) => setTools({ browser: e.currentTarget.checked })}
                />
              </SettingRow>
              <SettingRow
                title="Browser to use"
                titleId="browser-engine-label"
                description={settings?.tools?.browserEngine === "builtin"
                  ? "A pane beside the chat shows what the assistant opens, using this computer's web view. It is cleared when you quit, and you can close it any time."
                  : browserProgram
                    ? `Uses Ladybird's WebDriver program at ${browserProgram}.`
                    : "Ladybird's WebDriver program wasn't found. Install Ladybird, or choose the program (in Ladybird.app it is Contents/MacOS/WebDriver)."}
              >
                <div class="engine" role="radiogroup" aria-labelledby="browser-engine-label">
                  <label>
                    <input
                      type="radio"
                      name="browser-engine"
                      disabled={!settings}
                      checked={(settings?.tools?.browserEngine ?? "ladybird") === "ladybird"}
                      onchange={() => setTools({ browserEngine: "ladybird" })}
                    />
                    Ladybird, hidden
                  </label>
                  <label>
                    <input
                      type="radio"
                      name="browser-engine"
                      disabled={!settings}
                      checked={settings?.tools?.browserEngine === "builtin"}
                      onchange={() => setTools({ browserEngine: "builtin" })}
                    />
                    Built-in browser, in a pane beside the chat
                  </label>
                </div>
              </SettingRow>
              {#if settings?.tools?.browserEngine === "builtin"}
                <SettingRow
                  id="browser-mobile"
                  title="Ask sites for their phone layouts"
                  description="Phone layouts fit the narrow pane, but sites may show less on them."
                >
                  <input
                    id="browser-mobile"
                    type="checkbox"
                    class="switch"
                    aria-describedby="browser-mobile-description"
                    checked={settings?.tools?.browserMobile ?? false}
                    onchange={(e) => setTools({ browserMobile: e.currentTarget.checked })}
                  />
                </SettingRow>
              {:else}
                <SettingRow title="WebDriver program">
                  <button type="button" class="secondary" onclick={pickBrowserProgram}
                    >Choose WebDriver program…</button
                  >
                </SettingRow>
              {/if}
            </SettingsCard>
            <details class="more">
              <summary>How the browser is kept private</summary>
              <p class="hint">
                The assistant uses a private browser with nothing of yours in it: no sign-ins,
                cookies or files, and a fresh profile each time it starts. Pages on your own
                computer or network are refused. Page text is treated as text to read, not
                instructions. The browser stops after five idle minutes and when you quit.
              </p>
            </details>
          {:else if current.id === "shell"}
            <SettingsCard>
              <SettingRow
                id="shell-on"
                title="Let the assistant run shell commands"
                description="Each command is shown to you first and runs only after you allow it. It can reach anything your user account can, so read each one before allowing it."
              >
                <input
                  id="shell-on"
                  type="checkbox"
                  class="switch"
                  aria-describedby="shell-on-description"
                  checked={settings?.tools?.shell ?? false}
                  disabled={!settings}
                  onchange={(e) => {
                    // Turning it on waits for your yes; the box stays off until then.
                    if (e.currentTarget.checked) {
                      e.currentTarget.checked = false;
                      ask = { kind: "shell" };
                    } else void setShell(false);
                  }}
                />
              </SettingRow>
            </SettingsCard>
          {/if}
        {:else}
          <h1 class="text-large-title">Integrations</h1>
          {#if item && serversRead}
            <Notice tone="warning">There is no integration called “{item}”.</Notice>
          {/if}
          <p class="lede">
            Optional features, and the services the assistant can connect to. Each is off until you
            turn it on, and the assistant asks before using the ones it can reach (see Permissions).
          </p>
          <IntegrationsIndex {settings} />
        {/if}
      {:else if section === "permissions"}
        <h1 class="text-large-title">Permissions</h1>
        <p class="hint">
          New chats start in the mode below (<strong>Manual</strong> unless you change it): the app
          asks before every write, delete, shell command or MCP tool call. You can still switch any
          chat's mode from the menu above its message box. Shell commands, web search and the
          browser are switched on in
          <a href={href({ name: "settings", section: "integrations" })}>Integrations</a>.
        </p>
        <SettingsCard
          title="Starting mode"
          description="Quick chats are the talk-key action window and the floating panel. Bypass can't be a starting mode: turn it on per chat, behind its warning."
        >
          <SettingRow id="mode-chats" title="New chats">
            <select
              id="mode-chats"
              value={settings?.defaultPermissionMode ?? "manual"}
              disabled={!settings}
              onchange={(e) => setDefaultMode("chats", e.currentTarget.value)}
            >
              <option value="manual">Manual</option>
              <option value="accept-edits">Accept edits</option>
              <option value="plan">Plan</option>
              <option value="auto"
                >Auto{settings?.reviewer ? "" : " (needs a reviewer, set below)"}</option
              >
            </select>
          </SettingRow>
          <SettingRow id="mode-quick" title="Quick chats">
            <select
              id="mode-quick"
              value={settings?.voice?.quickPermissionMode ?? ""}
              disabled={!settings}
              onchange={(e) => setDefaultMode("quick", e.currentTarget.value)}
            >
              <option value="">Same as new chats</option>
              <option value="manual">Manual</option>
              <option value="accept-edits">Accept edits</option>
              <option value="plan">Plan</option>
              <option value="auto"
                >Auto{settings?.reviewer ? "" : " (needs a reviewer, set below)"}</option
              >
            </select>
          </SettingRow>
        </SettingsCard>
        {#if modesChanged}
          <p>
            <button type="button" class="secondary" onclick={resetModes}
              >Reset starting modes to default</button
            >
          </p>
        {/if}
        <OpenAppsSettings />
        <MacActionsSettings />
        <ApprovalsSettings />
        <SettingsCard
          title="Auto mode reviewer"
          description="In Auto, reads in your libraries run, anything outside them is blocked, and everything else is first shown to this model with the last few messages. It can allow, deny or leave it to you. Without a reviewer, Auto asks you like Manual."
        >
          <SettingRow
            id="reviewer-provider"
            title="Provider"
            description={settings?.reviewer
              ? undefined
              : "Pick a provider to choose the model that reviews."}
          >
            <select
              id="reviewer-provider"
              value={settings?.reviewer?.providerId ?? ""}
              disabled={!settings}
              onchange={(e) => setReviewer(e.currentTarget.value, "")}
            >
              <option value="">No reviewer (ask me)</option>
              {#each settings?.providers ?? [] as p (p.id)}
                <option value={p.id}>{p.label}</option>
              {/each}
            </select>
          </SettingRow>
          {#if settings?.reviewer}
            <SettingRow
              id="reviewer-model"
              title="Reviewer model"
              description="The reviewer sees what the assistant wants to do, so pick a provider you trust with this chat's content. A fast, inexpensive model is usually enough."
            >
              {#if reviewerProvider && (reviewerModels[reviewerProvider.id]?.length ?? 0) > 0}
                <select
                  id="reviewer-model"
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
                  id="reviewer-model"
                  value={settings.reviewer.model}
                  autocomplete="off"
                  spellcheck="false"
                  onchange={(e) =>
                    setReviewer(settings?.reviewer?.providerId ?? "", e.currentTarget.value)}
                />
              {/if}
              <Button size="sm" loading={listingReviewerModels} onclick={listReviewerModels}>
                {listingReviewerModels ? "Looking…" : "List models"}
              </Button>
            </SettingRow>
            {#if reviewerProblem}
              <Notice tone="warning">
                Couldn't list models from {reviewerProblem.provider.label}. {reviewerProblem.reason}
                {#snippet actions()}
                  <Button
                    size="sm"
                    href={href({
                      name: "settings",
                      section: "providers",
                      item: reviewerProblem.provider.id,
                    })}>Open {reviewerProblem.provider.label}</Button
                  >
                {/snippet}
              </Notice>
            {/if}
          {/if}
        </SettingsCard>
      {:else}
        <h1 class="text-large-title">Not found</h1>
        <p class="hint">There is no settings section called “{section}”.</p>
      {/if}
      {#if ask}
        {@const pending = ask}
        {#if pending.kind === "forget"}
          <ConfirmDialog
            title={`Remove “${pending.label}” from Interfacer?`}
            confirmLabel="Remove folder"
            cancelLabel="Keep folder"
            danger
            onCancel={() => (ask = null)}
            onConfirm={() => {
              void removeConfirmedLibrary(pending.id);
              ask = null;
            }}
          >
            <p>The folder and {pending.vault ? "its notes" : "its chats"} stay on disk.</p>
          </ConfirmDialog>
        {:else if pending.kind === "reset-general"}
          <ConfirmDialog
            title="Reset General settings?"
            confirmLabel="Reset to defaults"
            cancelLabel="Keep my settings"
            danger
            onCancel={() => (ask = null)}
            onConfirm={() => {
              void resetGeneral();
              ask = null;
            }}
          >
            <p>
              The theme, message options, updates, menu bar, secret hiding and your default system
              prompt go back to how they were at install.
            </p>
          </ConfirmDialog>
        {:else}
          <ConfirmDialog
            title="Let the assistant run shell commands?"
            confirmLabel="Turn on shell commands"
            cancelLabel="Leave off"
            danger
            onCancel={() => (ask = null)}
            onConfirm={() => {
              void setShell(true);
              ask = null;
            }}
          >
            <p>
              A shell command can reach anything your user account can. Each one is shown to you and
              runs only after you allow it (except in Bypass).
            </p>
          </ConfirmDialog>
        {/if}
      {/if}
    </div>
  </main>
</div>

<style>
  .more {
    margin-bottom: var(--space-3);
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
  }
  .more summary {
    cursor: pointer;
  }
  .settings {
    display: grid;
    grid-template-columns: var(--size-sidebar) minmax(0, 1fr);
    height: 100%;
  }
  .search {
    width: 100%;
    margin-top: var(--space-2);
  }
  .results {
    margin-top: var(--space-3);
  }
  .where {
    display: block;
    color: var(--color-text-muted);
  }
  .none {
    padding: var(--space-1) var(--space-2);
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
  }
  .lede {
    max-width: var(--size-prose-max);
    color: var(--color-text-muted);
  }
  .group {
    margin: var(--space-4) var(--space-0) var(--space-1);
    padding: var(--space-0) var(--space-2);
    font-size: var(--font-size-xs);
    font-weight: var(--font-weight-semibold);
    color: var(--color-text-muted);
  }
  /* Stays in view while you scroll, so a failed change is never off-screen. */
  .sticky {
    position: sticky;
    /* Counted from inside the page's top padding, which already clears the title bar. */
    top: var(--space-0);
    z-index: var(--z-raised);
  }
  .status {
    position: sticky;
    top: var(--space-0);
    z-index: var(--z-raised);
    height: var(--space-0);
  }
  .saved {
    position: absolute;
    top: var(--space-0);
    right: var(--space-0);
    padding: var(--space-1) var(--space-3);
    font-size: var(--font-size-sm);
    color: var(--color-success);
    background: var(--color-success-subtle);
    border-radius: var(--radius-full);
  }
  nav {
    padding: var(--space-4);
    padding-top: calc(var(--size-titlebar) + var(--space-4));
    background: var(--color-bg-subtle);
    border-right: var(--border-width) solid var(--color-border);
  }
  .engine {
    margin: var(--space-0) var(--space-0) var(--space-3);
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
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
    display: flex;
    align-items: center;
    gap: var(--space-2);
    padding: var(--space-1) var(--space-2);
    border-radius: var(--radius-sm);
    color: var(--color-text);
    text-decoration: none;
  }
  li a[aria-current="page"] {
    background: var(--color-accent-subtle);
  }
  /* How many connectors need you: a small red count beside the name. */
  nav :global(.nav-icon) {
    flex-shrink: 0;
    color: var(--color-text-muted);
  }
  .count {
    margin-left: auto;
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
    overflow-y: auto;
  }
  /* The content sits in a centered column, as wide as reading comfortably allows. */
  .page {
    max-width: var(--size-content-max);
    margin: var(--space-0) auto;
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
  /* Some pages are their own components, so their titles need reaching from here. */
  h1,
  .page :global(h1) {
    margin-top: var(--space-0);
  }
  .hint {
    color: var(--color-text-muted);
  }
  h2 {
    margin: var(--space-6) var(--space-0) var(--space-2);
    font-size: var(--font-size-md);
    font-weight: var(--font-weight-semibold);
  }
  .library {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 2fr) auto;
    align-items: center;
    gap: var(--space-3);
    padding: var(--space-3) var(--space-4);
  }
  .empty {
    margin: var(--space-0);
    padding: var(--space-3) var(--space-4);
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
  }
  .label-field input {
    width: 100%;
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
  button:hover:not(:disabled, .secondary) {
    background: var(--color-accent-hover);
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
  .notice.danger {
    color: var(--color-danger);
    background: var(--color-danger-subtle);
  }
  .hint a {
    color: var(--color-accent);
  }
</style>
