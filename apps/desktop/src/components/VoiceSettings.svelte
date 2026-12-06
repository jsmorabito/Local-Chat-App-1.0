<script lang="ts">
  import {
    getSettings,
    onModelProgress,
    saveSettings,
    voiceDeleteModel,
    voiceDownloadModel,
    voicePauseShortcut,
    voiceRequestPermission,
    voiceRequestAccessibility,
    voiceRequestSpeechPermission,
    voiceResetPermissions,
    voiceRestartApp,
    voiceStatus,
    type ModelProgress,
    type Settings,
    type SpeechEngine,
    type TriggerKey,
    type VoiceStatus,
  } from "../lib/backend";
  import { acceleratorFromEvent, clashesWithApp } from "../lib/accelerator";
  import { MODES } from "../lib/modes";
  import { createProvider } from "../lib/providerFactory";
  import { LOCAL_PRESETS, quickActionBlocker } from "../lib/replyTarget";
  import { href } from "../lib/router";
  import { createScope } from "../lib/scope";

  let settings = $state<Settings | null>(null);
  let status = $state<VoiceStatus | null>(null);
  let error = $state<string | null>(null);
  let progress = $state<Record<string, ModelProgress>>({});
  let shortcut = $state("");
  let actionText = $state("");

  const KEYS: Array<{ id: TriggerKey; label: string }> = [
    { id: "right-option", label: "Right Option" },
    { id: "right-command", label: "Right Command" },
    { id: "right-control", label: "Right Control" },
    { id: "fn", label: "Fn / Globe" },
  ];

  async function refresh() {
    try {
      status = await voiceStatus();
    } catch (e) {
      error = String(e);
    }
  }

  $effect(() => {
    getSettings()
      .then((r) => {
        settings = r.settings;
        shortcut = r.settings.voice.panelShortcut;
        actionText = r.settings.voice.actionPrompt;
      })
      .catch((e: unknown) => (error = String(e)));
    void refresh();
    const scope = createScope();
    scope.keep(
      onModelProgress((p) => {
        progress = { ...progress, [p.id]: p };
        if (p.phase === "done" || p.phase === "failed") void refresh();
      }),
    );
    return () => {
      scope.dispose();
      stopRecording();
    };
  });

  /** Saves a change; false (with the error shown) if it wasn't saved. */
  async function update(change: Partial<Settings["voice"]>): Promise<boolean> {
    if (!settings) return false;
    const next = $state.snapshot(settings) as Settings;
    next.voice = { ...next.voice, ...change };
    try {
      settings = await saveSettings(next);
      shortcut = settings.voice.panelShortcut;
      error = null;
      await refresh();
      return true;
    } catch (e) {
      error = String(e);
      shortcut = settings.voice.panelShortcut;
      return false;
    }
  }

  /** Recording: the next shortcut you press becomes the floating window's. */
  let recording = $state(false);
  const DEFAULT_SHORTCUT = "Alt+Space";

  let recordButton: HTMLButtonElement | undefined = $state(undefined);
  /** Why the last key press wasn't taken while recording. */
  let recordNote = $state<string | null>(null);

  function stopRecording() {
    if (!recording) return;
    recording = false;
    recordNote = null;
    window.removeEventListener("keydown", onRecordKey, true);
    window.removeEventListener("pointerdown", onAway, true);
    window.removeEventListener("blur", stopRecording);
    // Switch the current shortcut back on.
    void voicePauseShortcut(false).catch(() => {});
  }

  function startRecording() {
    recording = true;
    recordNote = null;
    window.addEventListener("keydown", onRecordKey, true);
    window.addEventListener("pointerdown", onAway, true);
    window.addEventListener("blur", stopRecording);
    // The current shortcut would fire instead of reaching the page, so switch it off meanwhile.
    void voicePauseShortcut(true).catch(() => {});
  }

  /** A click anywhere but the Record button gives up recording, so other fields work again. */
  function onAway(event: PointerEvent) {
    if (!recordButton?.contains(event.target as Node)) stopRecording();
  }

  function onRecordKey(event: KeyboardEvent) {
    // Tab moves on, as it does anywhere else.
    if (event.key === "Tab" && !event.metaKey && !event.ctrlKey && !event.altKey) {
      stopRecording();
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Escape") {
      stopRecording();
      return;
    }
    const accelerator = acceleratorFromEvent(event);
    if (!accelerator) return;
    if (
      clashesWithApp(
        accelerator,
        MODES.map((m) => m.key),
      )
    ) {
      recordNote = "The app uses that one itself. Try another.";
      return;
    }
    stopRecording();
    void update({ panelShortcut: accelerator });
  }

  async function allowKeys() {
    try {
      status = await voiceRequestPermission();
      error = null;
    } catch (e) {
      error = String(e);
    }
  }

  async function allowAccessibility() {
    try {
      status = await voiceRequestAccessibility();
      error = null;
    } catch (e) {
      error = String(e);
    }
  }

  /** Set once the permissions were started over: they apply after you allow them and restart. */
  let resetDone = $state(false);

  async function fixPermissions() {
    try {
      status = await voiceResetPermissions();
      resetDone = true;
      error = null;
    } catch (e) {
      error = String(e);
    }
  }

  async function allowSpeech() {
    try {
      status = await voiceRequestSpeechPermission();
      error = null;
    } catch (e) {
      error = String(e);
    }
  }

  async function chooseEngine(engine: SpeechEngine) {
    if (!(await update({ engine }))) return;
    if (engine === "apple" && status?.appleSpeech === "not-determined") await allowSpeech();
  }

  async function download(id: string) {
    progress = {
      ...progress,
      [id]: { id, downloaded: 0, total: null, phase: "downloading", error: null },
    };
    try {
      await voiceDownloadModel(id);
    } catch (e) {
      error = String(e);
    }
    await refresh();
  }

  async function remove(id: string, label: string) {
    if (!confirm(`Delete the “${label}” speech model from this Mac? You can download it again.`))
      return;
    try {
      await voiceDeleteModel(id);
    } catch (e) {
      error = String(e);
    }
    await refresh();
  }

  function percent(p: ModelProgress | undefined): string {
    if (!p) return "";
    if (p.phase === "verifying") return "Checking…";
    if (!p.total) return "Downloading…";
    return `${Math.min(100, Math.round((p.downloaded / p.total) * 100))}%`;
  }

  const voice = $derived(settings?.voice);
  /** Why a spoken request would have no model to answer it, if so. */
  const blocker = $derived(
    settings
      ? quickActionBlocker(settings.providers, {
          providerId: settings.voice.actionProvider,
          model: settings.voice.actionModel,
        })
      : null,
  );

  /** The provider quick actions will use: the one named here, or the one new chats start on. */
  const actionProvider = $derived(
    settings
      ? (settings.providers.find((p) => p.id === settings!.voice.actionProvider) ??
          settings.providers[0] ??
          null)
      : null,
  );
  /** What quick actions will run on, in words. */
  const actionSummary = $derived.by(() => {
    if (!actionProvider || !settings) return null;
    const model =
      settings.voice.actionModel.trim() ||
      actionProvider.defaultModel ||
      (LOCAL_PRESETS.includes(actionProvider.preset)
        ? "the first model it lists"
        : "(no model chosen)");
    return `${actionProvider.label} · ${model}`;
  });

  /** Models the quick action's provider reports, for the picker. */
  let actionModels = $state<Record<string, string[]>>({});
  let listingModels = $state(false);
  const triedModels = new Set<string>();

  async function listActionModels() {
    const p = actionProvider;
    if (!p) return;
    listingModels = true;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 5000);
    try {
      const list = await createProvider(p).listModels({ signal: ctl.signal });
      actionModels = {
        ...actionModels,
        [p.id]: list.map((m) => m.id).sort((a, b) => a.localeCompare(b)),
      };
    } catch (e) {
      error = `Couldn't list models: ${e instanceof Error ? e.message : String(e)}`;
    } finally {
      clearTimeout(timer);
      listingModels = false;
    }
  }

  // A local server can list its models right away.
  $effect(() => {
    const p = actionProvider;
    if (!p || triedModels.has(p.id) || !LOCAL_PRESETS.includes(p.preset)) return;
    triedModels.add(p.id);
    void listActionModels();
  });
  const modelReady = $derived(
    !!status && !!voice && status.models.some((m) => m.id === voice.model && m.downloaded),
  );
