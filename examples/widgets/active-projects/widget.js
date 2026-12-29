// Lists the projects each connector in widget.json says are active, one section per connector.
// To add a workspace or a task app, add another { "connection": …, "tool": "list_projects" } to
// widget.json; nothing here needs to change. The result shape depends on the connector's MCP
// server, so this reads a JSON list of objects (or an object holding one) and falls back to
// showing the text it got.
const sections = document.getElementById("sections");

/** The first list of objects in a parsed result, however deep the server nests it. */
function findProjects(value, depth = 0) {
  if (Array.isArray(value)) return value;
  if (value && typeof value === "object" && depth < 3) {
    for (const v of Object.values(value)) {
      const found = findProjects(v, depth + 1);
      if (found) return found;
    }
  }
  return null;
}

/** A string for a field that may be text or an object like { name: "In Progress" }. */
function text(value) {
  if (value == null) return "";
  if (typeof value === "string") return value;
  if (typeof value === "object") return text(value.name || value.type || value.title);
  return String(value);
}

function describe(project) {
  if (typeof project === "string") return { name: project, state: "" };
  return {
    name: text(project.name || project.title || project.id) || "Untitled",
    state: text(project.status) || text(project.state),
  };
}

function section(connection) {
  const el = document.createElement("section");
  const heading = document.createElement("h2");
  heading.textContent = connection;
  const note = document.createElement("p");
  note.className = "note";
  note.textContent = "Loading…";
  const list = document.createElement("ul");
  el.append(heading, note, list);
  sections.append(el);
  return { note, list };
}

async function load(source) {
  const { note, list } = section(source.connection);
  if (!source.available) {
    note.textContent = `Not connected, or its ${source.tool} tool is turned off.`;
    return;
  }
  const last = host.cached && (await host.cached(source.connection, source.tool, {}));
  if (last) show(last, note, list);
  try {
    show(await host.callTool(source.connection, source.tool, {}), note, list);
  } catch (e) {
    note.textContent = e.message;
  }
}

/** Draws one answer, in place of what was there. */
function show(result, note, list) {
  list.replaceChildren();
  let projects = null;
  try {
    projects = findProjects(JSON.parse(result));
  } catch {
    // Not JSON: shown as text below.
  }
  if (!projects) {
    note.textContent = result;
    return;
  }
  const shown = projects.map(describe).filter((p) => !/done|complete|cancel|archiv/i.test(p.state));
  note.textContent = shown.length ? "" : "No active projects.";
  for (const p of shown) {
    const li = document.createElement("li");
    const name = document.createElement("span");
    name.textContent = p.name;
    li.append(name);
    if (p.state) {
      const state = document.createElement("small");
      state.textContent = p.state;
      li.append(state);
    }
    list.append(li);
  }
}

async function main() {
  const sources = (await host.tools()).filter((t) => t.tool === "list_projects");
  if (sources.length === 0) {
    sections.textContent = "This widget declares no list_projects tool.";
    return;
  }
  await Promise.all(sources.map(load));
}

main().catch((e) => {
  sections.textContent = e.message;
});
