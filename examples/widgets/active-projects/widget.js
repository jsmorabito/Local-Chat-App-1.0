// Lists the projects your task app says are active. The result shape depends on the task app's
// MCP server, so this reads a JSON list of objects (or an object holding one) and falls back to
// showing the text it got.
const status = document.getElementById("status");
const list = document.getElementById("projects");

function findProjects(value) {
  if (Array.isArray(value)) return value;
  if (value && typeof value === "object") {
    for (const v of Object.values(value)) {
      if (Array.isArray(v)) return v;
    }
  }
  return null;
}

function label(project) {
  if (typeof project === "string") return { name: project };
  return {
    name: project.name || project.title || project.id || "Untitled",
    state: project.status || project.state || "",
  };
}

async function load() {
  try {
    const text = await host.callTool("Task App", "list_projects", {});
    let projects = null;
    try {
      projects = findProjects(JSON.parse(text));
    } catch {
      // Not JSON: shown as text below.
    }
    if (!projects) {
      status.textContent = text;
      return;
    }
    const shown = projects.map(label).filter((p) => !/done|complete|cancel|archiv/i.test(p.state));
    status.textContent = shown.length ? "" : "No active projects.";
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
  } catch (e) {
    status.textContent = e.message;
  }
}

load();
