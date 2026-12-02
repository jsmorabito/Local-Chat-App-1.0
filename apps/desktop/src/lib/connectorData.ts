// How the floating window's Tasks and Calendar views reach your connectors. They go through the
// widget with the same name (`tasks`, `calendar`): its widget.json lists the connector tools, and
// what you allowed in Settings › Connectors › Widgets decides what they may run. Nothing new
// is granted here.
import { listWidgets, widgetToolCall, type WidgetTool } from "./backend";

export interface Sources {
  /** The widget's folder is in the app's config folder. */
  found: boolean;
  tools: WidgetTool[];
}

export async function sourcesOf(widgetId: string): Promise<Sources> {
  const { widgets } = await listWidgets();
  const widget = widgets.find((w) => w.id === widgetId);
  return widget ? { found: true, tools: widget.tools } : { found: false, tools: [] };
}

/** Runs one of the widget's tools. A refusal or failure throws with the reason. */
export async function callTool(
  widgetId: string,
  connection: string,
  tool: string,
  args: unknown,
): Promise<unknown> {
  const outcome = await widgetToolCall(widgetId, connection, tool, args);
  if (outcome.status !== "ok") {
    throw new Error(outcome.reason ?? outcome.result ?? `The call ended: ${outcome.status}`);
  }
  const text = outcome.result ?? "";
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/** A line to show when a view has nothing to read: what is missing and where to fix it. */
export function missingSources(widgetId: string, sources: Sources): string | null {
  if (!sources.found) {
    return `Copy examples/widgets/${widgetId}/ into the widgets folder in the app's config folder to use this.`;
  }
  const usable = sources.tools.filter((t) => t.granted && t.available);
  if (usable.length > 0) return null;
  if (sources.tools.some((t) => !t.granted)) {
    return "Allow its tools in Settings › Connectors › Widgets.";
  }
  return "Connect a source in Settings › Connectors.";
}
