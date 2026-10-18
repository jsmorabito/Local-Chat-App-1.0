<script lang="ts">
  import {
    addMcpServer,
    listMcpServers,
    reconnectMcpServer,
    setMcpTool,
    removeMcpServer,
    updateMcpServer,
    type McpServer,
    type McpServerInput,
  } from "../lib/backend";
  import { parseArgs, parseEnv, parseHeaders } from "../lib/mcpForm";
  import McpImport from "./McpImport.svelte";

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

  function startAdd() {
    editing = "new";
    kind = "command";
    name = command = args = envText = url = headersText = "";
    enabled = true;
    error = null;
  }

  function startEdit(s: McpServer) {
    editing = s.id;
    kind = s.url ? "url" : "command";
    name = s.name;
    command = s.command;
    args = s.args.join("\n");
    url = s.url ?? "";
    envText = headersText = "";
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

  async function remove(s: McpServer) {
    if (
      !confirm(
        `Remove the MCP server “${s.name}”? Its saved environment values and headers are deleted too.`,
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

<p class="hint">
  MCP servers give the assistant more tools. Each tool call asks you first (except in Bypass), and
  Plan mode refuses them. A server runs with your account's access, so only add ones you trust.
</p>

{#if error}
  <p class="notice danger" role="alert">{error}</p>
{/if}
{#if busy}
  <p class="hint" role="status">{busy}</p>
{/if}
{#if loaded && servers.length === 0 && editing === null}
  <p class="hint">No MCP servers yet.</p>
{/if}

<ul class="servers" aria-label="MCP servers">
  {#each servers as s (s.id)}
    <li>
      <div class="summary">
        <strong>{s.name}</strong>
        <span class="meta"
          >{s.url ?? [s.command, ...s.args].join(" ")}{#if s.envNames.length > 0}
            · env: {s.envNames.join(", ")}{/if}{#if (s.headerNames ?? []).length > 0}
            · headers: {s.headerNames!.join(", ")}{/if}</span
        >
        <span class="state {s.status?.state ?? 'disabled'}">
          {stateLabel[s.status?.state ?? (s.enabled ? "connecting" : "disabled")]}
          {#if s.status?.state === "connected"}
            · {s.status.tools.length === 1
              ? "1 tool"
              : `${s.status.tools.length} tools`}{#if s.status.tools.some((t) => !t.enabled)}
              ({s.status.tools.filter((t) => !t.enabled).length} off){/if}{/if}
        </span>
        {#if s.status?.error}
          <span class="meta error">{s.status.error}</span>
        {/if}
        {#if s.status?.state === "connected" && s.status.tools.length > 0}
          <details>
            <summary>Tools</summary>
            <ul class="tools">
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
          </details>
        {/if}
      </div>
      <div class="actions">
        <button type="button" class="secondary" onclick={() => startEdit(s)}>Edit</button>
        <button
          type="button"
          class="secondary"
          disabled={busy !== null}
          onclick={() =>
            run("Updating…", () => updateMcpServer(s.id, inputFor(s, { enabled: !s.enabled })))}
          >{s.enabled ? "Turn off" : "Turn on"}</button
        >
        {#if s.enabled}
          <button
            type="button"
            class="secondary"
            disabled={busy !== null}
            onclick={() => run("Reconnecting…", () => reconnectMcpServer(s.id))}>Reconnect</button
          >
        {/if}
        <button type="button" class="secondary danger" onclick={() => remove(s)}>Remove</button>
      </div>
    </li>
  {/each}
</ul>

{#if importing}
  <McpImport onImported={(next) => (servers = next)} onClose={() => (importing = false)} />
{/if}

{#if editing === null}
  <div class="actions">
    <button type="button" onclick={startAdd}>Add MCP server</button>
    {#if !importing}
      <button type="button" class="secondary" onclick={() => (importing = true)}
        >Find servers from other apps</button
      >
    {/if}
  </div>
{:else}
  <form
    class="server-form"
    onsubmit={save}
    aria-label={editing === "new" ? "New MCP server" : "Edit MCP server"}
  >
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
  .actions {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    gap: var(--space-2);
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
