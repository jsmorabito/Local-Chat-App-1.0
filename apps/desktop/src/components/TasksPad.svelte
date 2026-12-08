<script lang="ts">
  import { onMount, untrack } from "svelte";
  import {
    getSettings,
    saveTaskView,
    listMcpServers,
    openInMainWindow,
    openLink,
    openRouteInMainWindow,
    type McpServer,
  } from "../lib/backend";
  import { sourcesOf } from "../lib/connectorData";
  import {
    changeItem,
    checklistKey,
    parseChecklist,
    readChecklist,
    updateChecklist,
    withItem,
    withItemDue,
    withItemEdit,
    itemMatches,
    withoutDone,
    type Item,
  } from "../lib/checklist";
  import { integration, integrationForConnection, siteOf } from "../lib/integrations";
  import {
    addTask,
    completeTask,
    groupTasks,
    type Dated,
    type GroupName,
    saveTask,
    setDue,
    loadCompleted,
    loadDescription,
    loadTasks,
    readers,
    writers,
    LOCAL_TASKS,
    canFinish,
    canSetDue,
    isLinear,
    type Task,
  } from "../lib/taskList";
  import { priorityName } from "../lib/issues";
  import { describeLink } from "../lib/links";
  import { startOfDay, ymd } from "../lib/agenda";
  import IntegrationIcon from "./IntegrationIcon.svelte";
  import TypingDots from "./TypingDots.svelte";
  import TaskDetail, { type DetailView } from "./TaskDetail.svelte";

  import type { WidgetTool } from "../lib/backend";

  interface Props {
    /** Counts the window's "new task" requests; each one puts the cursor in the add box. */
    addRequest?: number;
  }
  let { addRequest = 0 }: Props = $props();
  let addBox: HTMLInputElement | undefined = $state(undefined);
  // A request made before this view was shown (it is made again each time you switch to it)
  // is not for it.
  let seenRequest = untrack(() => addRequest);
  $effect(() => {
    if (addRequest === seenRequest) return;
    seenRequest = addRequest;
    addBox?.focus();
  });

  let tools = $state<WidgetTool[]>([]);
  let tasks = $state<Task[]>([]);
  /** Issues finished in the last week, including the ones ticked off here. */
  let completed = $state<Task[]>([]);
  let errors = $state<string[]>([]);
  let checklist = $state<Item[]>([]);
  let loading = $state(true);
  /** Your task apps are being asked, which is the slow part; a local checklist read isn't. */
  let asking = $state(false);
  let problem = $state<string | null>(null);
  let draft = $state("");
  let adding = $state(false);
  let dueToday = $state(true);
  /** Where new tasks go: this app's checklist, or the name of a task app (Settings › General). */
  let addTo = $state(LOCAL_TASKS);
  /** Saved connectors, so a task app at an address you gave can show its own favicon. */
  let servers = $state<McpServer[]>([]);
  /** Tasks being ticked off, so a double click can't send it twice. */
  let finishing = $state<Set<string>>(new Set());

  /** What a row's menu does: the same menu serves a task app's issues and checklist items. */
  interface MenuTarget {
    key: string;
    openLabel: string;
    canOpen: boolean;
    due: Date | null;
    /** False where the app has no due dates (GitHub). */
    canDue: boolean;
    open: () => void;
    moveDue: (day: Date | null) => Promise<void>;
    /** Takes it off the list; only your own checklist has this. */
    remove?: () => void;
  }
  /** The row whose menu is open, and where it is drawn. */
  let menuFor = $state<MenuTarget | null>(null);
  let at = $state({ x: 0, y: 0 });

  /** Sources you've hidden: a connection's name, or "local" for the checklist (kept in settings). */
  let hidden = $state<string[]>([]);
  /** Repositories and teams you've hidden, each as "<connection>::<repository or team>". */
  let hiddenScopes = $state<string[]>([]);
  let filterOpen = $state(false);
  let filterAt = $state({ x: 0, y: 0 });

  /** Counts choices made here and saves in flight, so a load that read older ones doesn't apply them. */
  let prefsEpoch = 0;
  let saving = 0;

  /** Counts loads; a load that finishes after a newer one started or a task was ticked is dropped. */
  let loadId = 0;
  /** With a task app to read from, its issues are shown above your own checklist. */
  const hasApp = $derived(readers(tools).length > 0);
  /** Every place tasks can come from, to choose between: each task app, and your checklist. */
  const sourceNames = $derived([...new Set(readers(tools).map((t) => t.connection)), LOCAL_TASKS]);
  const shown = (name: string) => !hidden.includes(name);
  const scopeKey = (t: Task) => `${t.connection}::${t.scope}`;
  const visible = (t: Task) => shown(t.connection) && !hiddenScopes.includes(scopeKey(t));
  const shownTasks = $derived(tasks.filter(visible));
  const shownCompleted = $derived(
    completed.filter((t) => shown(t.connection) && !hiddenScopes.includes(scopeKey(t))),
  );
  /** The repositories or teams seen in each task app, to choose between. */
  const scopesBySource = $derived.by(() => {
    const found = new Map<string, Set<string>>();
    for (const t of [...tasks, ...completed]) {
      if (!t.scope) continue;
      found.set(t.connection, (found.get(t.connection) ?? new Set()).add(t.scope));
    }
    // A hidden scope with nothing in it now is still listed, so it can be shown again.
    for (const key of hiddenScopes) {
      const [connection, scope] = key.split("::");
      if (connection && scope)
        found.set(connection, (found.get(connection) ?? new Set()).add(scope));
    }
    return [...found].map(([connection, set]) => ({ connection, scopes: [...set].sort() }));
  });
  const canFilter = $derived(
    scopesBySource.some((s) => s.scopes.length > 1) || hiddenScopes.length > 0,
  );
  const shownChecklist = $derived(shown(LOCAL_TASKS) ? checklist : []);
  /** Issues and open checklist items together, so each lands under its own day. */
  interface Row extends Dated {
    key: string;
    task?: Task;
    item?: Item;
  }
  const rows = $derived<Row[]>([
    ...shownTasks.map((task) => ({
      key: task.key,
      due: task.due,
      priority: task.priority,
      title: task.title,
      task,
    })),
    ...shownChecklist
      .filter((i) => !i.done)
      .map((item) => ({
        key: `checklist/${item.line}`,
        due: item.due,
        priority: 0,
        title: item.text,
        item,
      })),
  ]);
  const groups = $derived(groupTasks(rows));
  /** The task app new tasks go to, if you chose one and it can still make issues. */
  const chosen = $derived(writers(tools).find((w) => w.connection === addTo));
  const done = $derived(shownChecklist.filter((i) => i.done));
  /** The task apps that can be connected here, shown as cards while there is nothing to show. */
  const apps = ["linear", "github", "task-app"].flatMap((id) => integration(id) ?? []);

  async function load() {
    const id = ++loadId;
    loading = true;
    try {
      // What you chose here while this was reading is newer than what it read.
      const epoch = prefsEpoch;
      const clean = saving === 0;
      const found = await sourcesOf();
      const [text, saved] = await Promise.all([readChecklist(), getSettings()]);
      if (id !== loadId) return;
      tools = found;
      checklist = parseChecklist(text);
      if (clean && saving === 0 && epoch === prefsEpoch) {
        const strings = (v: unknown) =>
          Array.isArray(v) ? v.filter((n): n is string => typeof n === "string") : [];
        hiddenScopes = strings(saved.settings.taskScopesHidden);
        hidden = strings(saved.settings.taskSourcesHidden);
        const choice = saved.settings.taskAddTo;
        addTo = typeof choice === "string" && choice ? choice : LOCAL_TASKS;
      }
      // A hidden task app isn't asked for anything.
      const visible = found.filter((t) => shown(t.connection));
      const asked = readers(visible).length > 0;
      asking = asked;
      const loaded = asked ? await loadTasks(visible) : { tasks: [], errors: [] };
      if (id !== loadId) return;
      // The open tasks show now; the finished ones follow. Never both at once: the app allows
      // only four calls at a time.
      errors = loaded.errors;
      tasks = loaded.tasks;
      const recent = asked ? await loadCompleted(visible) : [];
      if (id !== loadId) return;
      completed = recent;
    } catch (e) {
      if (id === loadId) problem = `Couldn't load your tasks: ${String(e)}`;
    } finally {
      if (id === loadId) {
        loading = false;
        asking = false;
      }
    }
  }

  /** Shows or hides one source, and remembers it. A source being shown again is read again. */
  async function toggleSource(name: string) {
    const wasHidden = !shown(name);
    prefsEpoch++;
    hidden = wasHidden ? hidden.filter((n) => n !== name) : [...hidden, name];
    await persist();
    if (wasHidden && name !== LOCAL_TASKS) void load();
  }

  /** Remembers what is hidden. */
  const persist = async () => {
    saving++;
    try {
      await attempt("Couldn't save your choice", () =>
        saveTaskView({
          hiddenSources: $state.snapshot(hidden),
          hiddenScopes: $state.snapshot(hiddenScopes),
        }),
      );
    } finally {
      saving--;
    }
  };

  /** Brings back everything hidden. */
  function showAll() {
    const reload = hidden.some((n) => n !== LOCAL_TASKS);
    prefsEpoch++;
    hidden = [];
    hiddenScopes = [];
    void persist();
    if (reload) void load();
  }

  /** Shows or hides one repository or team. What is loaded is only filtered, not read again. */
  async function toggleScope(connection: string, scope: string) {
    const key = `${connection}::${scope}`;
    prefsEpoch++;
    hiddenScopes = hiddenScopes.includes(key)
      ? hiddenScopes.filter((k) => k !== key)
      : [...hiddenScopes, key];
    await persist();
  }

  function openFilter(event: MouseEvent) {
    if (filterOpen) {
      filterOpen = false;
      return;
    }
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
    filterAt = { x: Math.max(8, Math.min(box.left, window.innerWidth - 264)), y: box.bottom + 4 };
    menuFor = null;
    filterOpen = true;
  }

  /** Runs a change and shows its error, if any, in place of the usual list. */
  async function attempt(what: string, run: () => Promise<void>) {
    problem = null;
    try {
      await run();
    } catch (e) {
      problem = `${what}: ${e instanceof Error ? e.message : String(e)}`;
    }
  }

  async function add(event: Event) {
    event.preventDefault();
    const title = draft.trim();
    if (!title || adding) return;
    adding = true;
    await attempt("Couldn't add it", async () => {
      if (chosen) {
        const made = await addTask(chosen.connection, title, dueToday);
        // It exists now: clear the box so pressing Enter again can't make a second one.
        draft = "";
        await load();
        if (made) {
          // Shown at once, even if the connector's list doesn't include it yet.
          if (!tasks.some((t) => t.key === made.key)) tasks = [...tasks, made];
        } else {
          problem = `Added, but ${chosen.connection} didn't say which issue it made, so it may not be assigned to you.`;
        }
      } else {
        checklist = parseChecklist(await updateChecklist((t) => withItem(t, title)));
      }
      draft = "";
    });
    adding = false;
  }

  async function finish(task: Task) {
    if (finishing.has(task.key)) return;
    // A load that began before this is out of date once the task is done.
    loadId++;
    finishing = new Set(finishing).add(task.key);
    await attempt("Couldn't mark it done", async () => {
      await completeTask(task);
      // Gone from the list at once; the next load confirms it.
      tasks = tasks.filter((t) => t.key !== task.key);
      completed = [
        { ...task, completedAt: new Date() },
        ...completed.filter((t) => t.key !== task.key),
      ];
    });
    const next = new Set(finishing);
    next.delete(task.key);
    finishing = next;
  }

  const change = (item: Item, how: "toggle" | "remove") =>
    attempt("Couldn't change the checklist", async () => {
      checklist = parseChecklist(await updateChecklist((t) => changeItem(t, item, how)));
    });

  const clearDone = () =>
    attempt("Couldn't clear the checklist", async () => {
      checklist = parseChecklist(await updateChecklist(withoutDone));
    });

  /** The task whose own page is open, in place of the list. */
  let detail = $state<DetailView | null>(null);

  /** Opens a task's page; Linear's description is fetched first, as its list does not carry it. */
  async function openTask(task: Task) {
    const text = isLinear(task.connection) ? await loadDescription(task) : task.description;
    detail = detailForTask(task, text);
  }

  const detailForTask = (task: Task, text: string | null): DetailView => {
    const found = integrationForConnection(task.connection, servers);
    // What an app lets you change is what its tools take; GitHub is read-only here.
    const editable = canSetDue(task);
    return {
      key: task.key,
      title: task.title,
      notes: text ?? "",
      due: task.due,
      priority: task.priority,
      meta: [task.connection, task.identifier, task.scope].filter(Boolean).join(" · "),
      icon: found?.icon ?? "plug",
      site: found ? siteOf(found, servers) : undefined,
      // Notes are left alone when the description could not be read: saving would replace it.
      editable: {
        title: editable,
        notes: editable && text !== null,
        due: editable,
        priority: editable,
      },
      open: task.url
        ? { label: `Open in ${task.connection}`, run: () => void openLink(task.url) }
        : undefined,
      save: async (c) => {
        await saveTask(task, {
          title: c.title,
          description: c.notes,
          due: c.due,
          priority: c.priority,
        });
        tasks = tasks.map((t) =>
          t.key !== task.key
            ? t
            : {
                ...t,
                ...(c.title !== undefined ? { title: c.title } : {}),
                ...(c.notes !== undefined ? { description: c.notes } : {}),
                ...(c.due !== undefined ? { due: c.due && startOfDay(c.due) } : {}),
                ...(c.priority !== undefined ? { priority: c.priority } : {}),
              },
        );
      },
    };
  };

  const detailForItem = (first: Item): DetailView => {
    // The item as the file has it now: each save changes its line, and the next must match.
    let item = first;
    return {
      key: `checklist/${first.line}`,
      title: item.text,
      notes: item.notes,
      due: item.due,
      priority: 0,
      meta: "Checklist · Local Chat",
      icon: "tasks",
      editable: { title: true, notes: true, due: true, priority: false },
      links: item.links,
      // One entry per address: two tasks can share one, and the list is keyed by it.
      linkChoices: [...new Map(tasks.filter((t) => t.url).map((t) => [t.url, t])).values()].map(
        (t) => ({ label: `${t.identifier} ${t.title}`, url: t.url }),
      ),
      open: { label: "Open in Local Chat", run: forItem(item).open },
      save: async (c) => {
        checklist = parseChecklist(
          await updateChecklist((t) => {
            if (!itemMatches(t, item)) {
              throw new Error("This item changed in the file. Go back and open it again.");
            }
            return withItemEdit(t, item, {
              text: c.title,
              notes: c.notes,
              due: c.due,
              links: c.links,
            });
          }),
        );
        item = checklist.find((i) => i.line === item.line) ?? item;
      },
    };
  };

  /** A row being dragged by its handle to another day's section. */
  interface Drag {
    target: MenuTarget;
    label: string;
    from: GroupName;
    x: number;
    y: number;
    /** Set once the pointer has moved a little, so a click on the handle does nothing. */
    active: boolean;
    over: GroupName | null;
  }
  let drag = $state<Drag | null>(null);

  const GROUP_NAMES: GroupName[] = ["Overdue", "Today", "Upcoming", "No date"];
  const isGroup = (name: unknown): name is GroupName => GROUP_NAMES.includes(name as GroupName);

  /** The due day dropping on a section gives: none for No date, tomorrow for Upcoming. Overdue takes no drop. */
  function dropDay(name: GroupName): Date | null | undefined {
    if (name === "Today") return inDays(0);
    if (name === "Upcoming") return inDays(1);
    if (name === "No date") return null;
    return undefined;
  }

  /** The sections shown: while dragging, every day you can drop on, even an empty one. */
  const shownGroups = $derived.by(() => {
    if (!drag?.active) return groups;
    const have = new Map(groups.map((g) => [g.name, g]));
    return GROUP_NAMES.flatMap((name) =>
      have.has(name) ? [have.get(name)!] : name === "Overdue" ? [] : [{ name, tasks: [] as Row[] }],
    );
  });

  /** Ends a drag in progress; the listeners on the window must not outlive the view. */
  let dragCleanup: (() => void) | null = null;

  function startDrag(event: PointerEvent, target: MenuTarget, label: string, from: GroupName) {
    if (event.button !== 0) return;
    event.preventDefault();
    menuFor = null;
    filterOpen = false;
    const startX = event.clientX;
    const startY = event.clientY;
    drag = { target, label, from, x: startX, y: startY, active: false, over: null };

    const move = (e: PointerEvent) => {
      if (!drag) return;
      const active = drag.active || Math.hypot(e.clientX - startX, e.clientY - startY) > 4;
      const under = document.elementFromPoint?.(e.clientX, e.clientY);
      const name = (under?.closest("[data-group]") as HTMLElement | null)?.dataset.group;
      drag = {
        ...drag,
        active,
        x: e.clientX,
        y: e.clientY,
        over: active && isGroup(name) ? name : null,
      };
    };
    const stop = () => {
      dragCleanup = null;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key);
    };
    const up = () => {
      stop();
      const done = drag;
      drag = null;
      if (!done?.active || !done.over || done.over === done.from) return;
      const day = dropDay(done.over);
      if (day !== undefined) void done.target.moveDue(day);
    };
    const cancel = () => {
      stop();
      drag = null;
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") cancel();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key);
    dragCleanup = cancel;
  }

  function openMenu(event: MouseEvent, target: MenuTarget) {
    if (menuFor?.key === target.key) {
      menuFor = null;
      return;
    }
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
    // Below the button with right edges lined up; above it when there is no room below.
    const room = window.innerHeight - box.bottom;
    at = {
      x: Math.max(8, box.right - 192),
      y: room < 240 ? Math.max(8, box.top - 220) : box.bottom + 4,
    };
    menuFor = target;
  }

  const forTask = (task: Task): MenuTarget => ({
    key: task.key,
    openLabel: `Open in ${task.connection}`,
    canOpen: !!task.url,
    canDue: canSetDue(task),
    due: task.due,
    open: () => void openLink(task.url),
    // Changed in its app, and in the list at once.
    moveDue: (day) =>
      attempt("Couldn't change the due date", async () => {
        await setDue(task, day);
        tasks = tasks.map((t) => (t.key === task.key ? { ...t, due: day && startOfDay(day) } : t));
      }),
  });

  const forItem = (item: Item): MenuTarget => ({
    key: `checklist/${item.line}`,
    openLabel: "Open in Local Chat",
    canOpen: true,
    canDue: true,
    due: item.due,
    open: () =>
      void attempt("Couldn't open the checklist", async () =>
        openInMainWindow(await checklistKey()),
      ),
    moveDue: (day) =>
      attempt("Couldn't change the due date", async () => {
        checklist = parseChecklist(await updateChecklist((t) => withItemDue(t, item, day)));
      }),
    remove: () => void change(item, "remove"),
  });

  /** Runs a menu choice and closes the menu. */
  function choose(target: MenuTarget, day: Date | null) {
    menuFor = null;
    void target.moveDue(day);
  }

  const inDays = (n: number) => {
    const d = startOfDay(new Date());
    d.setDate(d.getDate() + n);
    return d;
  };

  function dueText(task: { due: Date | null }): string {
    return task.due
      ? task.due.toLocaleDateString(undefined, { month: "short", day: "numeric" })
      : "";
  }

  onMount(() => {
    void load();
    void listMcpServers()
      .then((found) => (servers = found ?? []))
      .catch(() => {});
    // Coming back to the window is the moment to look again.
    const onFocus = () => {
      // Not while a change is being made: the list is about to change anyway.
      if (!adding && finishing.size === 0) void load();
    };
    window.addEventListener("focus", onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
      dragCleanup?.();
    };
  });
