<script lang="ts">
  import {
    addMcpServer,
    calendarAccessStatus,
    listMcpServers,
    openCalendarPrivacySettings,
    type CalendarAccess,
    reconnectMcpServer,
    signInMcpServer,
    setMcpTool,
    removeMcpServer,
    updateMcpServer,
    type McpServer,
    type McpServerInput,
  } from "../lib/backend";
  import {
    CALENDAR_DENIED,
    calendarAccessGranted,
    calendarAccessNote,
    cardState,
    isAppleCalendar,
    ready,
    serverFor,
    serverInput,
    usesCalendar,
  } from "../lib/connect";
  import { parseArgs, parseEnv, parseHeaders } from "../lib/mcpForm";
  import McpImport from "./McpImport.svelte";
  import ConnectCard from "./ConnectCard.svelte";
  import ConnectorBadge from "./ConnectorBadge.svelte";
  import {
    accessLabel,
    attentionCount,
    groupConnectors,
    needsAttention,
  } from "../lib/connectorGroups";
  import { CONNECTOR_CATALOG, matchesEntry, type CatalogEntry } from "../lib/connectorCatalog";

  interface Props {
    /** Told how many connectors need you (to sign in, or because they stopped working). */
    onAttention?: (count: number) => void;
    /** A connector to look for in Discover (you came from a widget that needs it). */
    focus?: string;
  }
  let { onAttention, focus }: Props = $props();

  let tab = $state<"yours" | "discover">("yours");
  /** Show only the connectors that need you. */
  let onlyAttention = $state(false);
  /** The Discover row whose set-up card is open (a service that needs a sign-in client made first). */
  let setup = $state<string | null>(null);
  /** The Discover row that is asking for a name for another connection, and what's typed. */
  let another = $state<string | null>(null);
  let anotherName = $state("");
  let query = $state("");
  let expanded = $state<string | null>(null);
  let addMenu = $state(false);
  let formNote = $state<string | null>(null);

  let servers = $state<McpServer[]>([]);
  let importing = $state(false);
  let loaded = $state(false);
  let error = $state<string | null>(null);
  let busy = $state<string | null>(null);

  async function refresh() {
    try {
      servers = await listMcpServers();
      error = null;
    } catch (e) {
      error = String(e);
    } finally {
      loaded = true;
    }
  }

  $effect(() => {
    void refresh();
  });

  // While a server is starting, look again every two seconds.
  $effect(() => {
    if (!servers.some((s) => s.status?.state === "connecting")) return;
    const timer = setTimeout(refresh, 2000);
    return () => clearTimeout(timer);
  });

  // The form: a new server (editing === "new") or an existing one (its id).
  let editing = $state<string | null>(null);
  let kind = $state<"command" | "url">("command");
  let name = $state("");
  let command = $state("");
  let args = $state("");
  let envText = $state("");
  let url = $state("");
  let headersText = $state("");
  let enabled = $state(true);
  const current = $derived(servers.find((s) => s.id === editing) ?? null);

  function startAdd(kindToAdd: "command" | "url" = "url", entry?: CatalogEntry) {
    editing = "new";
    kind = entry?.kind ?? kindToAdd;
    name = entry?.name ?? "";
    command = entry?.command ?? "";
    args = (entry?.args ?? []).join("\n");
    url = entry?.url ?? "";
    envText = entry?.needs?.type === "env" ? `${entry.needs.env}=` : "";
    headersText = "";
    formNote = entry?.note ?? entry?.hint ?? null;
    enabled = true;
    error = null;
    addMenu = false;
    tab = "yours";
  }

  const needle = $derived(query.trim().toLowerCase());
  const attention = $derived(attentionCount(servers));
  const shownServers = $derived(
    servers.filter(
      (s) =>
        (!needle || s.name.toLowerCase().includes(needle)) && (!onlyAttention || needsAttention(s)),
    ),
  );
  const groups = $derived(groupConnectors(shownServers));

  // Coming from a widget that needs a connector: Discover, with it searched for.
  $effect(() => {
    if (!focus) return;
    tab = "discover";
    query = focus;
  });

  // Only once the list is here: before that the count is 0 because nothing has loaded, and
  // saying so would wipe the count the menu already has.
  $effect(() => {
    if (loaded) onAttention?.(attention);
  });
  // Nothing left to show in the filter: back to the whole list.
  $effect(() => {
    if (onlyAttention && attention === 0) onlyAttention = false;
  });

  /** The name for another connection of a service: "Linear (Fielder)". */
  const anotherFullName = (entry: CatalogEntry) => `${entry.name} (${anotherName.trim()})`;
  const anotherTaken = (entry: CatalogEntry) =>
    servers.some((s) => s.name.toLowerCase() === anotherFullName(entry).toLowerCase());
  const shownCatalog = $derived(
    CONNECTOR_CATALOG.filter(
      (c) =>
        !needle ||
        c.name.toLowerCase().includes(needle) ||
        c.description.toLowerCase().includes(needle),
    ),
  );

  function startEdit(s: McpServer) {
    editing = s.id;
    kind = s.url ? "url" : "command";
    name = s.name;
    command = s.command;
    args = s.args.join("\n");
    url = s.url ?? "";
    envText = headersText = "";
    formNote = null;
    enabled = s.enabled;
    error = null;
  }

  async function run(label: string, action: () => Promise<McpServer[]>) {
    busy = label;
    error = null;
    try {
      servers = await action();
      return true;
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
      return false;
    } finally {
      busy = null;
    }
  }

  /** What's typed in a Discover row that asks for the address of your own server, by entry. */
  let typed = $state<Record<string, string>>({});

  /**
   * A connector that needs no folder or token (at most the address of your own server): add it,
   * and if it asks you to sign in, open the browser for that, like the Connect card in a chat.
   */
  /** macOS wouldn't let Local Chat read the calendars: the error offers to open Privacy settings. */
  let calendarDenied = $state(false);
  /** Where Local Chat's access to the calendars stands, while an Apple Calendar connector exists. */
  let calendarStatus = $state<CalendarAccess | null>(null);
  const hasApple = $derived(servers.some(isAppleCalendar));

  async function refreshCalendarStatus() {
    try {
      calendarStatus = await calendarAccessStatus();
    } catch {
      calendarStatus = null;
    }
  }
  $effect(() => {
    if (hasApple) void refreshCalendarStatus();
  });

  /** The Allow button under an Apple Calendar: asks macOS (its dialog shows the first time). */
  async function askForCalendar() {
    await run("Asking macOS for calendar access…", async () => {
      await mayReadCalendars();
      await refreshCalendarStatus();
      return listMcpServers();
    });
  }

  /** Asks macOS for calendar access; if it isn't given, says so and returns false. */
  async function mayReadCalendars(): Promise<boolean> {
    calendarDenied = false;
    if (await calendarAccessGranted()) return true;
    calendarDenied = true;
    error = CALENDAR_DENIED;
    return false;
  }

  /** Apple Calendar that stopped working: ask macOS for access (the usual reason), then reconnect. */
  async function allowCalendar(s: McpServer) {
    await run("Asking macOS for calendar access…", async () => {
      if (!(await mayReadCalendars())) throw new Error(CALENDAR_DENIED);
      return reconnectMcpServer(s.id);
    });
  }

  async function connectEntry(entry: CatalogEntry, value = "") {
    if (usesCalendar(entry) && !(await mayReadCalendars())) return;
    if (!(await run(`Adding ${entry.name}…`, () => addMcpServer(serverInput(entry, value)))))
      return;
    tab = "yours";
    const added = serverFor(entry, servers);
    if (added && cardState(added) === "needs-sign-in") {
      await run("Waiting for you to sign in in your browser…", () => signInMcpServer(added.id));
    }
  }

  async function save(event: SubmitEvent) {
    event.preventDefault();
    if (!editing) return;
    const env = parseEnv(envText);
    const headers = parseHeaders(headersText);
    const problem = (kind === "command" ? env.error : headers.error) ?? null;
    if (problem) {
      error = problem;
      return;
    }
    const isNew = editing === "new";
    const input: McpServerInput = {
      name,
      enabled,
      ...(kind === "command"
        ? {
            command,
            args: parseArgs(args),
            url: null,
            // Editing with the box left empty keeps the saved values.
            env: isNew || envText.trim() ? env.values : null,
            // A program has no headers (and switching from a URL drops them).
            headers: {},
          }
        : {
            command: "",
            args: [],
            url,
            headers: isNew || headersText.trim() ? headers.values : null,
            // A URL server has no environment (and switching from a program drops it).
            env: {},
          }),
    };
    const id = editing;
    const ok = await run(isNew ? "Adding…" : "Saving…", () =>
      isNew ? addMcpServer(input) : updateMcpServer(id, input),
    );
    if (ok) editing = null;
  }

  function inputFor(server: McpServer, change: Partial<McpServerInput>): McpServerInput {
    const s = $state.snapshot(server) as McpServer;
    return {
      name: s.name,
      command: s.command,
      args: s.args,
      url: s.url ?? null,
      env: null,
      headers: null,
      enabled: s.enabled,
      ...change,
    };
  }

  /** The "⋯" menu that is open: which connector, and where on the screen it sits. */
  let menu = $state<{ id: string; x: number; y: number } | null>(null);
  const menuServer = $derived(menu ? servers.find((s) => s.id === menu!.id) : undefined);

  function openMenu(event: MouseEvent, s: McpServer) {
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
    // Below the button with the right edges lined up; above it when there isn't room.
    const room = window.innerHeight - box.bottom;
    menu =
      menu?.id === s.id
        ? null
        : {
            id: s.id,
            x: Math.max(8, box.right - 192),
            y: room < 220 ? Math.max(8, box.top - 190) : box.bottom + 4,
          };
  }

  /** Does what a menu item says to the connector the menu is for, then closes the menu. */
  function menuAction(what: "edit" | "toggle" | "reconnect" | "remove") {
    // Closing the menu forgets which connector it was for, so take it first.
    const s = menuServer;
    menu = null;
    if (!s) return;
    if (what === "edit") startEdit(s);
    else if (what === "toggle") {
      void run("Updating…", () => updateMcpServer(s.id, inputFor(s, { enabled: !s.enabled })));
    } else if (what === "reconnect") {
      void run("Reconnecting…", () => reconnectMcpServer(s.id));
    } else void remove(s);
  }

  async function remove(s: McpServer) {
    if (
      !confirm(
        `Remove the connector “${s.name}”? Its saved environment values and headers are deleted too.`,
      )
    )
      return;
    await run("Removing…", () => removeMcpServer(s.id));
    if (editing === s.id) editing = null;
  }

  const stateLabel = {
    disabled: "Off",
    connecting: "Starting…",
    connected: "Connected",
    failed: "Not working",
  } as const;
