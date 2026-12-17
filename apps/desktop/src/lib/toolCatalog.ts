// Tools on demand. Every tool's full definition rides along with every request, which fills a
// small local model's context. With this host the model is sent one short list (a line per tool,
// grouped by app) inside a `load_tools` tool, and the full definition of a tool only once the model
// asks for it. A call to a tool that wasn't loaded loads it and answers with its definition, so a
// model that skips the step still gets what it needs on the second try.
import type { ToolDefinition } from "@local-chat/providers";
import { groupLabel, toolGroup } from "./toolPolicy";
import type { ToolCallRequest, ToolHost, ToolOutcome } from "./tools";

export const LOAD_TOOLS = "load_tools";

/** A tool's name without the `mcp__<server>__` prefix its app already shows. */
function shortName(name: string): string {
  return name.replace(/^mcp__.+?__/, "");
}

/** The first sentence of a description, cut short. */
function summary(description: string, max = 60): string {
  const first = description.trim().split(/(?<=[.!?])\s|\n/)[0] ?? "";
  return first.length > max ? `${first.slice(0, max - 1).trimEnd()}…` : first;
}

/** Past this many characters the list drops the descriptions and keeps only the names. */
const CATALOG_LIMIT = 6000;

/** The list the model reads: each app, then its tools with a few words on each. */
export function catalogText(defs: ToolDefinition[]): string {
  const groups = new Map<string, ToolDefinition[]>();
  for (const d of defs) {
    const g = toolGroup(d.name);
    groups.set(g, [...(groups.get(g) ?? []), d]);
  }
  const build = (withSummaries: boolean) =>
    [...groups.entries()]
      .sort(([a], [b]) => (a === "Built in" ? -1 : b === "Built in" ? 1 : a.localeCompare(b)))
      .map(([group, list]) => {
        const lines = list.map((d) => {
          const s = withSummaries ? summary(d.description) : "";
          return `  ${shortName(d.name)}${s ? `: ${s}` : ""}`;
        });
        return `${groupLabel(group)}\n${lines.join("\n")}`;
      })
      .join("\n");
  const full = build(true);
  return full.length > CATALOG_LIMIT ? build(false) : full;
}

function loadToolsDefinition(all: ToolDefinition[]): ToolDefinition {
  return {
    name: LOAD_TOOLS,
    description:
      "You have more tools than are loaded. Before you use one, call load_tools with its name " +
      "(or an app's name to load all of that app's tools); it is then ready to call.\n\n" +
      `Tools you can load:\n${catalogText(all)}`,
    inputSchema: {
      type: "object",
      properties: {
        names: {
          type: "array",
          items: { type: "string" },
          description: "Tool names or app names from the list",
        },
      },
      required: ["names"],
    },
  };
}

/** An app with more tools than this isn't loaded by its name: its tools fill the context again. */
export const APP_LOAD_LIMIT = 20;
/** Most tools loaded at once; asking for more is refused with a message. */
export const LOADED_LIMIT = 40;

interface Match {
  tools: ToolDefinition[];
  /** The name was an app with too many tools to load whole; they are listed for the model. */
  tooMany?: string;
}

/** Which of the tools a name asks for: a tool's full or short name, or an app's name. */
function matching(name: string, all: ToolDefinition[]): Match {
  const wanted = name.trim().toLowerCase();
  if (!wanted) return { tools: [] };
  const named = all.filter(
    (d) => d.name.toLowerCase() === wanted || shortName(d.name).toLowerCase() === wanted,
  );
  if (named.length > 0) return { tools: named };
  // An app's name matches however it is spelled: `task-app`, `task_app`, `Task App`, `taskapp`.
  const flat = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");
  const app = all.filter((d) => flat(toolGroup(d.name)) === flat(wanted));
  if (app.length <= APP_LOAD_LIMIT) return { tools: app };
  return {
    tools: [],
    tooMany: `${groupLabel(toolGroup(app[0]!.name))} has ${app.length} tools, too many to load at once. Ask for the ones you need by name: ${app.map((d) => shortName(d.name)).join(", ")}.`,
  };
}

const words = (s: string) =>
  s
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

/**
 * Real tool names a wrong one probably meant: a model often glues the app's name to a tool's
 * (`task_app_create_issue` for `create_issue`). A tool is suggested when all its words are in the
 * wrong name, or the wrong name is part of it.
 */
export function closestNames(wrong: string, all: ToolDefinition[], max = 3): string[] {
  const asked = words(wrong);
  if (asked.length === 0) return [];
  const flat = asked.join("_");
  const scored: { name: string; score: number }[] = [];
  for (const d of all) {
    const name = shortName(d.name);
    const w = words(name);
    const inside = w.length > 0 && w.every((x) => asked.includes(x));
    const part = flat.length >= 4 && w.join("_").includes(flat);
    if (inside || part) scored.push({ name, score: w.length });
  }
  return [...new Set(scored.sort((a, b) => b.score - a.score).map((s) => s.name))].slice(0, max);
}

