// The messages between the Widgets page and a widget's sandboxed iframe (docs/decisions.md D18).
// A widget can ask for data and nothing else; Rust checks every request against what you
// allowed, so this file only keeps the messages well formed.
import type { GateOutcome } from "./backend";

/** What a widget sends. */
export interface WidgetRequest {
  source: "local-chat-widget";
  type: "call";
  id: string;
  connection: string;
  tool: string;
  args?: unknown;
}

/**
 * A widget asking for what a call answered last time, to draw it while the call is made again.
 * Only Home keeps answers (lib/homeCache.ts).
 */
export interface CachedRequest extends Omit<WidgetRequest, "type"> {
  type: "cached";
}

/** A widget asking which connectors and tools its manifest declares (it can't read the file). */
export interface ToolsRequest {
  source: "local-chat-widget";
  type: "tools";
  id: string;
}

/** A widget reading or saving its own small note of your choices, such as which view you use. */
export interface StoreRequest {
  source: "local-chat-widget";
  type: "load" | "save";
  id: string;
  /** What to keep (`save` only). */
  value?: string;
}

/** The most a widget can keep, in characters. */
export const MAX_STORED = 20_000;

/** What the page sends back (a result, or the theme's colors). */
export type HostMessage =
  | { source: "local-chat-host"; type: "result"; id: string; ok: true; result: string }
  | { source: "local-chat-host"; type: "result"; id: string; ok: false; error: string }
  | {
      source: "local-chat-host";
      type: "theme";
      vars: Record<string, string>;
      /** Whether the app is light or dark now, so the widget's page can say it supports it. */
      scheme: "light" | "dark";
    };

/** The request in a message from a widget, or null if it isn't a well-formed one. */
export function parseRequest(data: unknown): WidgetRequest | null {
  if (typeof data !== "object" || data === null) return null;
  const d = data as Record<string, unknown>;
  if (d.source !== "local-chat-widget" || d.type !== "call") return null;
  const short = (v: unknown): v is string =>
    typeof v === "string" && v.length > 0 && v.length <= 200;
  if (!short(d.id) || !short(d.connection) || !short(d.tool)) return null;
  return {
    source: "local-chat-widget",
    type: "call",
    id: d.id,
    connection: d.connection,
    tool: d.tool,
    args: d.args,
  };
}

/** A request for a call's last answer, or null. */
export function parseCachedRequest(data: unknown): CachedRequest | null {
  if (typeof data !== "object" || data === null) return null;
  if ((data as Record<string, unknown>).type !== "cached") return null;
  const call = parseRequest({ ...data, type: "call" });
  return call ? { ...call, type: "cached" } : null;
}

/** The "which tools do I have" request in a message from a widget, or null. */
export function parseToolsRequest(data: unknown): ToolsRequest | null {
  if (typeof data !== "object" || data === null) return null;
  const d = data as Record<string, unknown>;
  if (d.source !== "local-chat-widget" || d.type !== "tools") return null;
  if (typeof d.id !== "string" || d.id.length === 0 || d.id.length > 200) return null;
  return { source: "local-chat-widget", type: "tools", id: d.id };
}

/**
 * A widget passing on Escape. Keys pressed inside its frame never reach the page, so without this
 * Home stays open once you've clicked in a widget.
 */
export function isEscape(data: unknown): boolean {
  if (typeof data !== "object" || data === null) return false;
  const d = data as Record<string, unknown>;
  return d.source === "local-chat-widget" && d.type === "escape";
}

/** A load or save from a widget, or null. One that would keep too much is refused. */
export function parseStoreRequest(data: unknown): StoreRequest | null {
  if (typeof data !== "object" || data === null) return null;
  const d = data as Record<string, unknown>;
  if (d.source !== "local-chat-widget" || (d.type !== "load" && d.type !== "save")) return null;
  if (typeof d.id !== "string" || d.id.length === 0 || d.id.length > 200) return null;
  const request: StoreRequest = { source: "local-chat-widget", type: d.type, id: d.id };
  if (d.type === "load") return request;
  if (typeof d.value !== "string" || d.value.length > MAX_STORED) return null;
  return { ...request, value: d.value };
}

