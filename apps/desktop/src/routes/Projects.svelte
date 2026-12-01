<script lang="ts">
  // Projects (task 8.2b, chat-format.md §7): every project in every library; create one; edit
  // its name, description, shared instructions and reference files. The files are the
  // plugin's PROJECT.md, so Obsidian sees the same projects.
  import {
    chatLibraries,
    getSettings,
    listChats,
    listLibraryNotes,
    type Library,
  } from "../lib/backend";
  import { toItem, type SidebarItem } from "../lib/chatList";
  import { createChatFile } from "../lib/chats";
  import { chatProject } from "../lib/projectContext";
  import { href } from "../lib/router";
  import { createProject, loadProjects, saveProject, type LoadedProject } from "../lib/projects";

  interface Props {
    /** `<library id>/<project folder>` of the open project. */
    project?: string;
  }
  let { project: openKey }: Props = $props();

  let projects = $state<LoadedProject[]>([]);
  let folders = $state(new Map<string, string>());
  let problems = $state<string[]>([]);
  let libraries = $state<Library[]>([]);
  let loaded = $state(false);
  let error = $state<string | null>(null);
  let notice = $state<string | null>(null);

  const keyOf = (p: LoadedProject) => `${p.libraryId}/${p.folder}`;
  const open = $derived(projects.find((p) => keyOf(p) === openKey));

  let chats = $state<SidebarItem[]>([]);

  async function reload() {
    try {
      const [list, s, chatList] = await Promise.all([
        loadProjects(),
        getSettings(),
        listChats().catch(() => ({ chats: [], problems: [] })),
      ]);
      chats = chatList.chats.map(toItem).filter((c) => !c.unreadable);
      projects = list.projects;
      folders = list.projectsFolders;
      problems = list.problems;
      // Projects live beside chats, in chat folders.
      libraries = chatLibraries(s.settings.libraries);
      error = null;
    } catch (e) {
      error = `Couldn't load projects: ${String(e)}`;
    } finally {
      loaded = true;
    }
  }
  $effect(() => {
    void reload();
  });

  // ── Creating ──────────────────────────────────────────────────────────────────────────
  let newName = $state("");
  let newDescription = $state("");
  let newLibrary = $state("");
  let creating = $state(false);
  $effect(() => {
    if (!newLibrary && libraries.length > 0) newLibrary = libraries[0]!.id;
  });

  async function create(e: SubmitEvent) {
    e.preventDefault();
    if (!newName.trim() || !newLibrary) return;
    creating = true;
    try {
      const made = await createProject(
        newLibrary,
        folders.get(newLibrary) ?? "Projects",
        newName,
        newDescription,
      );
      newName = "";
      newDescription = "";
      await reload();
      location.hash = href({ name: "projects", project: `${newLibrary}/${made.folder}` });
    } catch (e) {
      error = `Couldn't create the project: ${String(e)}`;
    } finally {
      creating = false;
    }
  }

  // ── Editing ───────────────────────────────────────────────────────────────────────────
  let form = $state({ name: "", description: "", instructions: "" });
  let formFor: string | null = null;
  $effect(() => {
    if (!open || formFor === keyOf(open)) return;
    formFor = keyOf(open);
    form = { name: open.name, description: open.description, instructions: open.instructions };
  });
  // A notice is about the project it was shown for.
  $effect(() => {
    void openKey;
    notice = null;
  });
  const dirty = $derived(
    !!open &&
      (form.name !== open.name ||
        form.description !== open.description ||
        form.instructions !== open.instructions),
  );
  let saving = $state(false);

  async function save(changes: Partial<LoadedProject>) {
    if (!open) return;
    saving = true;
    try {
      const r = await saveProject(open, changes);
      if (r.status === "conflict") {
        notice =
          "This project was changed outside Local Chat. It has been reloaded; make your change again.";
        formFor = null;
        await reload();
        return;
      }
      projects = projects.map((p) => (keyOf(p) === keyOf(r.project) ? r.project : p));
      notice = null;
    } catch (e) {
      error = `Couldn't save the project: ${String(e)}`;
    } finally {
      saving = false;
    }
  }

  function saveForm(e: SubmitEvent) {
    e.preventDefault();
    if (!form.name.trim()) {
      error = "A project needs a name.";
      return;
    }
    error = null;
    void save({
      name: form.name.trim(),
      description: form.description.trim(),
      instructions: form.instructions,
    });
  }

  // ── Chats ─────────────────────────────────────────────────────────────────────────────
  const members = $derived(
    open
      ? chats
          .filter(
            (c) =>
              chatProject(
                {
                  ...(c.projectId ? { projectId: c.projectId } : {}),
                  ...(c.projectName ? { project: c.projectName } : {}),
                },
                c.libraryId,
                c.path,
                projects,
              ) === open,
          )
          .sort((a, b) => b.updated - a.updated)
      : [],
  );
  let starting = $state(false);

  /** A new chat in the project's `chats/` folder, joined by id (a plugin project gets one now). */
  async function newChat() {
    if (!open) return;
    starting = true;
    try {
      let p = open;
      if (!p.id) {
        const r = await saveProject(p, {});
        if (r.status === "conflict") {
          notice = "This project was changed outside Local Chat. It has been reloaded; try again.";
          await reload();
          return;
        }
        p = r.project;
        projects = projects.map((x) => (keyOf(x) === keyOf(p) ? p : x));
      }
      const chat = await createChatFile(p.libraryId, {
        folder: `${p.folder}/chats`,
        project: { id: p.id!, name: p.name },
      });
      location.hash = href({ name: "chat", chatId: `${chat.ref.libraryId}/${chat.ref.path}` });
    } catch (e) {
      error = `Couldn't start a chat: ${String(e)}`;
    } finally {
      starting = false;
    }
  }

  // ── Reference files ───────────────────────────────────────────────────────────────────
  let notes = $state<string[]>([]);
  let notesFor: string | null = null;
  let pick = $state("");
  $effect(() => {
    if (!open || notesFor === open.libraryId) return;
    const lib = open.libraryId;
    notesFor = lib;
    listLibraryNotes(lib)
      .then((list) => (notes = list))
      .catch(() => (notes = []));
  });
  const choices = $derived(notes.filter((n) => !open?.pinnedNotes.includes(n)));

  function addReference(e: SubmitEvent) {
    e.preventDefault();
    if (!open) return;
    const path = pick.trim();
    if (!path) return;
    if (!notes.includes(path)) {
      error = `There's no note called “${path}” in ${open.libraryLabel}.`;
      return;
    }
    error = null;
    pick = "";
    void save({ pinnedNotes: [...open.pinnedNotes, path] });
  }

  function removeReference(path: string) {
    if (!open) return;
    void save({ pinnedNotes: open.pinnedNotes.filter((p) => p !== path) });
  }
