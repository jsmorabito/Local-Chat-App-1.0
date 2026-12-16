<script lang="ts">
  // Skills: the folders with a SKILL.md in your libraries (`Skills/`, `.agents/skills`, `.claude/skills`).
  // The agent folder's skills come first. The model reads them with the read_skill tool; here you
  // can read them too. Skills are plain files, so you add one by putting a folder there.
  import Markdown from "../components/Markdown.svelte";
  import SkillSource from "../components/SkillSource.svelte";
  import {
    getSettings,
    listSkills,
    readSkill,
    readSkillFile,
    type Library,
    type SkillInfo,
  } from "../lib/backend";
  import { agentLibrary } from "../lib/agentFolder";
  import { href } from "../lib/router";

  interface Props {
    /** `<library id>/<skill folder>` of the open skill. */
    skill?: string;
  }
  let { skill: openKey }: Props = $props();

  type Entry = SkillInfo & { library: Library; agent: boolean };

  let entries = $state<Entry[]>([]);
  let loaded = $state(false);
  let error = $state<string | null>(null);
  let agentLabel = $state<string | null>(null);

  const keyOf = (e: Entry) => `${e.library.id}/${e.folder}`;
  const open = $derived(entries.find((e) => keyOf(e) === openKey));

  async function load() {
    try {
      const { settings } = await getSettings();
      const agent = agentLibrary(settings);
      agentLabel = agent?.label ?? null;
      const found: Entry[] = [];
      const failed: string[] = [];
      await Promise.all(
        settings.libraries.map(async (library) => {
          try {
            for (const s of await listSkills(library.id))
              found.push({ ...s, library, agent: library.id === agent?.id });
          } catch (e) {
            failed.push(`${library.label}: ${e}`);
          }
        }),
      );
      found.sort(
        (a, b) =>
          Number(b.agent) - Number(a.agent) ||
          a.library.label.localeCompare(b.library.label) ||
          a.name.localeCompare(b.name),
      );
      entries = found;
      error = failed.length ? failed.join("\n") : null;
    } catch (e) {
      error = String(e);
    } finally {
      loaded = true;
    }
  }
  $effect(() => {
    void load();
  });

  /** The open skill's text, its other files, and the file shown instead when one is picked. */
  let body = $state<{ text: string; truncated: boolean; files: string[] } | null>(null);
  let file = $state<string | null>(null);
  let fileText = $state<{ text: string; truncated: boolean } | null>(null);
  let readError = $state<string | null>(null);

  $effect(() => {
    const e = open;
    body = null;
    file = null;
    fileText = null;
    readError = null;
    if (!e) return;
    let stale = false;
    readSkill(e.library.id, e.folder)
      .then((b) => {
        if (!stale) body = b;
      })
      .catch((err) => {
        if (!stale) readError = String(err);
      });
    return () => {
      stale = true;
    };
  });

  async function showFile(path: string | null) {
    const e = open;
    file = path;
    fileText = null;
    readError = null;
    if (!e || !path) return;
    try {
      const text = await readSkillFile(e.library.id, e.folder, path);
      if (file === path) fileText = text;
    } catch (err) {
      if (file === path) readError = String(err);
    }
  }

  const isMarkdown = (path: string) => /\.(md|markdown)$/i.test(path);
</script>

