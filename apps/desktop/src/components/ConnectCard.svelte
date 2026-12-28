<script lang="ts">
  // The Connect card the assistant offers in a chat (`offer_connection`). It walks the user
  // through connecting one catalog service right here, in the main chat or the floating one:
  // what it is, anything it needs (a folder, a token), then Connect. A service that signs in
  // through the browser opens it there, and the card waits until the user is back. Nothing is
  // added until the user clicks Connect; a token goes to the keychain, never into the chat.
  import {
    addMcpServer,
    cancelMcpSignIn,
    deviceSignInCancel,
    openCalendarPrivacySettings,
    deviceSignInFinish,
    deviceSignInStart,
    holdHome,
    listMcpServers,
    serviceIcon,
    openLink,
    pickConnectionFolder,
    reconnectMcpServer,
    signInMcpServer,
    stopConnectionSuggestion,
    updateMcpServer,
    type DeviceCode,
    type McpServer,
  } from "../lib/backend";
  import {
    CALENDAR_DENIED,
    calendarAccessGranted,
    cardState,
    oauthClient,
    ready,
    serverFor,
    serverInput,
    usesCalendar,
    usesDevice,
    type Offer,
  } from "../lib/connect";
  import TypingDots from "./TypingDots.svelte";

  interface Props {
    offer: Offer;
    /** In the floating chat: a tighter card. */
    quick?: boolean;
    /** The user connected it from this card (not one that was connected already). */
    onConnected?: (name: string) => void;
    /** Offer "Don't suggest this" (an assistant's offer in a chat; not where you asked to connect). */
    dismissible?: boolean;
    /** Say what the service is under the title (off where the page around it already says). */
    about?: boolean;
    /** On a Settings page, not in a chat: nothing carries on after connecting, and the page is the place to turn it on. */
    settings?: boolean;
    /** Shows a close button in the corner that calls this (the widget it was shown for hides it). */
    onHide?: () => void;
    /** What the close button says it does, as a tooltip. */
    hideHint?: string;
  }
  let {
    offer,
    quick = false,
    onConnected,
    dismissible = true,
    about = false,
    settings = false,
    onHide,
    hideHint = "",
  }: Props = $props();

  type Phase =
    | "loading"
    | "ready"
    | "working"
    | "signing-in"
    | "code"
    | "connected"
    | "already"
    | "off"
    | "dismissed"
    | "error";

  const entry = $derived(offer.entry);
  /** What to call it: a named instance ("Linear (Fielder)") or the service's own name. */
  const name = $derived(entry.instance ?? entry.name);
  let phase = $state<Phase>("loading");
  /** The server being signed in to in the browser, so Cancel can stop that. */
  let signingIn: string | null = null;
  /** macOS wouldn't let Interfacer read the calendars: the error offers to open Privacy settings. */
  let calendarDenied = $state(false);
  let value = $state("");
  /** The client secret, for a service whose sign-in client you made yourself. */
  let secret = $state("");
  let error = $state<string | null>(null);
  let tools = $state<string[]>([]);
  /** A code sign-in is available, but the user chose to paste a token instead. */
  let pasting = $state(false);
  /** The code to enter on the service's page, while waiting for it. */
  let code = $state<DeviceCode | null>(null);
  let copied = $state(false);
  const device = $derived(usesDevice(entry) && !pasting);
  /** Bumped by Cancel, so a sign-in finishing later doesn't move the card on. */
  let attempt = 0;
  /** The address of the server saved earlier, whose site the icon can come from. */
  let savedUrl = $state<string | null>(null);
  let icon = $state<string | null>(null);
  // The icon is the favicon of the service's own site (fetched from it, nowhere else).
  $effect(() => {
    const site = entry.site ?? savedUrl ?? entry.url;
    if (!site) return;
    let current = true;
    // The old icon stays until the new answer arrives, so it doesn't blink.
    void serviceIcon(site).then((found) => {
      if (current) icon = found;
    });
    return () => {
      current = false;
    };
  });
  /** The address came from the saved server, so the card doesn't ask for it again. */
  let savedAddress = $state(false);

  $effect(() => {
    void entry;
    void look();
  });

  // A sign-in takes you to the browser or a macOS prompt, and Home would close behind you.
  const busy = $derived(phase === "working" || phase === "signing-in" || phase === "code");
  $effect(() => {
    if (!busy) return;
    void holdHome(true);
    return () => void holdHome(false);
  });

  // Closing the card (another chat, the floating window shut) stops a code sign-in it was
  // waiting on, so Rust doesn't keep asking the service until the code expires.
  $effect(() => () => {
    if (phase === "code") cancel();
  });

  async function look() {
    try {
      const server = serverFor(entry, await listMcpServers());
      savedUrl = server?.url ?? null;
      savedAddress = false;
      if (!server) phase = "ready";
      else if (cardState(server) === "connected") {
        tools = toolNames(server);
        phase = "already";
      } else if (cardState(server) === "off") phase = "off";
      else {
        // Added before but signed out: its saved address is filled in, so only signing in is left.
        if (entry.needs?.type === "url" && server.url && !value.trim()) {
          value = server.url;
          savedAddress = true;
        }
        phase = "ready";
      }
    } catch {
      phase = "ready";
    }
  }

  function toolNames(server: McpServer): string[] {
    return (server.status?.tools ?? []).filter((t) => t.enabled).map((t) => t.tool);
  }

  async function connect() {
    if (device) return signInWithCode();
    const mine = ++attempt;
    error = null;
    calendarDenied = false;
    phase = "working";
    try {
      // macOS lists Interfacer under Privacy & Security › Calendars only after it has asked.
      if (usesCalendar(entry) && !(await calendarAccessGranted())) {
        if (mine !== attempt) return;
        error = CALENDAR_DENIED;
        calendarDenied = true;
        phase = "error";
        return;
      }
      let servers = await listMcpServers();
      let server = serverFor(entry, servers);
      if (!server) {
        servers = await addMcpServer(serverInput(entry, value));
      } else if (cardState(server) !== "connected") {
        // Tried before: use what was just filled in, or connect again as it is.
        servers =
          entry.needs && value.trim()
            ? await updateMcpServer(server.id, serverInput(entry, value))
            : await reconnectMcpServer(server.id);
      }
      if (mine !== attempt) return;
      server = serverFor(entry, servers);
      if (server?.url) savedUrl = server.url;
      // A client you made is given to the sign-in (and kept for next time), also when the server
      // is just not connected yet.
      const client = oauthClient(entry, value, secret);
      if (
        server &&
        (cardState(server) === "needs-sign-in" || (client && cardState(server) === "failed"))
      ) {
        phase = "signing-in";
        signingIn = server.id;
        try {
          servers = await signInMcpServer(server.id, client);
        } finally {
          signingIn = null;
        }
        if (mine !== attempt) return;
        server = serverFor(entry, servers);
      }
      if (server && cardState(server) === "connected") {
        tools = toolNames(server);
        phase = "connected";
        onConnected?.(name);
      } else {
        error =
          server?.status?.error ??
          `${name} didn't connect. Check it in Settings › Integrations, or try again.`;
        phase = "error";
      }
    } catch (e) {
      if (mine !== attempt) return;
      error = String(e instanceof Error ? e.message : e);
      phase = "error";
    }
  }

  /** GitHub: show a code, open its page, wait for the user to approve (Rust keeps the token). */
  async function signInWithCode() {
    const mine = ++attempt;
    error = null;
    phase = "working";
    try {
      const shown = await deviceSignInStart(entry.id);
      if (mine !== attempt) return;
      code = shown;
      copied = false;
      phase = "code";
      void copyCode();
      const servers = await deviceSignInFinish(entry.id);
      if (mine !== attempt) return;
      const server = serverFor(entry, servers);
      if (server && cardState(server) === "connected") {
        tools = toolNames(server);
        phase = "connected";
        onConnected?.(name);
      } else {
        error =
          server?.status?.error ??
          `Signed in, but ${name} didn't connect. Check it in Settings › Integrations.`;
        phase = "error";
      }
    } catch (e) {
      if (mine !== attempt) return;
      error = String(e instanceof Error ? e.message : e);
      phase = "error";
    }
  }

  async function copyCode() {
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code.userCode);
      copied = true;
    } catch {
      copied = false;
    }
  }

  function cancel() {
    attempt++;
    if (phase === "code") void deviceSignInCancel(entry.id);
    // The browser sign-in is still listening for its return: stop it, so a retry can use the port.
    if (signingIn) void cancelMcpSignIn(signingIn).catch(() => {});
    code = null;
    phase = "ready";
  }

  async function chooseFolder() {
    if (entry.needs?.type !== "folder") return;
    const picked = await pickConnectionFolder(entry.needs.label);
    if (picked) value = picked;
  }

  async function dontSuggest() {
    try {
      await stopConnectionSuggestion(entry.id);
      phase = "dismissed";
    } catch (e) {
      error = String(e);
    }
  }
