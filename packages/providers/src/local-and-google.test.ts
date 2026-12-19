import { describe, expect, it } from "vitest";
import blockedSse from "../test/fixtures/google/blocked.sse?raw";
import modelsPage1 from "../test/fixtures/google/models-page1.json?raw";
import modelsPage2 from "../test/fixtures/google/models-page2.json?raw";
import safetySse from "../test/fixtures/google/safety.sse?raw";
import textSse from "../test/fixtures/google/text.sse?raw";
import toolsSse from "../test/fixtures/google/tools.sse?raw";
import gpt4allCompletion from "../test/fixtures/openai-compatible/gpt4all-completion.json?raw";
import ollamaTools from "../test/fixtures/openai-compatible/ollama-tools.sse?raw";
import { GoogleProvider, buildGeminiBody } from "./google.js";
import { OpenAICompatibleProvider, isKnownToolModel } from "./openai-compatible.js";
import { collect } from "./stream.js";
import { fakeFetch, type CannedResponse } from "./test-support/fake-fetch.js";
import type { AbortSignalLike, ChatRequest, StreamEvent } from "./types.js";

const { AbortController } = globalThis as unknown as {
  AbortController: new () => { signal: AbortSignalLike; abort(): void };
};

const KEY = "AIza-test-not-a-real-key-000000000000";

function gemini(...responses: (CannedResponse | Error)[]) {
  const f = fakeFetch(...responses);
  return { p: new GoogleProvider({ apiKey: KEY, fetch: f.fetch, retry: false }), f };
}

const ask = (over: Partial<ChatRequest> = {}): ChatRequest => ({
  model: "gemini-2.5-flash",
  messages: [{ role: "user", content: [{ type: "text", text: "How many stages?" }] }],
  ...over,
});

