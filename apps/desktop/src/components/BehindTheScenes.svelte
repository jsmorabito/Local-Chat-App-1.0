<script lang="ts">
  import { approxTokens, type Breakdown } from "../lib/behindTheScenes";

  // The Behind the scenes tab in the side panel: a read-only look at what the next message in this chat would send: the system prompt in
  // parts, the tools and their size, and the chat's own file. For finding out why a chat is slow
  // or doesn't know about something. Nothing here is sent or changed.
  interface Props {
    /** What would be sent; null while it is being read. */
    breakdown: Breakdown | null;
    /** Why it couldn't be read. */
    problem?: string | null;
    /** The chat file as it is on disk. */
    fileText: string;
    path: string;
    /** The provider and model the next message goes to. */
    target: string;
  }
  let { breakdown, problem = null, fileText, path, target }: Props = $props();

  type Tab = "prompt" | "tools" | "file";
  let tab = $state<Tab>("prompt");
  let copied = $state(false);

  const kb = (chars: number) => `${(chars / 1000).toFixed(1)}k`;

  function promptText(b: Breakdown): string {
    return b.parts.map((p) => `# ${p.label}\n\n${p.text}`).join("\n\n---\n\n");
  }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      copied = true;
      setTimeout(() => (copied = false), 1500);
    } catch {
      copied = false;
    }
  }
</script>

<div class="inspect">
  <p class="hint">
    What the next message in this chat would send to {target}. Older messages in a long chat may be
    shortened first; the sizes are rough.
  </p>
  {#if problem}
    <p class="problem" role="alert">{problem}</p>
  {:else if !breakdown}
    <p class="hint" role="status">Reading…</p>
  {:else}
    <dl class="totals">
      <div>
        <dt class="text-eyebrow">System prompt</dt>
        <dd>{kb(breakdown.systemChars)} characters</dd>
      </div>
      <div>
        <dt class="text-eyebrow">Tools</dt>
        <dd>{breakdown.tools.length} · {kb(breakdown.toolChars)} characters</dd>
      </div>
      <div>
        <dt class="text-eyebrow">Messages</dt>
        <dd>{breakdown.messageCount} · {kb(breakdown.messageChars)} characters</dd>
      </div>
      <div>
        <dt class="text-eyebrow">About</dt>
        <dd>{approxTokens(breakdown.totalChars).toLocaleString()} tokens</dd>
      </div>
    </dl>
    <div class="tabs" role="tablist" aria-label="Behind the scenes">
      {#each [["prompt", "System prompt"], ["tools", "Tools"], ["file", "Chat file"]] as [id, label] (id)}
        <button
          type="button"
          role="tab"
          aria-selected={tab === id}
          class:active={tab === id}
          onclick={() => (tab = id as Tab)}>{label}</button
        >
      {/each}
    </div>
    {#if tab === "prompt"}
      {#if breakdown.parts.length === 0}
        <p class="hint">
          No system prompt is sent. Add one in the chat's menu (System prompt…) or in Settings ›
          General.
        </p>
      {:else}
        {#each breakdown.parts as part (part.label)}
          <section>
            <h3>{part.label} <span class="size">{kb(part.text.length)}</span></h3>
            <pre>{part.text}</pre>
          </section>
        {/each}
        <div class="actions">
          <button type="button" onclick={() => copy(promptText(breakdown))}>
            {copied ? "Copied" : "Copy"}
          </button>
        </div>
      {/if}
    {:else if tab === "tools"}
      {#if breakdown.tools.length === 0}
        <p class="hint">No tools are sent to this model.</p>
      {:else}
        <p class="hint">
          {#if breakdown.tools.some((t) => t.name === "load_tools")}
            Connector tools are held back: the assistant loads one when it needs it, so only the
            app's own tools, the ones it has loaded and a short list of connectors are sent. Change
            it in Settings › General › Tools.
          {:else}
            Every tool's description is sent with every message, largest first. Settings › General ›
            Tools can hold connector tools back until they are needed.
          {/if}
        </p>
        <ul class="tools">
          {#each breakdown.tools as tool (tool.name)}
            <li><code>{tool.name}</code><span class="size">{kb(tool.chars)}</span></li>
          {/each}
        </ul>
      {/if}
    {:else}
      <section>
        <h3>{path}</h3>
        <pre>{fileText}</pre>
      </section>
      <div class="actions">
        <button type="button" onclick={() => copy(fileText)}>{copied ? "Copied" : "Copy"}</button>
      </div>
    {/if}
  {/if}
</div>

<style>
  .inspect {
    padding: var(--space-4);
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }
  .hint {
    margin: var(--space-0);
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
  }
  .problem {
    margin: var(--space-0);
    color: var(--color-danger);
  }
  .totals {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(var(--size-card-min), 1fr));
    gap: var(--space-2);
    margin: var(--space-0);
  }
  .totals div {
    padding: var(--space-2);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-sm);
  }
  dt {
    color: var(--color-text-muted);
  }
  dd {
    margin: var(--space-0);
  }
  .tabs {
    display: flex;
    gap: var(--space-1);
    border-bottom: var(--border-width) solid var(--color-border);
  }
  .tabs button {
    padding: var(--space-1) var(--space-3);
    font: inherit;
    color: var(--color-text-muted);
    background: none;
    border: none;
    border-bottom: var(--border-width-strong) solid transparent;
    cursor: pointer;
  }
  .tabs button.active {
    color: var(--color-text);
    border-bottom-color: var(--color-text);
  }
  h3 {
    margin: var(--space-0) var(--space-0) var(--space-1);
    font-size: var(--font-size-sm);
  }
  .size {
    font-weight: normal;
    color: var(--color-text-muted);
  }
  pre {
    margin: var(--space-0);
    padding: var(--space-2);
    overflow: auto;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    font-family: var(--font-mono);
    font-size: var(--font-size-xs);
    color: var(--color-text);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-sm);
  }
  .tools {
    margin: var(--space-0);
    padding: var(--space-0);
    list-style: none;
  }
  .tools li {
    display: flex;
    justify-content: space-between;
    padding: var(--space-1) var(--space-0);
    border-bottom: var(--border-width) solid var(--color-border);
  }
  .actions {
    display: flex;
    gap: var(--space-2);
  }
</style>