function namesIn(input: unknown): string[] {
  const raw =
    input && typeof input === "object" ? (input as { names?: unknown; name?: unknown }) : {};
  const value = raw.names ?? raw.name ?? input;
  if (Array.isArray(value)) return value.filter((v): v is string => typeof v === "string");
  return typeof value === "string" ? [value] : [];
}

export interface OnDemandOptions {
  /**
   * Keep the app's own tools always loaded and hold back only connector tools (`mcp__…`). The
   * list the model reads then names only connectors.
   */
  core?: boolean;
  /** Asked with every tool each time the list is made: false sends everything, as without this. */
  engage?: (all: ToolDefinition[]) => boolean;
}

const isConnectorTool = (name: string) => toolGroup(name) !== "Built in";

/**
 * Wraps a host so its tools are listed up front and loaded one by one as the model asks. Pass a
 * `loaded` set to keep what is loaded from one reply to the next in the same chat.
 */
export function onDemandTools(
  host: ToolHost,
  loaded: Set<string> = new Set(),
  options: OnDemandOptions = {},
): ToolHost {
  const held = (d: ToolDefinition) => !options.core || isConnectorTool(d.name);
  const engaged = (all: ToolDefinition[]) => !options.engage || options.engage(all);
  return {
    dynamic: true,
    definitions: async () => {
      const all = await host.definitions();
      if (!engaged(all)) return all;
      return [
        loadToolsDefinition(all.filter(held)),
        ...all.filter((d) => !held(d) || loaded.has(d.name)),
      ];
    },
    execute: async (call: ToolCallRequest, signal?: AbortSignal): Promise<ToolOutcome> => {
      if (call.name === LOAD_TOOLS) {
        const all = (await host.definitions()).filter(held);
        const found: string[] = [];
        const already: string[] = [];
        const missing: string[] = [];
        const notes: string[] = [];
        for (const n of namesIn(call.input)) {
          const hit = matching(n, all);
          if (hit.tooMany) notes.push(hit.tooMany);
          else if (hit.tools.length === 0) {
            const near = closestNames(n, all);
            missing.push(near.length > 0 ? `${n} (did you mean ${near.join(" or ")}?)` : n);
          }
          for (const d of hit.tools) {
            if (loaded.has(d.name)) {
              already.push(shortName(d.name));
              continue;
            }
            if (!loaded.has(d.name) && loaded.size >= LOADED_LIMIT) {
              notes.push(
                `${shortName(d.name)} wasn't loaded: ${LOADED_LIMIT} tools are loaded already, which is the most at once.`,
              );
              continue;
            }
            loaded.add(d.name);
            found.push(shortName(d.name));
          }
        }
        const extra = [
          ...(missing.length > 0 ? [`Not found: ${missing.join(", ")}.`] : []),
          ...notes,
        ].join(" ");
        const had =
          already.length > 0
            ? `Already loaded: ${[...new Set(already)].join(", ")}. Call ${already.length > 1 ? "them" : "it"} directly; don't load ${already.length > 1 ? "them" : "it"} again.`
            : "";
        if (found.length === 0)
          return {
            // Everything asked for is ready already: not an error, but a nudge to stop loading.
            status: already.length > 0 && !extra ? "ok" : "error",
            result:
              [had, extra].filter(Boolean).join(" ") ||
              "Name the tools to load, using the names in the list in load_tools.",
          };
        return {
          status: "ok",
          result: [`Loaded: ${[...new Set(found)].join(", ")}. Call them now.`, had, extra]
            .filter(Boolean)
            .join(" "),
        };
      }
      if (!loaded.has(call.name) && held({ name: call.name } as ToolDefinition)) {
        const everything = await host.definitions();
        const def = engaged(everything) ? everything.find((d) => d.name === call.name) : undefined;
        if (def) {
          // Not loaded, so the call was made without its schema: load it and show the schema.
          if (loaded.size >= LOADED_LIMIT)
            return {
              status: "error",
              result: `${shortName(call.name)} isn't loaded, and ${LOADED_LIMIT} tools are loaded already, which is the most at once.`,
            };
          loaded.add(call.name);
          return {
            status: "error",
            result: `${shortName(call.name)} wasn't loaded, so it didn't run. It is loaded now. Its definition: ${JSON.stringify(def)}. Call it again.`,
          };
        }
      }
      return host.execute(call, signal);
    },
    ...(host.restrict ? { restrict: () => host.restrict?.() } : {}),
  };
}
