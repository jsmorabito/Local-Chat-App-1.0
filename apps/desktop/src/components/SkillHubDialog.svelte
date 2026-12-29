<script lang="ts">
  // Add skills from GitHub (docs/decisions.md, "Skill hub and bundles"). Paste a repository or a
  // folder in one; it lists the skills there and copies nothing until you pick. A repository with
  // several skills is a bundle: pick them all. Read a skill before installing it: it is
  // instructions the assistant will follow.
  import Modal from "./Modal.svelte";
  import Button from "./ui/Button.svelte";
  import Notice from "./ui/Notice.svelte";
  import {
    skillHubFind,
    skillHubInstall,
    skillHubText,
    type HubFound,
    type ImportResult,
  } from "../lib/backend";

  let { onClose, onInstalled }: { onClose: () => void; onInstalled?: () => void } = $props();

  let input = $state("");
  /** What was looked up, so a refresh after installing asks for the same thing. */
  let listed = "";
  let finding = $state(false);
  let installing = $state(false);
  let error = $state<string | null>(null);
  let found = $state<HubFound | null>(null);
  let picked = $state<Record<string, boolean>>({});
  let results = $state<ImportResult[] | null>(null);
  /** SKILL.md text by skill path, for the ones whose preview is open. */
  let texts = $state<Record<string, string | { error: string }>>({});
  let open = $state<Record<string, boolean>>({});

  const free = $derived((found?.skills ?? []).filter((s) => !s.exists));
  const paths = $derived(free.filter((s) => picked[s.path]).map((s) => s.path));

  async function look(e: Event) {
    e.preventDefault();
    if (!input.trim()) return;
    finding = true;
    error = null;
    found = null;
    results = null;
    picked = {};
    texts = {};
    open = {};
    try {
      listed = input;
      found = await skillHubFind(listed);
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    } finally {
      finding = false;
    }
  }

  async function toggle(path: string) {
    open[path] = !open[path];
    const f = found;
    if (!open[path] || texts[path] !== undefined || !f) return;
    try {
      texts[path] = await skillHubText(f.repository, f.commit, path);
    } catch (err) {
      texts[path] = { error: err instanceof Error ? err.message : String(err) };
    }
  }

  async function install() {
    const f = found;
    if (!f) return;
    installing = true;
    error = null;
    try {
      results = await skillHubInstall(f, paths);
      picked = {};
      onInstalled?.();
    } catch (err) {
      error = `Couldn't install: ${err instanceof Error ? err.message : String(err)}`;
      installing = false;
      return;
    }
    // Look again, so what was installed shows as there. The install worked either way.
    try {
      found = await skillHubFind(listed);
    } catch {
      /* the results above still say what happened */
    } finally {
      installing = false;
    }
  }

  const size = (bytes: number) =>
    bytes < 1024 ? `${bytes} bytes` : `${Math.round(bytes / 1024)} KB`;
</script>