</script>

<!-- Closes on a press outside the menu, on Escape, and when the window loses focus. -->
<svelte:window
  onkeydown={(e) => {
    if (e.key === "Escape") {
      menuFor = null;
      filterOpen = false;
    }
  }}
  onpointerdowncapture={(e) => {
    const target = e.target as HTMLElement;
    if (!target.closest(".menu, .more, .filter-button")) {
      menuFor = null;
      filterOpen = false;
    }
  }}
  onblur={() => {
    menuFor = null;
    filterOpen = false;
  }}
/>

<div class="tasks">
  {#if detail}
    <TaskDetail view={detail} onBack={() => (detail = null)} />
  {:else}
    <form class="add" onsubmit={add}>
      <input
        bind:this={addBox}
        bind:value={draft}
        type="text"
        placeholder="Add a task"
        aria-label="Add a task"
        autocomplete="off"
        disabled={adding}
      />
      {#if chosen}
        <label class="today">
          <input type="checkbox" bind:checked={dueToday} />
          Today
        </label>
      {/if}
      {#if sourceNames.length > 1 || canFilter}
        <button
          type="button"
          class="filter-button"
          class:active={hidden.length + hiddenScopes.length > 0}
          aria-label="Filter tasks"
          title="Choose where tasks come from"
          aria-haspopup="menu"
          aria-expanded={filterOpen}
          onclick={openFilter}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M2.5 3.5h11L9.5 8.5v4l-3 1v-5z" />
          </svg>
        </button>
      {/if}
      <button type="submit" class="go" aria-label="Add" disabled={adding || !draft.trim()}>
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10" /></svg>
      </button>
    </form>
    <div class="list" onscroll={() => ((menuFor = null), (filterOpen = false))}>
      {#if loading && rows.length === 0}
        <p class="empty">Loading…</p>
      {:else if rows.length === 0 && errors.length === 0 && hidden.length + hiddenScopes.length > 0}
        <p class="empty">Your filters are hiding everything.</p>
        <p class="empty"><button type="button" class="link" onclick={showAll}>Show all</button></p>
      {:else if rows.length === 0 && errors.length === 0 && checklist.length === 0}
        {#if hasApp}
          <p class="empty">Nothing open.</p>
        {:else}
          <p class="empty">Your checklist is empty. Add a task above, or see your issues here.</p>
          <div class="apps">
            {#each apps as app (app.id)}
              <button
                type="button"
                class="app"
                onclick={() => openRouteInMainWindow(`#/settings/integrations/${app.id}`)}
              >
                <IntegrationIcon icon={app.icon} site={siteOf(app, servers)} />
                <span class="what">
                  <span class="name">Connect {app.name}</span>
                  <span class="summary">{app.summary}</span>
                </span>
              </button>
            {/each}
          </div>
        {/if}
      {/if}
      {#each shownGroups as group (group.name)}
        <section
          data-group={group.name}
          class:target={drag?.active && group.name !== "Overdue"}
          class:over={drag?.active && drag.over === group.name && drag.from !== group.name}
        >
          <h3 class:overdue={group.name === "Overdue"}>{group.name}</h3>
          {#if group.tasks.length === 0}
            <p class="drop-hint">Drop here</p>
          {/if}
          <ul>
            {#each group.tasks as row (row.key)}
              <li class:lifted={drag?.active && drag.target.key === row.key}>
                {#if row.task}
                  {@const task = row.task}
                  {#if canSetDue(task)}
                    {@render grip(
                      `Drag ${task.identifier} to another day`,
                      forTask(task),
                      task.title,
                      group.name,
                    )}
                  {/if}
                  <button
                    type="button"
                    class="tick"
                    aria-label={`Mark ${task.identifier} done`}
                    disabled={finishing.has(task.key) || !canFinish(task)}
                    title={canFinish(task) ? undefined : `Close it on ${task.connection}`}
                    onclick={() => finish(task)}
                  ></button>
                  {@render source(task.connection)}
                  <button
                    type="button"
                    class="title"
                    title={task.title}
                    onclick={() => void openTask(task)}
                  >
                    {task.title}
                  </button>
                  {#if task.priority > 0 && task.priority < 3}
                    <span class="priority">{priorityName(task.priority)}</span>
                  {/if}
                  <span class="id">{task.identifier}</span>
                  {#if group.name !== "Today" && task.due}
                    <span class="due" class:overdue={group.name === "Overdue"}>{dueText(task)}</span
                    >
                  {/if}
                  {@render more(`Actions for ${task.identifier}`, forTask(task))}
                {:else if row.item}
                  {@const item = row.item}
                  {@render grip(
                    `Drag ${item.text} to another day`,
                    forItem(item),
                    item.text,
                    group.name,
                  )}
                  <button
                    type="button"
                    class="tick"
                    aria-label={`Tick off ${item.text}`}
                    onclick={() => change(item, "toggle")}
                  ></button>
                  {@render source(null)}
                  <button
                    type="button"
                    class="title"
                    title={item.text}
                    onclick={() => (detail = detailForItem(item))}
                  >
                    {item.text}
                  </button>
                  {#each item.links.slice(0, 3) as url (url)}
                    {@const info = describeLink(url)}
                    <button
                      type="button"
                      class="item-link"
                      title={`${info.label} (${url})`}
                      aria-label={`Open ${info.label}`}
                      onclick={() => void openLink(url)}
                    >
                      <IntegrationIcon small icon="plug" site={url} />
                    </button>
                  {/each}
                  {#if group.name !== "Today" && item.due}
                    <span class="due" class:overdue={group.name === "Overdue"}>{dueText(item)}</span
                    >
                  {/if}
                  {@render more(`Actions for ${item.text}`, forItem(item))}
                {/if}
              </li>
            {/each}
          </ul>
        </section>
      {/each}
      {#each errors as line (line)}
        <p class="error">{line}</p>
      {/each}
      {#if asking && rows.length > 0}
        <div class="asking">
          <TypingDots label="Loading tasks from your apps" />
        </div>
      {/if}
      {#if shownCompleted.length > 0 || done.length > 0}
        <section>
          <h3>
            Recently completed
            {#if done.length > 0}
              <button type="button" class="clear" onclick={clearDone}>Clear</button>
            {/if}
          </h3>
          <ul>
            {#each shownCompleted as task (task.key)}
              <li class="finished">
                <button
                  type="button"
                  class="tick on"
                  aria-label={`${task.identifier} is done`}
                  disabled
                ></button>
                {@render source(task.connection)}
                <button
                  type="button"
                  class="title"
                  title={task.url ? "Open in your task app" : task.title}
                  disabled={!task.url}
                  onclick={() => openLink(task.url)}
                >
                  {task.title}
                </button>
                <span class="id">{task.identifier}</span>
              </li>
            {/each}
            {#each done as item (item.line)}
              <li class="finished">
                <button
                  type="button"
                  class="tick on"
                  aria-label={`Untick ${item.text}`}
                  onclick={() => change(item, "toggle")}
                ></button>
                {@render source(null)}
                <span class="title plain">{item.text}</span>
              </li>
            {/each}
          </ul>
        </section>
      {/if}
    </div>
  {/if}
  {#if problem}
    <p class="error" role="alert">{problem}</p>
  {/if}
</div>

{#snippet grip(label: string, target: MenuTarget, title: string, from: GroupName)}
  <button
    type="button"
    class="grip"
    aria-label={label}
    title="Drag to change the due date"
    onpointerdown={(e) => startDrag(e, target, title, from)}
  >
    <svg viewBox="0 0 16 16" aria-hidden="true" fill="currentColor">
      <circle cx="6" cy="4" r="1.2" /><circle cx="10" cy="4" r="1.2" />
      <circle cx="6" cy="8" r="1.2" /><circle cx="10" cy="8" r="1.2" />
      <circle cx="6" cy="12" r="1.2" /><circle cx="10" cy="12" r="1.2" />
    </svg>
  </button>
{/snippet}

{#snippet more(label: string, target: MenuTarget)}
  <button
    type="button"
    class="more"
    aria-label={label}
    aria-haspopup="menu"
    aria-expanded={menuFor?.key === target.key}
    onclick={(e) => openMenu(e, target)}
  >
    <svg viewBox="0 0 16 16" aria-hidden="true" fill="currentColor">
      <circle cx="3" cy="8" r="1.3" /><circle cx="8" cy="8" r="1.3" /><circle
        cx="13"
        cy="8"
        r="1.3"
      />
    </svg>
  </button>
{/snippet}

{#snippet source(connection: string | null)}
  {@const found = connection ? integrationForConnection(connection, servers) : undefined}
  <span class="source" title={connection ?? "Local Chat checklist"}>
    <IntegrationIcon
      small
      icon={found?.icon ?? (connection ? "plug" : "tasks")}
      site={found ? siteOf(found, servers) : undefined}
    />
  </span>
{/snippet}

{#if drag?.active}
  <div class="ghost" style:left={`${drag.x + 12}px`} style:top={`${drag.y + 12}px`}>
    {drag.label}
  </div>
{/if}

{#if filterOpen}
  <div
    class="menu filter"
    role="group"
    aria-label="Filter tasks"
    style:left={`${filterAt.x}px`}
    style:top={`${filterAt.y}px`}
  >
    <p class="label">Show tasks from</p>
    {#each sourceNames as name (name)}
      <label class="scope">
        <input type="checkbox" checked={shown(name)} onchange={() => toggleSource(name)} />
        {@render source(name === LOCAL_TASKS ? null : name)}
        {name === LOCAL_TASKS ? "Checklist" : name}
      </label>
    {/each}
    {#each scopesBySource.filter((g) => g.scopes.length > 1 || hiddenScopes.some( (k) => k.startsWith(`${g.connection}::`) )) as group (group.connection)}
      <hr />
      <p class="label">{group.connection}</p>
      {#each group.scopes as scope (scope)}
        <label class="scope">
          <input
            type="checkbox"
            checked={!hiddenScopes.includes(`${group.connection}::${scope}`)}
            onchange={() => toggleScope(group.connection, scope)}
          />
          {scope}
        </label>
      {/each}
    {/each}
    {#if hidden.length + hiddenScopes.length > 0}
      <hr />
      <button type="button" onclick={showAll}> Show all </button>
    {/if}
  </div>
{/if}

{#if menuFor}
  {@const target = menuFor}
  <div class="menu" role="menu" style:left={`${at.x}px`} style:top={`${at.y}px`}>
    <button
      type="button"
      role="menuitem"
      disabled={!target.canOpen}
      onclick={() => {
        target.open();
        menuFor = null;
      }}
    >
      {target.openLabel}
    </button>
    {#if target.canDue}
      <hr />
      <p class="label">Due date</p>
      <button type="button" role="menuitem" onclick={() => choose(target, inDays(0))}>Today</button>
      <button type="button" role="menuitem" onclick={() => choose(target, inDays(1))}>
        Tomorrow
      </button>
      <button type="button" role="menuitem" onclick={() => choose(target, inDays(7))}>
        In a week
      </button>
      <label class="pick">
        Pick a date
        <input
          type="date"
          aria-label="Pick a due date"
          value={target.due ? ymd(target.due) : ""}
          onchange={(e) => {
            const [y, m, d] = e.currentTarget.value.split("-").map(Number);
            if (y && m && d) choose(target, new Date(y, m - 1, d));
          }}
        />
      </label>
      {#if target.due}
        <button type="button" role="menuitem" onclick={() => choose(target, null)}>
          Remove due date
        </button>
      {/if}
    {/if}
    {#if target.remove}
      {@const remove = target.remove}
      <hr />
      <button
        type="button"
        role="menuitem"
        class="danger"
        onclick={() => {
          // Before closing: the menu's row is gone once it closes.
          remove();
          menuFor = null;
        }}
      >
        Remove from checklist
      </button>
    {/if}
  </div>
{/if}

<style>
  /* The floating header sits over the top of the page, so the content starts below it. */
  .tasks {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: var(--space-0);
    padding-top: var(--size-quick-bar);
  }
  .add {
    display: flex;
    flex: none;
    align-items: center;
    gap: var(--space-2);
    padding: var(--space-0) var(--space-4) var(--space-2);
  }
  .add input[type="text"] {
    flex: 1;
    min-width: var(--space-0);
    padding: var(--space-2) var(--space-3);
    font: inherit;
    font-size: var(--font-size-sm);
    color: var(--color-text);
    /* Frosted glass, like the buttons in the header. */
    background: var(--color-glass);
    backdrop-filter: blur(var(--size-blur-glass)) saturate(1.6);
    border: var(--border-width) solid var(--color-glass-edge);
    border-radius: var(--radius-full);
    box-shadow: var(--shadow-glass);
  }
  .add input[type="text"]::placeholder {
    color: var(--color-text-muted);
  }
  .today {
    display: flex;
    flex: none;
    align-items: center;
    gap: var(--space-1);
    font-size: var(--font-size-xs);
    color: var(--color-text-muted);
  }
  .go {
    display: grid;
    flex: none;
    place-items: center;
    width: var(--space-6);
    height: var(--space-6);
    padding: var(--space-0);
    color: var(--color-accent);
    background: var(--color-glass);
    backdrop-filter: blur(var(--size-blur-glass)) saturate(1.6);
    border: var(--border-width) solid var(--color-glass-edge);
    border-radius: var(--radius-full);
    box-shadow: var(--shadow-glass);
    cursor: pointer;
  }
  .go:disabled {
    opacity: 0.4;
    cursor: default;
  }
  .go svg {
    width: var(--size-icon);
    height: var(--size-icon);
    fill: none;
    stroke: currentColor;
    stroke-width: 1.5;
    stroke-linecap: round;
  }
  .list {
    flex: 1;
    min-height: var(--space-0);
    padding: var(--space-0) var(--space-1) var(--space-4);
    overflow-y: auto;
  }
  h3 {
    margin: var(--space-3) var(--space-3) var(--space-1);
    font-size: var(--font-size-xs);
    font-weight: var(--font-weight-medium);
    color: var(--color-text-muted);
    text-transform: uppercase;
  }
  h3.overdue {
    color: var(--color-danger);
  }
  ul {
    margin: var(--space-0);
    padding: var(--space-0);
    list-style: none;
  }
  li {
    position: relative;
    display: flex;
    align-items: center;
    gap: var(--space-2);
    padding: var(--space-1) var(--space-3);
    font-size: var(--font-size-sm);
    border-radius: var(--radius-md);
  }
  /* The handle sits in the row's left padding, and shows with the row's other controls. */
  .grip {
    position: absolute;
    inset-block: 0;
    left: var(--space-0);
    display: grid;
    place-items: center;
    width: var(--space-3);
    padding: var(--space-0);
    color: var(--color-text-faint);
    background: none;
    border: none;
    cursor: grab;
    opacity: 0;
    touch-action: none;
  }
  .grip svg {
    width: var(--size-icon);
    height: var(--size-icon);
  }
  li:hover .grip,
  li:focus-within .grip {
    opacity: 1;
  }
  .grip:hover {
    color: var(--color-text);
  }
  li.lifted {
    opacity: 0.4;
  }
  /* While dragging, each day you can drop on shows, and the one under the pointer lights up. */
  section.target {
    border-radius: var(--radius-md);
    outline: var(--border-width) dashed var(--color-border);
  }
  section.over {
    background: var(--color-accent-subtle);
    outline-color: var(--color-accent);
  }
  .drop-hint {
    margin: var(--space-0);
    padding: var(--space-2) var(--space-3);
    font-size: var(--font-size-xs);
    color: var(--color-text-faint);
  }
  .ghost {
    position: fixed;
    z-index: var(--z-menu);
    max-width: var(--size-menu-min);
    padding: var(--space-1) var(--space-3);
    overflow: hidden;
    font-size: var(--font-size-sm);
    color: var(--color-text);
    text-overflow: ellipsis;
    white-space: nowrap;
    pointer-events: none;
    background: var(--color-surface-raised);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-lg);
  }
  /* The row lights up on hover, while its menu is open, and on keyboard focus. */
  li:hover,
  li:focus-within,
  li:has(.more[aria-expanded="true"]) {
    background: var(--color-glass-hover);
  }
  .tick {
    flex: none;
    width: var(--size-icon);
    height: var(--size-icon);
    padding: var(--space-0);
    background: none;
    border: var(--border-width) solid var(--color-text-faint);
    border-radius: var(--radius-full);
    cursor: pointer;
  }
  .tick:hover:not(:disabled) {
    background: var(--color-success-subtle);
    border-color: var(--color-success);
  }
  .tick:disabled {
    opacity: 0.4;
  }
  .tick.on:disabled {
    opacity: 1;
    cursor: default;
  }
  .title {
    flex: 1;
    min-width: var(--space-0);
    padding: var(--space-0);
    overflow: hidden;
    font: inherit;
    color: var(--color-text);
    text-align: left;
    text-overflow: ellipsis;
    white-space: nowrap;
    background: none;
    border: none;
    cursor: pointer;
  }
  .title.plain {
    cursor: default;
    white-space: normal;
  }
  .finished .title {
    color: var(--color-text-faint);
    text-decoration: line-through;
  }
  .tick.on {
    background: var(--color-success);
    border-color: var(--color-success);
  }
  .clear {
    flex: none;
    padding: var(--space-0) var(--space-1);
    font: inherit;
    font-size: var(--font-size-xs);
    color: var(--color-text-faint);
    background: none;
    border: none;
    cursor: pointer;
  }
  .clear:hover {
    color: var(--color-danger);
  }
  .title:disabled {
    cursor: default;
  }
  .title:hover:not(:disabled) {
    text-decoration: underline;
  }
  .id,
  .due,
  .priority {
    flex: none;
    font-size: var(--font-size-xs);
    color: var(--color-text-faint);
  }
  .priority {
    color: var(--color-warning);
  }
  /* The same moving figure as while a chat is thinking; one is picked at random. */
  .asking {
    display: flex;
    justify-content: center;
    margin-top: var(--space-2);
  }
  .item-link {
    display: grid;
    flex: none;
    place-items: center;
    padding: var(--space-0);
    background: none;
    border: none;
    border-radius: var(--radius-sm);
    cursor: pointer;
  }
  .item-link:hover {
    background: var(--color-glass-hover);
  }
  .due.overdue {
    color: var(--color-danger);
  }
  .empty {
    margin: var(--space-4) var(--space-0);
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
    text-align: center;
  }
  .source {
    display: grid;
    flex: none;
    place-items: center;
  }
  /* Over the end of the row, so the row's text can run the full width until you hover it. */
  .more {
    position: absolute;
    inset-block: 0;
    right: var(--space-2);
    display: grid;
    place-items: center;
    width: var(--space-6);
    height: var(--space-6);
    margin-block: auto;
    padding: var(--space-0);
    color: var(--color-text-muted);
    background: none;
    border: none;
    border-radius: var(--radius-sm);
    opacity: 0;
    cursor: pointer;
  }
  .more svg {
    width: var(--size-icon);
    height: var(--size-icon);
  }
  /* Shown on hover, on keyboard focus, and while its menu is open. */
  li:hover .more,
  li:focus-within .more,
  .more[aria-expanded="true"] {
    opacity: 1;
  }
  /* Like Claude: the button blends into the row. Under it, the row's text fades out and its
     figures (id, due date) step aside, so nothing is cut off by a box. */
  li:hover .id,
  li:hover .due,
  li:hover .priority,
  li:focus-within .id,
  li:focus-within .due,
  li:focus-within .priority,
  li:has(.more[aria-expanded="true"]) .id,
  li:has(.more[aria-expanded="true"]) .due,
  li:has(.more[aria-expanded="true"]) .priority {
    display: none;
  }
  li:hover .title,
  li:focus-within .title,
  li:has(.more[aria-expanded="true"]) .title {
    text-overflow: clip;
    mask-image: linear-gradient(
      to right,
      var(--color-text) calc(100% - var(--space-12) - var(--space-6)),
      transparent calc(100% - var(--space-2))
    );
  }
  .more:hover,
  .more[aria-expanded="true"] {
    color: var(--color-text);
    background: var(--color-glass-hover);
  }
  .menu {
    position: fixed;
    z-index: var(--z-menu);
    min-width: var(--size-menu-min);
    padding: var(--space-1);
    /* Frosted glass, so what is behind the menu is blurred rather than showing through. */
    background: var(--color-glass-menu);
    backdrop-filter: blur(var(--size-blur-menu)) saturate(1.6);
    border: var(--border-width) solid var(--color-glass-edge);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-lg);
  }
  .menu button,
  .menu .pick {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-4);
    width: 100%;
    padding: var(--space-2) var(--space-3);
    font: inherit;
    font-size: var(--font-size-sm);
    color: var(--color-text);
    text-align: left;
    background: none;
    border: none;
    border-radius: var(--radius-md);
    cursor: pointer;
  }
  .menu button:hover:not(:disabled),
  .menu button:focus-visible {
    background: var(--color-glass-hover);
  }
  .menu button:disabled {
    color: var(--color-text-faint);
    cursor: default;
  }
  .menu .pick input {
    font: inherit;
    font-size: var(--font-size-xs);
    color: var(--color-text);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-sm);
  }
  .menu button.danger {
    color: var(--color-danger);
  }
  .menu.filter {
    max-height: var(--size-menu-max-height);
    overflow-y: auto;
  }
  .scope {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    padding: var(--space-1) var(--space-3);
    font-size: var(--font-size-sm);
    cursor: pointer;
  }
  .filter-button {
    display: grid;
    flex: none;
    place-items: center;
    width: var(--space-6);
    height: var(--space-6);
    padding: var(--space-0);
    color: var(--color-text-muted);
    background: var(--color-glass);
    backdrop-filter: blur(var(--size-blur-glass)) saturate(1.6);
    border: var(--border-width) solid var(--color-glass-edge);
    border-radius: var(--radius-full);
    box-shadow: var(--shadow-glass);
    cursor: pointer;
  }
  .filter-button svg {
    width: var(--size-icon);
    height: var(--size-icon);
    fill: none;
    stroke: currentColor;
    stroke-width: 1.4;
    stroke-linejoin: round;
  }
  .filter-button:hover,
  .filter-button[aria-expanded="true"] {
    color: var(--color-text);
    background: var(--color-glass-hover);
  }
  /* Something is hidden, so the button says so. */
  .filter-button.active {
    color: var(--color-accent);
  }
  .menu hr {
    margin: var(--space-1) var(--space-0);
    border: none;
    border-top: var(--border-width) solid var(--color-border);
  }
  .menu .label {
    margin: var(--space-0);
    padding: var(--space-1) var(--space-3);
    font-size: var(--font-size-xs);
    color: var(--color-text-faint);
  }
  .link {
    padding: var(--space-0);
    font: inherit;
    color: var(--color-accent);
    background: none;
    border: none;
    cursor: pointer;
  }
  .link:hover {
    text-decoration: underline;
  }
  .apps {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
  .app {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    padding: var(--space-3);
    font: inherit;
    color: var(--color-text);
    text-align: left;
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    cursor: pointer;
  }
  .app:hover {
    border-color: var(--color-accent);
  }
  .app .what {
    display: flex;
    flex-direction: column;
    min-width: var(--space-0);
  }
  .app .name {
    font-size: var(--font-size-sm);
    font-weight: var(--font-weight-medium);
  }
  .app .summary {
    font-size: var(--font-size-xs);
    color: var(--color-text-muted);
  }
  .error {
    margin: var(--space-2) var(--space-4);
    padding: var(--space-2) var(--space-3);
    font-size: var(--font-size-sm);
    color: var(--color-danger);
    background: var(--color-danger-subtle);
    border-radius: var(--radius-md);
  }
</style>
