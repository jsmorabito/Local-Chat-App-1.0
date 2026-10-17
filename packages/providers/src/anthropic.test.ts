import { describe, expect, it } from "vitest";
import errorMidstream from "../test/fixtures/anthropic/error-midstream.sse?raw";
import fallbackSse from "../test/fixtures/anthropic/fallback.sse?raw";
import modelsJson from "../test/fixtures/anthropic/models.json?raw";
import refusalSse from "../test/fixtures/anthropic/refusal.sse?raw";
import textSse from "../test/fixtures/anthropic/text.sse?raw";
import thinkingTools from "../test/fixtures/anthropic/thinking-tools.sse?raw";
import truncatedTool from "../test/fixtures/anthropic/truncated-tool.sse?raw";
import {
  AnthropicProvider,
  buildAnthropicBody,
  defaultMaxTokens,
  toAnthropicMessages,
} from "./anthropic.js";
import { collect } from "./stream.js";
import { fakeFetch, type CannedResponse } from "./test-support/fake-fetch.js";
import type { AbortSignalLike, ChatRequest, StreamEvent } from "./types.js";

const { AbortController } = globalThis as unknown as {
  AbortController: new () => { signal: AbortSignalLike; abort(): void };
};

const KEY = "sk-ant-test-not-a-real-key-0000000000";
const SSE = { "content-type": "text/event-stream" };

function provider(...responses: (CannedResponse | Error)[]) {
  const f = fakeFetch(...responses.map((r) => (r instanceof Error ? r : { headers: SSE, ...r })));
  const p = new AnthropicProvider({ apiKey: KEY, fetch: f.fetch, maxRetries: 0 });
  return { p, f };
}

const ask = (over: Partial<ChatRequest> = {}): ChatRequest => ({
  model: "claude-opus-5-5",
  messages: [{ role: "user", content: [{ type: "text", text: "How many stages?" }] }],
  ...over,
});

describe("streaming through the SDK", () => {
  it("streams text, reports the model and counts cached input", async () => {
    for (const shape of ["reader", "iterable", "text"] as const) {
      const { p } = provider({ body: textSse, chunkSize: 7, shape });
      const res = await collect(p.stream(ask()));
      expect(res).toMatchObject({
        text: "Three stages: S-IC, S-II and S-IVB 🚀",
        stopReason: "end",
        model: "claude-opus-5-5",
        usage: { inputTokens: 152, outputTokens: 9, cacheReadTokens: 100, cacheWriteTokens: 40 },
      });
    }
  });

  it("keeps signed thinking, text and tool calls in order", async () => {
    const { p } = provider({ body: thinkingTools, chunkSize: 11 });
    const res = await collect(p.stream(ask()));
    expect(res.stopReason).toBe("tool_calls");
    expect(res.content).toEqual([
      {
        type: "thinking",
        text: "",
        signature: "EqQBCgIYAhIM1gbcDa9GJwZA2b3hGgxBdjrkzLoky3dl1pkiMOYds",
        provider: "anthropic",
      },
      { type: "text", text: "I'll search first." },
      { type: "tool_call", id: "toolu_01A", name: "obsidian_search", input: { query: "apollo" } },
      { type: "tool_call", id: "toolu_01B", name: "obsidian_list_notes", input: {} },
    ]);
  });

  it("reports a refusal fallback and drops the declined attempt's tool call", async () => {
    const { p } = provider({ body: fallbackSse });
    const res = await collect(p.stream(ask()));
    expect(res.fallbacks).toEqual([{ from: "claude-opus-5-5", to: "claude-opus-4-8" }]);
    expect(res.model).toBe("claude-opus-4-8");
    expect(res.text).toBe("Here is a partial answer from the fallback model.");
    expect(res.toolCalls.map((c) => c.id)).toEqual(["toolu_kept"]);
  });

  it("reports a refusal as its own stop reason", async () => {
    const { p } = provider({ body: refusalSse });
    expect(await collect(p.stream(ask({ model: "claude-fable-5-1" })))).toMatchObject({
      text: "",
      stopReason: "refusal",
    });
  });

  it("reports cut-off tool input as invalidInput with max_tokens", async () => {
    const { p } = provider({ body: truncatedTool });
    const res = await collect(p.stream(ask({ model: "claude-sonnet-5-5" })));
    expect(res.stopReason).toBe("max_tokens");
    expect(res.toolCalls).toEqual([
      {
        type: "tool_call",
        id: "toolu_cut",
        name: "obsidian_create_note",
        input: {},
        invalidInput: '{"path":"Notes/long.md","content":"# Lo',
      },
    ]);
  });

  it("throws a retryable error for overloaded mid-stream, after the partial text", async () => {
    const { p } = provider({ body: errorMidstream });
    const seen: StreamEvent[] = [];
    await expect(async () => {
      for await (const e of p.stream(ask({ model: "claude-sonnet-5-5" }))) seen.push(e);
    }).rejects.toMatchObject({
      name: "ProviderError",
      kind: "server",
      retryable: true,
      message: expect.stringContaining("Overloaded"),
    });
    expect(seen.filter((e) => e.type === "text")).toEqual([{ type: "text", text: "Partial" }]);
  });

  it("cancels a stalled stream, keeping the text so far", async () => {
    const controller = new AbortController();
    const { p } = provider({ body: textSse, chunkSize: 100, stallAfterChunks: 7 });
    const seen: StreamEvent[] = [];
    for await (const e of p.stream(ask({ signal: controller.signal }))) {
      seen.push(e);
      if (e.type === "text") controller.abort();
    }
    expect(seen.at(-1)).toEqual({ type: "done", stopReason: "cancelled" });
    expect(seen.some((e) => e.type === "text")).toBe(true);
  });
});