describe("Gemini", () => {
  it("streams text across chunk splits, with model and usage", async () => {
    for (const chunkSize of [1, 6, 10_000]) {
      const { p } = gemini({ body: textSse, chunkSize });
      expect(await collect(p.stream(ask()))).toMatchObject({
        text: "Three stages: S-IC, S-II and S-IVB 🚀",
        stopReason: "end",
        model: "gemini-2.5-flash",
        usage: { inputTokens: 9, outputTokens: 31, cacheReadTokens: 4 },
      });
    }
  });

  it("reads function calls with thought signatures and skips thought parts", async () => {
    const { p } = gemini({ body: toolsSse });
    const res = await collect(p.stream(ask({ model: "gemini-3-pro-preview" })));
    expect(res.text).toBe("");
    expect(res.stopReason).toBe("tool_calls");
    expect(res.toolCalls).toEqual([
      {
        type: "tool_call",
        id: "fc_1",
        name: "obsidian_search",
        input: { query: "apollo" },
        signature: "CiQB0e2Kb7sig==",
      },
      { type: "tool_call", id: "call_1", name: "obsidian_list_notes", input: {} },
    ]);
  });

  it("reports safety stops and blocked prompts as refusals", async () => {
    expect(await collect(gemini({ body: safetySse }).p.stream(ask()))).toMatchObject({
      text: "Partial",
      stopReason: "refusal",
    });
    expect(await collect(gemini({ body: blockedSse }).p.stream(ask()))).toMatchObject({
      text: "",
      stopReason: "refusal",
    });
  });

  it("sends the key in a header, not the URL, and builds the request", async () => {
    const { p, f } = gemini({ body: textSse });
    await collect(
      p.stream({
        model: "gemini-3-pro-preview",
        system: "Be concise.",
        maxTokens: 800,
        temperature: 0.5,
        tools: [
          {
            name: "obsidian_search",
            description: "Search",
            inputSchema: { type: "object", additionalProperties: false },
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
              { type: "thinking", text: "anthropic-only", signature: "s", provider: "anthropic" },
              {
                type: "tool_call",
                id: "fc_1",
                name: "obsidian_search",
                input: { query: "apollo" },
                signature: "CiQB0e2Kb7sig==",
              },
            ],
          },
          {
            role: "user",
            content: [
              { type: "tool_result", callId: "fc_1", content: "Notes/Apollo Program.md" },
              { type: "tool_result", callId: "missing", content: "boom", isError: true },
            ],
          },
        ],
      }),
    );
    const [req] = f.requests;
    expect(req!.url).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-3-pro-preview:streamGenerateContent?alt=sse",
    );
    expect(req!.url).not.toContain(KEY);
    expect(req!.headers["x-goog-api-key"]).toBe(KEY);
    expect(req!.json).toEqual({
      systemInstruction: { parts: [{ text: "Be concise." }] },
      generationConfig: { maxOutputTokens: 800, temperature: 0.5 },
      tools: [
        {
          functionDeclarations: [
            {
              name: "obsidian_search",
              description: "Search",
              parametersJsonSchema: { type: "object", additionalProperties: false },
            },
          ],
        },
      ],
      contents: [
        {
          role: "user",
          parts: [
            { text: "Look" },
            { inlineData: { mimeType: "image/png", data: "iVBORw0KGgo=" } },
          ],
        },
        {
          role: "model",
          parts: [
            {
              functionCall: { id: "fc_1", name: "obsidian_search", args: { query: "apollo" } },
              thoughtSignature: "CiQB0e2Kb7sig==",
            },
          ],
        },
        {
          role: "user",
          parts: [
            {
              functionResponse: {
                id: "fc_1",
                name: "obsidian_search",
                response: { output: "Notes/Apollo Program.md" },
              },
            },
            {
              functionResponse: {
                id: "missing",
                name: "unknown_tool",
                response: { error: "boom" },
              },
            },
          ],
        },
      ],
    });
  });

  it("omits optional sections it doesn't need", () => {
    expect(buildGeminiBody(ask())).toEqual({
      contents: [{ role: "user", parts: [{ text: "How many stages?" }] }],
    });
  });

  it("maps errors and never puts the key in messages", async () => {
    const { p } = gemini(
      {
        status: 400,
        body: JSON.stringify({
          error: {
            code: 400,
            message: "API key not valid. Please pass a valid API key.",
            status: "INVALID_ARGUMENT",
          },
        }),
      },
      {
        status: 429,
        body: JSON.stringify({
          error: {
            code: 429,
            message: "Resource has been exhausted",
            status: "RESOURCE_EXHAUSTED",
          },
        }),
        headers: { "Retry-After": "12" },
      },
      {
        status: 403,
        body: JSON.stringify({
          error: { code: 403, message: "Permission denied", status: "PERMISSION_DENIED" },
        }),
      },
    );
    for (const expected of [
      { kind: "auth", status: 400 },
      { kind: "rate_limit", retryAfterMs: 12_000 },
      { kind: "auth" },
    ]) {
      const error = await collect(p.stream(ask())).then(
        () => undefined,
        (e: unknown) => e,
      );
      expect(error).toMatchObject({ name: "ProviderError", provider: "google", ...expected });
      expect(String((error as Error).message)).not.toContain(KEY);
    }
  });

  it("cancels a stalled stream", async () => {
    const controller = new AbortController();
    const { p } = gemini({ body: textSse, chunkSize: 60, stallAfterChunks: 4 });
    const seen: StreamEvent[] = [];
    for await (const e of p.stream(ask({ signal: controller.signal }))) {
      seen.push(e);
      if (e.type === "text") controller.abort();
    }
    expect(seen.at(-1)).toEqual({ type: "done", stopReason: "cancelled" });
  });

  it("lists generateContent models across pages", async () => {
    const { p, f } = gemini({ body: modelsPage1 }, { body: modelsPage2 });
    expect(await p.listModels()).toEqual([
      {
        id: "gemini-2.5-pro",
        name: "Gemini 2.5 Pro",
        contextWindow: 1048576,
        maxOutputTokens: 65536,
      },
      {
        id: "gemini-2.5-flash",
        name: "Gemini 2.5 Flash",
        contextWindow: 1048576,
        maxOutputTokens: 65536,
      },
    ]);
    expect(f.requests[1]!.url).toContain("pageToken=page%202%2Ftoken");
    expect(f.requests.every((r) => !r.url.includes(KEY))).toBe(true);
  });

  it("has tools and images for Gemini models only", () => {
    const { p } = gemini();
    expect(p.capabilities("gemini-2.5-pro")).toEqual({
      streaming: true,
      toolCalls: true,
      images: true,
    });
    expect(p.capabilities("gemma-3-27b-it")).toEqual({
      streaming: true,
      toolCalls: false,
      images: true,
    });
    expect(p.capabilities("learnlm-2.0")).toEqual({
      streaming: true,
      toolCalls: false,
      images: false,
    });
  });
});