</script>

<section class="connect" class:quick aria-label={`Connect ${name}`}>
  <header>
    {#if icon}
      <img class="badge icon" src={icon} alt="" />
    {:else}
      <span class="badge" aria-hidden="true">{name.slice(0, 1)}</span>
    {/if}
    <div>
      <p class="title">Connect {name}</p>
      {#if about}<p class="muted">{offer.reason ?? entry.description}</p>{/if}
    </div>
    {#if onHide}
      <button
        type="button"
        class="close"
        aria-label="Hide this prompt"
        title={hideHint}
        onclick={onHide}>×</button
      >
    {/if}
  </header>

  {#if phase === "loading"}
    <p class="muted">Checking…</p>
  {:else if phase === "already"}
    <p class="status ok">{name} is connected.</p>
  {:else if phase === "off"}
    <p class="muted">
      {name} is turned off. Turn it on {settings ? "below" : "in Settings › Integrations"}.
    </p>
  {:else if phase === "dismissed"}
    <p class="muted">Okay. The assistant won't suggest {name} again unless you ask.</p>
  {:else if phase === "connected"}
    <p class="status ok" role="status">
      Connected{tools.length ? ` · ${tools.length} tool${tools.length === 1 ? "" : "s"}` : ""}.
      {#if !settings}Picking up where you left off…{/if}
    </p>
  {:else if phase === "signing-in"}
    <div class="waiting" role="status">
      <TypingDots label="Waiting for sign-in" />
      <p>
        Finish signing in to {name} in your browser.{settings
          ? ""
          : " This window will carry on once you're done."}
      </p>
    </div>
    <div class="actions">
      <button type="button" onclick={cancel}>Cancel</button>
    </div>
  {:else if phase === "code" && code}
    <p class="muted">Enter this code on {name}'s page in your browser, then approve:</p>
    <div class="code-row">
      <code class="code" aria-label="Sign-in code">{code.userCode}</code>
      <button type="button" onclick={() => void copyCode()}>{copied ? "Copied" : "Copy"}</button>
    </div>
    <div class="waiting" role="status">
      <TypingDots label="Waiting for you to approve" />
      <p>
        Waiting for you to approve.{settings ? "" : " This window carries on once you're done."}
      </p>
    </div>
    <div class="actions">
      <button
        type="button"
        class="link create"
        onclick={() => code && void openLink(code.verificationUri)}>Open {name} again ↗</button
      >
      <button type="button" onclick={cancel}>Cancel</button>
    </div>
  {:else if phase === "working"}
    <div class="waiting" role="status">
      <TypingDots label="Connecting" />
      <p>Connecting {name}…</p>
    </div>
  {:else}
    {#if entry.needs?.type === "folder"}
      <div class="field">
        <span class="label">{entry.needs.label}</span>
        <div class="row">
          <code class="path" class:empty={!value}>{value || "No folder chosen"}</code>
          <button type="button" onclick={chooseFolder}>Choose…</button>
        </div>
      </div>
    {:else if entry.needs?.type === "oauth-client"}
      <p class="muted">
        In Google Cloud, make a <strong>Web application</strong> sign-in client, tick "Use this client
        for an AI-powered agent", and add this redirect address:
      </p>
      <code class="path">{`http://127.0.0.1:${entry.needs.port}/callback`}</code>
      {#if entry.needs.helpUrl}
        <button
          type="button"
          class="link create"
          onclick={() =>
            entry.needs?.type === "oauth-client" &&
            entry.needs.helpUrl &&
            void openLink(entry.needs.helpUrl)}
          >{entry.needs.helpLabel ?? "How to set it up"} ↗</button
        >
      {/if}
      <label class="field">
        <span class="label">Client ID</span>
        <input type="text" autocomplete="off" spellcheck="false" bind:value />
      </label>
      <label class="field">
        <span class="label">Client secret</span>
        <input type="password" autocomplete="off" spellcheck="false" bind:value={secret} />
      </label>
    {:else if entry.needs?.type === "env"}
      <label class="field">
        <span class="label">{entry.needs.label}</span>
        <input
          type="text"
          autocomplete="off"
          spellcheck="false"
          bind:value
          placeholder={entry.needs.placeholder ?? ""}
        />
      </label>
      {#if entry.needs.helpUrl}
        <button
          type="button"
          class="link create"
          onclick={() =>
            entry.needs?.type === "env" &&
            entry.needs.helpUrl &&
            void openLink(entry.needs.helpUrl)}>{entry.needs.helpLabel ?? "How to get it"} ↗</button
        >
      {/if}
    {:else if entry.needs?.type === "url" && (!savedAddress || phase === "error")}
      <label class="field">
        <span class="label">{entry.needs.label}</span>
        <input
          type="url"
          autocomplete="off"
          spellcheck="false"
          bind:value
          placeholder={entry.needs.placeholder ?? "https://"}
        />
      </label>
    {:else if device}
      <p class="muted">
        You'll get a short code to enter on {name}'s page in your browser. No token needed.
      </p>
    {:else if entry.needs?.type === "token"}
      <label class="field">
        <span class="label">{entry.needs.label}</span>
        <input
          type="password"
          autocomplete="off"
          spellcheck="false"
          bind:value
          placeholder="Paste the token"
        />
      </label>
      {#if entry.needs.createUrl}
        <button
          type="button"
          class="link create"
          onclick={() =>
            entry.needs?.type === "token" &&
            entry.needs.createUrl &&
            void openLink(entry.needs.createUrl)}
          >{entry.needs.createLabel ?? "Create one"} ↗</button
        >
      {/if}
    {/if}
    {#if entry.hint && !device}<p class="muted">{entry.hint}</p>{/if}
    {#if phase === "error" && error}<p class="error" role="alert">{error}</p>{/if}
    {#if phase === "error" && calendarDenied}
      <button type="button" class="link create" onclick={() => void openCalendarPrivacySettings()}
        >Open Privacy settings ↗</button
      >
    {/if}
    <div class="actions">
      <button
        type="button"
        class="primary"
        disabled={!ready(entry, value, pasting, secret)}
        onclick={() => void connect()}>{phase === "error" ? "Try again" : "Connect"}</button
      >
      {#if usesDevice(entry)}
        <button type="button" class="link" onclick={() => (pasting = !pasting)}
          >{pasting ? "Sign in with a code instead" : "Use a token instead"}</button
        >
      {/if}
      {#if dismissible}
        <button type="button" class="link" onclick={() => void dontSuggest()}
          >Don't suggest this</button
        >
      {/if}
    </div>
  {/if}
</section>

<style>
  .connect {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    margin: var(--space-2) var(--space-0);
    padding: var(--space-3) var(--space-4);
    max-width: var(--size-prose-max);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-sm);
  }
  .connect.quick {
    padding: var(--space-2) var(--space-3);
    max-width: none;
  }
  .close {
    align-self: flex-start;
    margin-left: auto;
    padding: var(--space-0) var(--space-2);
    font-size: var(--font-size-lg);
    color: var(--color-text-muted);
    background: transparent;
    border: none;
    border-radius: var(--radius-sm);
    cursor: pointer;
  }
  .close:hover {
    color: var(--color-text);
    background: var(--color-bg-subtle);
  }
  header {
    display: flex;
    gap: var(--space-2);
    align-items: flex-start;
  }
  .badge {
    flex: none;
    display: grid;
    place-items: center;
    width: var(--space-6);
    height: var(--space-6);
    font-weight: var(--font-weight-semibold);
    color: var(--color-on-accent);
    background: var(--color-accent);
    border-radius: var(--radius-md);
  }
  .badge.icon {
    padding: var(--space-1);
    object-fit: contain;
    background: var(--color-bg-subtle);
  }
  p {
    margin: var(--space-0);
  }
  .title {
    font-weight: var(--font-weight-semibold);
  }
  .muted {
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
  }
  .status.ok {
    font-size: var(--font-size-sm);
    color: var(--color-success);
  }
  .error {
    font-size: var(--font-size-sm);
    color: var(--color-danger);
    overflow-wrap: anywhere;
  }
  .field {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }
  .label {
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
  }
  .row {
    display: flex;
    gap: var(--space-2);
    align-items: center;
    min-width: 0;
  }
  .path {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-family: var(--font-mono);
    font-size: var(--font-size-xs);
  }
  .path.empty {
    color: var(--color-text-muted);
    font-family: inherit;
  }
  input {
    padding: var(--space-1) var(--space-2);
    font: inherit;
    font-size: var(--font-size-sm);
    color: var(--color-text);
    background: var(--color-bg);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
  }
  .waiting {
    display: flex;
    gap: var(--space-2);
    align-items: center;
    font-size: var(--font-size-sm);
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }
  button {
    padding: var(--space-1) var(--space-3);
    font: inherit;
    font-size: var(--font-size-sm);
    color: var(--color-text);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    cursor: pointer;
  }
  button:disabled {
    opacity: var(--opacity-dim);
    cursor: default;
  }
  button.primary {
    color: var(--color-on-accent);
    background: var(--color-accent);
    border-color: var(--color-accent);
  }
  button.link {
    border: none;
    background: transparent;
    color: var(--color-text-muted);
  }
  .code-row {
    display: flex;
    gap: var(--space-2);
    align-items: center;
  }
  .code {
    padding: var(--space-1) var(--space-3);
    font-family: var(--font-mono);
    font-size: var(--font-size-lg);
    font-weight: var(--font-weight-semibold);
    letter-spacing: var(--space-1);
    background: var(--color-bg-subtle);
    border-radius: var(--radius-md);
    user-select: all;
  }
  button.create {
    align-self: flex-start;
    padding: var(--space-0);
    color: var(--color-accent);
  }
</style>
