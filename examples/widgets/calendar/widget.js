// A calendar (month, week or day) fed by whatever connectors widget.json declares: calendars (Google, Apple) give
// events, and task apps and issue trackers (Task App, Linear) give due dates. Each source has a
// colour and a chip that switches it on or off. events.js reads what the connectors return.
const E = window.CalendarEvents;
const $ = (id) => document.getElementById(id);

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MAX_PILLS = 3;

const today = () => E.startOfDay(new Date());
let shown = new Date(today().getFullYear(), today().getMonth(), 1);
let selected = today();
/** "month", "week" or "day". */
let view = "month";
/** Calendars you unticked, as keys from `calendarKey`. Kept, so they stay off. */
const hidden = new Set();
/** How tall an hour is on the week and day grid, in pixels (`--hour` in widget.css). */
const HOUR = 44;
const calendarKey = (connection, calendar) => `${connection}\u001f${calendar}`;
const visible = (it) => !hidden.has(calendarKey(it.source, it.calendar));

function save() {
  const off = sources.filter((s) => !s.on).map((s) => s.connection);
  void host.save({ view, hidden: [...hidden], off }).catch(() => {});
}

/** One per connector tool the manifest declares: { connection, tool, available, tone, on, state }. */
let sources = [];
/** What each source returned: key → { items, more }. A task list isn't by date, so it's kept once. */
const cache = new Map();

const toneFor = (i) => `hsl(${(i * 67 + 215) % 360} 62% 52%)`;
const keyFor = (s, from) =>
  `${s.connection}|${s.tool}|${E.kindOf(s) === "calendar" ? E.ymd(from) : "all"}`;

function range() {
  const days = E.monthDays(shown.getFullYear(), shown.getMonth());
  return { from: days[0], to: E.addDays(days[days.length - 1], 1) };
}

const MAX_PAGES = 4;

/** Every page of a source's answer, up to a few; `more` says it was cut short. */
async function fetchAll(s, from, to, ask = host.callTool) {
  const items = [];
  const seen = new Set();
  let extra = {};
  for (let page = 0; page < MAX_PAGES; page++) {
    const result = await ask(s.connection, s.tool, { ...E.argsFor(s, from, to), ...extra });
    if (result === null) throw new Error("Nothing kept");
    for (const it of E.collect(result, s.connection, E.optionsFor(s))) {
      if (!seen.has(it.id)) {
        seen.add(it.id);
        items.push(it);
      }
    }
    const next = E.nextPage(s, result);
    if (!next) return { items, more: false };
    extra = next;
  }
  return { items, more: true };
}

async function loadSource(s, from, to, force) {
  const key = keyFor(s, from);
  if (!s.on || !s.available || (!force && cache.has(key))) return;
  s.state = "loading";
  render();
  // What was here last time, while the source is asked again.
  if (!cache.has(key) && host.cached) {
    const last = await fetchAll(s, from, to, host.cached).catch(() => null);
    if (last && !cache.has(key)) {
      cache.set(key, last);
      render();
    }
  }
  try {
    cache.set(key, await fetchAll(s, from, to));
    s.state = "ok";
    s.error = "";
  } catch (e) {
    s.state = "error";
    s.error = e.message;
  }
  render();
}

async function load(force) {
  const { from, to } = range();
  await Promise.all(sources.map((s) => loadSource(s, from, to, force)));
}

function items() {
  const { from } = range();
  const all = [];
  for (const s of sources) {
    if (!s.on) continue;
    for (const it of (cache.get(keyFor(s, from)) || { items: [] }).items) {
      if (visible(it)) all.push({ ...it, tone: s.tone });
    }
  }
  return all;
}

function el(tag, className, text) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text != null) e.textContent = text;
  return e;
}

function renderLegend() {
  const legend = $("legend");
  legend.replaceChildren();
  for (const s of sources) {
    const chip = el("button", "chip" + (s.state === "error" ? " problem" : ""));
    chip.type = "button";
    chip.setAttribute("aria-pressed", String(s.on));
    chip.style.setProperty("--tone", s.tone);
    chip.append(el("span", "dot"), el("span", "name", s.connection));
    const got = cache.get(keyFor(s, range().from)) || { items: [], more: false };
    // A "+" says there were more pages than were read.
    const count = String(got.items.filter(visible).length) + (got.more ? "+" : "");
    if (got.more) chip.title = "There was more than this; only the first pages are shown.";
    const state = !s.available
      ? "not connected"
      : s.state === "loading"
        ? "…"
        : s.state === "error"
          ? "!"
          : count;
    const status = el("span", "state", state);
    chip.append(status);
    if (s.state === "error") chip.title = s.error;
    if (!s.available)
      chip.title = `${s.connection} isn't connected. Use the Connect card above the widget.`;
    chip.addEventListener("click", () => {
      s.on = !s.on;
      save();
      load(false);
      render();
    });
    legend.append(chip);
  }
}

