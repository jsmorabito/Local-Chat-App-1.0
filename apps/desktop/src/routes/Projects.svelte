<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import { parseProject } from "@local-chat/chat-format";
  import Modal from "../components/Modal.svelte";
  import ProjectArtifacts from "../components/ProjectArtifacts.svelte";
  import ProjectIssues from "../components/ProjectIssues.svelte";
  import ProjectResources from "../components/ProjectResources.svelte";
  import Badge from "../components/ui/Badge.svelte";
  import Button from "../components/ui/Button.svelte";
  import EmptyState from "../components/ui/EmptyState.svelte";
  import Notice from "../components/ui/Notice.svelte";
  import Spinner from "../components/ui/Spinner.svelte";
  import SegmentedControl from "../components/ui/SegmentedControl.svelte";
  import Select from "../components/ui/Select.svelte";
  import TextField from "../components/ui/TextField.svelte";
  // Projects (task 8.2b, chat-format.md §7): every project in every library; create one; edit
  // its name, description, shared instructions and reference files. The files are the
  // plugin's PROJECT.md, so Obsidian sees the same projects.
  import {
    chatLibraries,
    pickConnectionFolder,
    getSettings,
    listChats,
    listLibraryNotes,
    openProjectFile,
    type Library,
  } from "../lib/backend";
  import { toItem, type SidebarItem } from "../lib/chatList";
  import { createChatFile } from "../lib/chats";
  import { chatProject } from "../lib/projectContext";
  import { issueLinksFor } from "../lib/projectSummary";
  import { openChosen, codeChats, setCodeChatMark, watchCodeChats } from "../lib/codeChats.svelte";
  import { codeProjectId, FOLDER_MARK, repoOf } from "../lib/sidebarGroups";
  import Icon from "../components/Icon.svelte";
  import { href } from "../lib/router";
  import {
    createProject,
    ensureProjectId,
    loadProjects,
    saveProject,
    type LoadedProject,
  } from "../lib/projects";
  import {
    STATUSES,
    loadTaskProjects,
    loadTaskTeams,
    showTargetDate,
    vaultStatus,
    type ProjectStatus,
    type TaskProject,
    type TaskProjects,
    type TaskTeams,
  } from "../lib/taskApp";
  import { isLinear } from "../lib/taskList";
  import { loadIssueSources, repoName, type IssueSources } from "../lib/projectIssues";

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
  // Code chats you added to a project are listed with its chats, when they are turned on.
  let showCode = $state(false);
  $effect(() => {
    if (showCode) return watchCodeChats();
  });
  let error = $state<string | null>(null);
  let notice = $state<string | null>(null);

  const keyOf = (p: LoadedProject) => `${p.libraryId}/${p.folder}`;
  const open = $derived(projects.find((p) => keyOf(p) === openKey));

  let chats = $state<SidebarItem[]>([]);

  let task = $state<TaskProjects>({ connection: null, connections: [], projects: [] });
  let teams = $state<TaskTeams>({ teams: [] });
  let sources = $state<IssueSources>({ github: [], linear: [] });
  // Until these have answered, a link can't be called missing.
  let answered = $state({ sources: false, teams: false, task: false });
  async function reload() {
    void loadIssueSources().then((s) => {
      sources = s;
      answered.sources = true;
    });
    void loadTaskTeams()
      .then((t) => (teams = t))
      .catch(() => (teams = { teams: [] }))
      .finally(() => (answered.teams = true));
    // The task app is slower and optional: show the vault's projects first, then add its.
    void loadTaskProjects()
      .then((t) => (task = t))
      .catch(() => (task = { connection: null, connections: [], projects: [] }))
      .finally(() => (answered.task = true));
    try {
      const [list, s, chatList] = await Promise.all([
        loadProjects(),
        getSettings(),
        listChats().catch(() => ({ chats: [], problems: [] })),
      ]);
      chats = chatList.chats.map(toItem).filter((c) => !c.unreadable);
      projects = list.projects;
      folders = list.projectsFolders;
      showCode = s.settings.experimental?.codeChats === true;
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

  // ── Views ─────────────────────────────────────────────────────────────────────────────
  type View = "list" | "board";
  type Filter = "all" | "active" | "task-only";
  const savedView = (): View => {
    try {
      return localStorage.getItem("projects-view") === "board" ? "board" : "list";
    } catch {
      return "list";
    }
  };
  let view = $state<View>(savedView());
  let filter = $state<Filter>("all");
  function chooseView(v: string) {
    view = v === "board" ? "board" : "list";
    try {
      localStorage.setItem("projects-view", view);
    } catch {
      // The choice just isn't remembered.
    }
  }

  /** One project as the list and the board show it: a vault project, or a task app's alone. */
  interface Row {
    key: string;
    name: string;
    description: string;
    status: ProjectStatus;
    /** The vault project, when there is one. */
    vault?: LoadedProject;
    task?: TaskProject;
    targetDate?: string;
    progress?: number;
  }

  const taskById = $derived(new Map(task.projects.map((t) => [t.id, t])));
  const linkedIds = $derived(new Set(projects.map((p) => p.taskAppProject).filter(Boolean)));

  const allRows = $derived.by((): Row[] => {
    const rows: Row[] = projects.map((p) => {
      const t = p.taskAppProject ? taskById.get(p.taskAppProject) : undefined;
      return {
        key: keyOf(p),
        name: p.name,
        description: t?.goal ?? p.description,
        // The task app's status wins for a linked project; a vault note's own `status:` otherwise.
        status: t?.status ?? vaultStatus(p.text) ?? "started",
        vault: p,
        ...(t ? { task: t } : {}),
        ...(t?.targetDate ? { targetDate: t.targetDate } : {}),
        ...(t?.progress !== undefined ? { progress: t.progress } : {}),
      };
    });
    for (const t of task.projects)
      if (!linkedIds.has(t.id))
        rows.push({
          key: `task/${t.id}`,
          name: t.name,
          description: t.goal ?? "",
          status: t.status,
          task: t,
          ...(t.targetDate ? { targetDate: t.targetDate } : {}),
          ...(t.progress !== undefined ? { progress: t.progress } : {}),
        });
    return rows;
  });
  const rows = $derived(
    allRows.filter((r) =>
      filter === "active"
        ? r.status !== "completed" && r.status !== "canceled"
        : filter === "task-only"
          ? !r.vault
          : true,
    ),
  );
  const groups = $derived(
    STATUSES.map((s) => ({ ...s, rows: rows.filter((r) => r.status === s.id) })),
  );
  const hasTaskOnly = $derived(allRows.some((r) => !r.vault));

  /** The Task App projects a vault project can be linked to: not already taken by another. */
  const linkChoices = $derived(
    task.projects.filter((t) => t.id === open?.taskAppProject || !linkedIds.has(t.id)),
  );

  /** How many chats each project has, by project key. */
  const chatCounts = $derived.by(() => {
    const counts = new Map<string, number>();
    for (const c of chats) {
      const p = chatProject(
        {
          ...(c.projectId ? { projectId: c.projectId } : {}),
          ...(c.projectName ? { project: c.projectName } : {}),
        },
        c.libraryId,
        c.path,
        projects,
      );
      if (p) counts.set(keyOf(p), (counts.get(keyOf(p)) ?? 0) + 1);
    }
    for (const s of showCode ? codeChats.sessions : []) {
      const id = codeProjectId(s, codeChats.marks);
      const p = id ? projects.find((x) => x.id === id) : undefined;
      if (p) counts.set(keyOf(p), (counts.get(keyOf(p)) ?? 0) + 1);
    }
    return counts;
  });

  // ── Creating ──────────────────────────────────────────────────────────────────────────
  let newName = $state("");
  let newDescription = $state("");
  let newLibrary = $state("");
  let creating = $state(false);
  let adding = $state(false);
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
      adding = false;
      await reload();
      location.hash = href({ name: "projects", project: `${newLibrary}/${made.folder}` });
    } catch (e) {
      error = `Couldn't create the project: ${String(e)}`;
    } finally {
      creating = false;
    }
  }

  // ── Editing ───────────────────────────────────────────────────────────────────────────
  // Each box saves when you leave it, and after a pause in typing so quitting loses little.
  // `shown` is what a box was filled with or last sent, so only what you typed is written.
  type Field = "name" | "description" | "instructions";
  const FIELDS: Field[] = ["name", "description", "instructions"];
  const PAUSE_MS = 1000;
  let form = $state({ name: "", description: "", instructions: "" });
  let shown = { name: "", description: "", instructions: "" };
  /** Saves on their way, by box. */
  const sending = { name: 0, description: 0, instructions: 0 };
  const pauses: Partial<Record<Field, ReturnType<typeof setTimeout>>> = {};
  let formFor: string | null = null;
  const typingIn = (field: Field) =>
    (document.activeElement as HTMLElement | null)?.dataset.field === field;
  function fill(field: Field, value: string) {
    form[field] = value;
    shown[field] = value;
  }
  $effect(() => {
    const next = open;
    const key = openKey;
    untrack(() => {
      // Leaving a project, for another or for the list, keeps what was in its boxes.
      if (formFor && formFor !== key) commitAll();
      if (!next) return;
      const other = formFor !== keyOf(next);
      formFor = keyOf(next);
      // A reload of the same project leaves alone the boxes you are using.
      for (const f of FIELDS)
        if (other || (form[f] === shown[f] && !sending[f] && !typingIn(f))) fill(f, next[f]);
    });
  });
  /** A name and a description are one line, whatever was pasted. */
  const clean = (field: Field, text: string) =>
    field === "instructions" ? text : text.replace(/\s*[\r\n]+\s*/g, " ").trim();
  function typed(field: Field) {
    clearTimeout(pauses[field]);
    pauses[field] = setTimeout(() => commit(field, true), PAUSE_MS);
  }
  /** `paused` is a save while you are still in the box, which then stays as you typed it. */
  function commit(field: Field, paused = false) {
    clearTimeout(pauses[field]);
    const key = formFor;
    if (!key || form[field] === shown[field]) return;
    const value = clean(field, form[field]);
    if (field === "name" && !value) {
      if (paused) return;
      form.name = shown.name;
      error = "A project needs a name.";
      return;
    }
    const before = shown[field];
    const sent = paused ? form[field] : value;
    if (!paused) form[field] = value;
    shown[field] = sent;
    if (value === clean(field, before)) return;
    error = null;
    sending[field]++;
    void save({ [field]: value }, key, {
      // Not saved, so leaving the box again tries again.
      failed: () => {
        if (formFor === key && shown[field] === sent) shown[field] = before;
      },
      settled: () => sending[field]--,
      // What you are still typing stays; anything else shows what the note says now.
      clashed: (now) => {
        if (formFor !== key || !now) return;
        if (typingIn(field)) shown[field] = now[field];
        else fill(field, now[field]);
      },
    });
  }
  function commitAll() {
    for (const field of FIELDS) commit(field);
  }
  // A shortcut can leave the page while you are still in a box.
  onDestroy(commitAll);
  /** Enter finishes a one-line box. */
  function finish(e: KeyboardEvent) {
    if (e.key !== "Enter" || e.isComposing) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).blur();
  }
  // A notice is about the project it was shown for.
  $effect(() => {
    void openKey;
    notice = null;
    tab = "overview";
  });

  // ── Tabs ──────────────────────────────────────────────────────────────────────────────
  const TABS = [
    { id: "overview", label: "Overview" },
    { id: "chats", label: "Chats" },
    { id: "issues", label: "Issues" },
    { id: "artifacts", label: "Artifacts" },
  ] as const;
  let tab = $state<(typeof TABS)[number]["id"]>("overview");
  function tabKey(e: KeyboardEvent) {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const i = TABS.findIndex((t) => t.id === tab);
    tab = TABS[(i + step + TABS.length) % TABS.length]!.id;
    (e.currentTarget as HTMLElement).querySelector<HTMLElement>(`#tab-${tab}`)?.focus();
  }
  let queue = Promise.resolve();

  /** A change, or one worked out from the project as it is when its turn comes. */
  type Change = Partial<LoadedProject> | ((now: LoadedProject) => Partial<LoadedProject>);
  interface Outcome {
    failed?: () => void;
    settled?: () => void;
    clashed?: (now: LoadedProject | undefined) => void;
  }

  function save(change: Change, key = open ? keyOf(open) : null, outcome: Outcome = {}) {
    // A warning stays until you change something else.
    notice = null;
    queue = queue.then(async () => {
      try {
        const current = projects.find((p) => keyOf(p) === key);
        if (!current) return;
        const changes = typeof change === "function" ? change(current) : change;
        const r = await saveProject(current, changes);
        if (r.status === "conflict") {
          notice =
            "This project was changed outside Interfacer. It has been reloaded; make your change again.";
          await reload();
          outcome.clashed?.(projects.find((p) => keyOf(p) === key));
          return;
        }
        projects = projects.map((p) => (keyOf(p) === keyOf(r.project) ? r.project : p));
      } catch (e) {
        error = `Couldn't save the project: ${String(e)}`;
        outcome.failed?.();
      } finally {
        outcome.settled?.();
      }
    });
    return queue;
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
  /** The project's chats and code chats, latest first. */
  const recent = $derived.by(() => {
    if (!open) return [];
    const mine = members.map((c) => ({
      key: c.key,
      title: c.title,
      at: c.updated,
      to: href({ name: "chat", chatId: c.key }),
      where: c.libraryId !== open.libraryId ? c.libraryLabel : "",
      code: false,
      session: undefined,
    }));
    const code = (showCode && open.id ? codeChats.sessions : [])
      .filter((s) => codeProjectId(s, codeChats.marks) === open.id)
      .map((s) => ({
        key: `code:${s.id}`,
        title: s.title,
        at: Date.parse(s.updated ?? "") || 0,
        to: href({ name: "code", session: s.id }),
        where: s.project,
        code: true,
        session: s.id,
      }));
    return [...mine, ...code].sort((a, b) => b.at - a.at);
  });
  const RECENT = 25;
  /** The project whose whole list you asked to see. */
  let allOf = $state<string | undefined>(undefined);
  const day = (at: number) =>
    at ? new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric" }) : "";

  // Folders whose code chats all belong to this project.
  const linked = $derived(
    Object.entries(codeChats.marks)
      .filter(
        ([key, mark]) => key.startsWith(FOLDER_MARK) && !!open?.id && mark.project === open.id,
      )
      .map(([key]) => key.slice(FOLDER_MARK.length))
      .sort(),
  );
  /** Folders you've worked in that this project doesn't have yet, latest first. */
  const linkable = $derived(
    [...new Set(codeChats.sessions.map((s) => repoOf(s.folder)).filter(Boolean))].filter(
      (f) => !linked.includes(f),
    ),
  );
  /** A folder another project has says so: picking it moves it. */
  function folderLabel(folder: string): string {
    const id = codeChats.marks[FOLDER_MARK + folder]?.project;
    const holder = id ? projects.find((p) => p.id === id) : undefined;
    return holder ? `${folder} (in ${holder.name}; moves here)` : folder;
  }
  async function setFolder(folder: string, on: boolean) {
    if (!open || !folder) return;
    try {
      const project = on ? await ensureProjectId(open) : "";
      await setCodeChatMark(FOLDER_MARK + folder, { project });
      error = null;
      // The project may just have been given its id.
      if (on) await reload();
    } catch (e) {
      error = `Couldn't change the project's folders: ${String(e)}`;
    }
  }
  async function chooseFolder() {
    const picked = await pickConnectionFolder("Choose a folder for this project");
    if (picked) await setFolder(picked, true);
  }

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
          notice = "This project was changed outside Interfacer. It has been reloaded; try again.";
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
    void save((now) => ({
      pinnedNotes: [...now.pinnedNotes.filter((p) => p !== path), path],
    }));
  }

  const linkedTask = $derived(open?.taskAppProject ? taskById.get(open.taskAppProject) : undefined);
  const linkedTeam = $derived(teams.teams.find((t) => t.id === open?.taskAppTeam));
  const issueLinks = $derived(
    open ? issueLinksFor(open, { teams: teams.teams, projects: task.projects, sources }) : [],
  );
  /** Whether something this project links to hasn't been looked up yet. */
  const looking = $derived(
    !!(open?.taskAppTeam && !answered.teams) ||
      !!(open?.taskAppProject && !answered.task) ||
      !!((open?.githubRepo || open?.linearWorkspace) && !answered.sources),
  );
  /** Links that can't be read right now, and why. */
  const missing = $derived.by((): string[] => {
    const out: string[] = [];
    if (open?.taskAppTeam && !linkedTeam)
      out.push(
        teams.error ? "The linked team couldn't be checked." : "The linked team wasn't found.",
      );
    if (open?.taskAppProject && !linkedTask)
      out.push(
        task.error ? "The linked project couldn't be checked." : "The linked project wasn't found.",
      );
    if (open?.githubRepo && !sources.github[0])
      out.push(`Connect GitHub to see issues from ${open.githubRepo}.`);
    if (open?.linearWorkspace && !sources.linear.includes(open.linearWorkspace))
      out.push(`${open.linearWorkspace} isn't connected.`);
    return out;
  });

  // The repository is a chip that turns into a box while you change it.
  const openedKey = $derived(open ? keyOf(open) : "");
  let repoEditing = $derived.by(() => {
    void openedKey;
    return false;
  });
  let repoText = $state("");
  let repoError = $derived.by((): string | null => {
    void openedKey;
    return null;
  });
  function editRepo() {
    repoText = open?.githubRepo ?? "";
    repoError = null;
    repoEditing = true;
  }
  function saveRepo() {
    if (!repoEditing) return;
    const repo = repoText.trim() ? repoName(repoText) : "";
    if (repo === null) {
      repoError = "Write the repository as owner/name, or paste its GitHub address.";
      return;
    }
    repoError = null;
    repoEditing = false;
    if (repo !== (open?.githubRepo ?? "")) void save({ githubRepo: repo || undefined });
  }
  function repoKey(e: KeyboardEvent) {
    if (e.key === "Enter") {
      e.preventDefault();
      saveRepo();
    } else if (e.key === "Escape") {
      e.preventDefault();
      repoError = null;
      repoEditing = false;
    }
  }
  const focusNow = (node: HTMLInputElement) => node.focus();
  /** The task apps' name, for headings and text. */
  const taskName = $derived(
    task.connection ?? [...new Set(teams.teams.map((t) => t.connection))].join(", "),
  );
  const statusLabel = (id: ProjectStatus) => STATUSES.find((x) => x.id === id)!.label;
  const countOf = (r: Row) => (r.vault ? (chatCounts.get(r.key) ?? 0) : undefined);

  // Shown beside its button: the page's own errors are at the top, out of sight from there.
  let openError = $state<string | null>(null);
  $effect(() => {
    void openKey;
    openError = null;
  });
  async function openFile(p: LoadedProject) {
    openError = null;
    try {
      // What you just typed is saved first, so the other app doesn't open an older version.
      await queue;
      await openProjectFile(p.libraryId, p.path);
    } catch (e) {
      if (openKey === keyOf(p)) openError = `Couldn't open the project's file: ${String(e)}`;
    }
  }

  function removeReference(path: string) {
    if (!open) return;
    void save((now) => ({ pinnedNotes: now.pinnedNotes.filter((p) => p !== path) }));
  }
