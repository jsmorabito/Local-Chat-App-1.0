<script lang="ts">
  import { onMount, untrack } from "svelte";
  import {
    CALENDAR_TOOLS,
    addDays,
    dayLabel,
    eventArgs,
    eventsFrom,
    newEventUrl,
    onDay,
    sortItems,
    startOfDay,
    timeText,
    type AgendaItem,
  } from "../lib/agenda";
  import {
    calendarAccessStatus,
    openCalendarPrivacySettings,
    openInMainWindow,
    openLink,
    requestCalendarAccess,
  } from "../lib/backend";
  import { checklistKey, parseChecklist, readChecklist } from "../lib/checklist";
  import { isGitHub, loadTasks, readers } from "../lib/taskList";
  import { MAX_AT_ONCE, callTool, mapLimit, sourcesOf } from "../lib/connectorData";
  import { openRouteInMainWindow, type WidgetTool } from "../lib/backend";

  interface Props {
    /** Counts the window's "new event" requests; each one opens the new-event page. */
    addRequest?: number;
  }
  let { addRequest = 0 }: Props = $props();
  // A request made before this view was shown (it is made again each time you switch to it)
  // is not for it.
  let seenRequest = untrack(() => addRequest);
  /** Why an event couldn't be started, shown above the list. */
  let notice = $state<string | null>(null);

  /** Days in the strip, starting with today. */
  const DAYS = 7;

  let sources = $state<WidgetTool[] | undefined>(undefined);
  let items = $state<AgendaItem[]>([]);
  let errors = $state<string[]>([]);
  let loading = $state(true);
  /** Calendars macOS won't let Local Chat read, by connector name. */
  let blocked = $state<string[]>([]);
  /** Whether macOS has yet to ask you (a button asks it) or has been told no (Settings changes it). */
  let canAsk = $state(false);
  /** Set once macOS has been asked from here, so a second look doesn't offer the same button again. */
  let asked = false;
  /** A permission refusal, as connectors word it. */
  const REFUSED =
    /permission denied|access was denied|not authorized|access.*(denied|not granted)/i;
  /** The day you picked, as its start; today until you pick another. */
  let picked = $state<number | undefined>(undefined);
  /** The day the events were loaded for, to load again when midnight passes. */
  let loadedFor = startOfDay(new Date()).getTime();
  let now = $state(new Date());

  /** Calendars connected right now; due dates alone don't make a calendar. */
  const calendars = $derived((sources ?? []).filter((t) => CALENDAR_TOOLS.includes(t.tool)));
  const today = $derived(startOfDay(now));
  const days = $derived(Array.from({ length: DAYS }, (_, i) => addDays(today, i)));
  const offset = $derived(
    Math.max(
      0,
      days.findIndex((d) => d.getTime() === picked),
    ),
  );
  const day = $derived(days[offset] ?? today);
  const shown = $derived(sortItems(items.filter((i) => onDay(i, day))));
  /** The next event that hasn't ended, for the line at the top of today. */
  const next = $derived(
    offset === 0
      ? sortItems(items).find(
          (i) =>
            i.kind === "event" &&
            !i.allDay &&
            (i.end ?? i.start).getTime() > now.getTime() &&
            onDay(i, today),
        )
      : undefined,
  );
  const hasEvents = $derived(shown.length > 0);

  /** Whether an event is going on at this moment. */
  const isNow = (i: AgendaItem) =>
    i.kind === "event" &&
    !i.allDay &&
    i.start.getTime() <= now.getTime() &&
    (i.end ?? i.start).getTime() > now.getTime();

  /** Adding goes through Google Calendar in the browser, on the day you're looking at. */
  $effect(() => {
    if (addRequest === seenRequest) return;
    seenRequest = addRequest;
    notice = null;
    if (calendars.some((c) => c.tool === "list_events" || c.tool === "list-events")) {
      void openLink(newEventUrl(day)).catch((e) => (notice = `Couldn't open it: ${String(e)}`));
    } else {
      notice = "New events open in Google Calendar. Connect it in Integrations to add them here.";
    }
  });

  async function load() {
    now = new Date();
    loadedFor = startOfDay(now).getTime();
    loading = true;
    try {
      sources = await sourcesOf();
      const from = startOfDay(now);
      const to = addDays(from, DAYS);
      const found: AgendaItem[] = [];
      const failed: string[] = [];
      const refused: string[] = [];
      await mapLimit(
        sources.filter((t) => CALENDAR_TOOLS.includes(t.tool)),
        MAX_AT_ONCE,
        async (t) => {
          try {
            const result = await callTool(t.connection, t.tool, eventArgs(t.tool, from, to));
            found.push(...eventsFrom(result, t.connection, t.tool));
          } catch (e) {
            const message = e instanceof Error ? e.message : String(e);
            if (REFUSED.test(message)) refused.push(t.connection);
            else failed.push(`${t.connection}: ${message}`);
          }
        },
      );
      blocked = refused;
      canAsk =
        refused.length > 0 &&
        !asked &&
        (await calendarAccessStatus().catch(() => "")) === "not-determined";
      // Everything with a due date joins the events: your task apps' issues, read the way the
      // Tasks view reads them, and the items of your own checklist.
      // GitHub is left out: its issues have no due date, so asking it would only spend calls.
      const taskApps = readers(sources).filter((t) => !isGitHub(t.connection));
      if (taskApps.length > 0) {
        const loaded = await loadTasks(taskApps);
        failed.push(...loaded.errors);
        for (const task of loaded.tasks) {
          if (!task.due) continue;
          found.push({
            id: `${task.key}|${task.due.getTime()}`,
            title: task.title,
            start: task.due,
            end: null,
            allDay: true,
            kind: "due",
            source: task.connection,
            url: task.url,
            detail: task.identifier,
          });
        }
      }
      try {
        for (const item of parseChecklist(await readChecklist())) {
          if (!item.due || item.done) continue;
          found.push({
            id: `checklist/${item.line}|${item.due.getTime()}`,
            title: item.text,
            start: item.due,
            end: null,
            allDay: true,
            kind: "due",
            source: "Local Chat",
            url: "",
            detail: "Checklist",
            checklist: true,
          });
        }
      } catch {
        // No chat folder yet, so there is no checklist to show.
      }
      // Events are kept as the calendars gave them (one that began before today may still be on);
      // due items are only for the days shown.
      items = found.filter((i) => i.kind === "event" || (i.start >= from && i.start < to));
      errors = failed;
    } catch (e) {
      errors = [`Couldn't load your calendar: ${String(e)}`];
    } finally {
      loading = false;
    }
  }

  /** Asks macOS for access, or opens its settings if it has already been told no; then looks again. */
  async function allow() {
    if (canAsk) {
      asked = true;
      const answer = await requestCalendarAccess().catch(() => "");
      // macOS gave no dialog (or you said no): the only way left is System Settings.
      if (answer !== "full-access") canAsk = false;
    } else {
      await openCalendarPrivacySettings().catch(() => {});
    }
    void load();
  }

  onMount(() => {
    void load();
    const onFocus = () => void load();
    window.addEventListener("focus", onFocus);
    // Keeps "now" and the next event current while the window stays open.
    const tick = setInterval(() => {
      now = new Date();
      // The week has moved on: look again.
      if (startOfDay(now).getTime() !== loadedFor) void load();
    }, 60_000);
    return () => {
      window.removeEventListener("focus", onFocus);
      clearInterval(tick);
    };
  });