</script>

<div class="head">
  <div class="tabs" role="tablist" aria-label="Connectors">
    <button
      type="button"
      role="tab"
      class:active={tab === "yours"}
      aria-selected={tab === "yours"}
      onclick={() => (tab = "yours")}>Yours</button
    >
    <button
      type="button"
      role="tab"
      class:active={tab === "discover"}
      aria-selected={tab === "discover"}
      onclick={() => (tab = "discover")}>Discover</button
    >
  </div>
  <input
    class="search"
    type="search"
    bind:value={query}
    placeholder="Search"
    aria-label="Search connectors"
  />
  {#if attention > 0 && tab === "yours"}
    <button
      type="button"
      class="secondary attention"
      aria-pressed={onlyAttention}
      onclick={() => (onlyAttention = !onlyAttention)}>Needs attention · {attention}</button
    >
  {/if}
  <div class="add-menu">
    <button
      type="button"
      class="primary"
      aria-haspopup="menu"
      aria-expanded={addMenu}
      onclick={() => (addMenu = !addMenu)}>+ Add ▾</button
    >
    {#if addMenu}
      <div class="menu" role="menu">
        <button type="button" role="menuitem" onclick={() => startAdd("url")}
          >Custom connector (URL)</button
        >
        <button type="button" role="menuitem" onclick={() => startAdd("command")}
          >Local command</button
        >
        <button
          type="button"
          role="menuitem"
          onclick={() => {
            importing = true;
            addMenu = false;
            tab = "yours";
          }}>Import from other apps</button
        >
      </div>
    {/if}
  </div>
</div>

<p class="hint">
  Connectors give the assistant more tools. Each tool call asks you first (except in Bypass), and
  Plan mode refuses them. A connector runs with your account's access, so only add ones you trust.
</p>

{#if error}
  <p class="notice danger" role="alert">{error}</p>
  {#if calendarDenied}
    <button type="button" class="link" onclick={() => void openCalendarPrivacySettings()}
      >Open Privacy settings ↗</button
    >
  {/if}
{/if}
{#if busy}
  <p class="hint" role="status">{busy}</p>
{/if}

{#if tab === "discover"}
  <ul class="servers" aria-label="Available connectors">
    {#each shownCatalog as c (c.id)}
      {@const added = servers.some((s) => matchesEntry(c, s))}
      <li>
        <div class="identity">
          <ConnectorBadge name={c.name} />
          <div class="summary">
            <strong>{c.name}</strong>
            <span class="meta">{c.description}</span>
          </div>
        </div>
        <div class="actions">
          {#if added}
            <span class="state connected">✓ Added</span>
            {#if c.multiple && !c.needs}
              {#if another === c.id}
                <input
                  class="address"
                  autocomplete="off"
                  spellcheck="false"
                  aria-label={`A name for this ${c.name} connection, such as a workspace`}
                  placeholder="e.g. Fielder"
                  bind:value={anotherName}
                />
                <button
                  type="button"
                  class="primary"
                  disabled={busy !== null || anotherName.trim() === "" || anotherTaken(c)}
                  onclick={() => {
                    const entry = { ...c, instance: anotherFullName(c) };
                    another = null;
                    anotherName = "";
                    void connectEntry(entry);
                  }}>Connect</button
                >
                <button type="button" class="link" onclick={() => (another = null)}>Cancel</button>
                {#if anotherName.trim() !== "" && anotherTaken(c)}
                  <span class="meta error" role="alert"
                    >You already have “{anotherFullName(c)}”.</span
                  >
                {/if}
              {:else}
                <button
                  type="button"
                  class="secondary"
                  onclick={() => {
                    another = c.id;
                    anotherName = "";
                  }}>Add another</button
                >
              {/if}
            {/if}
          {:else if c.needs?.type === "oauth-client"}
            <button
              type="button"
              class={setup === c.id ? "secondary" : "primary"}
              aria-expanded={setup === c.id}
              onclick={() => (setup = setup === c.id ? null : c.id)}>Set up</button
            >
          {:else if c.needs?.type === "url" || c.needs?.type === "env"}
            <input
              class="address"
              type="url"
              autocomplete="off"
              spellcheck="false"
              aria-label={c.needs.label}
              placeholder={c.needs.placeholder ?? "https://"}
              bind:value={typed[c.id]}
            />
            <button
              type="button"
              class="primary"
              disabled={busy !== null || !ready(c, typed[c.id] ?? "")}
              onclick={() => void connectEntry(c, typed[c.id] ?? "")}>Connect</button
            >
          {:else if !c.needs}
            <button
              type="button"
              class="primary"
              disabled={busy !== null}
              onclick={() => void connectEntry(c)}>Connect</button
            >
          {:else}
            <button type="button" onclick={() => startAdd(c.kind, c)}>Add</button>
          {/if}
        </div>
        {#if setup === c.id}
          <ConnectCard
            offer={{ entry: c, reason: null }}
            dismissible={false}
            about={false}
            onConnected={() => {
              setup = null;
              tab = "yours";
              void refresh();
            }}
          />
        {/if}
      </li>
    {:else}
      <li class="empty">Nothing matches “{query}”.</li>
    {/each}
  </ul>
{:else}
  {#if loaded && servers.length === 0 && editing === null}
    <p class="hint">No connectors yet. Pick one in Discover, or use Add.</p>
  {/if}

  <ul class="servers" aria-label="Connectors">
    {#each groups as group (group.key)}
      {#if group.servers.length > 1}
        <li class="group-head" aria-label={`${group.label}, ${group.servers.length} accounts`}>
          <ConnectorBadge name={group.label} />
          <strong>{group.label}</strong>
          <span class="meta">{group.servers.length} accounts</span>
        </li>
      {/if}
      {#each group.servers as s (s.id)}
        <li class:open={expanded === s.id} class:member={group.servers.length > 1}>
          <div class="row">
            <button
              type="button"
              class="name"
              aria-expanded={expanded === s.id}
              onclick={() => (expanded = expanded === s.id ? null : s.id)}
            >
              <ConnectorBadge name={s.name} />
              <span class="identity-text">
                <strong>{s.name}</strong>
                <span class="meta">{accessLabel(s)}</span>
              </span>
            </button>
            <span class="state {s.status?.state ?? 'disabled'}">
              {#if s.status?.state === "failed"}⚠{:else if s.status?.state === "connected"}✓{/if}
              {stateLabel[s.status?.state ?? (s.enabled ? "connecting" : "disabled")]}
              {#if s.status?.state === "connected"}
                · {s.status.tools.length === 1 ? "1 tool" : `${s.status.tools.length} tools`}{/if}
            </span>
            {#if s.enabled && s.status?.needsAuth}
              <button
                type="button"
                class="primary"
                disabled={busy !== null}
                onclick={() =>
                  run("Waiting for you to sign in in your browser…", () => signInMcpServer(s.id))}
                >Sign in</button
              >
            {:else if s.enabled && s.status?.state === "failed" && isAppleCalendar(s)}
              <button
                type="button"
                class="primary"
                disabled={busy !== null}
                title="macOS only lists Local Chat under Privacy & Security › Calendars once it has asked."
                onclick={() => void allowCalendar(s)}>Allow calendar access</button
              >
            {:else if s.enabled && s.status?.state === "failed"}
              <button
                type="button"
                class="primary"
                disabled={busy !== null}
                onclick={() => run("Reconnecting…", () => reconnectMcpServer(s.id))}
                >Reconnect</button
              >
            {/if}
            <button
              type="button"
              class="more"
              aria-label={`Actions for ${s.name}`}
              aria-haspopup="menu"
              aria-expanded={menu?.id === s.id}
              onclick={(e) => openMenu(e, s)}
            >
              <svg viewBox="0 0 16 16" aria-hidden="true" fill="currentColor">
                <circle cx="3" cy="8" r="1.3" /><circle cx="8" cy="8" r="1.3" /><circle
                  cx="13"
                  cy="8"
                  r="1.3"
                />
              </svg>
            </button>
          </div>
          {#if s.status?.error}
            <span class="meta error">{s.status.error}</span>
          {/if}
          {#if isAppleCalendar(s) && calendarAccessNote(calendarStatus)}
            <div class="access" role="status">
              <span class="meta">{calendarAccessNote(calendarStatus)}</span>
              {#if calendarStatus === "not-determined"}
                <button
                  type="button"
                  class="primary"
                  disabled={busy !== null}
                  onclick={() => void askForCalendar()}>Allow calendar access</button
                >
              {:else}
                <button
                  type="button"
                  class="link"
                  onclick={() => void openCalendarPrivacySettings()}>Open Privacy settings ↗</button
                >
              {/if}
            </div>
          {/if}
          {#if expanded === s.id}
            <div class="details">
              <span class="meta"
                >{s.url ?? [s.command, ...s.args].join(" ")}{#if s.envNames.length > 0}
                  · env: {s.envNames.join(", ")}{/if}{#if (s.headerNames ?? []).length > 0}
                  · headers: {s.headerNames!.join(", ")}{/if}</span
              >
              {#if s.status?.state === "connected" && s.status.tools.length > 0}
                <ul class="tools" aria-label="Tools">
                  {#each s.status.tools as t (t.name)}
                    <li>
                      <label>
                        <input
                          type="checkbox"
                          checked={t.enabled}
                          disabled={busy !== null}
                          aria-label={`${t.tool} on`}
                          onchange={(e) =>
                            run("Updating…", () =>
                              setMcpTool(s.id, t.tool, { enabled: e.currentTarget.checked }),
                            )}
                        />
                        <code>{t.tool}</code>
                      </label>
                      {#if t.description}<span class="tool-desc">{t.description}</span>{/if}
                      {#if t.trusted}
                        <span class="trusted"
                          >Always allowed in Accept edits
                          <button
                            type="button"
                            class="link"
                            onclick={() =>
                              run("Updating…", () => setMcpTool(s.id, t.tool, { trusted: false }))}
                            >Ask again</button
                          ></span
                        >
                      {/if}
                    </li>
                  {/each}
                </ul>
              {/if}
            </div>
          {/if}
        </li>
      {/each}
    {/each}
  </ul>
{/if}

<!-- Closes on any press outside the menu, and when the window loses focus. -->
<svelte:window
  onpointerdowncapture={(e) => {
    if (menu && !(e.target as Element).closest?.(".menu, .more")) menu = null;
  }}
  onblur={() => (menu = null)}
  onkeydown={(e) => e.key === "Escape" && (menu = null)}
/>

{#if menu && menuServer}
  <div class="menu" role="menu" style:left={`${menu.x}px`} style:top={`${menu.y}px`}>
    <button type="button" role="menuitem" onclick={() => menuAction("edit")}>Edit</button>
    <button
      type="button"
      role="menuitem"
      disabled={busy !== null}
      onclick={() => menuAction("toggle")}
    >
      {menuServer.enabled ? "Turn off" : "Turn on"}
    </button>
    {#if menuServer.enabled}
      <button
        type="button"
        role="menuitem"
        disabled={busy !== null}
        onclick={() => menuAction("reconnect")}>Reconnect</button
      >
    {/if}
    <hr />
    <button type="button" role="menuitem" class="danger" onclick={() => menuAction("remove")}
      >Remove</button
    >
  </div>
{/if}

{#if importing}
  <McpImport onImported={(next) => (servers = next)} onClose={() => (importing = false)} />
{/if}

{#if editing !== null}
  <form
    class="server-form"
    onsubmit={save}
    aria-label={editing === "new" ? "New connector" : "Edit connector"}
  >
    {#if formNote}<p class="hint">{formNote}</p>{/if}
    <label>
      <span>Name</span>
      <input bind:value={name} maxlength="60" placeholder="GitHub" required />
    </label>
    <fieldset>
      <legend>How to reach it</legend>
      <label><input type="radio" bind:group={kind} value="command" /> Start a program (stdio)</label
      >
      <label
        ><input type="radio" bind:group={kind} value="url" /> Connect to a URL (streamable HTTP)</label
      >
    </fieldset>
    {#if kind === "command"}
      <label>
        <span>Command</span>
        <input
          bind:value={command}
          placeholder="npx"
          spellcheck="false"
          autocomplete="off"
          required
        />
      </label>
      <label>
        <span>Arguments, one per line</span>
        <textarea
          bind:value={args}
          rows="3"
          spellcheck="false"
          placeholder="-y&#10;@modelcontextprotocol/server-github"></textarea>
      </label>
      <label>
        <span>Environment variables, NAME=value per line (kept in the keychain)</span>
        <textarea
          bind:value={envText}
          rows="2"
          spellcheck="false"
          autocomplete="off"
          placeholder={current && current.envNames.length > 0
            ? `Saved: ${current.envNames.join(", ")}. Leave empty to keep them.`
            : "GITHUB_TOKEN=…"}></textarea>
      </label>
    {:else}
      <label>
        <span>URL</span>
        <input
          bind:value={url}
          type="url"
          placeholder="https://example.com/mcp"
          spellcheck="false"
          required
        />
      </label>
      <label>
        <span>Headers, Name: value per line (kept in the keychain)</span>
        <textarea
          bind:value={headersText}
          rows="2"
          spellcheck="false"
          autocomplete="off"
          placeholder={current && (current.headerNames ?? []).length > 0
            ? `Saved: ${current.headerNames!.join(", ")}. Leave empty to keep them.`
            : "Authorization: Bearer …"}></textarea>
      </label>
      <p class="hint">Changing the URL deletes the saved headers unless you enter them again.</p>
    {/if}
    <label class="inline"><input type="checkbox" bind:checked={enabled} /> Turned on</label>
    <div class="actions">
      <button type="submit" disabled={busy !== null}>Save</button>
      <button type="button" class="secondary" onclick={() => (editing = null)}>Cancel</button>
    </div>
  </form>
{/if}

<style>
  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-3);
    margin-bottom: var(--space-3);
  }
  .tabs {
    display: flex;
    gap: var(--space-1);
    padding: var(--space-1);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
  }
  .tabs button {
    color: var(--color-text-muted);
    background: transparent;
  }
  .tabs button.active {
    color: var(--color-text);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
  }
  .search {
    flex: 1;
    min-width: var(--space-0);
  }
  .add-menu {
    position: relative;
  }
  .menu {
    position: absolute;
    right: var(--space-0);
    z-index: var(--z-above);
    display: flex;
    flex-direction: column;
    min-width: max-content;
    margin-top: var(--space-1);
    padding: var(--space-1);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
  }
  .menu button {
    color: var(--color-text);
    text-align: left;
    background: transparent;
  }
  .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
  }
  .row .name {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    flex: 1;
    padding: var(--space-0);
    color: var(--color-text);
    text-align: left;
    background: transparent;
  }
  .identity,
  .group-head {
    display: flex;
    align-items: center;
    gap: var(--space-3);
  }
  .access {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
    padding: var(--space-2) var(--space-3);
    background: var(--color-bg-subtle);
    border-radius: var(--radius-md);
  }
  .identity-text {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
  }
  /* Several connections to one service: a heading, then the connections a step in. */
  .servers > li.group-head {
    flex-direction: row;
    justify-content: flex-start;
    padding-block: var(--space-2);
    background: var(--color-bg-subtle);
  }
  .servers > li.member {
    margin-left: var(--space-5);
  }
  button.attention[aria-pressed="true"] {
    color: var(--color-danger);
    background: var(--color-danger-subtle);
    border-color: var(--color-danger);
  }
  .details {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    margin-top: var(--space-2);
  }
  .empty {
    color: var(--color-text-muted);
    font-size: var(--font-size-sm);
  }
  .servers {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    margin: var(--space-0) var(--space-0) var(--space-4);
    padding: var(--space-0);
    list-style: none;
  }
  .servers > li {
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    gap: var(--space-3);
    padding: var(--space-3) var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
  }
  .summary {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    min-width: var(--space-0);
  }
  .meta,
  .hint,
  .state {
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
    overflow-wrap: anywhere;
  }
  .hint {
    margin: var(--space-0) var(--space-0) var(--space-3);
  }
  .state.connected {
    color: var(--color-success);
  }
  .state.failed,
  .meta.error {
    color: var(--color-danger);
  }
  .tools li {
    display: flex;
    flex-direction: column;
    gap: var(--space-0);
    margin-bottom: var(--space-1);
  }
  .tools label {
    display: flex;
    align-items: center;
    gap: var(--space-2);
  }
  .tool-desc,
  .trusted {
    color: var(--color-text-muted);
  }
  button.link {
    padding: var(--space-0) var(--space-1);
    color: var(--color-accent);
    background: transparent;
    border: none;
  }
  .tools {
    margin: var(--space-1) var(--space-0);
    padding-left: var(--space-5);
    font-size: var(--font-size-xs);
  }
  .address {
    width: var(--size-address-input);
    max-width: 100%;
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    gap: var(--space-2);
  }
  .more {
    display: grid;
    flex: none;
    place-items: center;
    width: var(--space-6);
    height: var(--space-6);
    padding: var(--space-0);
    color: var(--color-text-muted);
    background: none;
    border: none;
    border-radius: var(--radius-sm);
    opacity: 0;
    cursor: pointer;
  }
  .more svg {
    width: var(--size-icon);
    height: var(--size-icon);
  }
  /* Shown on hover, on keyboard focus, and while its menu is open. */
  .servers > li:hover .more,
  .servers > li:focus-within .more,
  .more[aria-expanded="true"] {
    opacity: 1;
  }
  .more:hover,
  .more[aria-expanded="true"] {
    color: var(--color-text);
    background: var(--color-bg-subtle);
  }
  .menu {
    position: fixed;
    z-index: var(--z-menu);
    min-width: var(--size-menu-min);
    padding: var(--space-1);
    background: var(--color-surface-raised);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-lg);
  }
  .menu button {
    display: block;
    width: 100%;
    padding: var(--space-2) var(--space-3);
    font: inherit;
    font-size: var(--font-size-sm);
    color: var(--color-text);
    text-align: left;
    background: none;
    border: none;
    border-radius: var(--radius-md);
    cursor: pointer;
  }
  .menu button:hover:not(:disabled),
  .menu button:focus-visible {
    background: var(--color-bg-subtle);
  }
  .menu button:disabled {
    opacity: 0.5;
    cursor: default;
  }
  .menu button.danger {
    color: var(--color-danger);
  }
  .menu hr {
    margin: var(--space-1) var(--space-0);
    border: none;
    border-top: var(--border-width) solid var(--color-border);
  }
  .server-form {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    max-width: var(--size-content-max);
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
  }
  .server-form label {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    font-size: var(--font-size-sm);
  }
  .server-form label.inline,
  fieldset label {
    flex-direction: row;
    align-items: center;
    gap: var(--space-2);
  }
  fieldset {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    padding: var(--space-2) var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
  }
  input:not([type="radio"], [type="checkbox"]),
  textarea {
    padding: var(--space-1) var(--space-2);
    font: inherit;
    color: var(--color-text);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-sm);
  }
  textarea {
    font-family: var(--font-mono);
    font-size: var(--font-size-sm);
    resize: vertical;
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
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
  }
  button.danger {
    color: var(--color-danger);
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
</style>
