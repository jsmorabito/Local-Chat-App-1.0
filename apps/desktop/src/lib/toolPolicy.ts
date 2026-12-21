// Whether a reply is sent the assistant's tools. Their definitions are part of every request, and
// with several connectors they run to over a hundred thousand tokens: far past what a small
// model on a local server can take. So a local server or model not known to use tools gets none
// unless the provider is set to "always" (Settings › Models).
import { isKnownToolModel, ProviderError } from "@local-chat/providers";
import type { ProviderConfig, ToolInfo } from "./backend";
import type { ToolHost } from "./tools";

const LOCAL_SERVERS = ["ollama", "lmstudio", "gpt4all"];

function isLocalAddress(url: string | undefined): boolean {
  try {
    return ["localhost", "127.0.0.1", "[::1]", "::1"].includes(new URL(url ?? "").hostname);
  } catch {
    return false;
  }
}

/** A server on this computer: a named local type, or an OpenAI-compatible one at a local address. */
export function isLocalProvider(config: ProviderConfig): boolean {
  return (
    LOCAL_SERVERS.includes(config.preset) ||
    (config.preset === "generic" && isLocalAddress(config.baseUrl))
  );
}

/** Whether to send tools with this provider's replies from this model. */
export function toolsEnabled(config: ProviderConfig, model: string): boolean {
  // Claude Code runs its own tools, through the permission gate.
  if (config.preset === "claude-code") return true;
  if (config.useTools !== undefined) return config.useTools;
  return isLocalProvider(config) ? isKnownToolModel(model) : true;
}

/**
 * What the user reads when a request was too big for the model. If tools went with it, they are
 * the likely cause, and the fix is in Settings.
 */
export function contextErrorMessage(error: unknown, toolCount: number): string | null {
  if (!(error instanceof ProviderError) || error.kind !== "context_length") return null;
  // Drop only the "<provider> returned <status>:" lead-in; the rest is the server's own words.
  const detail = error.message.replace(/^\S+ returned \d+:\s*/, "");
  return toolCount > 0
    ? `This request is too big for the model's context. The ${toolCount} tools sent with it are part of it. Turn tools off for this provider in Settings › Models, or start the server with a larger context. (${detail})`
    : `This conversation is too long for the model's context. Start a new chat, or start the server with a larger context. (${detail})`;
}

/**
 * Tools every provider is offered, whatever it was limited to: they touch nothing, and a model
 * that was given only a few tools still needs its checklist for a long task.
 */
const ALWAYS_OFFERED = ["todo"];

/** Offers (and runs) only the tools with these names, as chosen for a provider. */
export function restrictTools(host: ToolHost, allowed: readonly string[]): ToolHost {
  const names = new Set([...allowed, ...ALWAYS_OFFERED]);
  return {
    definitions: async () => (await host.definitions()).filter((d) => names.has(d.name)),
    // A model can name a tool it wasn't offered; it doesn't run.
    execute: (call, signal) =>
      names.has(call.name)
        ? host.execute(call, signal)
        : Promise.resolve({
            status: "denied",
            reason: `${call.name} isn't available to this model`,
          }),
    ...(host.restrict ? { restrict: () => host.restrict?.() } : {}),
  };
}

/** The app a tool comes from: a connected server (`mcp__<server>__<tool>`) or the app itself. */
export function toolGroup(name: string): string {
  const match = /^mcp__(.+?)__/.exec(name);
  return match ? match[1]! : "Built in";
}

/** A group's name as people read it: underscores in a server name become spaces. */
export function groupLabel(group: string): string {
  return group.replace(/_+/g, " ").trim() || "Connector";
}

export interface ToolGroup {
  group: string;
  tools: ToolInfo[];
}

/** Tools by the app they come from: the app's own first, then connected apps by name. */
export function groupTools(tools: ToolInfo[]): ToolGroup[] {
  const groups = new Map<string, ToolInfo[]>();
  for (const t of tools) {
    const g = toolGroup(t.name);
    groups.set(g, [...(groups.get(g) ?? []), t]);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => (a === "Built in" ? -1 : b === "Built in" ? 1 : a.localeCompare(b)))
    .map(([group, list]) => ({ group, tools: list }));
}

/** About how many tokens these tools take in a request (a token is roughly four characters). */
export function estimateToolTokens(tools: ToolInfo[]): number {
  const chars = tools.reduce(
    (n, t) =>
      n +
      JSON.stringify({ name: t.name, description: t.description, schema: t.inputSchema }).length,
    0,
  );
  return Math.round(chars / 4);
}

/** Connector tools past this many characters are held back in "auto" (`tool_loading.rs` too). */
export const AUTO_LOAD_LIMIT_CHARS = 20_000;

/**
 * Whether connector tools are held back until asked for: when set to always, or in "auto" when
 * they are big. The app's own tools are never held back, and without connectors there is nothing to.
 */
export function holdsConnectorTools(
  mode: "auto" | "always" | "off" | undefined,
  defs: { name: string; description: string; inputSchema: unknown }[],
): boolean {
  const connector = defs.filter((d) => toolGroup(d.name) !== "Built in");
  if (connector.length === 0 || mode === "off") return false;
  if (mode === "always") return true;
  const chars = connector.reduce(
    (n, d) => n + d.name.length + d.description.length + JSON.stringify(d.inputSchema).length,
    0,
  );
  return chars > AUTO_LOAD_LIMIT_CHARS;
}