</script>

<h1>Voice</h1>
<p class="lede">
  Hold a key anywhere on your Mac, speak, and let go. Your speech is turned into text on this
  computer and sent to a small quick action window, where you see the reply and approve anything it
  wants to do. Audio stays in memory: it is never saved or sent anywhere.
</p>

{#if error}
  <p class="notice danger" role="alert">{error}</p>
{/if}

{#if status && !status.supported}
  <p class="notice warning" role="status">Hold-to-talk works on macOS for now. Linux is next.</p>
{/if}

{#if voice && status}
  <fieldset>
    <legend>Hold to talk</legend>
    <label class="row">
      <input
        type="checkbox"
        checked={voice.enabled}
        disabled={!status.supported}
        onchange={(e) => update({ enabled: e.currentTarget.checked })}
      />
      Turn on hold-to-talk
    </label>

    {#if blocker}
      <p class="notice warning" role="status">
        {blocker}
        <a href={href({ name: "settings", section: "providers" })}>Open Providers</a>
      </p>
    {/if}

    {#if voice.enabled}
      {#if status.error || !status.listenerRunning}
        <p class="notice warning" role="status">
          {status.error ??
            "macOS needs to allow Local Chat to see the trigger key before it can start."}
          <button type="button" onclick={allowKeys}>Allow…</button>
          <button type="button" onclick={refresh}>Check again</button>
        </p>
      {:else}
        <p class="hint ok">Listening for your key.</p>
      {/if}
      <p class="hint">
        The first time you talk, macOS also asks to use the microphone. If you said no, turn it on
        in System Settings › Privacy &amp; Security › Microphone.
      </p>
    {/if}

    <label class="field">
      <span>Key to hold</span>
      <select
        value={voice.triggerKey}
        onchange={(e) => update({ triggerKey: e.currentTarget.value as TriggerKey })}
      >
        {#each KEYS as k (k.id)}
          <option value={k.id}>{k.label}</option>
        {/each}
      </select>
    </label>
    <p class="hint">
      Hold it to talk and let go to send. Or tap it once to keep listening hands-free, then tap it
      again (or press Done) to send. Pressing another key while you hold it cancels, so shortcuts
      like Option+E still work.
    </p>

    <div class="field">
      <label for="panel-shortcut">Show or hide the floating window</label>
      <div class="record-row">
        <input
          id="panel-shortcut"
          type="text"
          bind:value={shortcut}
          onchange={() => update({ panelShortcut: shortcut.trim() })}
          spellcheck="false"
          autocomplete="off"
        />
        <button
          type="button"
          bind:this={recordButton}
          onclick={() => (recording ? stopRecording() : startRecording())}
        >
          {recording ? "Press the keys…" : "Record"}
        </button>
        {#if shortcut !== DEFAULT_SHORTCUT}
          <button type="button" onclick={() => void update({ panelShortcut: DEFAULT_SHORTCUT })}>
            Reset
          </button>
        {/if}
      </div>
    </div>
    {#if recordNote}
      <p class="notice warning" role="status">{recordNote}</p>
    {/if}
    <!-- Hold-to-talk's own status block is hidden while it's off, so a taken shortcut shows here. -->
    {#if !voice.enabled && status.error}
      <p class="notice warning" role="alert">{status.error}</p>
    {/if}
    <p class="hint">
      Works from any app, even with hold-to-talk off. Press Record, then the keys you want, with ⌘,
      Ctrl or Alt held. Esc cancels. You can also type one, like Alt+Space or
      CommandOrControl+Shift+K.
    </p>

    <label class="row">
      <input
        type="checkbox"
        checked={voice.typeIntoFields}
        onchange={(e) => update({ typeIntoFields: e.currentTarget.checked })}
      />
      Type into the text field you're in
    </label>
    <p class="hint">
      When a text box in another app has the cursor, what you say is typed there instead of opening
      the quick action chat. Password fields are skipped.
    </p>
    {#if voice.enabled && voice.typeIntoFields && status.supported && !status.accessibility}
      <p class="notice warning" role="status">
        macOS needs to allow Local Chat under Accessibility to see which field you're in and type
        into it. Until then, the talk key always opens the quick action chat.
        <button type="button" onclick={allowAccessibility}>Allow…</button>
        <button type="button" onclick={refresh}>Check again</button>
      </p>
    {/if}
    {#if status.supported}
      <p class="hint">
        Does the talk key do nothing, even though Local Chat is allowed in System Settings? After an
        update macOS can keep an old entry that shows as on but no longer applies.
        <button type="button" onclick={fixPermissions}>Fix permissions</button>
      </p>
      {#if resetDone}
        <p class="notice warning" role="status">
          Allow Local Chat under Input Monitoring and Accessibility in the macOS prompts (or System
          Settings › Privacy &amp; Security), then restart it.
          <button type="button" onclick={() => void voiceRestartApp()}>Restart Local Chat</button>
        </p>
      {/if}
    {/if}
  </fieldset>

  <fieldset>
    <legend>Quick action</legend>
    <label class="row">
      <input
        type="checkbox"
        checked={voice.autoSend}
        onchange={(e) => update({ autoSend: e.currentTarget.checked })}
      />
      Send voice messages automatically
    </label>
    <p class="hint">
      Off: what you said goes in the message box so you can read or edit it, then press Send. On:
      it's sent as soon as you stop talking.
    </p>
    <label class="field">
      <span>Provider</span>
      <select
        value={voice.actionProvider ?? ""}
        onchange={(e) => update({ actionProvider: e.currentTarget.value || null, actionModel: "" })}
      >
        <option value="">
          Same as new chats{settings?.providers[0] ? ` (${settings.providers[0].label})` : ""}
        </option>
        {#each settings?.providers ?? [] as p (p.id)}
          <option value={p.id}>{p.label}</option>
        {/each}
      </select>
    </label>
    {#if actionProvider}
      <label class="field">
        <span>Model</span>
        {#if (actionModels[actionProvider.id]?.length ?? 0) > 0}
          <select
            aria-label="Quick action model"
            value={voice.actionModel}
            onchange={(e) => update({ actionModel: e.currentTarget.value })}
          >
            <option value="">
              {actionProvider.defaultModel
                ? `Provider's default (${actionProvider.defaultModel})`
                : "Provider's default"}
            </option>
            {#if voice.actionModel && !actionModels[actionProvider.id]?.includes(voice.actionModel)}
              <option value={voice.actionModel}>{voice.actionModel}</option>
            {/if}
            {#each actionModels[actionProvider.id] ?? [] as m (m)}
              <option value={m}>{m}</option>
            {/each}
          </select>
        {:else}
          <input
            aria-label="Quick action model"
            value={voice.actionModel}
            placeholder={actionProvider.defaultModel || "Model id"}
            autocomplete="off"
            spellcheck="false"
            onchange={(e) => update({ actionModel: e.currentTarget.value.trim() })}
          />
        {/if}
      </label>
      <button type="button" class="secondary" disabled={listingModels} onclick={listActionModels}>
        {listingModels ? "Looking…" : "List models"}
      </button>
    {/if}
    {#if actionSummary}
      <p class="hint ok" role="status">Quick actions use: {actionSummary}</p>
    {/if}
    {#if actionProvider?.preset === "claude-code"}
      <p class="hint">
        Claude Code can use your tools for quick actions. Each call asks for your approval in the
        window, like any other provider's.
      </p>
    {:else}
      <p class="hint">
        Quick actions call tools, so pick a model that does it well. Small local models often don't;
        qwen3, llama3.1 and llama3.3 are good starting points, or use an API model or Claude Code.
      </p>
    {/if}
    <label class="field wide">
      <span>What should the assistant know about you and your tools?</span>
      <textarea
        rows="4"
        bind:value={actionText}
        onchange={() => update({ actionPrompt: actionText })}
        placeholder="For example: I manage my projects and tasks in Taskly, so “create a task” means add one there."
        spellcheck="true"></textarea>
    </label>
    <p class="hint">
      Sent with every quick action, so it can pick the right tool. Quick actions are saved as
      ordinary chats, and "End chat" just closes the window.
    </p>
  </fieldset>

  <fieldset>
    <legend>Speech to text</legend>
    <label class="field">
      <span>Engine</span>
      <select
        value={voice.engine}
        onchange={(e) => chooseEngine(e.currentTarget.value as SpeechEngine)}
      >
        <option value="whisper">Whisper (on this Mac)</option>
        <option value="apple" disabled={status.appleSpeech === "unsupported"}>
          Apple speech recognition (on this Mac)
        </option>
      </select>
    </label>
    {#if voice.engine === "apple"}
      <p class="hint">
        Uses the speech model macOS keeps for Dictation, on this Mac only. If your language's model
        isn't installed, turn on Dictation for it in System Settings › Keyboard.
      </p>
      {#if status.appleSpeech === "not-determined"}
        <p class="notice warning row" role="status">
          macOS needs to allow speech recognition.
          <button type="button" onclick={allowSpeech}>Allow</button>
        </p>
      {:else if status.appleSpeech === "denied" || status.appleSpeech === "restricted"}
        <p class="notice danger" role="alert">
          Speech recognition is turned off for Local Chat. Turn it on in System Settings › Privacy
          &amp; Security › Speech Recognition, then come back here.
        </p>
      {/if}
    {/if}

    <label class="field">
      <span>Language</span>
      <input
        type="text"
        value={voice.language}
        onchange={(e) => update({ language: e.currentTarget.value.trim() })}
        spellcheck="false"
        autocomplete="off"
      />
    </label>
    <p class="hint">
      {#if voice.engine === "apple"}
        A code such as en, es, fr or pt-BR, or auto for your Mac's language.
      {:else}
        A code such as en, es or fr, or auto to detect it. English-only models need en.
      {/if}
    </p>

    {#if voice.engine === "whisper"}
      {#if !status.whisperBuiltIn}
        <p class="notice warning" role="status">
          This build of the app doesn't include Whisper, so dictation can't run.
        </p>
      {/if}

      {#if !modelReady}
        <p class="notice warning" role="status">
          Download the selected model before you try dictating.
        </p>
      {/if}

      <ul class="models">
        {#each status.models as m (m.id)}
          {@const p = progress[m.id]}
          {@const busy =
            status.downloading.includes(m.id) ||
            p?.phase === "downloading" ||
            p?.phase === "verifying"}
          <li>
            <label class="pick">
              <input
                type="radio"
                name="voice-model"
                checked={voice.model === m.id}
                onchange={() => update({ model: m.id })}
              />
              <span class="name">
                {m.label}
                <small>{m.megabytes} MB · {m.note}</small>
              </span>
            </label>
            {#if m.downloaded}
              <button type="button" onclick={() => remove(m.id, m.label)}>Delete</button>
            {:else if busy}
              <span class="pct" role="status">{percent(p)}</span>
            {:else}
              <button type="button" onclick={() => download(m.id)}>Download</button>
            {/if}
            {#if p?.phase === "failed" && p.error}
              <p class="notice danger" role="alert">{p.error}</p>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
  </fieldset>
{:else if !error}
  <p>Loading…</p>
{/if}

<style>
  .lede {
    max-width: var(--size-prose-max);
    color: var(--color-text-muted);
  }
  fieldset {
    margin: var(--space-6) var(--space-0);
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
  }
  legend {
    padding: var(--space-0) var(--space-2);
    font-weight: var(--font-weight-semibold);
  }
  .row {
    display: flex;
    align-items: center;
    gap: var(--space-2);
  }
  .field {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    max-width: var(--size-field-max);
    margin-top: var(--space-4);
  }
  .field span,
  .field label {
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
  }
  .record-row {
    display: flex;
    gap: var(--space-2);
  }
  .record-row input {
    flex: 1;
    min-width: var(--space-0);
  }
  .field.wide {
    max-width: none;
  }
  textarea {
    padding: var(--space-2) var(--space-3);
    font: inherit;
    color: var(--color-text);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    resize: vertical;
  }
  .hint {
    margin: var(--space-1) var(--space-0) var(--space-0);
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
  }
  .hint.ok {
    color: var(--color-success);
  }
  .notice {
    margin: var(--space-3) var(--space-0);
    padding: var(--space-2) var(--space-3);
    font-size: var(--font-size-sm);
    border-radius: var(--radius-md);
  }
  .notice.warning {
    color: var(--color-warning);
    background: var(--color-warning-subtle);
  }
  .notice.danger {
    color: var(--color-danger);
    background: var(--color-danger-subtle);
  }
  .models {
    margin: var(--space-4) var(--space-0) var(--space-0);
    padding: var(--space-0);
    list-style: none;
  }
  .models li {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    padding: var(--space-2) var(--space-0);
    border-top: var(--border-width) solid var(--color-border);
  }
  .pick {
    display: flex;
    align-items: flex-start;
    gap: var(--space-2);
  }
  .name small {
    display: block;
    color: var(--color-text-muted);
  }
  .pct {
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
  }
  .models li .notice {
    flex-basis: 100%;
  }
</style>
