<script lang="ts">
  import Button from "./ui/Button.svelte";
  import Notice from "./ui/Notice.svelte";
  import SettingRow from "./SettingRow.svelte";
  import SettingsCard from "./SettingsCard.svelte";
  import {
    getSettings,
    onModelProgress,
    saveSettings,
    voiceDeleteModel,
    voiceDownloadModel,
    voiceRequestPermission,
    voiceRequestAccessibility,
    voiceRequestSpeechPermission,
    voiceResetPermissions,
    voiceRestartApp,
    voiceStatus,
    type ModelProgress,
    type Settings,
    type SpeechEngine,
    type PillPosition,
    type TriggerKey,
    type VoiceStatus,
  } from "../lib/backend";
  import { createProvider } from "../lib/providerFactory";
  import { listsOwnModels, quickActionBlocker } from "../lib/replyTarget";
  import { href } from "../lib/router";
  import { createScope } from "../lib/scope";

  let settings = $state<Settings | null>(null);
  let status = $state<VoiceStatus | null>(null);
  let error = $state<string | null>(null);
  let progress = $state<Record<string, ModelProgress>>({});
  let actionText = $state("");

  const KEYS: Array<{ id: TriggerKey; label: string }> = [
    { id: "right-option", label: "Right Option" },
    { id: "right-command", label: "Right Command" },
    { id: "right-control", label: "Right Control" },
    { id: "fn", label: "Fn / Globe" },
  ];

  const PILL_POSITIONS: Array<{ id: PillPosition; label: string }> = [
    { id: "bottom-right", label: "Lower right" },
    { id: "bottom-left", label: "Lower left" },
    { id: "bottom-center", label: "Lower center" },
    { id: "top-right", label: "Upper right" },
    { id: "top-left", label: "Upper left" },
    { id: "top-center", label: "Upper center" },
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
    };
  });

  /** Saves a change; false (with the error shown) if it wasn't saved. */
  async function update(change: Partial<Settings["voice"]>): Promise<boolean> {
    if (!settings) return false;
    const next = $state.snapshot(settings) as Settings;
    next.voice = { ...next.voice, ...change };
    try {
      settings = await saveSettings(next);
      error = null;
      await refresh();
      return true;
    } catch (e) {
      error = String(e);
      return false;
    }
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
      (listsOwnModels(actionProvider) ? "the first model it lists" : "(no model chosen)");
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
    if (!p || triedModels.has(p.id) || !listsOwnModels(p)) return;
    triedModels.add(p.id);
    void listActionModels();
  });
  const modelReady = $derived(
    !!status && !!voice && status.models.some((m) => m.id === voice.model && m.downloaded),
  );
</script>