/** The calendars to tick: every one seen in an answer, and any you unticked before. */
function calendars() {
  const found = new Map();
  const add = (connection, name) =>
    name && found.set(calendarKey(connection, name), { connection, name });
  for (const s of sources) {
    for (const [key, got] of cache) {
      if (key.startsWith(`${s.connection}|`)) {
        for (const it of got.items) add(s.connection, it.calendar);
      }
    }
  }
  for (const key of hidden) add(...key.split("\u001f"));
  return [...found].sort(
    (a, b) => a[1].connection.localeCompare(b[1].connection) || a[1].name.localeCompare(b[1].name),
  );
}

function renderPicker() {
  const box = $("picker");
  if (box.hidden) return;
  box.replaceChildren();
  const all = calendars();
  if (all.length === 0) {
    box.append(el("p", "empty", "No calendars to choose from yet."));
    return;
  }
  let connection = "";
  for (const [key, c] of all) {
    if (c.connection !== connection) {
      connection = c.connection;
      box.append(el("h3", null, connection));
    }
    const label = el("label");
    const tick = el("input");
    tick.type = "checkbox";
    tick.checked = !hidden.has(key);
    tick.addEventListener("change", () => {
      if (tick.checked) hidden.delete(key);
      else hidden.add(key);
      save();
      render();
      // The list is drawn again, so the keyboard goes back to the same box.
      box.querySelector(`[data-key="${CSS.escape(key)}"]`)?.focus();
    });
    tick.dataset.key = key;
    label.append(tick, el("span", null, c.name));
    box.append(label);
  }
}

/** What went wrong with a source, in words, under the legend, not only in a tooltip. */
function renderProblems() {
  const box = $("problems");
  box.replaceChildren();
  for (const s of sources) {
    if (!s.on || s.state !== "error") continue;
    const line = el("p");
    line.append(el("strong", null, `${s.connection}: `), document.createTextNode(s.error));
    box.append(line);
    // Apple Calendar fails this way until macOS has been asked to let Interfacer read calendars.
    if (/apple/i.test(s.connection)) {
      box.append(
        el(
          "p",
          "hint",
          "If this is about access, open Settings › Connectors in Interfacer and press Allow calendar access.",
        ),
      );
    }
  }
}

function renderMonth(all) {
  const month = $("month");
  month.replaceChildren();
  for (const w of WEEKDAYS) month.append(el("div", "weekday", w));
  const now = today();
  for (const d of E.monthDays(shown.getFullYear(), shown.getMonth())) {
    const cell = el("button", "day");
    cell.type = "button";
    if (d.getMonth() !== shown.getMonth()) cell.classList.add("outside");
    if (+d === +now) cell.classList.add("today");
    if (+d === +selected) cell.classList.add("selected");
    cell.setAttribute("aria-label", d.toDateString());
    cell.append(el("span", "num", String(d.getDate())));
    const here = E.sortItems(all.filter((it) => E.onDay(it, d)));
    for (const it of here.slice(0, MAX_PILLS)) cell.append(pillFor(it));
    if (here.length > MAX_PILLS)
      cell.append(el("span", "more", `+${here.length - MAX_PILLS} more`));
    cell.addEventListener("click", () => {
      selected = d;
      if (d.getMonth() !== shown.getMonth()) {
        shown = new Date(d.getFullYear(), d.getMonth(), 1);
        load(false);
      }
      render();
    });
    month.append(cell);
  }
}