describe("errors", () => {
  it("maps HTTP errors without leaking the key", async () => {
    const err = (
      status: number,
      type: string,
      message: string,
      headers: Record<string, string> = {},
    ) => ({
      status,
      body: JSON.stringify({ type: "error", error: { type, message } }),
      headers: { "content-type": "application/json", ...headers },
    });
    const { p } = provider(
      err(401, "authentication_error", "invalid x-api-key"),
      err(429, "rate_limit_error", "slow down", { "retry-after": "4" }),
      err(529, "overloaded_error", "Overloaded"),
      err(400, "invalid_request_error", "prompt is too long: 1200000 tokens > 1000000 maximum"),
      err(404, "not_found_error", "model: claude-nope"),
    );
    for (const expected of [
      { kind: "auth", status: 401 },
      { kind: "rate_limit", retryAfterMs: 4000, retryable: true },
      { kind: "server", status: 529 },
      { kind: "context_length" },
      { kind: "not_found" },
    ]) {
      const error = await collect(p.stream(ask())).then(
        () => undefined,
        (e: unknown) => e,
      );
      expect(error).toMatchObject({ name: "ProviderError", provider: "anthropic", ...expected });
      expect(String((error as Error).message)).not.toContain(KEY);
    }
  });

  it("reports a failed connection as a network error", async () => {
    const { p } = provider(new TypeError("fetch failed"));
    await expect(collect(p.stream(ask()))).rejects.toMatchObject({ kind: "network" });
  });
});