</script>

<div class="calendar">
  <div class="strip" role="group" aria-label="Day">
    {#each days as d, i (d.getTime())}
      <button
        type="button"
        class="day"
        class:on={i === offset}
        aria-pressed={i === offset}
        aria-label={dayLabel(d, now)}
        onclick={() => (picked = d.getTime())}
      >
        <span class="dow">{d.toLocaleDateString(undefined, { weekday: "narrow" })}</span>
        <span class="num">{d.getDate()}</span>
      </button>
    {/each}
  </div>
  <div class="agenda">
    <h3>{dayLabel(day, now)}</h3>
    {#if notice}<p class="error" role="alert">{notice}</p>{/if}
    {#if next}
      <p class="next">
        Next: <strong>{next.title}</strong> at {next.start.toLocaleTimeString(undefined, {
          hour: "numeric",
          minute: "2-digit",
        })}
      </p>
    {/if}
    {#if sources && calendars.length === 0}
      <p class="empty">Connect Google Calendar or Apple Calendar to see your events here.</p>
      <button
        type="button"
        class="connect"
        onclick={() => openRouteInMainWindow("#/settings/integrations")}
      >
        Open Integrations
      </button>
    {:else if loading && items.length === 0}
      <p class="empty">Loading…</p>
    {:else if !hasEvents && blocked.length === 0 && !(errors.length > 0 && items.length === 0)}
      <p class="empty">Nothing on this day.</p>
    {/if}
    <ul>
      {#each shown as item (item.id)}
        <li class:due={item.kind === "due"} class:now={isNow(item)}>
          <span class="when">{item.kind === "due" ? "Due" : timeText(item)}</span>
          <button
            type="button"
            class="what"
            disabled={!item.url && !item.checklist}
            title={item.url || item.checklist ? "Open" : item.title}
            onclick={() =>
              item.checklist ? void checklistKey().then(openInMainWindow) : openLink(item.url)}
          >
            {item.title}
          </button>
          {#if item.detail}<span class="detail">{item.detail}</span>{/if}
        </li>
      {/each}
    </ul>
    {#if blocked.length > 0}
      <div class="blocked" role="alert">
        <p class="blocked-title">{blocked.join(" and ")} can't be read yet</p>
        <p class="blocked-text">
          {canAsk
            ? "macOS hasn't asked you yet. Allow Local Chat to read your calendar to see your events here."
            : "Local Chat needs your OK in System Settings › Privacy & Security › Calendars. Turn it on, then come back; this reloads by itself."}
        </p>
        <button type="button" class="connect" onclick={() => void allow()}>
          {canAsk ? "Allow access" : "Open System Settings"}
        </button>
      </div>
    {/if}
    {#each errors as line (line)}
      <p class="error">
        {line}
        <button type="button" class="retry" onclick={() => void load()}>Try again</button>
      </p>
    {/each}
  </div>
</div>

<style>
  /* The floating header sits over the top of the page, so the content starts below it. */
  .calendar {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: var(--space-0);
    padding-top: var(--size-quick-bar);
  }
  .strip {
    display: flex;
    flex: none;
    gap: var(--space-1);
    padding: var(--space-0) var(--space-4) var(--space-2);
  }
  .day {
    display: flex;
    flex: 1;
    flex-direction: column;
    align-items: center;
    gap: var(--space-1);
    padding: var(--space-1) var(--space-0);
    font: inherit;
    font-size: var(--font-size-xs);
    color: var(--color-text-muted);
    background: none;
    border: none;
    border-radius: var(--radius-md);
    cursor: pointer;
  }
  .day:hover {
    background: var(--color-glass-hover);
  }
  .day.on {
    color: var(--color-on-accent);
    background: var(--color-accent);
  }
  .num {
    font-size: var(--font-size-sm);
    font-weight: var(--font-weight-medium);
  }
  .agenda {
    flex: 1;
    min-height: var(--space-0);
    padding: var(--space-0) var(--space-4) var(--space-4);
    overflow-y: auto;
  }
  h3 {
    margin: var(--space-2) var(--space-0) var(--space-1);
    font-size: var(--font-size-sm);
    font-weight: var(--font-weight-medium);
    color: var(--color-text);
  }
  .next {
    margin: var(--space-0) var(--space-0) var(--space-2);
    font-size: var(--font-size-xs);
    color: var(--color-text-muted);
  }
  ul {
    margin: var(--space-0);
    padding: var(--space-0);
    list-style: none;
  }
  li {
    display: flex;
    align-items: baseline;
    gap: var(--space-3);
    padding: var(--space-2) var(--space-0) var(--space-2) var(--space-3);
    font-size: var(--font-size-sm);
    border-left: var(--space-1) solid var(--color-accent);
  }
  li.due {
    border-left-color: var(--color-warning);
  }
  li.now {
    background: var(--color-accent-subtle);
  }
  .when {
    flex: none;
    min-width: var(--space-12);
    font-size: var(--font-size-xs);
    color: var(--color-text-muted);
  }
  .what {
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
  .what:disabled {
    cursor: default;
  }
  .what:hover:not(:disabled) {
    text-decoration: underline;
  }
  .detail {
    flex: none;
    font-size: var(--font-size-xs);
    color: var(--color-text-faint);
  }
  .empty {
    margin: var(--space-4) var(--space-0);
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
    text-align: center;
  }
  .connect {
    display: block;
    margin: var(--space-0) auto;
    padding: var(--space-2) var(--space-4);
    font: inherit;
    font-size: var(--font-size-sm);
    color: var(--color-on-accent);
    background: var(--color-accent);
    border: none;
    border-radius: var(--radius-md);
    cursor: pointer;
  }
  .blocked {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    align-items: flex-start;
    margin: var(--space-3) var(--space-0);
    padding: var(--space-3) var(--space-4);
    background: var(--color-bg-subtle);
    border-radius: var(--radius-md);
  }
  .blocked p {
    margin: var(--space-0);
  }
  .blocked-title {
    font-size: var(--font-size-sm);
    font-weight: var(--font-weight-medium);
    color: var(--color-text);
  }
  .blocked-text {
    font-size: var(--font-size-xs);
    color: var(--color-text-muted);
  }
  .blocked .connect {
    margin: var(--space-0);
  }
  .retry {
    margin-left: var(--space-2);
    padding: var(--space-0);
    font: inherit;
    color: inherit;
    text-decoration: underline;
    background: none;
    border: none;
    cursor: pointer;
  }
  .error {
    margin: var(--space-2) var(--space-0);
    padding: var(--space-2) var(--space-3);
    font-size: var(--font-size-sm);
    color: var(--color-danger);
    background: var(--color-danger-subtle);
    border-radius: var(--radius-md);
  }
</style>