<Modal title="Add skills from GitHub" {onClose} wide>
  <div class="body">
    <form class="find" onsubmit={look}>
      <label>
        <span class="muted">A GitHub repository, or a folder in one</span>
        <input
          bind:value={input}
          placeholder="github.com/owner/repo/tree/main/skills"
          autocomplete="off"
          spellcheck="false"
        />
      </label>
      <Button type="submit" variant="primary" loading={finding} disabled={!input.trim()}
        >{finding ? "Looking…" : "Look"}</Button
      >
    </form>
    <p class="muted">
      GitHub sees your IP address and which repository you asked for, and nothing else is sent. Only
      public repositories on github.com work.
    </p>
    {#if error}
      <Notice tone="warning">{error}</Notice>
    {/if}
    {#if results}
      <section aria-label="What was installed">
        <h3 class="text-title">Installed</h3>
        <ul class="list">
          {#each results as r (r.id)}
            <li>
              <strong>{r.name || "(root)"}</strong>
              <span class="muted">{r.status}: {r.message}</span>
            </li>
          {/each}
        </ul>
      </section>
    {/if}
    {#if found}
      <section aria-label="Skills found">
        <h3 class="text-title">
          {found.skills.length === 1 ? "1 skill" : `${found.skills.length} skills`}
        </h3>
        <p class="muted">
          From {found.repository} at commit {found.commit.slice(0, 7)}. A skill is instructions the
          assistant will follow, so read it first. Installing copies files; it doesn't run anything,
          and a script in a skill still asks before it runs.
        </p>
        {#if found.unread > 0}
          <Notice tone="warning">
            {found.unread}
            {found.unread === 1 ? "skill" : "skills"} couldn't be read from GitHub and
            {found.unread === 1 ? "isn't" : "aren't"} listed. Look again in a while.
          </Notice>
        {/if}
        {#if found.more > 0}
          <p class="muted">{found.more} more aren't listed. Paste a folder link to see others.</p>
        {/if}
        {#if free.length > 1}
          <div class="selectall">
            <Button
              size="sm"
              onclick={() => {
                const all = paths.length < free.length;
                picked = Object.fromEntries(free.map((s) => [s.path, all]));
              }}>{paths.length < free.length ? "Select all" : "Select none"}</Button
            >
          </div>
        {/if}
        <ul class="list">
          {#each found.skills as s (s.path)}
            <li>
              <div class="row">
                <input
                  type="checkbox"
                  id={`hub-${s.path}`}
                  disabled={s.exists}
                  checked={!!picked[s.path]}
                  onchange={(e) => (picked[s.path] = e.currentTarget.checked)}
                />
                <div class="what">
                  <label for={`hub-${s.path}`}><strong>{s.name}</strong></label>
                  {#if s.description}<span class="muted">{s.description}</span>{/if}
                  {#if s.exists}
                    <span class="note text-meta"
                      >Skipped: a skill with this name is already there.</span
                    >
                  {:else}
                    <span class="note text-meta"
                      >Copies {s.files} {s.files === 1 ? "file" : "files"}, {size(s.bytes)}.</span
                    >
                  {/if}
                  {#if s.scripts}
                    <span class="note warn text-meta"
                      >Includes scripts. Copying doesn't run them, and running one asks first.</span
                    >
                  {/if}
                  {#if s.skipped.length > 0}
                    <span class="note text-meta">Left out: {s.skipped.join(", ")}</span>
                  {/if}
                  <Button size="sm" aria-expanded={!!open[s.path]} onclick={() => toggle(s.path)}
                    >{open[s.path] ? "Hide SKILL.md" : "Show SKILL.md"}</Button
                  >
                  {#if open[s.path]}
                    {@const t = texts[s.path]}
                    {#if t === undefined}
                      <span class="muted">Loading…</span>
                    {:else if typeof t === "string"}
                      <pre aria-label={`SKILL.md of ${s.name}`}>{t}</pre>
                    {:else}
                      <span class="note warn text-meta">{t.error}</span>
                    {/if}
                  {/if}
                </div>
              </div>
            </li>
          {/each}
        </ul>
        <div class="actions">
          <Button
            variant="primary"
            disabled={paths.length === 0}
            loading={installing}
            onclick={install}
          >
            {paths.length === 0
              ? "Install"
              : `Install ${paths.length} ${paths.length === 1 ? "skill" : "skills"}`}
          </Button>
        </div>
      </section>
    {/if}
  </div>
</Modal>

<style>
  .body {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }
  h3 {
    margin: var(--space-0) var(--space-0) var(--space-1);
  }
  p {
    margin: var(--space-0);
  }
  .find {
    display: flex;
    align-items: flex-end;
    gap: var(--space-2);
  }
  .find label {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: var(--space-1);
  }
  .find input {
    padding: var(--space-1) var(--space-2);
    font: inherit;
    color: var(--color-text);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-sm);
  }
  .muted {
    color: var(--color-text-muted);
    font-size: var(--font-size-sm);
  }
  .list {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    margin: var(--space-2) var(--space-0);
    padding: var(--space-0);
    list-style: none;
  }
  .row {
    display: flex;
    align-items: flex-start;
    gap: var(--space-2);
  }
  .what {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--space-1);
    min-width: var(--space-0);
  }
  .note {
    color: var(--color-text-muted);
  }
  .note.warn {
    color: var(--color-warning);
  }
  pre {
    align-self: stretch;
    margin: var(--space-0);
    padding: var(--space-2);
    max-height: var(--size-composer-max);
    overflow: auto;
    font-size: var(--font-size-xs);
    color: var(--color-code-text);
    background: var(--color-code-bg);
    border-radius: var(--radius-sm);
    white-space: pre-wrap;
  }
  .selectall,
  .actions {
    display: flex;
    justify-content: flex-end;
  }
</style>