</script>

<main class="projects">
  <h1>Projects</h1>
  <p class="hint">
    A project shares instructions and reference files with every chat in it. Projects are folders
    with a <code>PROJECT.md</code>, the same ones the Obsidian plugin uses.
  </p>
  {#if error}<p class="notice danger" role="alert">{error}</p>{/if}
  {#each problems as problem, i (i)}
    <p class="notice warning" role="status">{problem}</p>
  {/each}

  <div class="layout">
    <section aria-label="All projects">
      {#if loaded && projects.length === 0}
        <p class="hint">No projects yet.</p>
      {/if}
      <ul class="list">
        {#each projects as p (keyOf(p))}
          <li>
            <a
              href={href({ name: "projects", project: keyOf(p) })}
              aria-current={keyOf(p) === openKey ? "page" : undefined}
            >
              <span class="name">{p.name}</span>
              <span class="where">{p.libraryLabel}</span>
            </a>
          </li>
        {/each}
      </ul>

      <form class="card" onsubmit={create} aria-label="New project">
        <h2>New project</h2>
        {#if libraries.length === 0 && loaded}
          <p class="hint">
            Add a chat folder in <a href={href({ name: "settings", section: "libraries" })}
              >Settings › Libraries</a
            > first.
          </p>
        {:else}
          <label>
            <span>Name</span>
            <input bind:value={newName} maxlength="120" required />
          </label>
          <label>
            <span>Description</span>
            <input bind:value={newDescription} maxlength="300" />
          </label>
          {#if libraries.length > 1}
            <label>
              <span>Library</span>
              <select bind:value={newLibrary}>
                {#each libraries as lib (lib.id)}
                  <option value={lib.id}>{lib.label}</option>
                {/each}
              </select>
            </label>
          {/if}
          <button type="submit" disabled={creating || !newName.trim()}>Create project</button>
        {/if}
      </form>
    </section>

    {#if open}
      <section class="detail" aria-label={`Project ${open.name}`}>
        {#if notice}<p class="notice warning" role="status">{notice}</p>{/if}
        <form class="card" onsubmit={saveForm}>
          <label>
            <span>Name</span>
            <input bind:value={form.name} maxlength="120" />
          </label>
          <label>
            <span>Description</span>
            <input bind:value={form.description} maxlength="300" />
          </label>
          <label>
            <span>Shared instructions</span>
            <textarea bind:value={form.instructions} rows="8"></textarea>
          </label>
          <p class="hint">
            Sent before each chat's own system prompt, in every chat in this project.
          </p>
          <button type="submit" disabled={!dirty || saving}>Save</button>
        </form>

        <div class="card">
          <h2>Chats</h2>
          {#if members.length > 0}
            <ul class="chats" aria-label="Chats in this project">
              {#each members as c (c.key)}
                <li>
                  <a href={href({ name: "chat", chatId: c.key })}>{c.title}</a>
                  {#if c.libraryId !== open.libraryId}<span class="where">{c.libraryLabel}</span
                    >{/if}
                </li>
              {/each}
            </ul>
          {:else}
            <p class="hint">No chats in this project yet.</p>
          {/if}
          <button type="button" disabled={starting} onclick={newChat}
            >New chat in this project</button
          >
        </div>

        <div class="card">
          <h2>Reference files</h2>
          <p class="hint">
            Notes from {open.libraryLabel} sent with every message in this project's chats.
          </p>
          {#if open.pinnedNotes.length > 0}
            <ul class="refs" aria-label="Reference files">
              {#each open.pinnedNotes as path (path)}
                <li>
                  <code>{path}</code>
                  <button
                    type="button"
                    class="secondary"
                    disabled={saving}
                    onclick={() => removeReference(path)}>Remove</button
                  >
                </li>
              {/each}
            </ul>
          {/if}
          <form class="add" onsubmit={addReference}>
            <label>
              <span class="visually-hidden">Note to add</span>
              <input
                bind:value={pick}
                list="project-notes"
                placeholder="Notes/Some note.md"
                aria-label="Note to add"
              />
            </label>
            <datalist id="project-notes">
              {#each choices as n (n)}
                <option value={n}></option>
              {/each}
            </datalist>
            <button type="submit" disabled={saving || !pick.trim()}>Add</button>
          </form>
        </div>
        <p class="hint where">Stored in {open.libraryLabel}: <code>{open.path}</code></p>
      </section>
    {:else if openKey && loaded}
      <section class="detail">
        <p class="hint">That project wasn't found. It may have been moved or deleted.</p>
      </section>
    {/if}
  </div>
</main>

<style>
  .projects {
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
    display: flex;
    justify-content: space-between;
    gap: var(--space-2);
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
  .detail {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }
  .card {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    padding: var(--space-3) var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
  }
  label {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    font-size: var(--font-size-sm);
    font-weight: var(--font-weight-medium);
  }
  input,
  select,
  textarea {
    padding: var(--space-1) var(--space-2);
    font: inherit;
    font-weight: var(--font-weight-regular);
    color: var(--color-text);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-sm);
  }
  textarea {
    resize: vertical;
    line-height: var(--line-height-normal);
  }
  .chats {
    list-style: none;
    margin: var(--space-0);
    padding: var(--space-0);
    display: grid;
    gap: var(--space-1);
  }
  .chats a {
    color: var(--color-accent);
    text-decoration: none;
  }
  .refs {
    list-style: none;
    margin: var(--space-0);
    padding: var(--space-0);
    display: grid;
    gap: var(--space-2);
  }
  .refs li {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
  }
  code {
    font-family: var(--font-mono);
    font-size: var(--font-size-xs);
  }
  .add {
    display: flex;
    gap: var(--space-2);
  }
  .add label {
    flex: 1;
  }
  button {
    align-self: flex-start;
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
    background: transparent;
    border: var(--border-width) solid var(--color-border);
  }
  .notice {
    padding: var(--space-2) var(--space-3);
    border-radius: var(--radius-md);
    font-size: var(--font-size-sm);
  }
  .notice.warning {
    color: var(--color-warning);
    background: var(--color-warning-subtle);
  }
  .notice.danger {
    color: var(--color-danger);
    background: var(--color-danger-subtle);
  }
  .visually-hidden {
    position: absolute;
    width: var(--border-width);
    height: var(--border-width);
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
</style>