const timeLabel = (d) => d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/** The week or day as columns of hours, with the all-day entries above them. */
function renderTimeline(all) {
  const box = $("timeline");
  const scrolled = box.querySelector(".hours")?.scrollTop;
  box.replaceChildren();
  const days = view === "week" ? E.weekDays(selected) : [selected];
  box.style.setProperty("--days", String(days.length));
  const now = today();

  const head = el("div", "columns head");
  head.append(el("span"));
  for (const d of days) {
    const name = el("button", "heading", `${WEEKDAYS[d.getDay()]} ${d.getDate()}`);
    name.type = "button";
    if (+d === +now) name.classList.add("today");
    if (+d === +selected) name.classList.add("selected");
    name.setAttribute("aria-label", d.toDateString());
    name.addEventListener("click", () => focus(d));
    head.append(name);
  }

  const whole = el("div", "columns whole");
  const bars = E.allDayBars(all, days);
  const rows = Math.max(1, ...bars.map((bar) => bar.row + 1));
  const label = el("span", "label", "All day");
  label.style.gridArea = `1 / 1 / span ${rows}`;
  whole.append(label);
  // The lines between days, behind the bars.
  days.forEach((_, i) => {
    const line = el("div", "cell");
    line.style.gridArea = `1 / ${i + 2} / span ${rows}`;
    whole.append(line);
  });
  for (const bar of bars) {
    const pill = pillFor(bar.item);
    pill.style.gridArea = `${bar.row + 1} / ${bar.from + 2} / auto / ${bar.to + 3}`;
    whole.append(pill);
  }

  const hours = el("div", "hours");
  const grid = el("div", "columns grid");
  const times = el("div", "times");
  for (let h = 0; h < 24; h++) {
    times.append(
      el("span", "time", new Date(2000, 0, 1, h).toLocaleTimeString([], { hour: "numeric" })),
    );
  }
  grid.append(times);
  for (const d of days) {
    const column = el("div", "column");
    for (const e of E.layoutDay(all, d)) {
      const block = el("div", "block", e.item.title);
      block.style.setProperty("--tone", e.item.tone);
      block.style.top = `${(e.top / 60) * HOUR}px`;
      block.style.height = `${((e.bottom - e.top) / 60) * HOUR}px`;
      block.style.left = `${(e.lane / e.lanes) * 100}%`;
      block.style.width = `${100 / e.lanes}%`;
      block.title = `${timeLabel(e.item.start)} ${e.item.title}`;
      column.append(block);
    }
    grid.append(column);
  }
  hours.append(grid);
  box.append(head, whole, hours);
  // Stay where you had scrolled to; at first, start the morning at the top.
  hours.scrollTop = scrolled ?? 7 * HOUR;
}

function pillFor(it) {
  const pill = el("span", "pill" + (it.kind === "due" ? " due" : ""), it.title);
  pill.style.setProperty("--tone", it.tone);
  pill.title = it.title;
  return pill;
}

function renderAgenda(all) {
  $("agenda-title").textContent = selected.toLocaleDateString([], {
    weekday: "long",
    month: "long",
    day: "numeric",
  });
  const list = $("agenda-list");
  list.replaceChildren();
  const here = E.sortItems(all.filter((it) => E.onDay(it, selected)));
  if (here.length === 0) {
    const none = el(
      "li",
      "empty",
      sources.some((s) => s.on && s.available)
        ? "Nothing on this day."
        : "Nothing to show: no source is connected.",
    );
    none.style.setProperty("--tone", "transparent");
    list.append(none);
    return;
  }
  for (const it of here) {
    const li = el("li");
    li.style.setProperty("--tone", it.tone);
    const when = it.kind === "due" ? "Due" : it.allDay ? "All day" : timeLabel(it.start);
    const what = el("span", "what", it.title);
    if (it.detail) what.append(el("span", "detail", it.detail));
    li.append(el("span", "when", when), what);
    list.append(li);
  }
}

function title() {
  if (view === "month") return `${MONTHS[shown.getMonth()]} ${shown.getFullYear()}`;
  if (view === "day") {
    return selected.toLocaleDateString([], { month: "long", day: "numeric", year: "numeric" });
  }
  const days = E.weekDays(selected);
  const short = (d) => d.toLocaleDateString([], { month: "short", day: "numeric" });
  return `${short(days[0])} – ${short(days[6])}, ${days[6].getFullYear()}`;
}

/** Where an event can be made: Apple Calendar's one tool reads and creates. */
const writer = () => sources.find((s) => s.tool === "calendar_events" && s.available);
/** An event is being made, so pressing Enter again can't make a second one. */
let creating = false;

const hour = (h) => `${String(h).padStart(2, "0")}:00`;

function openCreate() {
  const source = writer();
  if (!source) return;
  $("create").hidden = false;
  $("new").setAttribute("aria-expanded", "true");
  $("event-error").textContent = "";
  $("event-title").value = "";
  $("event-date").value = E.ymd(selected);
  $("event-allday").checked = false;
  $("event-times").hidden = false;
  // The next whole hour, for an hour; late in the evening it stops at the last one that fits.
  const from = Math.min(new Date().getHours() + 1, 22);
  $("event-start").value = hour(from);
  $("event-end").value = hour(from + 1);
  const list = $("event-calendar");
  list.replaceChildren(new Option("Default calendar", ""));
  for (const [, c] of calendars()) {
    if (c.connection === source.connection) list.append(new Option(c.name, c.name));
  }
  $("event-title").focus();
}

