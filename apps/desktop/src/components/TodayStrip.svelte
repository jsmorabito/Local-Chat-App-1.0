<script lang="ts">
  // The line under Home's date: your next event, what is due, and the task to do first.
  import { onMount } from "svelte";
  import CalendarPicker from "./CalendarPicker.svelte";
  import Icon from "./Icon.svelte";
  import { timeText } from "../lib/agenda";
  import { openLink } from "../lib/backend";
  import { sourcesOf } from "../lib/connectorData";
  import { checklistKey } from "../lib/checklist";
  import { forgetShown, keepShown, lastShown } from "../lib/homeCache";
  import { href } from "../lib/router";
  import { loadToday, summaryAt, type Day, type Due } from "../lib/today";

  let { onCalendarsChanged }: { onCalendarsChanged?: () => void } = $props();

  const isToday = (d: Day) => new Date(d.day).toDateString() === new Date().toDateString();

  // Yesterday's answer would be wrong today, so only today's is shown while this is read.
  const last = lastShown<Day>("today");
  let day = $state<Day | null>(last && isToday(last) ? last : null);
  let now = $state(new Date());
  let error = $state<string | null>(null);
  let reading = 0;
  /** The connector that can list your calendars, if one can. */
  let lister = $state<string | null>(null);
  let choosing = $state(false);

  const summary = $derived(day ? summaryAt(day, now) : null);
  const counts = $derived(
    summary
      ? [
          summary.overdue ? `${summary.overdue} overdue` : "",
          summary.dueToday ? `${summary.dueToday} due today` : "",
        ]
          .filter(Boolean)
          .join(" · ")
      : "",
  );

  async function load() {
    const mine = ++reading;
    now = new Date();
    try {
      const found = await loadToday(day);
      if (mine !== reading) return;
      day = found;
      error = null;
      if (!found.eventsFailed && !found.tasksFailed) keepShown("today", found);
    } catch (e) {
      if (mine === reading) error = `Couldn't read today: ${String(e)}`;
    }
  }

  function closePicker(changed: boolean) {
    choosing = false;
    if (!changed) return;
    // Nothing read before the change may come back: a hidden calendar could be in it.
    forgetShown();
    day = null;
    void load();
    onCalendarsChanged?.();
  }

  async function open(url: string) {
    try {
      await openLink(url);
    } catch (e) {
      error = `Couldn't open it: ${String(e)}`;
    }
  }

  async function openTask(task: Due) {
    if (!task.checklist) return open(task.url);
    try {
      location.hash = href({ name: "chat", chatId: await checklistKey() });
    } catch (e) {
      error = `Couldn't open your checklist: ${String(e)}`;
    }
  }

  onMount(() => {
    void load();
    sourcesOf()
      .then((found) => {
        lister = found?.find((t) => t.tool === "calendar_calendars")?.connection ?? null;
      })
      .catch(() => {});
    const onFocus = () => void load();
    window.addEventListener("focus", onFocus);
    const tick = setInterval(() => {
      now = new Date();
      if (day && !isToday(day)) void load();
    }, 60_000);
    return () => {
      window.removeEventListener("focus", onFocus);
      clearInterval(tick);
      reading++;
    };
  });
</script>

{#if error}<p class="error" role="alert">{error}</p>{/if}
{#if day && summary && (day.hasCalendar || day.hasTasks)}
  <ul class="today" aria-label="Today">
    {#if day.hasCalendar}
      <li>
        <Icon name="calendar" />
        {#if summary.next?.url}
          <button type="button" onclick={() => open(summary.next!.url)}>
            {timeText(summary.next)}
            {summary.next.title}
          </button>
        {:else if summary.next}
          <span>{timeText(summary.next)} {summary.next.title}</span>
        {:else}
          <span class="quiet">
            {day.eventsFailed ? "Couldn't read your calendar" : "No more events today"}
          </span>
        {/if}
      </li>
    {/if}
    {#if day.hasTasks}
      <li>
        <Icon name="check" />
        {#if counts}
          <span class:late={summary.overdue > 0}>{counts}</span>
        {:else}
          <span class="quiet">
            {day.tasksFailed ? "Couldn't read your tasks" : "Nothing due today"}
          </span>
        {/if}
      </li>
    {/if}
    {#if summary.first}
      <li class="first">
        <Icon name="arrow-right" />
        {#if summary.first.url || summary.first.checklist}
          <button type="button" onclick={() => openTask(summary.first!)}>
            {summary.first.title}
          </button>
        {:else}
          <span>{summary.first.title}</span>
        {/if}
      </li>
    {/if}
    <!-- Said once, beside what could be shown. -->
    {#if (day.eventsFailed && summary.next) || (day.tasksFailed && counts)}
      <li class="quiet">Some sources couldn't be read</li>
    {/if}
    {#if lister}
      <li>
        <button type="button" class="quiet" onclick={() => (choosing = true)}>
          Choose calendars
        </button>
      </li>
    {/if}
  </ul>
{/if}
{#if choosing && lister}
  <CalendarPicker connection={lister} onclose={closePicker} />
{/if}

<style>
  .today {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2) var(--space-6);
    margin: var(--space-0);
    padding: var(--space-0);
    font-size: var(--font-size-sm);
    color: var(--color-text);
    list-style: none;
  }
  li {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-width: var(--space-0);
  }
  span,
  button {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  button {
    padding: var(--space-0);
    font: inherit;
    color: inherit;
    background: none;
    border: none;
    cursor: pointer;
  }
  button:hover {
    text-decoration: underline;
  }
  .first {
    max-width: 100%;
  }
  .quiet {
    color: var(--color-text-muted);
  }
  .late,
  .error {
    color: var(--color-danger);
  }
  .error {
    margin: var(--space-0);
    font-size: var(--font-size-sm);
  }
</style>