<main class="skills">
  <h1>Skills</h1>
  <p class="hint">
    A skill is a folder with a <code>SKILL.md</code> that tells a model how to do one kind of task.
    Interfacer lists the ones in a library's <code>Skills</code> folder (also
    <code>.agents/skills</code>
    and <code>.claude/skills</code>), and any model reads them with the <code>read_skill</code>
    tool.
    {#if agentLabel}Your agent folder, {agentLabel}, comes first.{/if}
  </p>
  {#if error}<p class="notice" role="alert">{error}</p>{/if}

  <div class="layout">
    <section aria-label="All skills">
      {#if loaded && entries.length === 0}
        <p class="hint">
          No skills yet. Add a folder with a SKILL.md to a library's Skills folder.
        </p>
      {/if}
      <ul class="list">
        {#each entries as e (keyOf(e))}
          <li>
            <a
              href={href({ name: "skills", skill: keyOf(e) })}
              aria-current={keyOf(e) === openKey ? "page" : undefined}
            >
              <span class="name">{e.name}</span>
              <span class="where">{e.library.label}</span>
              {#if e.description}<span class="desc">{e.description}</span>{/if}
            </a>
          </li>
        {/each}
      </ul>
    </section>

    <section aria-label="Skill" class="detail">
      {#if open}
        <h2>{open.name}</h2>
        <p class="hint">{open.library.label} · {open.folder}</p>
        {#if open.folder.startsWith("Skills/")}
          <SkillSource
            library={open.library.id}
            folder={open.folder.slice("Skills/".length)}
            onUpdated={() => void load()}
          />
        {/if}
        {#if readError}<p class="notice" role="alert">{readError}</p>{/if}
        {#if body}
          {#if body.files.length > 0}
            <div class="files" role="group" aria-label="Files in this skill">
              <button type="button" aria-pressed={file === null} onclick={() => showFile(null)}
                >SKILL.md</button
              >
              {#each body.files as f (f)}
                <button type="button" aria-pressed={file === f} onclick={() => showFile(f)}
                  >{f}</button
                >
              {/each}
            </div>
          {/if}
          <div class="text">
            {#if file === null}
              <Markdown text={body.text} />
              {#if body.truncated}<p class="hint">Only the start is shown.</p>{/if}
            {:else if fileText}
              {#if isMarkdown(file)}
                <Markdown text={fileText.text} />
              {:else}
                <pre>{fileText.text}</pre>
              {/if}
              {#if fileText.truncated}<p class="hint">Only the start is shown.</p>{/if}
            {/if}
          </div>
        {/if}
      {:else if openKey && loaded}
        <p class="hint">That skill isn't in your libraries any more.</p>
      {:else if loaded && entries.length > 0}
        <p class="hint">Pick a skill to read it.</p>
      {/if}
    </section>
  </div>
</main>

<style>
  .skills {
    padding: var(--space-8);
    padding-top: calc(var(--size-titlebar) + var(--space-8));
    overflow-y: auto;
  }
  h1 {
    margin-top: var(--space-0);
    font-size: var(--font-size-xl);
    font-weight: var(--font-weight-semibold);
  }
  h2 {
    margin: var(--space-0);
    font-size: var(--font-size-md);
    font-weight: var(--font-weight-semibold);
  }
  .hint {
    color: var(--color-text-muted);
    font-size: var(--font-size-sm);
  }
  .notice {
    color: var(--color-danger);
    white-space: pre-line;
  }
  .layout {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 2fr);
    gap: var(--space-6);
    max-width: var(--size-content-max);
  }
  .list {
    list-style: none;
    margin: var(--space-0) var(--space-0) var(--space-4);
    padding: var(--space-0);
  }
  .list a {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: var(--space-1) var(--space-2);
    padding: var(--space-1) var(--space-2);
    border-radius: var(--radius-sm);
    color: var(--color-text);
    text-decoration: none;
  }
  .list a[aria-current="page"] {
    background: var(--color-accent-subtle);
  }
  .where {
    font-size: var(--font-size-xs);
    color: var(--color-text-muted);
  }
  .desc {
    grid-column: 1 / -1;
    font-size: var(--font-size-xs);
    color: var(--color-text-muted);
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .detail {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-width: var(--space-0);
  }
  .files {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-1);
  }
  .files button {
    font-size: var(--font-size-xs);
  }
  .files button[aria-pressed="true"] {
    background: var(--color-accent-subtle);
  }
  .text pre {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    font-family: var(--font-mono);
    font-size: var(--font-size-sm);
  }
</style>