<h1 class="text-large-title">Voice</h1>
<p class="lede">
  {#if status?.command}
    Hold your dictation shortcut, speak, and let go.
  {:else}
    Hold a key anywhere on your Mac, speak, and let go.
  {/if}
  Your speech is turned into text on this computer and sent to a small quick action window, where you
  see the reply and approve anything it wants to do. Audio stays in memory: it is never saved or sent
  anywhere.
</p>

{#if error}
  <Notice tone="danger">{error}</Notice>
{/if}

{#if status && !status.supported && !status.command}
  <Notice tone="warning">Hold-to-talk works on macOS for now. Linux is next.</Notice>
{/if}

{#if voice && status}
  <SettingsCard title={status.command ? "Dictation" : "Hold to talk"}>
    <SettingRow
      id="voice-enabled"
      title={status.command ? "Turn on dictation" : "Turn on hold-to-talk"}
    >
      <input
        id="voice-enabled"
        type="checkbox"
        class="switch"
        checked={voice.enabled}
        disabled={!status.supported && !status.command}
        onchange={(e) => update({ enabled: e.currentTarget.checked })}
      />
    </SettingRow>
    {#if blocker}
      <div class="note-row">
        <p class="notice warning" role="status">
          {blocker}
          <a href={href({ name: "settings", section: "providers" })}>Open Models</a>
        </p>
      </div>
    {/if}
    {#if status.command}
      <div class="note-row">
        <p class="hint">
          On KDE, turn this on, then give <strong>Local Chat › Dictate</strong> a shortcut in System Settings
          › Keyboard › Shortcuts. Hold it to talk and let go to send, or tap it once to keep listening
          and tap again to send.
        </p>
        <p class="hint">
          On other desktops, give a shortcut the command <code>local-chat-trigger --dictate</code>.
          It can only be tapped: once to start and again to send.
        </p>
        {#if voice.enabled && status.error}
          <p class="notice warning" role="status">{status.error}</p>
        {/if}
      </div>
    {:else if voice.enabled}
      <div class="note-row">
        {#if status.error || !status.listenerRunning}
          <p class="notice warning" role="status">
            {status.error ??
              "macOS needs to allow Interfacer to see the trigger key before it can start."}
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
      </div>
    {/if}
    {#if !status.command}
      <SettingRow
        id="voice-key"
        title="Key to hold"
        description="Hold it to talk and let go to send. Or tap it once to keep listening, then tap again (or press Done) to send. Pressing another key while you hold it cancels."
      >
        <select
          id="voice-key"
          value={voice.triggerKey}
          onchange={(e) => update({ triggerKey: e.currentTarget.value as TriggerKey })}
        >
          {#each KEYS as k (k.id)}
            <option value={k.id}>{k.label}</option>
          {/each}
        </select>
      </SettingRow>
      <SettingRow
        id="voice-type-into"
        title="Type into the text field you're in"
        description="When a text box in another app has the cursor, what you say is typed there instead of opening the quick action chat. Password fields are skipped."
      >
        <input
          id="voice-type-into"
          type="checkbox"
          class="switch"
          checked={voice.typeIntoFields}
          onchange={(e) => update({ typeIntoFields: e.currentTarget.checked })}
        />
      </SettingRow>
      {#if voice.typeIntoFields}
        <SettingRow
          id="voice-pill-position"
          title="Dictation pill position"
          description="Where the small pill shows while you dictate into a field. You can also drag it to put it anywhere; it remembers the spot."
        >
          <select
            id="voice-pill-position"
            value={voice.pillPosition}
            onchange={(e) =>
              update({ pillPosition: e.currentTarget.value as PillPosition, pillSpot: null })}
          >
            {#each PILL_POSITIONS as p (p.id)}
              <option value={p.id}>{p.label}</option>
            {/each}
            {#if voice.pillPosition === "custom"}
              <option value="custom">Where you dragged it</option>
            {/if}
          </select>
        </SettingRow>
      {/if}
      {#if voice.enabled && voice.typeIntoFields && status.supported && !status.accessibility}
        <div class="note-row">
          <p class="notice warning" role="status">
            macOS needs to allow Interfacer under Accessibility to see which field you're in and
            type into it. Until then, the talk key always opens the quick action chat.
            <button type="button" onclick={allowAccessibility}>Allow…</button>
            <button type="button" onclick={refresh}>Check again</button>
          </p>
        </div>
      {/if}
    {/if}
    {#if status.supported}
      <div class="note-row">
        <details class="more" open={resetDone}>
          <summary>Troubleshooting</summary>
          <p class="hint">
            Does the talk key do nothing, even though Interfacer is allowed in System Settings?
            After an update macOS can keep an old entry that shows as on but no longer applies.
            <button type="button" onclick={fixPermissions}>Fix permissions</button>
          </p>
          {#if resetDone}
            <p class="notice warning" role="status">
              Allow Interfacer under Input Monitoring and Accessibility in the macOS prompts (or
              System Settings › Privacy &amp; Security), then restart it.
              <button type="button" onclick={() => void voiceRestartApp()}
                >Restart Interfacer</button
              >
            </p>
          {/if}
        </details>
      </div>
    {/if}
  </SettingsCard>

  <SettingsCard title="Quick action">
    <SettingRow
      id="voice-auto-send"
      title="Send voice messages automatically"
      description="Off: what you said goes in the message box so you can read or edit it, then press Send. On: it's sent as soon as you stop talking."
    >
      <input
        id="voice-auto-send"
        type="checkbox"
        class="switch"
        aria-describedby="voice-auto-send-description"
        checked={voice.autoSend}
        onchange={(e) => update({ autoSend: e.currentTarget.checked })}
      />
    </SettingRow>
    <SettingRow id="voice-provider" title="Provider">
      <select
        id="voice-provider"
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
    </SettingRow>
    {#if actionProvider}
      <SettingRow id="voice-model" title="Model">
        {#if (actionModels[actionProvider.id]?.length ?? 0) > 0}
          <select
            id="voice-model"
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
            id="voice-model"
            aria-label="Quick action model"
            value={voice.actionModel}
            placeholder={actionProvider.defaultModel || "Model id"}
            autocomplete="off"
            spellcheck="false"
            onchange={(e) => update({ actionModel: e.currentTarget.value.trim() })}
          />
        {/if}
        <Button size="sm" loading={listingModels} onclick={listActionModels}>
          {listingModels ? "Looking…" : "List models"}
        </Button>
      </SettingRow>
    {/if}
    <div class="note-row">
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
          Quick actions call tools, so pick a model that does it well. Small local models often
          don't; qwen3, llama3.1 and llama3.3 are good starting points, or use an API model or
          Claude Code.
        </p>
      {/if}
    </div>
    <SettingRow
      wide
      id="voice-action-prompt"
      title="What should the assistant know about you and your tools?"
      description={'Sent with every quick action, so it can pick the right tool. Quick actions are saved as ordinary chats, and "End chat" just closes the window.'}
    >
      <textarea
        id="voice-action-prompt"
        rows="4"
        bind:value={actionText}
        onchange={() => update({ actionPrompt: actionText })}
        placeholder="For example: I manage my projects and tasks in Taskly, so “create a task” means add one there."
        spellcheck="true"></textarea>
    </SettingRow>
  </SettingsCard>

  <SettingsCard title="Speech to text">
    <SettingRow id="voice-engine" title="Engine">
      <select
        id="voice-engine"
        value={voice.engine}
        onchange={(e) => chooseEngine(e.currentTarget.value as SpeechEngine)}
      >
        <option value="whisper">Whisper (on this Mac)</option>
        <option value="apple" disabled={status.appleSpeech === "unsupported"}>
          Apple speech recognition (on this Mac)
        </option>
      </select>
    </SettingRow>
    {#if voice.engine === "apple"}
      <div class="note-row">
        <p class="hint">
          Uses the speech model macOS keeps for Dictation, on this Mac only. If your language's
          model isn't installed, turn on Dictation for it in System Settings › Keyboard.
        </p>
        {#if status.appleSpeech === "not-determined"}
          <p class="notice warning row" role="status">
            macOS needs to allow speech recognition.
            <button type="button" onclick={allowSpeech}>Allow</button>
          </p>
        {:else if status.appleSpeech === "denied" || status.appleSpeech === "restricted"}
          <p class="notice danger" role="alert">
            Speech recognition is turned off for Interfacer. Turn it on in System Settings › Privacy
            &amp; Security › Speech Recognition, then come back here.
          </p>
        {/if}
      </div>
    {/if}
    <SettingRow
      id="voice-language"
      title="Language"
      description={voice.engine === "apple"
        ? "A code such as en, es, fr or pt-BR, or auto for your Mac's language."
        : "A code such as en, es or fr, or auto to detect it. English-only models need en."}
    >
      <input
        id="voice-language"
        type="text"
        value={voice.language}
        onchange={(e) => update({ language: e.currentTarget.value.trim() })}
        spellcheck="false"
        autocomplete="off"
      />
    </SettingRow>
    {#if voice.engine === "whisper"}
      {#if !status.whisperBuiltIn || !modelReady}
        <div class="note-row">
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
        </div>
      {/if}
      <SettingRow
        wide
        title="Model"
        titleId="voice-model-title"
        description="Pick the one to use, and download it first."
      >
        <ul class="models" role="radiogroup" aria-labelledby="voice-model-title">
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
                <Notice tone="danger">{p.error}</Notice>
              {/if}
            </li>
          {/each}
        </ul>
      </SettingRow>
    {/if}
  </SettingsCard>
{:else if !error}
  <p>Loading…</p>
{/if}

<style>
  .lede {
    max-width: var(--size-prose-max);
    color: var(--color-text-muted);
  }
  .row {
    display: flex;
    align-items: center;
    gap: var(--space-2);
  }
  .more {
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
  }
  .more summary {
    cursor: pointer;
  }
  .hint {
    margin: var(--space-1) var(--space-0) var(--space-0);
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
  }
  .hint.ok {
    color: var(--color-success);
  }
  .note-row {
    padding: var(--space-2) var(--space-4) var(--space-3);
  }
  .notice {
    margin: var(--space-2) var(--space-0) var(--space-0);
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
    margin: var(--space-0);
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
</style>
