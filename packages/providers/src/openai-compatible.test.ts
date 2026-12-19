import { describe, expect, it } from "vitest";
import deepinfraQuirks from "../test/fixtures/openai-compatible/deepinfra-quirks.sse?raw";
import lmstudioCrlf from "../test/fixtures/openai-compatible/lmstudio-crlf.sse?raw";
import mistralTools from "../test/fixtures/openai-compatible/mistral-tools.sse?raw";
import openaiModels from "../test/fixtures/openai-compatible/openai-models.json?raw";
import openaiText from "../test/fixtures/openai-compatible/openai-text.sse?raw";
import openaiTools from "../test/fixtures/openai-compatible/openai-tools.sse?raw";
import openrouterError from "../test/fixtures/openai-compatible/openrouter-comments-error.sse?raw";
import openrouterModels from "../test/fixtures/openai-compatible/openrouter-models.json?raw";
import { joinUrl } from "./http.js";
import {
  OPENAI_COMPATIBLE_PRESETS,
  OpenAICompatibleProvider,
  buildRequestBody,
  mistralToolCallId,
  type OpenAICompatibleOptions,
} from "./openai-compatible.js";
import { parseSse } from "./sse.js";
import { collect } from "./stream.js";
import { fakeFetch, type CannedResponse } from "./test-support/fake-fetch.js";
import type { AbortSignalLike, ChatRequest, StreamEvent } from "./types.js";

const { AbortController } = globalThis as unknown as {
  AbortController: new () => { signal: AbortSignalLike; abort(): void };
};

const KEY = "sk-test-not-a-real-key-000000000000";

function provider(
  preset: OpenAICompatibleOptions["preset"],
  ...responses: (CannedResponse | Error)[]
) {
  const f = fakeFetch(...responses);
  const p = new OpenAICompatibleProvider({
    preset,
    fetch: f.fetch,
    apiKey: KEY,
    capabilities: { toolCalls: true, images: true },
    // These tests look at the first failure; retrying has its own tests (retry.test.ts).
    retry: false,
  });
  return { p, f };
}

const ask = (over: Partial<ChatRequest> = {}): ChatRequest => ({
  model: "gpt-4.1",
  messages: [{ role: "user", content: [{ type: "text", text: "How many stages?" }] }],
  ...over,
});

async function* chunksOf(text: string, size: number): AsyncGenerator<string> {
  for (let i = 0; i < text.length; i += size) yield text.slice(i, i + size);
}

describe("SSE parsing", () => {
  it("gives the same events however the text is split", async () => {
    const whole: unknown[] = [];
    for await (const e of parseSse(chunksOf(openaiTools, openaiTools.length))) whole.push(e);
    for (const size of [1, 2, 3, 7, 64]) {
      const split: unknown[] = [];
      for await (const e of parseSse(chunksOf(openaiTools, size))) split.push(e);
      expect(split).toEqual(whole);
    }
  });

  it("handles CRLF split between chunks, comments, multi-line data and a missing final blank line", async () => {
    const text = ": keep-alive\r\nevent: delta\r\ndata: a\r\ndata: b\r\n\r\ndata: last";
    const out: unknown[] = [];
    for await (const e of parseSse(chunksOf(text, 1))) out.push(e);
    expect(out).toEqual([{ event: "delta", data: "a\nb" }, { data: "last" }]);
  });
});

