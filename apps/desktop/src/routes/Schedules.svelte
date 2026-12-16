<script lang="ts">
  // Schedules: prompts the app runs by itself on a cron schedule while it is open. Each is a
  // Markdown file in the agent folder's Schedules folder, so you can also edit one in Obsidian.
  // A run is an ordinary chat in the agent folder. It runs with no one to approve anything: it
  // can only read (Plan), or read and write notes (Accept edits), and what would ask is refused.
  import ConfirmDialog from "../components/ConfirmDialog.svelte";
  import Modal from "../components/Modal.svelte";
  import Badge from "../components/ui/Badge.svelte";
  import Button from "../components/ui/Button.svelte";
  import EmptyState from "../components/ui/EmptyState.svelte";
  import SegmentedControl from "../components/ui/SegmentedControl.svelte";
  import Switch from "../components/ui/Switch.svelte";
  import TextField from "../components/ui/TextField.svelte";
  import { agentLibrary } from "../lib/agentFolder";
  import {
    deleteScheduleFile,
    getSettings,
    listScheduleFiles,
    writeScheduleFile,
    type Library,
  } from "../lib/backend";
  import { href } from "../lib/router";
  import { scheduler } from "../lib/scheduleRunner";
  import {
    MAX_FAILURES,
    describeCron,
    newScheduleText,
    nextRun,
    parseSchedule,
    slugOf,
    updateSchedule,
    validCron,
    type Schedule,
    type ScheduleMode,
  } from "../lib/schedules";

  let agent = $state<Library | null>(null);
  // Scheduled tasks are experimental: off until turned on in Settings › General.
  let enabled = $state(true);
  let items = $state<{ schedule: Schedule; text: string }[]>([]);
  let loaded = $state(false);
  let error = $state<string | null>(null);
  let running = $state<string | null>(scheduler.running);
  let problem = $state<string | null>(scheduler.problem);
  let removing = $state<Schedule | null>(null);

  async function load() {
    try {
      const { settings } = await getSettings();
      enabled = settings.experimental?.schedules === true;
      agent = agentLibrary(settings) ?? null;
      const files = agent ? await listScheduleFiles(agent.id) : [];
      items = files.map((f) => ({ schedule: parseSchedule(f.path, f.text), text: f.text }));
      error = null;
    } catch (e) {
      error = String(e);
    } finally {
      loaded = true;
    }
  }
  $effect(() => {
    void load();
    // A run starting or ending changes what the list shows.
    return scheduler.subscribe(() => {
      running = scheduler.running;
      problem = scheduler.problem;
      void load();
    });
  });

  const when = (d: Date) =>
    d.toLocaleString(undefined, {
      weekday: "short",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });

  function nextText(s: Schedule): string {
    if (!s.enabled) return s.failures >= MAX_FAILURES ? "Off after failed runs" : "Off";
    if (!validCron(s.cron)) return "Needs a valid schedule";
    const next = nextRun(s.cron, new Date());
    return next ? `Next ${when(next)}` : "Never runs";
  }

  /** Changes a schedule's file from its text as it is now: a run may have saved since the list loaded. */
  async function change(s: Schedule, edit: (text: string) => string) {
    if (!agent) return;
    try {
      const now = (await listScheduleFiles(agent.id)).find((f) => f.path === s.path);
      if (!now) throw new Error("That schedule's file is gone.");
      await writeScheduleFile(agent.id, s.slug, edit(now.text));
    } catch (e) {
      error = String(e);
    }
    await load();
  }

  const toggle = (s: Schedule, on: boolean) =>
    change(s, (text) =>
      updateSchedule(text, on ? { enabled: true, failures: 0 } : { enabled: false }),
    );

  async function runNow(s: Schedule) {
    error = null;
    const result = await scheduler.runNow(s.path);
    if (result === null) error = "Another schedule is running. Try again when it is done.";
    await load();
  }

  async function remove(s: Schedule) {
    removing = null;
    if (!agent) return;
    try {
      await deleteScheduleFile(agent.id, s.slug);
    } catch (e) {
      error = String(e);
    }
    await load();
  }

  // The new schedule form.
  let adding = $state(false);
  let name = $state("");
  let cron = $state("0 9 * * 1-5");
  let mode = $state<ScheduleMode>("plan");
  let prompt = $state("");
  const nameTaken = $derived(items.some((i) => i.schedule.slug === slugOf(name)));
  const formError = $derived(
    !slugOf(name)
      ? "Give it a name."
      : nameTaken
        ? "A schedule with that name exists."
        : !validCron(cron)
          ? "Use five fields: minute hour day-of-month month day-of-week."
          : !prompt.trim()
            ? "Say what each run should do."
            : null,
  );

  async function create() {
    if (!agent || formError) return;
    try {
      await writeScheduleFile(
        agent.id,
        slugOf(name),
        newScheduleText({ name, cron, mode, prompt }),
      );
      adding = false;
      name = "";
      prompt = "";
    } catch (e) {
      error = String(e);
    }
    await load();
  }
</script>

