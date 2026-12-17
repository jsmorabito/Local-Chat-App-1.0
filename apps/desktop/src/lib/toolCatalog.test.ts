import { describe, expect, it } from "vitest";
import type { ToolDefinition } from "@local-chat/providers";
import {
  APP_LOAD_LIMIT,
  LOADED_LIMIT,
  LOAD_TOOLS,
  catalogText,
  closestNames,
  onDemandTools,
} from "./toolCatalog";
import type { ToolHost } from "./tools";

const def = (name: string, description = "Does a thing. More detail follows."): ToolDefinition => ({
  name,
  description,
  inputSchema: { type: "object", properties: { q: { type: "string" } } },
});

function host(names: string[]) {
  const ran: string[] = [];
  const h: ToolHost = {
    definitions: () => names.map((n) => def(n)),
    execute: async (call) => {
      ran.push(call.name);
      return { status: "ok", result: `ran ${call.name}` };
    },
  };
  return { h, ran };
}

const call = (name: string, input: unknown) => ({ id: "c1", name, input });

describe("tools on demand", () => {
  it("offers only load_tools at first, with a list of every tool in it", async () => {
    const { h } = host(["read_note", "mcp__Linear__save_issue", "mcp__Task_App__add_task"]);
    const defs = await onDemandTools(h).definitions();
    expect(defs.map((d) => d.name)).toEqual([LOAD_TOOLS]);
    const text = defs[0]!.description;
    expect(text).toContain("Built in");
    expect(text).toContain("read_note: Does a thing.");
    expect(text).toContain("Linear");
    expect(text).toContain("save_issue");
    expect(text).toContain("Task App");
    // Only a first sentence of each description goes in the list.
    expect(text).not.toContain("More detail follows");
  });

  it("loads a tool by short name and then offers its full definition", async () => {
    const { h } = host(["read_note", "mcp__Linear__save_issue"]);
    const lazy = onDemandTools(h);
    expect(lazy.dynamic).toBe(true);
    const out = await lazy.execute(call(LOAD_TOOLS, { names: ["save_issue"] }));
    expect(out.status).toBe("ok");
    expect(out.result).toContain("save_issue");
    const names = (await lazy.definitions()).map((d) => d.name);
    expect(names).toEqual([LOAD_TOOLS, "mcp__Linear__save_issue"]);
  });

  it("loads a whole app by its name, however it is written", async () => {
    const { h } = host(["mcp__Task_App__add_task", "mcp__Task_App__list_tasks", "read_note"]);
    const lazy = onDemandTools(h);
    await lazy.execute(call(LOAD_TOOLS, { names: ["task app"] }));
    expect((await lazy.definitions()).map((d) => d.name)).toEqual([
      LOAD_TOOLS,
      "mcp__Task_App__add_task",
      "mcp__Task_App__list_tasks",
    ]);
  });

  it("matches an app's name with hyphens, underscores or none", async () => {
    for (const written of ["task-app", "task_app", "TaskApp"]) {
      const { h } = host(["mcp__Task_App__add_task", "read_note"]);
      const lazy = onDemandTools(h);
      const out = await lazy.execute(call(LOAD_TOOLS, { names: [written] }));
      expect(out.result).toContain("Loaded: add_task");
    }
  });

  it("keeps what is loaded across replies when it is given the same set", async () => {
    const { h } = host(["mcp__Task_App__create_issue", "mcp__Task_App__list_teams"]);
    const kept = new Set<string>();
    await onDemandTools(h, kept).execute(call(LOAD_TOOLS, { names: ["create_issue"] }));
    const next = onDemandTools(h, kept);
    expect((await next.definitions()).map((d) => d.name)).toEqual([
      LOAD_TOOLS,
      "mcp__Task_App__create_issue",
    ]);
  });

  it("says what it couldn't find, and loads the rest", async () => {
    const { h } = host(["read_note"]);
    const lazy = onDemandTools(h);
    const some = await lazy.execute(call(LOAD_TOOLS, { names: ["read_note", "nope"] }));
    expect(some.status).toBe("ok");
    expect(some.result).toContain("Not found: nope");
    const none = await lazy.execute(call(LOAD_TOOLS, { names: ["nope"] }));
    expect(none.status).toBe("error");
    expect(none.result).toContain("nope");
  });

  it("tells the model a tool is already loaded instead of loading it again", async () => {
    const { h } = host(["mcp__Task_App__create_issue", "mcp__Task_App__list_teams"]);
    const lazy = onDemandTools(h);
    await lazy.execute(call(LOAD_TOOLS, { names: ["create_issue"] }));
    const again = await lazy.execute(call(LOAD_TOOLS, { names: ["create_issue"] }));
    expect(again.status).toBe("ok");
    expect(again.result).toContain("Already loaded: create_issue");
    expect(again.result).toContain("don't load it again");
    const mixed = await lazy.execute(call(LOAD_TOOLS, { names: ["create_issue", "list_teams"] }));
    expect(mixed.result).toContain("Loaded: list_teams");
    expect(mixed.result).toContain("Already loaded: create_issue");
  });

  it("suggests the real tool when the name has the app's name glued on", async () => {
    const { h } = host([
      "mcp__Task_App__create_issue",
      "mcp__Task_App__list_teams",
      "mcp__Task_App__get_issue",
      "read_note",
    ]);
    const all = await h.definitions();
    expect(closestNames("task_app_create_issue", all)).toEqual(["create_issue"]);
    expect(closestNames("task-app_list_teams", all)).toEqual(["list_teams"]);
    expect(closestNames("teams", all)).toEqual(["list_teams"]);
    expect(closestNames("zzz", all)).toEqual([]);
    const lazy = onDemandTools(h);
    const res = await lazy.execute(call(LOAD_TOOLS, { names: ["task_app_create_issue"] }));
    expect(res.status).toBe("error");
    expect(res.result).toContain("did you mean create_issue?");
  });

  it("accepts a bare string for the names", async () => {
    const { h } = host(["read_note"]);
    const lazy = onDemandTools(h);
    expect((await lazy.execute(call(LOAD_TOOLS, "read_note"))).status).toBe("ok");
    expect(await lazy.definitions()).toHaveLength(2);
  });

  it("runs a loaded tool through the host", async () => {
    const { h, ran } = host(["read_note"]);
    const lazy = onDemandTools(h);
    await lazy.execute(call(LOAD_TOOLS, { names: ["read_note"] }));
    const out = await lazy.execute(call("read_note", {}));
    expect(out).toEqual({ status: "ok", result: "ran read_note" });
    expect(ran).toEqual(["read_note"]);
  });

  it("answers a call to an unloaded tool with its definition instead of running it", async () => {
    const { h, ran } = host(["read_note"]);
    const lazy = onDemandTools(h);
    const first = await lazy.execute(call("read_note", {}));
    expect(first.status).toBe("error");
    expect(first.result).toContain("wasn't loaded");
    expect(first.result).toContain('"inputSchema"');
    expect(ran).toEqual([]);
    // It is loaded now, so the second try runs.
    expect((await lazy.execute(call("read_note", {}))).status).toBe("ok");
    expect(ran).toEqual(["read_note"]);
  });

  it("leaves a call to a tool that doesn't exist to the host", async () => {
    const { h, ran } = host(["read_note"]);
    await onDemandTools(h).execute(call("mystery", {}));
    expect(ran).toEqual(["mystery"]);
  });

  it("drops the descriptions from the list when it would be very long", () => {
    const many = Array.from({ length: 400 }, (_, i) => def(`tool_number_${i}`));
    const text = catalogText(many);
    expect(text).toContain("tool_number_399");
    expect(text).not.toContain("Does a thing");
  });

  it("takes far fewer tokens than the full definitions", async () => {
    const big = Array.from({ length: 53 }, (_, i) =>
      def(`mcp__Linear__tool_${i}`, "Does something useful with the app. ".repeat(20)),
    );
    const { h } = host([]);
    h.definitions = () => big;
    const lazy = JSON.stringify(await onDemandTools(h).definitions()).length;
    const full = JSON.stringify(big).length;
    expect(lazy).toBeLessThan(full / 3);
  });

  it("won't load a big app whole, and lists its tools to pick from", async () => {
    const names = Array.from({ length: APP_LOAD_LIMIT + 1 }, (_, i) => `mcp__Task_App__t${i}`);
    const { h } = host(names);
    const lazy = onDemandTools(h);
    const out = await lazy.execute(call(LOAD_TOOLS, { names: ["Task App"] }));
    expect(out.status).toBe("error");
    expect(out.result).toContain(`${names.length} tools`);
    expect(out.result).toContain("t0");
    expect(await lazy.definitions()).toHaveLength(1);
    // Asking for them by name works.
    const some = await lazy.execute(call(LOAD_TOOLS, { names: ["t0", "t1"] }));
    expect(some.status).toBe("ok");
    expect(await lazy.definitions()).toHaveLength(3);
  });

  it("stops loading at the most tools allowed at once", async () => {
    const names = Array.from({ length: LOADED_LIMIT + 3 }, (_, i) => `tool_${i}`);
    const { h } = host(names);
    const lazy = onDemandTools(h);
    const out = await lazy.execute(call(LOAD_TOOLS, { names }));
    expect(out.status).toBe("ok");
    expect(out.result).toContain("the most at once");
    expect(await lazy.definitions()).toHaveLength(LOADED_LIMIT + 1);
  });

  it("keeps the app's own tools always loaded and holds back only connectors, when told to", async () => {
    const { h, ran } = host(["read_note", "mcp__Task_App__add_task", "mcp__Task_App__list_tasks"]);
    const lazy = onDemandTools(h, new Set(), { core: true });
    const first = await lazy.definitions();
    expect(first.map((d) => d.name)).toEqual([LOAD_TOOLS, "read_note"]);
    // The list names the connector, not the app's own tools.
    expect(first[0]!.description).toContain("Task App");
    expect(first[0]!.description).not.toContain("read_note");
    // An own tool runs without loading; a whole connector loads by name.
    expect((await lazy.execute(call("read_note", {}))).status).toBe("ok");
    expect(ran).toEqual(["read_note"]);
    const loaded = await lazy.execute(call(LOAD_TOOLS, { names: ["task-app"] }));
    expect(loaded.status).toBe("ok");
    expect((await lazy.definitions()).map((d) => d.name)).toEqual([
      LOAD_TOOLS,
      "read_note",
      "mcp__Task_App__add_task",
      "mcp__Task_App__list_tasks",
    ]);
  });

  it("sends everything while `engage` says not to, and holds back once it does", async () => {
    const { h, ran } = host(["read_note", "mcp__Task_App__add_task"]);
    let on = false;
    const lazy = onDemandTools(h, new Set(), { core: true, engage: () => on });
    expect((await lazy.definitions()).map((d) => d.name)).toEqual([
      "read_note",
      "mcp__Task_App__add_task",
    ]);
    // A connector tool runs straight away when nothing is held back.
    expect((await lazy.execute(call("mcp__Task_App__add_task", {}))).status).toBe("ok");
    expect(ran).toEqual(["mcp__Task_App__add_task"]);
    on = true;
    expect((await lazy.definitions()).map((d) => d.name)).toEqual([LOAD_TOOLS, "read_note"]);
    // Called without loading: it doesn't run, and its definition comes back.
    const miss = await lazy.execute(call("mcp__Task_App__add_task", {}));
    expect(miss.status).toBe("error");
    expect(miss.result).toContain("wasn't loaded");
  });
});