describe("streaming responses", () => {
  it("streams OpenAI text and usage, decoding a 4-byte emoji split across chunks", async () => {
    for (const chunkSize of [1, 5, 1_000_000]) {
      const { p } = provider("openai", { body: openaiText, chunkSize });
      expect(await collect(p.stream(ask()))).toMatchObject({
        text: "Three stages: S-IC, S-II and S-IVB 🚀",
        toolCalls: [],
        stopReason: "end",
        usage: { inputTokens: 12, outputTokens: 9 },
      });
    }
  });

  it("joins interleaved parallel tool-call fragments by index", async () => {
    const { p } = provider("openai", { body: openaiTools, chunkSize: 13 });
    const res = await collect(p.stream(ask()));
    expect(res.stopReason).toBe("tool_calls");
    expect(res.toolCalls).toEqual([
      { type: "tool_call", id: "call_abc123", name: "obsidian_search", input: { query: "apollo" } },
      {
        type: "tool_call",
        id: "call_def456",
        name: "obsidian_read_note",
        input: { path: "Notes/Apollo Program.md" },
      },
    ]);
    expect(res.usage).toEqual({ inputTokens: 120, outputTokens: 40 });
  });

  it("reads Mistral's whole-chunk tool call", async () => {
    const { p } = provider("mistral", { body: mistralTools, shape: "iterable" });
    const res = await collect(p.stream(ask({ model: "mistral-large-latest" })));
    expect(res).toMatchObject({
      text: "Let me search.",
      stopReason: "tool_calls",
      toolCalls: [{ id: "D681PevKs", name: "obsidian_search", input: { query: "apollo" } }],
      usage: { inputTokens: 88, outputTokens: 22 },
    });
  });

  it("copes with DeepInfra's missing index, repeated ids, 'stop' with tool calls and no [DONE]", async () => {
    const { p } = provider("deepinfra", { body: deepinfraQuirks, chunkSize: 9 });
    const res = await collect(p.stream(ask({ model: "meta-llama/Llama-3.3-70B-Instruct" })));
    expect(res).toMatchObject({
      text: "Checking.",
      toolCalls: [
        {
          type: "tool_call",
          id: "call_x1",
          name: "obsidian_list_notes",
          input: { folder: "Daily" },
        },
      ],
      stopReason: "tool_calls",
      usage: { inputTokens: 30, outputTokens: 12 },
    });
  });

  it("skips OpenRouter comments and throws its mid-stream error after the partial text", async () => {
    const { p } = provider("openrouter", { body: openrouterError });
    const seen: StreamEvent[] = [];
    await expect(async () => {
      for await (const e of p.stream(ask({ model: "anthropic/claude-sonnet-4.6" }))) seen.push(e);
    }).rejects.toMatchObject({
      kind: "server",
      message: expect.stringContaining("Provider returned error"),
    });
    expect(seen).toEqual([
      { type: "text", text: "Partial " },
      { type: "text", text: "answer" },
    ]);
  });

  it("reads LM Studio's CRLF stream", async () => {
    const { p } = provider("lmstudio", { body: lmstudioCrlf, chunkSize: 4 });
    expect(await collect(p.stream(ask({ model: "qwen2.5-7b-instruct" })))).toMatchObject({
      text: "Hello from LM Studio.",
      toolCalls: [],
      stopReason: "end",
    });
  });

  it("works when the body can only be read whole (Obsidian requestUrl)", async () => {
    const { p } = provider("openai", { body: openaiText, shape: "text" });
    expect((await collect(p.stream(ask()))).text).toBe("Three stages: S-IC, S-II and S-IVB 🚀");
  });

  it("maps length to max_tokens and reports invalid tool arguments without throwing", async () => {
    const length = 'data: {"choices":[{"delta":{"content":"cut"},"finish_reason":"length"}]}\n\n';
    expect((await collect(provider("openai", { body: length }).p.stream(ask()))).stopReason).toBe(
      "max_tokens",
    );
    const bad =
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c","function":{"name":"t","arguments":"{oops"}}]},"finish_reason":"tool_calls"}]}\n\n';
    const res = await collect(provider("openai", { body: bad }).p.stream(ask()));
    expect(res.toolCalls).toEqual([
      { type: "tool_call", id: "c", name: "t", input: {}, invalidInput: "{oops" },
    ]);
    await expect(
      collect(provider("openai", { body: "data: not json\n\n" }).p.stream(ask())),
    ).rejects.toMatchObject({ kind: "bad_response" });
  });
});

describe("cancel and errors", () => {
  it("cancels a stalled stream, keeping the text so far", async () => {
    // The first text event ends at byte 408; the server stalls after 500 bytes.
    const controller = new AbortController();
    const { p } = provider("openai", { body: openaiText, chunkSize: 100, stallAfterChunks: 5 });
    const seen: StreamEvent[] = [];
    for await (const e of p.stream(ask({ signal: controller.signal }))) {
      seen.push(e);
      if (e.type === "text" && e.text.startsWith("Three")) controller.abort();
    }
    expect(seen.at(-1)).toEqual({ type: "done", stopReason: "cancelled" });
    expect(
      seen
        .filter((e) => e.type === "text")
        .map((e) => (e as { text: string }).text)
        .join(""),
    ).toContain("Three stages");
  });

  it("turns HTTP errors into ProviderErrors without leaking the key", async () => {
    const { p } = provider(
      "openai",
      { status: 401, body: '{"error":{"message":"Incorrect API key provided: sk-test-****0000"}}' },
      {
        status: 429,
        body: '{"error":{"message":"Rate limit reached"}}',
        headers: { "Retry-After": "7" },
      },
      {
        status: 400,
        body: '{"error":{"message":"This model\'s maximum context length is 128000 tokens"}}',
      },
    );
    for (const expected of [
      { kind: "auth", status: 401 },
      { kind: "rate_limit", retryable: true, retryAfterMs: 7000 },
      { kind: "context_length" },
    ]) {
      try {
        await collect(p.stream(ask()));
        throw new Error("expected an error");
      } catch (e) {
        expect(e).toMatchObject({ name: "ProviderError", provider: "openai", ...expected });
        expect(String((e as Error).message)).not.toContain(KEY);
        expect(JSON.stringify(e)).not.toContain(KEY);
      }
    }
  });

  it("reports a failed connection as a network error", async () => {
    const { p } = provider("lmstudio", new TypeError("fetch failed"));
    await expect(collect(p.stream(ask()))).rejects.toMatchObject({
      kind: "network",
      retryable: true,
    });
  });

  it("refuses tools for a model without tool support before any request", async () => {
    const f = fakeFetch({ body: openaiText });
    const p = new OpenAICompatibleProvider({ preset: "deepinfra", fetch: f.fetch });
    expect(() =>
      p.stream(ask({ tools: [{ name: "t", description: "", inputSchema: { type: "object" } }] })),
    ).toThrow(expect.objectContaining({ kind: "unsupported" }));
    expect(f.requests).toEqual([]);
  });
});

describe("requests", () => {
  const conversation: ChatRequest = {
    model: "gpt-4.1",
    system: "Be concise.",
    maxTokens: 500,
    temperature: 0.2,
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
          { type: "text", text: "What's in this image?" },
          { type: "image", mediaType: "image/png", data: "iVBORw0KGgo=" },
        ],
      },
      {
        role: "assistant",
        content: [
          { type: "text", text: "Searching." },
          {
            type: "tool_call",
            id: "toolu_01A",
            name: "obsidian_search",
            input: { query: "apollo" },
          },
        ],
      },
      {
        role: "user",
        content: [
          { type: "tool_result", callId: "toolu_01A", content: "Notes/Apollo Program.md" },
          { type: "tool_result", callId: "toolu_01B", content: "not found", isError: true },
        ],
      },
      {
        role: "user",
        content: [
          { type: "text", text: "Thanks" },
          { type: "text", text: "Also this" },
        ],
      },
    ],
  };

  it("sends the OpenAI request shape", async () => {
    const { p, f } = provider("openai", { body: openaiText });
    await collect(p.stream(conversation));
    const [req] = f.requests;
    expect(req!.url).toBe("https://api.openai.com/v1/chat/completions");
    expect(req!.method).toBe("POST");
    expect(req!.headers).toMatchObject({
      Authorization: `Bearer ${KEY}`,
      "Content-Type": "application/json",
    });
    expect(req!.json).toEqual({
      model: "gpt-4.1",
      stream: true,
      stream_options: { include_usage: true },
      max_completion_tokens: 500,
      temperature: 0.2,
      tools: [
        {
          type: "function",
          function: {
            name: "obsidian_search",
            description: "Search notes",
            parameters: { type: "object", properties: { query: { type: "string" } } },
          },
        },
      ],
      messages: [
        { role: "system", content: "Be concise." },
        {
          role: "user",
          content: [
            { type: "text", text: "What's in this image?" },
            { type: "image_url", image_url: { url: "data:image/png;base64,iVBORw0KGgo=" } },
          ],
        },
        {
          role: "assistant",
          content: "Searching.",
          tool_calls: [
            {
              id: "toolu_01A",
              type: "function",
              function: { name: "obsidian_search", arguments: '{"query":"apollo"}' },
            },
          ],
        },
        { role: "tool", tool_call_id: "toolu_01A", content: "Notes/Apollo Program.md" },
        { role: "tool", tool_call_id: "toolu_01B", content: "[error] not found" },
        { role: "user", content: "Thanks\n\nAlso this" },
      ],
    });
  });

  it("drops temperature for reasoning models", () => {
    const body = buildRequestBody(OPENAI_COMPATIBLE_PRESETS.openai, {
      ...conversation,
      model: "o3",
    });
    expect(body).not.toHaveProperty("temperature");
    expect(body.max_completion_tokens).toBe(500);
  });

  it("uses max_tokens, no stream_options and Mistral-safe tool ids for Mistral", () => {
    const body = buildRequestBody(OPENAI_COMPATIBLE_PRESETS.mistral, conversation);
    expect(body.max_tokens).toBe(500);
    expect(body).not.toHaveProperty("stream_options");
    const messages = body.messages as { tool_calls?: { id: string }[]; tool_call_id?: string }[];
    const id = messages[2]!.tool_calls![0]!.id;
    expect(id).toMatch(/^[a-zA-Z0-9]{9}$/);
    expect(messages[3]!.tool_call_id).toBe(id);
    expect(mistralToolCallId("toolu_01A")).toBe(id);
    expect(mistralToolCallId("D681PevKs")).toBe("D681PevKs");
    expect(mistralToolCallId("toolu_01B")).not.toBe(id);
  });

  it("sends an assistant tool-call message with null content when there is no text", () => {
    const body = buildRequestBody(OPENAI_COMPATIBLE_PRESETS.generic, {
      model: "m",
      messages: [
        {
          role: "assistant",
          content: [{ type: "tool_call", id: "c", name: "t", input: undefined }],
        },
      ],
    });
    expect(body.messages).toEqual([
      {
        role: "assistant",
        content: null,
        tool_calls: [{ id: "c", type: "function", function: { name: "t", arguments: "{}" } }],
      },
    ]);
  });

  it("uses a custom base URL and extra headers, and no auth header without a key", async () => {
    const f = fakeFetch({ body: openaiText });
    const p = new OpenAICompatibleProvider({
      preset: "generic",
      baseUrl: "http://localhost:8080/v1/",
      fetch: f.fetch,
      headers: { "HTTP-Referer": "https://example.invalid", "X-Title": "Interfacer" },
    });
    await collect(p.stream(ask()));
    expect(f.requests[0]!.url).toBe("http://localhost:8080/v1/chat/completions");
    expect(f.requests[0]!.headers).not.toHaveProperty("Authorization");
    expect(f.requests[0]!.headers["X-Title"]).toBe("Interfacer");
    expect(joinUrl("https://a/v1//", "//models")).toBe("https://a/v1/models");
  });

  it("requires a base URL for the generic preset", () => {
    expect(
      () => new OpenAICompatibleProvider({ preset: "generic", fetch: fakeFetch().fetch }),
    ).toThrow(/base URL/);
  });
});