describe("Ollama", () => {
  it("streams a whole tool call from the /v1 endpoint", async () => {
    const f = fakeFetch({ body: ollamaTools, chunkSize: 17 });
    const p = new OpenAICompatibleProvider({ preset: "ollama", fetch: f.fetch });
    const res = await collect(
      p.stream(
        ask({
          model: "qwen2.5:7b",
          tools: [{ name: "obsidian_search", description: "", inputSchema: { type: "object" } }],
        }),
      ),
    );
    expect(res).toMatchObject({
      stopReason: "tool_calls",
      toolCalls: [{ id: "call_ab12cd34", name: "obsidian_search", input: { query: "apollo" } }],
    });
    expect(f.requests[0]!.url).toBe("http://localhost:11434/v1/chat/completions");
    expect(f.requests[0]!.headers).not.toHaveProperty("Authorization");
  });

  it("enables tools only for models the plugin knows call them reliably", () => {
    const p = new OpenAICompatibleProvider({ preset: "ollama", fetch: fakeFetch().fetch });
    expect(p.capabilities("qwen2.5:14b").toolCalls).toBe(true);
    expect(p.capabilities("Llama3.1:8b").toolCalls).toBe(true);
    expect(p.capabilities("phi3:mini").toolCalls).toBe(false);
    expect(p.capabilities("llava:13b")).toEqual({
      streaming: true,
      toolCalls: false,
      images: true,
    });
    expect(isKnownToolModel("hermes3:8b")).toBe(true);
    expect(() =>
      p.stream(
        ask({ model: "phi3:mini", tools: [{ name: "t", description: "", inputSchema: {} }] }),
      ),
    ).toThrow(expect.objectContaining({ kind: "unsupported" }));
  });
});

describe("GPT4All", () => {
  it("sends a non-streaming request and turns the JSON reply into events", async () => {
    const f = fakeFetch({ body: gpt4allCompletion, shape: "text" });
    const p = new OpenAICompatibleProvider({ preset: "gpt4all", fetch: f.fetch });
    const events: StreamEvent[] = [];
    for await (const e of p.stream(ask({ model: "Llama 3 8B Instruct", maxTokens: 200 })))
      events.push(e);
    expect(events).toEqual([
      { type: "model", model: "Llama 3 8B Instruct" },
      { type: "text", text: "Hello from GPT4All." },
      { type: "usage", usage: { inputTokens: 14, outputTokens: 5 } },
      { type: "done", stopReason: "end" },
    ]);
    expect(f.requests[0]!.url).toBe("http://localhost:4891/v1/chat/completions");
    expect(f.requests[0]!.json).toMatchObject({ stream: false, max_tokens: 200 });
    expect(f.requests[0]!.json).not.toHaveProperty("stream_options");
    expect(f.requests[0]!.headers.Accept).toBe("application/json");
  });

  it("reports a reply without choices as a bad response", async () => {
    const p = new OpenAICompatibleProvider({
      preset: "gpt4all",
      fetch: fakeFetch({ body: '{"choices":[]}' }).fetch,
    });
    await expect(collect(p.stream(ask()))).rejects.toMatchObject({ kind: "bad_response" });
  });

  it("says it can't stream, use tools or take images", () => {
    const p = new OpenAICompatibleProvider({ preset: "gpt4all", fetch: fakeFetch().fetch });
    expect(p.capabilities("any")).toEqual({ streaming: false, toolCalls: false, images: false });
  });
});