<main class="schedules">
  <h1>Schedules</h1>
  <p class="hint">
    A schedule is a prompt that runs by itself, on a timetable, while Interfacer is open. Each run
    is a chat in your chat folder. A run has no one to approve anything: in <strong>Plan</strong>
    it only reads, in <strong>Accept edits</strong> it can also write notes, and anything that would need
    your OK is skipped. If the app was closed at the time, the schedule runs once when it opens.
  </p>
  {#if loaded && !enabled}
    <p class="notice" role="status">
      Scheduled tasks are off, so none of these run. Turn them on in
      <a href={href({ name: "settings", section: "general" })}>Settings › General › Experimental</a
      >.
    </p>
  {/if}
  {#if error}<p class="notice" role="alert">{error}</p>{/if}
  {#if problem}<p class="notice" role="alert">{problem}</p>{/if}

  {#if loaded && !agent}
    <EmptyState title="Choose an agent folder first">
      Schedules live in your agent folder. Pick one in
      <a href={href({ name: "settings", section: "libraries" })}>Settings › Libraries</a>.
    </EmptyState>
  {:else if loaded}
    <div class="bar">
      <Button onclick={() => (adding = true)}>New schedule</Button>
    </div>
    {#if items.length === 0}
      <EmptyState title="No schedules yet">
        Add one, or ask the assistant to ("every Monday at 9, summarize last week's chats").
      </EmptyState>
    {/if}
    <ul class="list">
      {#each items as i (i.schedule.path)}
        {@const s = i.schedule}
        <li>
          <div class="head">
            <span class="name">{s.name}</span>
            <Badge>{s.mode === "plan" ? "Plan" : "Accept edits"}</Badge>
            {#if running === s.path}<Badge>Running</Badge>{/if}
            <span class="spacer"></span>
            <Switch
              label={`${s.name} on`}
              checked={s.enabled}
              onchange={(on) => void toggle(s, on)}
            />
          </div>
          <p class="when">{describeCron(s.cron)} · {nextText(s)}</p>
          <p class="prompt">{s.prompt}</p>
          {#if s.lastRun}
            <p class="when">
              Last run {when(new Date(s.lastRun))}
              {#if s.lastChat}· <a href={href({ name: "chat", chatId: s.lastChat })}
                  >Open the chat</a
                >{/if}
            </p>
          {/if}
          {#if s.lastError}<p class="notice">Last run failed: {s.lastError}</p>{/if}
          <div class="actions">
            <Button
              size="sm"
              variant="secondary"
              disabled={running !== null || !enabled}
              onclick={() => void runNow(s)}>Run now</Button
            >
            <Button size="sm" variant="secondary" onclick={() => (removing = s)}>Delete</Button>
          </div>
        </li>
      {/each}
    </ul>
  {/if}
</main>

{#if adding}
  <Modal title="New schedule" onClose={() => (adding = false)}>
    <form
      class="form"
      onsubmit={(e) => {
        e.preventDefault();
        void create();
      }}
    >
      <label>Name <TextField bind:value={name} placeholder="Monday summary" /></label>
      <label>
        When
        <TextField bind:value={cron} placeholder="0 9 * * 1-5" invalid={!validCron(cron)} />
        <span class="hint">
          {validCron(cron)
            ? describeCron(cron)
            : "Minute hour day-of-month month day-of-week, in your local time"}
        </span>
      </label>
      <SegmentedControl
        label="What a run may do"
        value={mode}
        options={[
          { value: "plan", label: "Read only" },
          { value: "accept-edits", label: "Read and write notes" },
        ]}
        onchange={(v) => (mode = v as ScheduleMode)}
      />
      <label>
        Prompt
        <TextField bind:value={prompt} rows={5} placeholder="What each run should do" />
      </label>
      {#if formError && (name || prompt)}<p class="hint">{formError}</p>{/if}
      <div class="actions">
        <Button type="submit" disabled={formError !== null}>Add schedule</Button>
        <Button variant="secondary" onclick={() => (adding = false)}>Cancel</Button>
      </div>
    </form>
  </Modal>
{/if}

{#if removing}
  {@const target = removing}
  <ConfirmDialog
    title="Delete this schedule?"
    confirmLabel="Delete schedule"
    danger
    onConfirm={() => void remove(target)}
    onCancel={() => (removing = null)}
  >
    {target.name} stops running and its file is removed. The chats it made stay.
  </ConfirmDialog>
{/if}

<style>
  .schedules {
    padding: var(--space-8);
    padding-top: calc(var(--size-titlebar) + var(--space-8));
    overflow-y: auto;
  }
  h1 {
    margin-top: var(--space-0);
    font-size: var(--font-size-xl);
    font-weight: var(--font-weight-semibold);
  }
  .hint {
    color: var(--color-text-muted);
    font-size: var(--font-size-sm);
    max-width: var(--size-content-max);
  }
  .notice {
    color: var(--color-danger);
    font-size: var(--font-size-sm);
  }
  .bar {
    margin: var(--space-4) var(--space-0);
  }
  .list {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    max-width: var(--size-content-max);
    margin: var(--space-0);
    padding: var(--space-0);
    list-style: none;
  }
  .list li {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
  }
  .head {
    display: flex;
    align-items: center;
    gap: var(--space-2);
  }
  .name {
    font-weight: var(--font-weight-semibold);
  }
  .spacer {
    flex: 1;
  }
  .when {
    margin: var(--space-0);
    font-size: var(--font-size-sm);
    color: var(--color-text-muted);
  }
  .prompt {
    margin: var(--space-0);
    font-size: var(--font-size-sm);
    display: -webkit-box;
    -webkit-line-clamp: 3;
    line-clamp: 3;
    -webkit-box-orient: vertical;
    overflow: hidden;
    white-space: pre-wrap;
  }
  .actions {
    display: flex;
    gap: var(--space-2);
    margin-top: var(--space-1);
  }
  .form {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }
  .form label {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    font-size: var(--font-size-sm);
  }
</style>