/**
 * Does a load or save. Each widget has its own entry, named by the app and not by the message, so
 * one can't reach another's.
 */
export function storeReply(
  request: StoreRequest,
  widgetId: string,
  storage: Pick<Storage, "getItem" | "setItem">,
): HostMessage {
  const reply = { source: "local-chat-host" as const, type: "result" as const, id: request.id };
  const key = `widget-store:${widgetId}`;
  try {
    if (request.type === "save") storage.setItem(key, request.value ?? "");
    return { ...reply, ok: true, result: storage.getItem(key) ?? "" };
  } catch (e) {
    return { ...reply, ok: false, error: String(e) };
  }
}

/**
 * The answer to a tools request: what the manifest declares and whether each connector is there
 * right now, so a widget can show what it has and say what is missing. Nothing it didn't declare.
 */
export function toolsReply(
  request: ToolsRequest,
  tools: { connection: string; tool: string; available: boolean }[],
): HostMessage {
  return {
    source: "local-chat-host",
    type: "result",
    id: request.id,
    ok: true,
    result: JSON.stringify(
      tools.map(({ connection, tool, available }) => ({ connection, tool, available })),
    ),
  };
}

function failure(outcome: GateOutcome): string {
  const text = outcome.reason ?? outcome.result;
  if (text) return text;
  return outcome.status === "cancelled"
    ? "The call was cancelled"
    : `The call ended: ${outcome.status}`;
}

/** The answer to send back for one request. Never throws: a failed call becomes an error reply. */
export async function answer(
  request: WidgetRequest,
  call: (connection: string, tool: string, args: unknown) => Promise<GateOutcome>,
): Promise<HostMessage> {
  try {
    const outcome = await call(request.connection, request.tool, request.args ?? {});
    if (outcome.status === "ok") {
      return {
        source: "local-chat-host",
        type: "result",
        id: request.id,
        ok: true,
        result: outcome.result ?? "",
      };
    }
    return {
      source: "local-chat-host",
      type: "result",
      id: request.id,
      ok: false,
      error: failure(outcome),
    };
  } catch (e) {
    return {
      source: "local-chat-host",
      type: "result",
      id: request.id,
      ok: false,
      error: String(e),
    };
  }
}

/** Where a widget's page is served (Rust's `widget://` scheme; Windows uses an http form). */
export function widgetUrl(
  id: string,
  entry: string,
  windows = /Windows/.test(navigator.userAgent),
) {
  const path = [id, ...entry.split("/")].map(encodeURIComponent).join("/");
  return windows ? `http://widget.localhost/${path}` : `widget://localhost/${path}`;
}

/** The app's color tokens as they are now, so a widget can match light and dark. */
export function themeVars(doc: Document = document): Record<string, string> {
  const names = new Set<string>();
  for (const sheet of Array.from(doc.styleSheets)) {
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      continue;
    }
    for (const rule of Array.from(rules)) {
      if (!(rule instanceof CSSStyleRule)) continue;
      for (const name of Array.from(rule.style)) if (name.startsWith("--color-")) names.add(name);
    }
  }
  const computed = getComputedStyle(doc.documentElement);
  const vars: Record<string, string> = {};
  for (const name of names) {
    const value = computed.getPropertyValue(name).trim();
    if (value) vars[name] = value;
  }
  return vars;
}

/**
 * Whether the app is showing its light or dark theme: the one you chose, or the system's. A
 * widget's page must declare the same scheme, or the browser paints an opaque white behind it.
 */
export function themeScheme(
  root: HTMLElement = document.documentElement,
  prefersDark: boolean = typeof matchMedia === "function" &&
    matchMedia("(prefers-color-scheme: dark)").matches,
): "light" | "dark" {
  if (root.dataset.theme === "dark") return "dark";
  if (root.dataset.theme === "light") return "light";
  return prefersDark ? "dark" : "light";
}