function closeCreate() {
  $("create").hidden = true;
  $("new").setAttribute("aria-expanded", "false");
  $("new").focus();
}

async function createEvent() {
  const source = writer();
  if (!source || creating) return;
  const date = $("event-date").value;
  creating = true;
  $("event-add").disabled = true;
  $("event-error").textContent = "";
  try {
    const args = E.createArgs({
      title: $("event-title").value,
      date,
      allDay: $("event-allday").checked,
      start: $("event-start").value,
      end: $("event-end").value,
      calendar: $("event-calendar").value,
    });
    await host.callTool(source.connection, source.tool, args);
    closeCreate();
    // Read the calendar again, and go to the day the event is on.
    for (const key of [...cache.keys()]) {
      if (key.startsWith(`${source.connection}|`)) cache.delete(key);
    }
    source.on = true;
    save();
    focus(E.parseDate(date).date);
  } catch (e) {
    // The form stays, with what you typed.
    $("event-error").textContent = e.message;
  } finally {
    creating = false;
    $("event-add").disabled = false;
  }
}

function render() {
  $("new").hidden = !writer();
  $("title").textContent = title();
  const all = items();
  renderLegend();
  renderPicker();
  renderProblems();
  for (const b of document.querySelectorAll("[data-view]")) {
    b.setAttribute("aria-pressed", String(b.dataset.view === view));
  }
  $("prev").setAttribute("aria-label", `Previous ${view}`);
  $("next").setAttribute("aria-label", `Next ${view}`);
  $("month").hidden = view !== "month";
  $("timeline").hidden = view === "month";
  // Week and day show everything on the grid, all-day entries above it, so they have no list.
  $("agenda").hidden = view !== "month";
  document.querySelector(".layout").classList.toggle("wide", view !== "month");
  if (view === "month") {
    renderMonth(all);
    renderAgenda(all);
  } else renderTimeline(all);
}

/** Picks a day, and reads its month if that isn't the one already shown. */
function focus(day) {
  selected = day;
  shown = new Date(day.getFullYear(), day.getMonth(), 1);
  render();
  load(false);
}

function step(by) {
  if (view === "month") focus(new Date(shown.getFullYear(), shown.getMonth() + by, 1));
  else focus(E.addDays(selected, view === "week" ? 7 * by : by));
}

$("new").addEventListener("click", () => ($("create").hidden ? openCreate() : closeCreate()));
$("event-add").addEventListener("click", createEvent);
$("event-cancel").addEventListener("click", closeCreate);
$("event-allday").addEventListener("change", () => {
  $("event-times").hidden = $("event-allday").checked;
});
$("create").addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    // Closes the form only: without this, Escape also closes Home.
    e.preventDefault();
    closeCreate();
  } else if (e.key === "Enter" && e.target.tagName === "INPUT") {
    e.preventDefault();
    void createEvent();
  }
});
$("prev").addEventListener("click", () => step(-1));
$("next").addEventListener("click", () => step(1));
$("today").addEventListener("click", () => focus(today()));
for (const b of document.querySelectorAll("[data-view]")) {
  b.addEventListener("click", () => {
    view = b.dataset.view;
    save();
    render();
  });
}
$("pick").addEventListener("click", () => {
  const box = $("picker");
  box.hidden = !box.hidden;
  $("pick").setAttribute("aria-expanded", String(!box.hidden));
  renderPicker();
});
// Refreshing keeps what is shown until the new answers arrive, and keeps it if one fails.
$("refresh").addEventListener("click", () => load(true));

async function main() {
  const declared = await host.tools();
  // An older app can't keep choices and doesn't answer; don't wait for it.
  const kept = await Promise.race([
    host.load(),
    new Promise((resolve) => setTimeout(() => resolve({}), 1000)),
  ]).catch(() => ({}));
  if (["month", "week", "day"].includes(kept.view)) view = kept.view;
  for (const key of Array.isArray(kept.hidden) ? kept.hidden : []) hidden.add(String(key));
  const off = new Set(Array.isArray(kept.off) ? kept.off : []);
  sources = declared.map((t, i) => ({
    ...t,
    tone: toneFor(i),
    on: !off.has(t.connection),
    state: "idle",
    error: "",
  }));
  render();
  await load(false);
  // Calendars change while the page is open.
  setInterval(() => load(true), 5 * 60 * 1000);
}

main().catch((e) => {
  $("agenda-title").textContent = e.message;
});
