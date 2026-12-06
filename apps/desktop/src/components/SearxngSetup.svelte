<script lang="ts">
  // Gets web search working: tests the SearXNG address, and when it doesn't answer offers to run
  // SearXNG in Docker for the user (D22). Used in Settings and, as a card, in a chat whose
  // search failed. Nothing runs until the user presses the button.
  import {
    openLink,
    searxngDockerStatus,
    setUpSearxngDocker,
    testSearxng,
    type DockerStatus,
    type SearxngProbe,
    type Settings,
  } from "../lib/backend";

  interface Props {
    /** The saved address; testing again when it changes. */
    url: string;
    /** In a chat: a card with a title, shown where a search just failed. */
    card?: boolean;
    /** Settings after "Set up with Docker" saved a new address. */
    onsettings?: (settings: Settings) => void;
  }
  let { url, card = false, onsettings }: Props = $props();

  let probe = $state<SearxngProbe | null>(null);
  let docker = $state<DockerStatus | null>(null);
  let testing = $state(false);
  let settingUp = $state(false);
  let problem = $state<string | null>(null);

  async function test() {
    testing = true;
    problem = null;
    try {
      probe = await testSearxng();
      if (probe.state !== "ok") docker = await searxngDockerStatus();
    } catch (e) {
      probe = { state: "error", message: String(e) };
    } finally {
      testing = false;
    }
  }

  $effect(() => {
    void url;
    void test();
  });

  async function setUp() {
    settingUp = true;
    problem = null;
    try {
      const updated = await setUpSearxngDocker();
      onsettings?.(updated);
      await test();
    } catch (e) {
      problem = String(e);
      docker = await searxngDockerStatus().catch(() => docker);
    } finally {
      settingUp = false;
    }
  }

  const failed = $derived(probe !== null && probe.state !== "ok");
  // Docker is there, and either running or something Local Chat can start.
  const canGo = $derived(
    docker?.docker === "ready" || (docker?.docker === "not-running" && docker.canLaunch),
  );
  const startLabel = $derived(
    docker?.container === "none" || docker?.container === undefined
      ? "Set up search"
      : "Start search",
  );
</script>

<div class="setup" class:card>
  {#if card}<p class="title">Web search isn't set up yet</p>{/if}
  <div class="status" role="status">
    {#if testing || settingUp}
      <span class="dot wait" aria-hidden="true"></span>
      <span
        >{settingUp
          ? "Setting up SearXNG. The first time this downloads about 100 MB…"
          : "Testing…"}</span
      >
    {:else if probe?.state === "ok"}
      <span class="dot ok" aria-hidden="true"></span>
      <span>{card ? "Search works now. Ask again." : probe.message}</span>
    {:else if probe && !card}
      <span class="dot bad" aria-hidden="true"></span>
      <span>{probe.message}</span>
    {/if}
    {#if !card}
      <button type="button" class="secondary" onclick={test} disabled={testing || settingUp}
        >Test</button
      >
    {/if}
  </div>
  {#if failed && !testing && !settingUp}
    {#if card}
      <p class="plain">
        I couldn't search the web because the search helper isn't running on this computer.
      </p>
    {/if}
    {#if canGo}
      <div class="action">
        <button type="button" onclick={setUp}>{startLabel}</button>
        <span class="hint"
          >Local Chat starts Docker if needed and runs a private search engine on this computer. The
          first time takes a minute or two.</span
        >
      </div>
    {:else if docker?.docker === "not-running"}
      <p class="hint">
        Open Docker Desktop, then
        <button type="button" class="link" onclick={test}>try again</button>.
      </p>
    {:else if docker}
      <div class="action">
        <button
          type="button"
          onclick={() => openLink("https://www.docker.com/products/docker-desktop/")}
          >Get Docker Desktop</button
        >
        <span class="hint">Search needs Docker, a free app. Local Chat sets up the rest.</span>
      </div>
    {/if}
    {#if !card && docker && !canGo}
      <details class="manual">
        <summary>Run it yourself</summary>
        <p class="hint">
          Any SearXNG works if its <code>settings.yml</code> lists <code>json</code> under
          <code>search.formats</code>. With Docker:
        </p>
        <pre><code>docker run -d --name searxng -p 127.0.0.1:8080:8080 searxng/searxng</code></pre>
      </details>
    {/if}
  {/if}
  {#if card && probe && probe.state !== "ok" && !testing && !settingUp}
    <details class="manual">
      <summary>Details</summary>
      <p class="hint">{probe.message}</p>
    </details>
  {/if}
  {#if problem}<p class="problem" role="alert">{problem}</p>{/if}
</div>

<style>
  .setup {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    font-size: var(--font-size-sm);
  }
  .setup.card {
    margin: var(--space-2) var(--space-0);
    padding: var(--space-3) var(--space-4);
    max-width: var(--size-prose-max);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-sm);
  }
  .title {
    margin: var(--space-0);
    font-weight: var(--font-weight-semibold);
  }
  .status {
    display: flex;
    align-items: center;
    gap: var(--space-2);
  }
  .status button {
    margin-left: auto;
  }
  .dot {
    flex: none;
    width: var(--space-2);
    height: var(--space-2);
    border-radius: var(--radius-full);
    background: var(--color-text-faint);
  }
  .dot.ok {
    background: var(--color-success);
  }
  .dot.bad {
    background: var(--color-danger);
  }
  .action {
    display: flex;
    align-items: center;
    gap: var(--space-3);
  }
  .plain {
    margin: var(--space-0);
  }
  .hint {
    margin: var(--space-0);
    color: var(--color-text-muted);
  }
  .problem {
    margin: var(--space-0);
    color: var(--color-danger);
  }
  .link {
    padding: var(--space-0);
    color: var(--color-accent);
    background: none;
    border: none;
    text-decoration: underline;
    cursor: pointer;
  }
  .manual summary {
    cursor: pointer;
    color: var(--color-text-muted);
  }
  pre {
    margin: var(--space-1) var(--space-0);
    padding: var(--space-2) var(--space-3);
    overflow-x: auto;
    background: var(--color-code-bg);
    color: var(--color-code-text);
    border-radius: var(--radius-md);
    font-family: var(--font-mono);
    font-size: var(--font-size-xs);
  }
</style>