describe("requests", () => {
  const conversation: ChatRequest = {
    model: "claude-opus-5-5",
    system: "Be concise.",
    temperature: 0.3,
    tools: [
      {
        name: "obsidian_search",
        description: "Search notes",
        inputSchema: { type: "object", properties: { query: { type: "string" } } },
      },
    ],
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: "Look" },
          { type: "image", mediaType: "image/png", data: "iVBORw0KGgo=" },
        ],
      },
      {
        role: "assistant",
        content: [
          { type: "thinking", text: "", signature: "sig-a", provider: "anthropic" },
          { type: "thinking", text: "openai reasoning", signature: "x", provider: "openai" },
          { type: "text", text: "" },
          {
            type: "tool_call",
            id: "toolu_01A",
            name: "obsidian_search",
            input: { query: "apollo" },
          },
          { type: "tool_call", id: "toolu_01B", name: "obsidian_search", input: "not an object" },
        ],
      },
      {
        role: "user",
        content: [
          { type: "text", text: "Here you go" },
          { type: "tool_result", callId: "toolu_01A", content: "Notes/Apollo Program.md" },
          { type: "tool_result", callId: "toolu_01B", content: "bad input", isError: true },
        ],
      },
    ],
  };

  it("sends the Messages API request with fallbacks, caching and eager tool streaming", async () => {
    const { p, f } = provider({ body: textSse });
    await collect(p.stream(conversation));
    const [req] = f.requests;
    expect(req!.url).toMatch(/^https:\/\/api\.anthropic\.com\/v1\/messages/);
    const headers = Object.fromEntries(
      Object.entries(req!.headers).map(([k, v]) => [k.toLowerCase(), v]),
    );
    expect(headers["x-api-key"]).toBe(KEY);
    expect(headers["anthropic-version"]).toBeTruthy();
    expect(headers["anthropic-beta"]).toContain("server-side-fallback-2026-07-01");
    expect(headers["anthropic-dangerous-direct-browser-access"]).toBe("true");
    expect(req!.json).toEqual({
      model: "claude-opus-5-5",
      max_tokens: 64000,
      stream: true,
      system: "Be concise.",
      cache_control: { type: "ephemeral" },
      fallbacks: "default",
      tools: [
        {
          name: "obsidian_search",
          description: "Search notes",
          input_schema: { type: "object", properties: { query: { type: "string" } } },
          eager_input_streaming: true,
        },
      ],
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: "Look" },
            {
              type: "image",
              source: { type: "base64", media_type: "image/png", data: "iVBORw0KGgo=" },
            },
          ],
        },
        {
          role: "assistant",
          content: [
            { type: "thinking", thinking: "", signature: "sig-a" },
            {
              type: "tool_use",
              id: "toolu_01A",
              name: "obsidian_search",
              input: { query: "apollo" },
            },
            { type: "tool_use", id: "toolu_01B", name: "obsidian_search", input: {} },
          ],
        },
        {
          role: "user",
          content: [
            { type: "tool_result", tool_use_id: "toolu_01A", content: "Notes/Apollo Program.md" },
            { type: "tool_result", tool_use_id: "toolu_01B", content: "bad input", is_error: true },
            { type: "text", text: "Here you go" },
          ],
        },
      ],
    });
  });

  it("only sends temperature to models that accept it, and fallbacks to models that support them", () => {
    expect(buildAnthropicBody({ ...conversation, model: "claude-sonnet-4-6" })).toMatchObject({
      temperature: 0.3,
    });
    expect(buildAnthropicBody({ ...conversation, model: "claude-sonnet-4-6" })).not.toHaveProperty(
      "fallbacks",
    );
    expect(buildAnthropicBody({ ...conversation, model: "claude-haiku-4-5" })).toHaveProperty(
      "temperature",
    );
    for (const model of [
      "claude-opus-5-5",
      "claude-fable-5-1",
      "claude-sonnet-5-5",
      "claude-haiku-5-5",
      "claude-opus-4-8",
    ]) {
      expect(buildAnthropicBody({ ...conversation, model })).not.toHaveProperty("temperature");
    }
    expect(buildAnthropicBody(conversation, { refusalFallbacks: false })).not.toHaveProperty(
      "fallbacks",
    );
    expect(
      buildAnthropicBody(conversation, { baseUrl: "https://proxy.invalid" }),
    ).not.toHaveProperty("fallbacks");
    // A local hop that forwards to the default API (the app's Rust transport) keeps them.
    expect(
      buildAnthropicBody(conversation, { baseUrl: "rust://p-1", defaultApi: true }),
    ).toHaveProperty("fallbacks", "default");
    expect(buildAnthropicBody(conversation, { promptCaching: false })).not.toHaveProperty(
      "cache_control",
    );
    expect(buildAnthropicBody({ ...conversation, maxTokens: 1000 }).max_tokens).toBe(1000);
  });

  it("picks a safe default max_tokens per model", () => {
    expect(defaultMaxTokens("claude-opus-5-5")).toBe(64000);
    expect(defaultMaxTokens("claude-sonnet-4-6")).toBe(64000);
    expect(defaultMaxTokens("claude-3-5-haiku-latest")).toBe(8192);
    expect(defaultMaxTokens("claude-3-haiku-20240307")).toBe(4096);
  });

  it("drops messages that end up empty", () => {
    expect(
      toAnthropicMessages([{ role: "assistant", content: [{ type: "text", text: "" }] }]),
    ).toEqual([]);
  });
});

describe("models and capabilities", () => {
  it("lists models with context windows when the API reports them", async () => {
    const { p, f } = provider({
      body: modelsJson,
      headers: { "content-type": "application/json" },
    });
    expect(await p.listModels()).toEqual([
      {
        id: "claude-opus-5-5",
        name: "Claude Opus 5.5",
        contextWindow: 1000000,
        maxOutputTokens: 128000,
      },
      { id: "claude-haiku-4-5", name: "Claude Haiku 4.5" },
    ]);
    expect(f.requests[0]!.url).toMatch(/\/v1\/models/);
  });

  it("supports tools and images on Claude models only", () => {
    const p = new AnthropicProvider({ apiKey: KEY, fetch: fakeFetch().fetch });
    expect(p.capabilities("claude-haiku-5-5")).toEqual({
      streaming: true,
      toolCalls: true,
      images: true,
    });
    expect(p.capabilities("some-proxy-model")).toEqual({
      streaming: true,
      toolCalls: false,
      images: false,
    });
  });
});
