// A month calendar fed by whatever connectors widget.json declares: calendars (Google, Apple) give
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
async function fetchAll(s, from, to) {
  const items = [];
  const seen = new Set();
  let extra = {};
  for (let page = 0; page < MAX_PAGES; page++) {
    const result = await host.callTool(s.connection, s.tool, {
      ...E.argsFor(s, from, to),
      ...extra,
    });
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
      all.push({ ...it, tone: s.tone });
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
    const count = String(got.items.length) + (got.more ? "+" : "");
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
      load(false);
      render();
    });
    legend.append(chip);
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
    // Apple Calendar fails this way until macOS has been asked to let Local Chat read calendars.
    if (/apple/i.test(s.connection)) {
      box.append(
        el(
          "p",
          "hint",
          "If this is about access, open Settings › Connectors in Local Chat and press Allow calendar access.",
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
    for (const it of here.slice(0, MAX_PILLS)) {
      const pill = el("span", "pill" + (it.kind === "due" ? " due" : ""), it.title);
      pill.style.setProperty("--tone", it.tone);
      pill.title = it.title;
      cell.append(pill);
    }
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

function render() {
  $("title").textContent = `${MONTHS[shown.getMonth()]} ${shown.getFullYear()}`;
  const all = items();
  renderLegend();
  renderProblems();
  renderMonth(all);
  renderAgenda(all);
}

function step(months) {
  shown = new Date(shown.getFullYear(), shown.getMonth() + months, 1);
  selected = shown;
  render();
  load(false);
}

$("prev").addEventListener("click", () => step(-1));
$("next").addEventListener("click", () => step(1));
$("today").addEventListener("click", () => {
  shown = new Date(today().getFullYear(), today().getMonth(), 1);
  selected = today();
  render();
  load(false);
});
// Refreshing keeps what is shown until the new answers arrive, and keeps it if one fails.
$("refresh").addEventListener("click", () => load(true));

async function main() {
  const declared = await host.tools();
  sources = declared.map((t, i) => ({
    ...t,
    tone: toneFor(i),
    on: true,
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
