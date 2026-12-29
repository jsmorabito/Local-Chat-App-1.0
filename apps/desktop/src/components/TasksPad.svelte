<script lang="ts" module>
  import Icon from "./Icon.svelte";
  /** One choice in the Tasks view's title menu: your checklist, a task app, or all of them. */
  export interface TaskChoice {
    id: string;
    label: string;
  }
</script>

<script lang="ts">
  import MenuList, { type MenuItem } from "./ui/MenuList.svelte";
  import { onMount, tick, untrack } from "svelte";
  import {
    getSettings,
    holdHome,
    saveTaskView,
    listMcpServers,
    openInMainWindow,
    openLink,
    openRouteInMainWindow,
    reconnectMcpServer,
    signInMcpServer,
    type McpServer,
  } from "../lib/backend";
  import { sourcesOf } from "../lib/connectorData";
  import {
    changeItem,
    itemsFromText,
    checklistKey,
    parseChecklist,
    readChecklist,
    updateChecklist,
    withItem,
    withItemDue,
    withItemEdit,
    withItems,
    currentItem,
    withoutDone,
    type Item,
  } from "../lib/checklist";
  import { syncChecklist } from "../lib/checklistSync";
  import { keepShown, lastShown } from "../lib/homeCache";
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
    troubles,
    disconnected,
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
  import { loadOrder, placed, saveOrder, withSection } from "../lib/taskOrder";
  import IntegrationIcon from "./IntegrationIcon.svelte";
  import TypingDots from "./TypingDots.svelte";
  import TaskDetail, { type DetailView } from "./TaskDetail.svelte";

  import type { WidgetTool } from "../lib/backend";

  interface Props {
    /** Counts the window's "new task" requests; each one puts the cursor in the add box. */
    addRequest?: number;
    /** What the window's switcher has chosen: "checklist", a task app's name, or "all". */
    view?: string;
    /** Tells the window what its switcher offers, which depends on the task apps you have. */
    onchoices?: (choices: TaskChoice[], current: string) => void;
  }
  let { addRequest = 0, view = "", onchoices }: Props = $props();
  /** What the list shows right now, as text for the side chat: open tasks under their day. */
  export function content(): string {
    return groups
      .map(
        (g) =>
          `${g.name}:\n${g.tasks
            .map((r) => `- ${r.title}${r.due ? ` (due ${ymd(r.due)})` : ""}`)
            .join("\n")}`,
      )
      .join("\n\n");
  }
  /** A new line is open at the top of the list for you to type a task into. */
  let drafting = $state(false);
  /** Puts the cursor in the new line as soon as it is there. */
  const focusOnMount = (node: HTMLInputElement) => node.focus();
  // A request made before this view was shown (it is made again each time you switch to it)
  // is not for it.
  let seenRequest = untrack(() => addRequest);
  $effect(() => {
    if (addRequest === seenRequest) return;
    seenRequest = addRequest;
    detail = null;
    // A task app's own list can only take a task if the app can make issues; the checklist isn't
    // shown there, so a task added to it would seem to vanish.
    if (!canAddHere()) {
      problem = `${current} can't add tasks from here. Choose Checklist or All Tasks to add one.`;
      return;
    }
    drafting = true;
  });
  const canAddHere = () =>
    untrack(
      () =>
        current === "checklist" ||
        current === "all" ||
        writers(tools).some((w) => w.connection === current),
    );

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
  /** The connector being signed in to in the browser (from an error line), if any. */
  let signingIn = $state<string | null>(null);
  /** The connector being connected to again (from an error card), if any. */
  let retrying = $state<string | null>(null);
  let draft = $state("");
  let draftBox = $state<HTMLInputElement | null>(null);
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
    /** Resolves to whether the change was made. */
    moveDue: (day: Date | null) => Promise<boolean>;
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

  /** The checklist is kept in step with Task App's (Settings › Floating window). */
  let syncing = false;
  /** What the last sync couldn't do. */
  let syncProblems = $state<string[]>([]);

  /** Brings the file and Task App's checklist into step, then shows the file again. */
  async function sync() {
    if (!syncing) return;
    try {
      const result = await syncChecklist();
      syncProblems = result?.problems ?? [];
      // Read again: you may have changed the file while it was syncing.
      if (result) checklist = parseChecklist(await readChecklist());
    } catch (e) {
      syncProblems = [`Couldn't sync with Task App: ${e instanceof Error ? e.message : String(e)}`];
    }
  }

  /** Changes the checklist file, shows it, and sends the change on if it is synced. */
  async function writeList(change: (text: string) => string) {
    checklist = parseChecklist(await updateChecklist(change));
    void sync();
  }

  /** Counts loads; a load that finishes after a newer one started or a task was ticked is dropped. */
  let loadId = 0;
  /** With a task app to read from, its issues are shown above your own checklist. */
  const hasApp = $derived(readers(tools).length > 0);
  /** Every place tasks can come from, to choose between: each task app, and your checklist. */
  const sourceNames = $derived([...new Set(readers(tools).map((t) => t.connection)), LOCAL_TASKS]);
  const shown = (name: string) => !hidden.includes(name);
  /** The task apps to switch between, in a steady order and without the ones you've hidden. */
  const appNames = $derived.by(() => {
    const order = (name: string) => {
      const at = ["linear", "task", "github"].findIndex((k) => name.toLowerCase().includes(k));
      return at < 0 ? 3 : at;
    };
    return [...new Set(readers(tools).map((t) => t.connection))]
      .filter(shown)
      .sort((a, b) => order(a) - order(b) || a.localeCompare(b));
  });
  const choices = $derived.by((): TaskChoice[] => {
    return [
      ...(shown(LOCAL_TASKS) ? [{ id: "checklist", label: "Checklist" }] : []),
      ...appNames.map((name) => ({ id: name, label: name })),
      // The checklist and a task app show together, so "All" needs at least one app.
      ...(appNames.length > 0 ? [{ id: "all", label: "All Tasks" }] : []),
    ];
  });
  /** The choice in force: the one made, or the combined list (or the checklist alone) if it has gone. */
  const current = $derived(
    choices.some((c) => c.id === view)
      ? view
      : choices.some((c) => c.id === "all")
        ? "all"
        : (choices[0]?.id ?? "checklist"),
  );
  $effect(() => onchoices?.(choices, current));
  const showChecklist = $derived(current === "checklist" || current === "all");
  const showApp = (connection: string) => current === "all" || current === connection;
  /** The checklist's own rows need no icon to say where they come from; the combined list does. */
  const markChecklist = $derived(current === "all");
  const scopeKey = (t: Task) => `${t.connection}::${t.scope}`;
  const visible = (t: Task) =>
    shown(t.connection) && showApp(t.connection) && !hiddenScopes.includes(scopeKey(t));
  const shownTasks = $derived(tasks.filter(visible));
  const shownCompleted = $derived(
    completed.filter(
      (t) => shown(t.connection) && showApp(t.connection) && !hiddenScopes.includes(scopeKey(t)),
    ),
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
  const shownChecklist = $derived(shown(LOCAL_TASKS) && showChecklist ? checklist : []);
  /** Issues and open checklist items together, so each lands under its own day. */
  interface Row extends Dated {
    key: string;
    /** What the row is kept under in the order you gave it: a checklist item's line number moves. */
    order: string;
    task?: Task;
    item?: Item;
  }
  const rows = $derived<Row[]>([
    ...shownTasks.map((task) => ({
      key: task.key,
      order: task.key,
      due: task.due,
      priority: task.priority,
      title: task.title,
      task,
    })),
    ...shownChecklist
      .filter((i) => !i.done)
      .map((item) => ({
        key: `checklist/${item.line}`,
        order: itemOrderKey(item, checklist),
        due: item.due,
        priority: 0,
        title: item.text,
        item,
      })),
  ]);
  /** A checklist item's place in the order you gave: its text, and which of the same text it is. */
  const itemOrderKey = (item: Item, all: Item[]) =>
    `checklist:${item.text}#${all.filter((i) => i.text === item.text && i.line < item.line).length}`;
  /** The order you gave the rows by dragging, which decides their order within a section. */
  let order = $state(loadOrder());
  const groups = $derived(
    groupTasks(rows).map((g) => ({ ...g, tasks: placed(g.tasks, (r) => r.order, order) })),
  );
  /** The task app new tasks go to, if you chose one and it can still make issues. */
  const chosen = $derived(
    current === "checklist"
      ? undefined
      : writers(tools).find((w) => w.connection === (current === "all" ? addTo : current)),
  );
  const done = $derived(shownChecklist.filter((i) => i.done));
  /** The task apps that can be connected here, shown as cards while there is nothing to show. */
  const apps = ["linear", "github", "task-app"].flatMap((id) => integration(id) ?? []);

  /** What Home keeps of this list between openings. */
  interface Kept {
    tools: WidgetTool[];
    tasks: Task[];
    completed: Task[];
    checklist: Item[];
    hidden: string[];
    hiddenScopes: string[];
    addTo: string;
  }
  const last = lastShown<Kept>("tasks");
  function restore(kept: Kept) {
    ({ tools, tasks, completed, checklist, hidden, hiddenScopes, addTo } = kept);
  }
  if (last) restore(last);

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
      syncing = saved.settings.taskChecklistSync === true;
      // Not waited for: the list shouldn't be held up by it.
      void checkServers();
      if (!syncing) syncProblems = [];
      void sync();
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
      // A list missing an app that didn't answer isn't worth showing next time.
      if (loaded.errors.length === 0) {
        keepShown("tasks", {
          tools,
          tasks: loaded.tasks,
          completed: recent,
          checklist,
          hidden,
          hiddenScopes,
          addTo,
        } satisfies Record<keyof Kept, unknown>);
      }
    } catch (e) {
      if (id === loadId) problem = `Couldn't load your tasks: ${String(e)}`;
    } finally {
      if (id === loadId) {
        loading = false;
        asking = false;
      }
    }
  }

  /** Reads the connectors, to say which task apps are turned on but not connected. */
  async function checkServers() {
    servers = (await listMcpServers().catch(() => null)) ?? servers;
  }
  const down = $derived(
    Object.entries(disconnected(servers)).filter(([name]) => !hidden.includes(name)),
  );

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

  const cards = $derived(
    troubles(
      [...errors, ...down.map(([name, why]) => `${name}: ${why}`)],
      syncProblems,
      tools.find((t) => t.tool === "list_checklist")?.connection ?? "Task App",
      syncing ? down.map(([name]) => name).filter((n) => !/linear|github/i.test(n)) : [],
    ),
  );

  async function serverNamed(connection: string): Promise<McpServer> {
    const all = await listMcpServers();
    const server = all.find((s) => s.name === connection || s.id === connection);
    if (!server) throw new Error("That connector isn't set up. Add it in Settings › Connectors.");
    return server;
  }

  /** Connects to the connector again, then reads the tasks. A dead connection stays dead without it. */
  async function retry(connection: string) {
    retrying = connection;
    problem = null;
    try {
      await reconnectMcpServer((await serverNamed(connection)).id);
      await load();
    } catch (e) {
      problem = `Couldn't reconnect to ${connection}: ${e instanceof Error ? e.message : String(e)}`;
    } finally {
      retrying = null;
    }
  }

  /** Opens the connector's sign-in page, then reads the tasks again. */
  async function signInTo(connection: string) {
    signingIn = connection;
    problem = null;
    // On Home, stay open behind the browser until the sign-in is done.
    void holdHome(true);
    try {
      await signInMcpServer((await serverNamed(connection)).id);
      await load();
    } catch (e) {
      problem = `Couldn't sign in to ${connection}: ${e instanceof Error ? e.message : String(e)}`;
    } finally {
      void holdHome(false);
      signingIn = null;
    }
  }

  /** Runs a change and shows its error, if any, in place of the usual list. */
  async function attempt(what: string, run: () => Promise<void>): Promise<boolean> {
    problem = null;
    try {
      await run();
      return true;
    } catch (e) {
      problem = `${what}: ${e instanceof Error ? e.message : String(e)}`;
      return false;
    }
  }

  async function add(event: Event) {
    event.preventDefault();
    const title = draft.trim();
    if (!title || adding) return;
    if (!canAddHere()) {
      problem = `${current} can't add tasks from here. Choose Checklist or All Tasks to add one.`;
      return;
    }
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
        await writeList((t) => withItem(t, title));
      }
      draft = "";
    });
    adding = false;
    // The checklist's line stays open, so you can type the next item. A line that couldn't be
    // saved stays too, with what you typed, next to the reason.
    if (chosen && !draft.trim()) drafting = false;
    else {
      await tick();
      draftBox?.focus();
    }
  }

  /** Several lines pasted into the checklist's new line become one item each. */
  async function pasteItems(event: ClipboardEvent) {
    if (chosen) return;
    const lines = (text: string) => itemsFromText(text.replace(/\r\n?/g, "\n"));
    const pasted = event.clipboardData?.getData("text/plain") ?? "";
    if (lines(pasted).length < 2) return;
    event.preventDefault();
    const input = event.currentTarget as HTMLInputElement;
    const start = input.selectionStart ?? draft.length;
    const end = input.selectionEnd ?? start;
    const items = lines(draft.slice(0, start) + pasted + draft.slice(end));
    const typed = draft;
    draft = "";
    const saved = await attempt("Couldn't add them", () => writeList((t) => withItems(t, items)));
    if (!saved && !draft) draft = typed;
  }

  /** Leaving the new line empty takes it away; with something typed it stays open. */
  function leaveDraft(event: FocusEvent) {
    // The window losing focus blurs the box too; coming back should find the line still there.
    if (!document.hasFocus()) return;
    const next = event.relatedTarget as Node | null;
    if (next && (event.currentTarget as HTMLElement).closest("form")?.contains(next)) return;
    if (!draft.trim() && !adding) drafting = false;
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
      await writeList((t) => changeItem(t, item, how));
    });

  const clearDone = () =>
    attempt("Couldn't clear the checklist", async () => {
      await writeList(withoutDone);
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
      meta: "Checklist · Interfacer",
      icon: "tasks",
      editable: { title: true, notes: true, due: true, priority: false },
      links: item.links,
      // One entry per address: two tasks can share one, and the list is keyed by it.
      linkChoices: [...new Map(tasks.filter((t) => t.url).map((t) => [t.url, t])).values()].map(
        (t) => ({ label: `${t.identifier} ${t.title}`, url: t.url }),
      ),
      open: { label: "Open in Interfacer", run: forItem(item).open },
      save: async (c) => {
        const oldList = checklist;
        let line = item.line;
        checklist = parseChecklist(
          await updateChecklist((t) => {
            const now = currentItem(t, item);
            if (!now) {
              throw new Error("This item changed in the file. Go back and open it again.");
            }
            line = now.line;
            return withItemEdit(t, now, {
              text: c.title,
              notes: c.notes,
              due: c.due,
              links: c.links,
            });
          }),
        );
        void sync();
        const before = itemOrderKey(item, oldList);
        item = checklist.find((i) => i.line === line) ?? item;
        // A renamed item keeps its place.
        const after = itemOrderKey(item, checklist);
        if (before !== after && order.includes(before)) {
          order = order.map((k) => (k === before ? after : k));
          saveOrder(order);
        }
      },
    };
  };

  /** A row being dragged, from anywhere on it, to a place in the same or another day's section. */
  interface Drag {
    target: MenuTarget;
    /** The row's key in the order you gave. */
    orderKey: string;
    label: string;
    from: GroupName;
    x: number;
    y: number;
    /** Set once the pointer has moved a little, so a click on the handle does nothing. */
    active: boolean;
    over: GroupName | null;
    /** Where in that section it would land, counting the rows there without this one. */
    index: number;
  }
  let drag = $state<Drag | null>(null);

  const GROUP_NAMES: GroupName[] = ["Overdue", "Today", "Upcoming", "No date"];
  const isGroup = (name: unknown): name is GroupName => GROUP_NAMES.includes(name as GroupName);

  /** The due day dropping on a section gives: none for No date, tomorrow for Upcoming. Overdue takes no drop from another section. */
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

  /** Pressing a row anywhere but on its own buttons picks it up. */
  function rowDown(event: PointerEvent, row: Row, target: MenuTarget, from: GroupName) {
    if ((event.target as HTMLElement).closest(".tick, .more, .item-link")) return;
    startDrag(event, target, row.order, row.title, from);
  }

  function startDrag(
    event: PointerEvent,
    target: MenuTarget,
    orderKey: string,
    label: string,
    from: GroupName,
  ) {
    if (event.button !== 0) return;
    event.preventDefault();
    menuFor = null;
    filterOpen = false;
    const startX = event.clientX;
    const startY = event.clientY;
    drag = {
      target,
      orderKey,
      label,
      from,
      x: startX,
      y: startY,
      active: false,
      over: null,
      index: 0,
    };

    const move = (e: PointerEvent) => {
      if (!drag) return;
      const active = drag.active || Math.hypot(e.clientX - startX, e.clientY - startY) > 4;
      const under = document.elementFromPoint?.(e.clientX, e.clientY);
      const section = under?.closest("[data-group]") as HTMLElement | null;
      const name = section?.dataset.group;
      // Another day's section takes it only where its due date can change to that day.
      const allowed =
        isGroup(name) &&
        (name === drag.from || (drag.target.canDue && dropDay(name) !== undefined));
      let index = 0;
      if (active && allowed && section) {
        // It lands before the first row whose middle is below the pointer.
        const rowsHere = [...section.querySelectorAll<HTMLElement>("li[data-order]:not(.lifted)")];
        index = rowsHere.filter((li) => {
          const box = li.getBoundingClientRect();
          return e.clientY > box.top + box.height / 2;
        }).length;
      }
      drag = {
        ...drag,
        active,
        x: e.clientX,
        y: e.clientY,
        over: active && allowed ? (name as GroupName) : null,
        index,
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
      if (!done?.active) return;
      // The click that ends a drag is not a click on the row's title.
      const swallow = (ev: Event) => {
        ev.stopPropagation();
        ev.preventDefault();
      };
      window.addEventListener("click", swallow, true);
      setTimeout(() => window.removeEventListener("click", swallow, true), 0);
      if (!done.over) return;
      // The section as you left it: its other rows, with this one at the place you chose.
      const here = (groups.find((g) => g.name === done.over)?.tasks ?? []).map((r) => r.order);
      const keys = here.filter((k) => k !== done.orderKey);
      keys.splice(done.index, 0, done.orderKey);
      const keep = () => {
        order = withSection(order, keys);
        saveOrder(order);
      };
      if (done.over === done.from) {
        // Dropped where it was: nothing to remember, and the usual order carries on.
        if (keys.join("\n") !== here.join("\n")) keep();
        return;
      }
      const day = dropDay(done.over);
      if (day === undefined) return;
      // Its place counts only once its due date has changed.
      void done.target.moveDue(day).then((moved) => moved && keep());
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
    openLabel: "Open in Interfacer",
    canOpen: true,
    canDue: true,
    due: item.due,
    open: () =>
      void attempt("Couldn't open the checklist", async () =>
        openInMainWindow(await checklistKey()),
      ),
    moveDue: (day) =>
      attempt("Couldn't change the due date", async () => {
        await writeList((t) => withItemDue(t, item, day));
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
    // Your apps connect a moment after the app starts, so the first look can find none: look
    // again every few seconds until one shows up, for up to half a minute.
    let looks = 0;
    const lookAgain = setInterval(() => {
      const settled = !servers.some((s) => s.enabled && s.status?.state === "connecting");
      if ((readers(tools).length > 0 && settled) || ++looks > 10) {
        clearInterval(lookAgain);
        return;
      }
      // Only the list of apps is read; the whole view is read again once one is there.
      void checkServers();
      void sourcesOf()
        .then((found) => {
          if (readers(found).length > 0 && readers(tools).length === 0) {
            clearInterval(lookAgain);
            if (!adding && finishing.size === 0) void load();
          }
        })
        .catch(() => {});
    }, 3000);
    // Coming back to the window is the moment to look again.
    const onFocus = () => {
      // Not while a change is being made: the list is about to change anyway.
      if (!adding && finishing.size === 0) void load();
    };
    window.addEventListener("focus", onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
      clearInterval(lookAgain);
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
    {#if current !== "checklist" && (sourceNames.length > 1 || canFilter)}
      <div class="tools">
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
          <Icon name="funnel" />
        </button>
      </div>
    {/if}
    <div class="list" onscroll={() => ((menuFor = null), (filterOpen = false))}>
      {#if drafting}
        <!-- The + in the window's bar opens this line, as a new item at the top of the list. -->
        <form class="draft" onsubmit={add}>
          <span class="tick" aria-hidden="true"></span>
          <input
            use:focusOnMount
            bind:this={draftBox}
            bind:value={draft}
            onpaste={pasteItems}
            type="text"
            placeholder="Add a task"
            aria-label="Add a task"
            autocomplete="off"
            disabled={adding}
            onblur={leaveDraft}
            onkeydown={(e) => {
              if (e.key === "Enter") {
                // Not left to the form: with the Today box beside it, some browsers won't submit.
                e.preventDefault();
                void add(e);
              } else if (e.key === "Escape") {
                e.stopPropagation();
                draft = "";
                drafting = false;
              }
            }}
          />
          {#if chosen}
            <label class="today">
              <input type="checkbox" bind:checked={dueToday} onblur={leaveDraft} />
              Today
            </label>
          {/if}
        </form>
      {/if}
      {#if loading && rows.length === 0}
        <p class="empty">Loading…</p>
      {:else if rows.length === 0 && cards.length === 0 && hidden.length + hiddenScopes.length > 0}
        <p class="empty">Your filters are hiding everything.</p>
        <p class="empty"><button type="button" class="link" onclick={showAll}>Show all</button></p>
      {:else if rows.length === 0 && cards.length === 0 && (!showChecklist || checklist.length === 0)}
        {#if current === "checklist" && hasApp}
          <p class="empty">Your checklist is empty. Click + to add a task.</p>
        {:else if hasApp}
          <p class="empty">Nothing open.</p>
        {:else}
          <p class="empty">
            Your checklist is empty. Click + to add a task, or see your issues here.
          </p>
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
              {@const pick = row.task ? forTask(row.task) : forItem(row.item!)}
              <!-- A row is picked up anywhere on it; its menu still changes the due date without a mouse. -->
              <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
              <li
                data-order={row.order}
                class:lifted={drag?.active && drag.target.key === row.key}
                class:before={drag?.active &&
                  drag.over === group.name &&
                  group.tasks.filter((r) => r.key !== drag?.target.key).indexOf(row) === drag.index}
                onpointerdown={(e) => rowDown(e, row, pick, group.name)}
              >
                {#if row.task}
                  {@const task = row.task}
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
                  <button
                    type="button"
                    class="tick"
                    aria-label={`Tick off ${item.text}`}
                    onclick={() => change(item, "toggle")}
                  ></button>
                  {#if markChecklist}{@render source(null)}{/if}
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
            {#if drag?.active && drag.over === group.name && drag.index >= group.tasks.filter((r) => r.key !== drag?.target.key).length}
              <li class="end" aria-hidden="true"></li>
            {/if}
          </ul>
        </section>
      {/each}
      {#each cards as card (card.connection)}
        <div class="error" role="alert">
          <p class="title">{card.title}</p>
          <p class="hint">{card.hint}</p>
          {#if card.connection && card.kind === "sign-in"}
            <button
              type="button"
              class="primary"
              disabled={signingIn !== null}
              onclick={() => void signInTo(card.connection)}
              >{signingIn === card.connection ? "Waiting for your browser…" : "Sign in"}</button
            >
          {:else if card.connection}
            <button
              type="button"
              class="primary"
              disabled={retrying !== null}
              onclick={() => void retry(card.connection)}
              >{retrying === card.connection ? "Connecting…" : "Try again"}</button
            >
          {/if}
          <details>
            <summary>Details</summary>
            {#each card.details as detail (detail)}
              <p>{detail}</p>
            {/each}
          </details>
        </div>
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
                {#if markChecklist}{@render source(null)}{/if}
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

{#snippet more(label: string, target: MenuTarget)}
  <button
    type="button"
    class="more"
    aria-label={label}
    aria-haspopup="menu"
    aria-expanded={menuFor?.key === target.key}
    onclick={(e) => openMenu(e, target)}
  >
    <Icon name="ellipsis" />
  </button>
{/snippet}

{#snippet source(connection: string | null)}
  {@const found = connection ? integrationForConnection(connection, servers) : undefined}
  <span class="source" title={connection ?? "Interfacer checklist"}>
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
  <MenuList
    label="Filter tasks"
    at={filterAt}
    glass
    ignore=".filter-button"
    onclose={() => (filterOpen = false)}
    items={[
      { type: "heading", label: "Show tasks from" },
      ...sourceNames.map((name) => ({
        id: name,
        label: name === LOCAL_TASKS ? "Checklist" : name,
        checked: shown(name),
        multi: true,
        icon: sourceIcon,
        onselect: () => toggleSource(name),
      })),
      ...scopesBySource
        .filter(
          (g) => g.scopes.length > 1 || hiddenScopes.some((k) => k.startsWith(`${g.connection}::`)),
        )
        .flatMap((group) => [
          { type: "separator" as const },
          { type: "heading" as const, label: group.connection },
          ...group.scopes.map((scope) => ({
            label: scope,
            checked: !hiddenScopes.includes(`${group.connection}::${scope}`),
            multi: true,
            onselect: () => toggleScope(group.connection, scope),
          })),
        ]),
      ...(hidden.length + hiddenScopes.length > 0
        ? [{ type: "separator" as const }, { label: "Show all", onselect: showAll }]
        : []),
    ]}
  />
{/if}

{#snippet sourceIcon(item: MenuItem)}
  {@render source(item.id === LOCAL_TASKS ? null : (item.id ?? null))}
{/snippet}

{#if menuFor}
  {@const target = menuFor}
  {#snippet pickDate()}
    <label class="pick">
      Pick a date
      <input
        type="date"
        data-menu-focus
        aria-label="Pick a due date"
        value={target.due ? ymd(target.due) : ""}
        onchange={(e) => {
          const [y, m, d] = e.currentTarget.value.split("-").map(Number);
          if (y && m && d) choose(target, new Date(y, m - 1, d));
        }}
      />
    </label>
  {/snippet}
  <MenuList
    label="Task actions"
    glass
    {at}
    ignore=".more"
    onclose={() => (menuFor = null)}
    items={[
      { label: target.openLabel, disabled: !target.canOpen, onselect: () => target.open() },
      ...(target.canDue
        ? [
            { type: "separator" as const },
            { type: "heading" as const, label: "Due date" },
            { label: "Today", onselect: () => choose(target, inDays(0)) },
            { label: "Tomorrow", onselect: () => choose(target, inDays(1)) },
            { label: "In a week", onselect: () => choose(target, inDays(7)) },
            { type: "custom" as const, content: pickDate },
            ...(target.due
              ? [{ label: "Remove due date", onselect: () => choose(target, null) }]
              : []),
          ]
        : []),
      ...(target.remove
        ? [
            { type: "separator" as const },
            { label: "Remove from checklist", danger: true, onselect: target.remove },
          ]
        : []),
    ]}
  />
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
  /* The filter button sits alone at the right, above the list. */
  .tools {
    display: flex;
    flex: none;
    justify-content: flex-end;
    padding: var(--space-0) var(--space-4) var(--space-2);
  }
  /* The new line looks like a row of the list, with a box to type in. */
  .draft {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    padding: var(--space-1) var(--space-3);
    font-size: var(--font-size-sm);
  }
  .draft .tick {
    cursor: default;
  }
  .draft input[type="text"] {
    flex: 1;
    min-width: var(--space-0);
    padding: var(--space-0);
    font: inherit;
    color: var(--color-text);
    background: none;
    border: none;
    outline: none;
  }
  .draft input[type="text"]::placeholder {
    color: var(--color-text-faint);
  }
  .today {
    display: flex;
    flex: none;
    align-items: center;
    gap: var(--space-1);
    font-size: var(--font-size-xs);
    color: var(--color-text-muted);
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
  li.lifted {
    opacity: var(--opacity-quiet);
  }
  /* The line where the row being dragged would land. */
  li.before::before,
  li.end::before {
    content: "";
    position: absolute;
    inset-inline: var(--space-3);
    top: var(--space-0);
    border-top: calc(var(--border-width) * 2) solid var(--color-accent);
    border-radius: var(--radius-full);
  }
  li.end {
    height: var(--space-0);
    padding: var(--space-0);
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
    opacity: var(--opacity-quiet);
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
  .more :global(svg) {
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
  .pick {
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
  .pick input {
    font: inherit;
    font-size: var(--font-size-xs);
    color: var(--color-text);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-sm);
  }
  .filter-button {
    display: grid;
    flex: none;
    place-items: center;
    width: var(--space-8);
    height: var(--space-8);
    padding: var(--space-0);
    color: var(--color-text-muted);
    background: var(--color-glass);
    backdrop-filter: blur(var(--size-blur-glass)) saturate(1.6);
    border: var(--border-width) solid var(--color-glass-edge);
    border-radius: var(--radius-full);
    box-shadow: var(--shadow-glass);
    cursor: pointer;
  }
  .filter-button :global(svg) {
    width: var(--size-icon);
    height: var(--size-icon);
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
  .error p {
    margin: 0;
    overflow-wrap: anywhere;
  }
  .error button {
    margin-top: var(--space-2);
    padding: var(--space-1) var(--space-3);
    font-size: var(--font-size-sm);
    color: var(--color-on-accent);
    background: var(--color-accent);
    border: none;
    border-radius: var(--radius-md);
    cursor: pointer;
  }
  .error .title {
    font-weight: var(--font-weight-semibold);
  }
  .error .hint {
    color: var(--color-text);
  }
  .error details {
    margin-top: var(--space-2);
    color: var(--color-text-muted);
  }
  .error summary {
    cursor: pointer;
  }
  .error button:disabled {
    opacity: 0.6;
    cursor: default;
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