describe("models and capabilities", () => {
  it("lists models from /models, including OpenRouter's names and context lengths", async () => {
    const { p, f } = provider("openai", { body: openaiModels });
    expect(await p.listModels()).toEqual([{ id: "gpt-4.1" }, { id: "gpt-4o-mini" }]);
    expect(f.requests[0]).toMatchObject({ url: "https://api.openai.com/v1/models", method: "GET" });

    const or = provider("openrouter", { body: openrouterModels }).p;
    expect(await or.listModels()).toEqual([
      {
        id: "anthropic/claude-sonnet-4.6",
        name: "Anthropic: Claude Sonnet 4.6",
        contextWindow: 200000,
      },
      { id: "mistralai/mistral-large", name: "Mistral Large", contextWindow: 131072 },
    ]);
  });

  it("reports /models errors and bad bodies", async () => {
    await expect(
      provider("openai", { status: 403, body: "{}" }).p.listModels(),
    ).rejects.toMatchObject({ kind: "auth" });
    await expect(provider("openai", { body: "<html>" }).p.listModels()).rejects.toMatchObject({
      kind: "bad_response",
    });
    await expect(
      provider("openai", { body: '{"models":[]}' }).p.listModels(),
    ).rejects.toMatchObject({ kind: "bad_response" });
  });

  it("has conservative defaults for generic services and accurate ones for OpenAI", () => {
    const f = fakeFetch();
    const openai = new OpenAICompatibleProvider({ preset: "openai", fetch: f.fetch });
    expect(openai.capabilities("gpt-4.1")).toEqual({
      streaming: true,
      toolCalls: true,
      images: true,
    });
    expect(openai.capabilities("gpt-3.5-turbo")).toEqual({
      streaming: true,
      toolCalls: true,
      images: false,
    });
    const deepinfra = new OpenAICompatibleProvider({ preset: "deepinfra", fetch: f.fetch });
    expect(deepinfra.capabilities("anything")).toEqual({
      streaming: true,
      toolCalls: false,
      images: false,
    });
    expect(deepinfra.id).toBe("openai-compatible");
    const configured = new OpenAICompatibleProvider({
      preset: "deepinfra",
      fetch: f.fetch,
      capabilities: (m) => ({ toolCalls: m.includes("Llama-3.3") }),
    });
    expect(configured.capabilities("meta-llama/Llama-3.3-70B-Instruct").toolCalls).toBe(true);
    expect(configured.capabilities("other").toolCalls).toBe(false);
  });
});
