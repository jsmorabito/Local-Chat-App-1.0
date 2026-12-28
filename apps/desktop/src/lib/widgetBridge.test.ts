// @vitest-environment jsdom
import { isEscape, MAX_STORED, parseStoreRequest, storeReply } from "./widgetBridge";
import { describe, expect, it, vi } from "vitest";
import {
  answer,
  parseRequest,
  parseToolsRequest,
  themeScheme,
  toolsReply,
  widgetUrl,
  type WidgetRequest,
} from "./widgetBridge";

const message = {
  source: "local-chat-widget",
  type: "call",
  id: "c1",
  connection: "task-app",
  tool: "list_projects",
  args: { limit: 5 },
};

describe("parseRequest", () => {
  it("accepts a well-formed call", () => {
    expect(parseRequest(message)).toEqual(message);
  });

  it("rejects anything else", () => {
    for (const bad of [
      null,
      "call",
      42,
      {},
      { ...message, source: "someone-else" },
      { ...message, type: "other" },
      { ...message, id: "" },
      { ...message, id: 5 },
      { ...message, connection: undefined },
      { ...message, tool: "x".repeat(201) },
    ]) {
      expect(parseRequest(bad), JSON.stringify(bad)).toBeNull();
    }
  });
});

describe("parseToolsRequest", () => {
  it("accepts a well-formed request and nothing else", () => {
    const ask = { source: "local-chat-widget", type: "tools", id: "c1" };
    expect(parseToolsRequest(ask)).toEqual(ask);
    for (const bad of [
      null,
      {},
      { ...ask, type: "call" },
      { ...ask, source: "x" },
      { ...ask, id: "" },
    ]) {
      expect(parseToolsRequest(bad), JSON.stringify(bad)).toBeNull();
    }
    // A call isn't a tools request, and a tools request isn't a call.
    expect(parseRequest(ask)).toBeNull();
  });
});

describe("toolsReply", () => {
  it("lists what the widget declared and whether each connector is there, and no more", () => {
    const reply = toolsReply({ source: "local-chat-widget", type: "tools", id: "c9" }, [
      { connection: "Task App", tool: "list_projects", available: true, granted: true } as never,
      { connection: "Linear (Fielder)", tool: "list_projects", available: false },
    ]);
    expect(reply).toMatchObject({ type: "result", id: "c9", ok: true });
    if (reply.type !== "result" || !reply.ok) throw new Error("expected a result");
    expect(JSON.parse(reply.result)).toEqual([
      { connection: "Task App", tool: "list_projects", available: true },
      { connection: "Linear (Fielder)", tool: "list_projects", available: false },
    ]);
  });
});

describe("answer", () => {
  const request = parseRequest(message) as WidgetRequest;

  it("returns the result of a successful call, with the widget's arguments", async () => {
    const call = vi.fn().mockResolvedValue({ status: "ok", result: "[1]" });
    const reply = await answer(request, call);
    expect(call).toHaveBeenCalledWith("task-app", "list_projects", { limit: 5 });
    expect(reply).toEqual({
      source: "local-chat-host",
      type: "result",
      id: "c1",
      ok: true,
      result: "[1]",
    });
  });

  it("sends empty arguments when the widget sent none", async () => {
    const call = vi.fn().mockResolvedValue({ status: "ok" });
    await answer({ ...request, args: undefined }, call);
    expect(call).toHaveBeenCalledWith("task-app", "list_projects", {});
  });

  it("turns a refused or failed call into an error reply", async () => {
    const blocked = await answer(request, async () => ({
      status: "blocked",
      reason: "You haven't allowed it",
    }));
    expect(blocked).toMatchObject({ ok: false, error: "You haven't allowed it", id: "c1" });
    const cancelled = await answer(request, async () => ({ status: "cancelled" }));
    expect(cancelled).toMatchObject({ ok: false, error: "The call was cancelled" });
    const denied = await answer(request, async () => ({ status: "denied" }));
    expect(denied).toMatchObject({ ok: false, error: "The call ended: denied" });
  });

  it("never throws", async () => {
    const reply = await answer(request, async () => {
      throw new Error("no connection");
    });
    expect(reply).toMatchObject({ ok: false, error: "Error: no connection" });
  });
});

describe("widgetUrl", () => {
  it("builds the scheme's URL, per platform", () => {
    expect(widgetUrl("runway", "index.html", false)).toBe("widget://localhost/runway/index.html");
    expect(widgetUrl("runway", "app/main.html", true)).toBe(
      "http://widget.localhost/runway/app/main.html",
    );
  });
});

describe("themeScheme", () => {
  const root = (theme?: string) => {
    const el = document.createElement("div");
    if (theme) el.dataset.theme = theme;
    return el;
  };

  it("follows the theme you chose over the system's", () => {
    expect(themeScheme(root("dark"), false)).toBe("dark");
    expect(themeScheme(root("light"), true)).toBe("light");
  });

  it("follows the system's when you haven't chosen", () => {
    expect(themeScheme(root(), true)).toBe("dark");
    expect(themeScheme(root(), false)).toBe("light");
  });
});

describe("what a widget keeps", () => {
  const ask = (type: string, value?: unknown) =>
    parseStoreRequest({ source: "local-chat-widget", type, id: "c1", value });

  it("is saved under the widget's own name and read back", () => {
    const kept = new Map<string, string>();
    const storage = {
      getItem: (k: string) => kept.get(k) ?? null,
      setItem: (k: string, v: string) => void kept.set(k, v),
    };
    storeReply(ask("save", '{"view":"week"}')!, "calendar", storage);
    expect(storeReply(ask("load")!, "calendar", storage)).toMatchObject({
      ok: true,
      result: '{"view":"week"}',
    });
    expect(storeReply(ask("load")!, "other", storage)).toMatchObject({ result: "" });
  });

  it("refuses anything that isn't short text", () => {
    expect(ask("save", "x".repeat(MAX_STORED + 1))).toBeNull();
    expect(ask("save", { view: "week" })).toBeNull();
    expect(ask("delete")).toBeNull();
  });
});

describe("Escape from a widget", () => {
  it("is only taken from a widget's own message", () => {
    expect(isEscape({ source: "local-chat-widget", type: "escape" })).toBe(true);
    expect(isEscape({ source: "other", type: "escape" })).toBe(false);
    expect(isEscape(null)).toBe(false);
  });
});