</script>

<main class="projects" class:single={!!openKey}>
  {#if openKey}
    <header class="crumbs" data-tauri-drag-region="deep">
      <nav aria-label="Breadcrumb">
        <a href={href({ name: "projects" })}>Projects</a>
        <Icon name="chevron-right" size="var(--size-icon-sm)" />
        <span aria-current="page">{open?.name ?? "Project"}</span>
      </nav>
    </header>
    {#if open}
      <div class="tabs" role="tablist" aria-label="Project pages" tabindex="-1" onkeydown={tabKey}>
        {#each TABS as t (t.id)}
          <button
            type="button"
            role="tab"
            id={`tab-${t.id}`}
            aria-selected={tab === t.id}
            tabindex={tab === t.id ? 0 : -1}
            onclick={() => (tab = t.id)}>{t.label}</button
          >
        {/each}
      </div>
    {/if}
  {:else}
    <div class="top">
      <h1 class="text-large-title">Projects</h1>
      {#if libraries.length > 0}
        <Button variant="primary" onclick={() => (adding = true)}>New project</Button>
      {/if}
    </div>
    <p class="hint">
      A project shares instructions and reference files with every chat in it. It is a folder under
      <code>Projects</code> with a <code>PROJECT.md</code> or a home note named after the folder (<code
        >Apollo/Apollo.md</code
      >).
    </p>
  {/if}
  {#if error}<Notice tone="danger">{error}</Notice>{/if}
  {#if task.error}
    <Notice tone="warning">Couldn't read projects from {task.connection}: {task.error}</Notice>
  {/if}
  {#each problems as problem, i (i)}
    <Notice tone="warning">{problem}</Notice>
  {/each}

  <div class="layout" class:wide={!openKey && view === "board"}>
    {#if !openKey}
      <section aria-label="All projects">
        {#if allRows.length > 0}
          <div class="toolbar">
            <div class="pills" role="group" aria-label="Show">
              <button type="button" class:on={filter === "all"} onclick={() => (filter = "all")}
                >All projects</button
              >
              <button
                type="button"
                class:on={filter === "active"}
                onclick={() => (filter = "active")}>Active</button
              >
              {#if hasTaskOnly}
                <button
                  type="button"
                  class:on={filter === "task-only"}
                  onclick={() => (filter = "task-only")}>Not in your vault</button
                >
              {/if}
            </div>
            <SegmentedControl
              label="View"
              value={view}
              options={[
                { value: "list", label: "List" },
                { value: "board", label: "Board" },
              ]}
              onchange={chooseView}
            />
          </div>
        {/if}
        {#if !task.error && loaded && !task.connection && allRows.length > 0}
          <p class="hint">
            Connect the Task App in <a href={href({ name: "settings", section: "integrations" })}
              >Settings › Integrations</a
            > to see its projects, status and dates here.
          </p>
        {/if}
        {#if loaded && allRows.length === 0}
          <EmptyState title="No projects yet">
            {#if libraries.length === 0}
              Add a chat folder in <a href={href({ name: "settings", section: "libraries" })}
                >Settings › Libraries</a
              > first.
            {:else}
              A project keeps instructions and reference notes for a set of chats.
            {/if}
            {#snippet action()}
              {#if libraries.length > 0}
                <Button variant="primary" onclick={() => (adding = true)}>New project</Button>
              {/if}
            {/snippet}
          </EmptyState>
        {:else if openKey}
          <ul class="cards">
            {#each allRows.filter((r) => r.vault) as r (r.key)}
              <li>
                <a
                  class="project-card"
                  href={href({ name: "projects", project: r.key })}
                  aria-current={r.key === openKey ? "page" : undefined}
                >
                  <span class="name">{@render dot(r.status)}{r.name}</span>
                  <span class="meta">
                    <Badge>{r.vault!.libraryLabel}</Badge>
                  </span>
                </a>
              </li>
            {/each}
          </ul>
        {:else if rows.length === 0}
          <p class="hint">Nothing matches.</p>
        {:else if view === "list"}
          {#each groups.filter((g) => g.rows.length > 0) as g (g.id)}
            <section class="group" aria-label={g.label}>
              <h2 class="group-head">{@render dot(g.id)}{g.label} <span>{g.rows.length}</span></h2>
              <ul class="lines">
                {#each g.rows as r (r.key)}
                  <li>
                    {#if r.vault}
                      <a class="line" href={href({ name: "projects", project: r.key })}>
                        {@render lineBody(r)}
                      </a>
                    {:else}
                      <div class="line" title="Not in your vault yet">
                        {@render lineBody(r)}
                      </div>
                    {/if}
                  </li>
                {/each}
              </ul>
            </section>
          {/each}
        {:else}
          <div class="board">
            {#each groups as g (g.id)}
              <section class="column" aria-label={g.label}>
                <h2 class="group-head">
                  {@render dot(g.id)}{g.label} <span>{g.rows.length}</span>
                </h2>
                {#each g.rows as r (r.key)}
                  {#if r.vault}
                    <a class="project-card" href={href({ name: "projects", project: r.key })}>
                      {@render cardBody(r)}
                    </a>
                  {:else}
                    <div class="project-card" title="Not in your vault yet">
                      {@render cardBody(r)}
                    </div>
                  {/if}
                {/each}
              </section>
            {/each}
          </div>
        {/if}
      </section>
    {/if}

    {#if open}
      <section class="detail" aria-label={`Project ${open.name}`}>
        {#if notice}<Notice tone="warning">{notice}</Notice>{/if}
        {#if tab === "artifacts"}
          {#key keyOf(open)}
            <ProjectArtifacts project={open} />
          {/key}
        {:else if tab === "chats"}
          <div class="card">
            <div class="card-head">
              <h2 class="text-title">Recent chats</h2>
              <Button size="sm" disabled={starting} onclick={newChat}
                >New chat in this project</Button
              >
            </div>
            {#if recent.length > 0}
              <ul class="chats" aria-label="Chats in this project">
                {#each allOf === keyOf(open) ? recent : recent.slice(0, RECENT) as c (c.key)}
                  <li>
                    {#if c.code}<Icon name="code" size="var(--size-icon-sm)" />{/if}
                    <a href={c.to} onclick={(e) => c.session && openChosen(e, c.session)}
                      >{c.title}</a
                    >
                    {#if c.where}<span class="where text-meta">{c.where}</span>{/if}
                    <span class="when text-meta">{day(c.at)}</span>
                  </li>
                {/each}
              </ul>
              {#if recent.length > RECENT && allOf !== keyOf(open)}
                <div>
                  <Button size="sm" onclick={() => (allOf = keyOf(open))}>
                    Show all {recent.length}
                  </Button>
                </div>
              {/if}
            {:else}
              <p class="hint">
                No chats in this project yet. Add one from its ⋯ menu in the sidebar.
              </p>
            {/if}
          </div>
        {:else if tab === "issues"}
          {#if looking}
            <Spinner />
          {:else}
            {#each missing as line (line)}
              <p class="hint">{line}</p>
            {/each}
            {#if issueLinks.length > 0}
              <ProjectIssues links={issueLinks} />
            {:else if missing.length === 0}
              <p class="hint">
                Link a team, project, GitHub repository or Linear workspace on the Overview tab to
                see its issues here. Connect their apps in <a
                  href={href({ name: "settings", section: "integrations" })}
                  >Settings › Integrations</a
                >.
              </p>
            {/if}
          {/if}
          {#if teams.error}<Notice tone="warning">Couldn't read teams from {teams.error}</Notice
            >{/if}
        {:else}
          <div class="hero">
            <h1 class="text-large-title" aria-label={open.name}>
              <input
                class="title"
                aria-label="Name"
                maxlength="120"
                data-field="name"
                bind:value={form.name}
                oninput={() => typed("name")}
                onblur={() => commit("name")}
                onkeydown={finish}
              />
            </h1>
            <!-- A hidden copy of the text sets the height, in every webview. -->
            <div class="grow" data-value={form.description}>
              <textarea
                class="about"
                aria-label="Description"
                rows="1"
                maxlength="300"
                placeholder="Add a description…"
                data-field="description"
                bind:value={form.description}
                oninput={() => typed("description")}
                onblur={() => commit("description")}
                onkeydown={finish}></textarea>
            </div>
            <p class="facts">
              <Badge>{open.libraryLabel}</Badge>
              <span>{recent.length === 1 ? "1 chat" : `${recent.length} chats`}</span>
            </p>
          </div>

          <div class="links" role="group" aria-label="Linked to">
            {#if taskName}
              <span
                class="chip"
                title={linkedTeam && isLinear(linkedTeam.connection)
                  ? "Its open issues show on the Issues tab."
                  : "Its open issues, with its sub-teams', show on the Issues tab."}
              >
                <Icon name="list-checks" size="var(--size-icon-sm)" />
                {#if open.taskAppTeam}<span class="kind">Team</span>{/if}
                <Select
                  label="Linked team"
                  value={open.taskAppTeam ?? ""}
                  options={[
                    { value: "", label: "Link a team" },
                    ...(open.taskAppTeam && !linkedTeam
                      ? [
                          {
                            value: open.taskAppTeam,
                            label: answered.teams ? "A team that wasn't found" : "Loading…",
                          },
                        ]
                      : []),
                    ...teams.teams.map((t) => ({
                      value: t.id,
                      label:
                        new Set(teams.teams.map((x) => x.connection)).size > 1
                          ? `${t.name} (${t.connection})`
                          : t.name,
                    })),
                  ]}
                  onchange={(v) => void save({ taskAppTeam: v || undefined })}
                />
              </span>
              <span class="chip">
                <Icon name="box" size="var(--size-icon-sm)" />
                {#if open.taskAppProject}<span class="kind">Project</span>{/if}
                <Select
                  label="Linked project"
                  value={open.taskAppProject ?? ""}
                  options={[
                    { value: "", label: `Link a ${taskName} project` },
                    ...(open.taskAppProject && !linkedTask
                      ? [
                          {
                            value: open.taskAppProject,
                            label: answered.task ? "A project that wasn't found" : "Loading…",
                          },
                        ]
                      : []),
                    ...linkChoices.map((t) => ({
                      value: t.id,
                      label:
                        task.connections.length > 1 && t.connection
                          ? `${t.name} (${t.connection})`
                          : t.name,
                    })),
                  ]}
                  onchange={(v) => void save({ taskAppProject: v || undefined })}
                />
              </span>
            {/if}
            {#if repoEditing}
              <input
                class="ui-input repo"
                aria-label="GitHub repository"
                placeholder="owner/name"
                bind:value={repoText}
                use:focusNow
                onkeydown={repoKey}
                onblur={saveRepo}
              />
            {:else}
              <button
                type="button"
                class="chip"
                aria-label={open.githubRepo
                  ? `Change repository ${open.githubRepo}`
                  : "Link a repository"}
                onclick={editRepo}
              >
                <Icon name="code" size="var(--size-icon-sm)" />
                {open.githubRepo ?? "Link a repository"}
              </button>
            {/if}
            {#if sources.linear.length > 0 || open.linearWorkspace}
              <span class="chip">
                <Icon name="globe" size="var(--size-icon-sm)" />
                {#if open.linearWorkspace}<span class="kind">Workspace</span>{/if}
                <Select
                  label="Linear workspace"
                  value={open.linearWorkspace ?? ""}
                  options={[
                    { value: "", label: "Link a Linear workspace" },
                    ...(open.linearWorkspace && !sources.linear.includes(open.linearWorkspace)
                      ? [
                          {
                            value: open.linearWorkspace,
                            label: answered.sources
                              ? `${open.linearWorkspace} (not connected)`
                              : open.linearWorkspace,
                          },
                        ]
                      : []),
                    ...sources.linear.map((name) => ({ value: name, label: name })),
                  ]}
                  onchange={(v) => void save({ linearWorkspace: v || undefined })}
                />
              </span>
            {/if}
          </div>
          {#if repoError}<Notice tone="danger">{repoError}</Notice>{/if}
          {#if linkedTask}
            <p class="facts">
              {@render dot(linkedTask.status)}{statusLabel(linkedTask.status)}
              {#if linkedTask.targetDate}· Target {showTargetDate(linkedTask.targetDate)}{/if}
              {#if linkedTask.progress !== undefined}· {linkedTask.progress}%{/if}
            </p>
            {#if linkedTask.goal}<p class="hint">{linkedTask.goal}</p>{/if}
          {/if}
          <p class="hint">
            Open issues from what you link show on the Issues tab; nothing is changed there. Connect
            apps in <a href={href({ name: "settings", section: "integrations" })}
              >Settings › Integrations</a
            >.
          </p>

          {#key openedKey}
            <ProjectResources
              resources={open.resources ?? []}
              unreadable={parseProject(open.text, "").warnings.some((w) => w.key === "resources")}
              onchange={(change) =>
                void save((now) => ({ resources: change(now.resources ?? []) }))}
            />
          {/key}

          <div class="card">
            <h2 class="text-title">Reference files</h2>
            <p class="hint">
              Notes from {open.libraryLabel} sent with every message in this project's chats.
            </p>
            {#if open.pinnedNotes.length > 0}
              <ul class="refs" aria-label="Reference files">
                {#each open.pinnedNotes as path (path)}
                  <li>
                    <code>{path}</code>
                    <Button size="sm" onclick={() => removeReference(path)}>Remove</Button>
                  </li>
                {/each}
              </ul>
            {/if}
            <form class="add" onsubmit={addReference}>
              <TextField
                bind:value={pick}
                list="project-notes"
                placeholder="Notes/Some note.md"
                aria-label="Note to add"
              />
              <datalist id="project-notes">
                {#each choices as n (n)}
                  <option value={n}></option>
                {/each}
              </datalist>
              <Button type="submit" disabled={!pick.trim()}>Add</Button>
            </form>
          </div>
          <div class="card">
            <label class="text-label">
              <span>Shared instructions</span>
              <textarea
                class="ui-input"
                rows="8"
                data-field="instructions"
                bind:value={form.instructions}
                oninput={() => typed("instructions")}
                onblur={() => commit("instructions")}></textarea>
            </label>
            <p class="hint">
              Sent before each chat's own system prompt, in every chat in this project. Saved as you
              go.
            </p>
          </div>

          {#if showCode}
            <div class="card">
              <h2 class="text-title">Code chat folders</h2>
              <p class="hint">
                Code chats run in these folders belong to this project, new ones too.
              </p>
              {#if linked.length > 0}
                <ul class="refs" aria-label="Code chat folders">
                  {#each linked as path (path)}
                    <li>
                      <code>{path}</code>
                      <Button size="sm" onclick={() => void setFolder(path, false)}>Remove</Button>
                    </li>
                  {/each}
                </ul>
              {/if}
              <div class="add">
                <Select
                  label="Add a code chat folder"
                  value=""
                  options={[
                    { value: "", label: "Add a folder you've worked in…" },
                    ...linkable.map((f) => ({ value: f, label: folderLabel(f) })),
                  ]}
                  onchange={(v) => void setFolder(v, true)}
                />
                <Button size="sm" onclick={chooseFolder}>Choose a folder…</Button>
              </div>
            </div>
          {/if}

          <div class="stored">
            <p class="where text-meta">
              Stored in {open.libraryLabel}: <code>{open.path}</code>
            </p>
            <Button size="sm" onclick={() => open && void openFile(open)}>Open file</Button>
          </div>
          {#if openError}<Notice tone="danger">{openError}</Notice>{/if}
        {/if}
      </section>
    {:else if openKey && loaded}
      <section class="detail">
        <p class="hint">That project wasn't found. It may have been moved or deleted.</p>
      </section>
    {/if}
  </div>
</main>

{#snippet dot(status: ProjectStatus)}
  <span class="dot s-{status}" role="img" aria-label={statusLabel(status)}></span>
{/snippet}

{#snippet lineBody(r: Row)}
  {@render dot(r.status)}
  <span class="name">{r.name}</span>
  {#if r.description}<span class="desc">{r.description}</span>{/if}
  <span class="spacer"></span>
  {#if r.vault}<span class="fact text-meta">{r.vault.libraryLabel}</span>{:else}<Badge
      >Task App only</Badge
    >{/if}
  {#if r.targetDate}<span class="fact text-meta">{showTargetDate(r.targetDate)}</span>{/if}
  {#if r.progress !== undefined}<span class="fact text-meta">{r.progress}%</span>{/if}
  {#if countOf(r) !== undefined}
    <span class="fact text-meta">{countOf(r) === 1 ? "1 chat" : `${countOf(r)} chats`}</span>
  {/if}
{/snippet}

{#snippet cardBody(r: Row)}
  <span class="name">{r.name}</span>
  {#if r.description}<span class="desc">{r.description}</span>{/if}
  <span class="meta">
    {#if r.vault}<Badge>{r.vault.libraryLabel}</Badge>{:else}<Badge>Task App only</Badge>{/if}
    {#if r.targetDate}<span class="fact text-meta">{showTargetDate(r.targetDate)}</span>{/if}
    {#if r.progress !== undefined}<span class="fact text-meta">{r.progress}%</span>{/if}
    {#if countOf(r) !== undefined}
      <span class="fact text-meta">{countOf(r) === 1 ? "1 chat" : `${countOf(r)} chats`}</span>
    {/if}
  </span>
{/snippet}

{#if adding}
  <Modal title="New project" onClose={() => (adding = false)}>
    <form class="form" onsubmit={create} aria-label="New project">
      {#if libraries.length === 0}
        <p class="hint">
          Add a chat folder in <a href={href({ name: "settings", section: "libraries" })}
            >Settings › Libraries</a
          > first.
        </p>
      {:else}
        <label class="text-label">
          <span>Name</span>
          <TextField bind:value={newName} maxlength={120} required />
        </label>
        <label class="text-label">
          <span>Description</span>
          <TextField bind:value={newDescription} maxlength={300} />
        </label>
        {#if libraries.length > 1}
          <label class="text-label">
            <span>Library</span>
            <Select
              bind:value={newLibrary}
              options={libraries.map((l) => ({ value: l.id, label: l.label }))}
            />
          </label>
        {/if}
        <div class="actions">
          <Button onclick={() => (adding = false)}>Cancel</Button>
          <Button variant="primary" type="submit" loading={creating} disabled={!newName.trim()}
            >Create project</Button
          >
        </div>
      {/if}
    </form>
  </Modal>
{/if}

<style>
  .projects {
    padding: var(--space-8);
    padding-top: calc(var(--size-titlebar) + var(--space-8));
    overflow-y: auto;
  }
  .top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-4);
    max-width: var(--size-content-max);
  }
  h1 {
    margin: var(--space-0);
  }
  h2 {
    margin: var(--space-0);
  }
  .hint {
    max-width: var(--size-content-max);
    color: var(--color-text-muted);
    font-size: var(--font-size-sm);
  }
  .layout {
    max-width: var(--size-content-max);
    margin-top: var(--space-4);
  }
  /* The board uses the whole width: five columns don't fit in a reading column. */
  .layout.wide {
    max-width: none;
  }
  /* An open project is a page of its own, under a bar that leads back. */
  .projects.single {
    padding: var(--space-0) var(--space-0) var(--space-8);
  }
  .single .layout {
    width: 100%;
    box-sizing: border-box;
    margin-inline: auto;
    margin-top: var(--space-8);
    padding-inline: var(--space-8);
  }
  .single > :global(.ui-notice) {
    margin: var(--space-4) var(--space-8) var(--space-0);
  }
  /* The same height and start as a chat's header, so the window buttons clear it. */
  .crumbs {
    position: sticky;
    top: var(--space-0);
    z-index: var(--z-raised);
    display: flex;
    align-items: center;
    box-sizing: border-box;
    min-height: max(var(--size-titlebar), 2.5rem);
    padding: var(--space-0) var(--space-4);
    padding-left: var(--chat-header-start, var(--space-4));
    background: var(--color-bg);
    border-bottom: var(--border-width) solid var(--color-border);
  }
  .crumbs nav {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-width: 0;
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
  }
  .crumbs a {
    color: inherit;
    text-decoration: none;
  }
  .crumbs a:hover,
  .crumbs a:focus-visible,
  .crumbs [aria-current="page"] {
    color: var(--color-text);
  }
  .tabs {
    display: flex;
    gap: var(--space-2);
    padding: var(--space-3) var(--space-4) var(--space-0);
  }
  .tabs button {
    padding: var(--space-1) var(--space-3);
    font: inherit;
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
    background: transparent;
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-full);
    cursor: pointer;
  }
  .tabs button:hover {
    background: var(--color-bg-subtle);
  }
  .tabs button[aria-selected="true"] {
    color: var(--color-text);
    background: var(--color-bg-subtle);
    border-color: var(--color-border-strong);
  }
  .hero {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
  /* The name and description look like the page's text until you point at them. */
  .title,
  .about {
    box-sizing: border-box;
    width: 100%;
    padding: var(--space-0) var(--space-2);
    margin-inline: calc(-1 * var(--space-2));
    font: inherit;
    color: var(--color-text);
    background: transparent;
    border: var(--border-width) solid transparent;
    border-radius: var(--radius-md);
  }
  .grow {
    display: grid;
    margin-inline: calc(-1 * var(--space-2));
  }
  .grow::after {
    content: attr(data-value) " ";
    visibility: hidden;
    white-space: pre-wrap;
    padding: var(--space-0) var(--space-2);
    border: var(--border-width) solid transparent;
  }
  .grow::after,
  .about {
    grid-area: 1 / 1;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .about {
    margin-inline: var(--space-0);
    color: var(--color-text-muted);
    resize: none;
    overflow: hidden;
  }
  .title:hover,
  .about:hover {
    border-color: var(--color-border);
  }
  .links {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    max-width: 100%;
    padding: var(--space-1) var(--space-3);
    font: inherit;
    font-size: var(--font-size-sm);
    color: var(--color-text);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-full);
  }
  button.chip {
    cursor: pointer;
  }
  .chip:hover {
    border-color: var(--color-border-strong);
  }
  .kind {
    color: var(--color-text-muted);
  }
  /* A dropdown inside a chip takes the chip's shape, not its own. */
  .chip :global(select.ui-input) {
    min-width: 0;
    min-height: 0;
    padding-block: var(--space-0);
    padding-left: var(--space-0);
    background-color: transparent;
    border: none;
    field-sizing: content;
  }
  .repo {
    border-radius: var(--radius-full);
  }
  .toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
    margin-bottom: var(--space-4);
  }
  .pills {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }
  .pills button {
    padding: var(--space-1) var(--space-3);
    font: inherit;
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
    background: transparent;
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-full);
    cursor: pointer;
  }
  .pills button:hover {
    background: var(--color-bg-subtle);
  }
  .pills button.on {
    color: var(--color-text);
    background: var(--color-bg-subtle);
    border-color: var(--color-border-strong);
  }
  .dot {
    display: inline-block;
    flex: none;
    box-sizing: border-box;
    width: var(--size-status-dot);
    height: var(--size-status-dot);
    margin-right: var(--space-2);
    border: calc(var(--border-width) * 2) solid var(--marker, var(--color-text-faint));
    border-radius: var(--radius-full);
  }
  .s-started {
    --marker: var(--color-accent);
  }
  .s-paused {
    --marker: var(--color-warning);
  }
  .s-completed {
    --marker: var(--color-success);
    background: var(--marker);
  }
  .s-canceled {
    background: var(--color-text-faint);
  }
  .group {
    margin-bottom: var(--space-4);
  }
  .group-head {
    display: flex;
    align-items: center;
    padding: var(--space-2) var(--space-3);
    background: var(--color-bg-subtle);
    border-radius: var(--radius-md);
    font-size: var(--font-size-sm);
    font-weight: var(--font-weight-semibold);
  }
  .group-head span:last-child {
    margin-left: var(--space-2);
    color: var(--color-text-muted);
    font-weight: var(--font-weight-regular);
  }
  .lines {
    list-style: none;
    margin: var(--space-1) var(--space-0) var(--space-0);
    padding: var(--space-0);
  }
  .line {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    padding: var(--space-2) var(--space-3);
    color: var(--color-text);
    text-decoration: none;
    border-radius: var(--radius-md);
  }
  a.line:hover {
    background: var(--color-bg-subtle);
  }
  .line .desc {
    display: block;
    min-width: var(--space-0);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    -webkit-line-clamp: unset;
    line-clamp: unset;
  }
  .spacer {
    flex: 1;
  }
  .fact {
    flex: none;
    color: var(--color-text-muted);
  }
  .facts {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    margin: var(--space-0);
    font-size: var(--font-size-sm);
  }
  .board {
    display: grid;
    grid-auto-flow: column;
    grid-auto-columns: var(--size-board-column);
    gap: var(--space-3);
    align-items: start;
    overflow-x: auto;
    padding-bottom: var(--space-2);
  }
  .column {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
  .cards {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(var(--size-card-min), 1fr));
    gap: var(--space-3);
    list-style: none;
    margin: var(--space-0);
    padding: var(--space-0);
  }
  .project-card {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    height: 100%;
    padding: var(--space-3) var(--space-4);
    color: var(--color-text);
    text-decoration: none;
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    transition: border-color var(--duration-fast);
  }
  .project-card:hover {
    border-color: var(--color-border-strong);
  }
  .project-card[aria-current="page"] {
    background: var(--color-accent-subtle);
    border-color: var(--color-accent);
  }
  .name {
    display: flex;
    align-items: center;
    font-weight: var(--font-weight-semibold);
  }
  .line .name {
    flex: none;
  }
  .desc {
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
    color: var(--color-text-muted);
    font-size: var(--font-size-sm);
  }
  /* The list beside an open project stays short: names only. */
  .meta {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    flex-wrap: wrap;
    margin-top: auto;
    padding-top: var(--space-2);
  }
  .meta :global(.badge) {
    white-space: nowrap;
  }
  .count,
  .where {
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
    padding: var(--space-4);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
  }
  .card-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
  }
  .form {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-width: var(--size-dialog-form);
  }
  label {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }
  .actions {
    display: flex;
    justify-content: flex-end;
    gap: var(--space-2);
  }
  .chats,
  .refs {
    list-style: none;
    margin: var(--space-0);
    padding: var(--space-0);
    display: grid;
    gap: var(--space-2);
  }
  .chats li {
    display: flex;
    align-items: center;
    gap: var(--space-2);
  }
  .when {
    margin-inline-start: auto;
    color: var(--color-text-faint);
  }
  .chats a {
    color: var(--color-accent);
    text-decoration: none;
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
  .stored {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
  }
  .stored p {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .add {
    display: flex;
    gap: var(--space-2);
  }
  /* A long option or path must not stretch the row past its card. */
  .add :global(.ui-input) {
    flex: 1;
    min-width: 0;
  }
  .refs code {
    min-width: 0;
    overflow-wrap: anywhere;
  }
</style>
