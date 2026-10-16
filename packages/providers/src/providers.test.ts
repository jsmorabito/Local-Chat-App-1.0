import { describe, expect, it } from "vitest";
import { ProviderError, errorFromResponse, errorKindForStatus, parseRetryAfter } from "./errors.js";
import { MockProvider, textReply, toolCallReply } from "./mock.js";
import { assertSupported, collect, guardStream } from "./stream.js";
import type { AbortSignalLike, ChatRequest, StreamEvent } from "./types.js";

// The package is typechecked without DOM or Node types; tests reach AbortController this way.
const { AbortController } = globalThis as unknown as {
  AbortController: new () => { signal: AbortSignalLike; abort(): void };
};

const request = (over: Partial<ChatRequest> = {}): ChatRequest => ({
  model: "mock-model",
  messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }],
  ...over,
});

async function events(stream: AsyncIterable<StreamEvent>): Promise<StreamEvent[]> {
  const out: StreamEvent[] = [];
  for await (const e of stream) out.push(e);
  return out;
}

function gate() {
  let open!: () => void;
  const until = new Promise<void>((resolve) => (open = resolve));
  return { until, open };
}

describe("streaming and collecting", () => {
  it("streams text in chunks and collects it", async () => {
    const p = new MockProvider({
      scripts: [
        textReply("Three stages in total.", { usage: { inputTokens: 5, outputTokens: 4 } }),
      ],
    });
    const all = await events(p.stream(request()));
    expect(all.filter((e) => e.type === "text").map((e) => (e as { text: string }).text)).toEqual([
      "Three ",
      "stages ",
      "in ",
      "total.",
    ]);
    expect(all.at(-1)).toEqual({ type: "done", stopReason: "end" });

    p.enqueue(textReply("Three stages in total.", { usage: { inputTokens: 5, outputTokens: 4 } }));
    expect(await collect(p.stream(request()))).toEqual({
      text: "Three stages in total.",
      toolCalls: [],
      content: [{ type: "text", text: "Three stages in total." }],
      stopReason: "end",
      usage: { inputTokens: 5, outputTokens: 4 },
    });
  });

  it("collects tool calls in order", async () => {
    const p = new MockProvider({
      scripts: [
        toolCallReply(
          [
            { id: "c1", name: "search", input: { q: "a" } },
            { id: "c2", name: "read", input: { path: "b.md" } },
          ],
          "Looking.",
        ),
      ],
    });
    const res = await collect(
      p.stream(
        request({ tools: [{ name: "search", description: "", inputSchema: { type: "object" } }] }),
      ),
    );
    expect(res.text).toBe("Looking.");
    expect(res.stopReason).toBe("tool_calls");
    expect(res.toolCalls.map((c) => c.id)).toEqual(["c1", "c2"]);
  });

  it("always ends with exactly one done event", async () => {
    async function* noDone(): AsyncGenerator<StreamEvent> {
      yield { type: "text", text: "a" };
    }
    async function* afterDone(): AsyncGenerator<StreamEvent> {
      yield { type: "done", stopReason: "max_tokens" };
      yield { type: "text", text: "late" };
    }
    expect(await events(guardStream(noDone()))).toEqual([
      { type: "text", text: "a" },
      { type: "done", stopReason: "end" },
    ]);
    expect(await events(guardStream(afterDone()))).toEqual([
      { type: "done", stopReason: "max_tokens" },
    ]);
  });
});

describe("collecting with fallbacks", () => {
  it("drops thinking and tool calls from before a fallback but keeps text", async () => {
    const p = new MockProvider({
      scripts: [
        [
          { type: "model", model: "claude-opus-5-5" },
          { type: "thinking", block: { type: "thinking", text: "", signature: "sig1" } },
          { type: "text", text: "Partial. " },
          { type: "tool_call", id: "t1", name: "run", input: {} },
          { type: "fallback", from: "claude-opus-5-5", to: "claude-opus-4-8" },
          { type: "thinking", block: { type: "thinking", text: "", signature: "sig2" } },
          { type: "text", text: "Continued." },
          { type: "tool_call", id: "t2", name: "read", input: { a: 1 } },
          { type: "done", stopReason: "tool_calls" },
        ],
      ],
    });
    const res = await collect(p.stream(request()));
    expect(res.model).toBe("claude-opus-4-8");
    expect(res.fallbacks).toEqual([{ from: "claude-opus-5-5", to: "claude-opus-4-8" }]);
    expect(res.text).toBe("Partial. Continued.");
    expect(res.toolCalls.map((c) => c.id)).toEqual(["t2"]);
    expect(res.content).toEqual([
      { type: "text", text: "Partial. " },
      { type: "thinking", text: "", signature: "sig2" },
      { type: "text", text: "Continued." },
      { type: "tool_call", id: "t2", name: "read", input: { a: 1 } },
    ]);
  });
});

describe("cancelling", () => {
  it("ends immediately when already aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    const p = new MockProvider({ scripts: [textReply("never")] });
    expect(await events(p.stream(request({ signal: controller.signal })))).toEqual([
      { type: "done", stopReason: "cancelled" },
    ]);
  });

  it("stops mid-stream, keeps the text so far, and doesn't throw", async () => {
    const controller = new AbortController();
    const g = gate(); // never opened: the provider hangs, as a stalled connection would
    const p = new MockProvider({
      scripts: [
        [
          { type: "text", text: "Part one. " },
          { type: "wait", until: g.until },
          { type: "text", text: "Part two." },
          { type: "done", stopReason: "end" },
        ],
      ],
    });
    const seen: StreamEvent[] = [];
    for await (const e of p.stream(request({ signal: controller.signal }))) {
      seen.push(e);
      if (e.type === "text") controller.abort();
    }
    expect(seen).toEqual([
      { type: "text", text: "Part one. " },
      { type: "done", stopReason: "cancelled" },
    ]);
  });

  it("treats an error caused by aborting as a cancel", async () => {
    const controller = new AbortController();
    async function* failsAfterAbort(): AsyncGenerator<StreamEvent> {
      yield { type: "text", text: "a" };
      controller.abort();
      throw new Error("The operation was aborted");
    }
    expect(await events(guardStream(failsAfterAbort(), controller.signal))).toEqual([
      { type: "text", text: "a" },
      { type: "done", stopReason: "cancelled" },
    ]);
  });
});

describe("errors during a stream", () => {
  it("throws a ProviderError after the text that already arrived", async () => {
    const p = new MockProvider({
      scripts: [
        [
          { type: "text", text: "partial" },
          {
            type: "error",
            error: new ProviderError("server", "overloaded", { provider: "mock", status: 529 }),
          },
        ],
      ],
    });
    const seen: StreamEvent[] = [];
    await expect(async () => {
      for await (const e of p.stream(request())) seen.push(e);
    }).rejects.toMatchObject({
      name: "ProviderError",
      kind: "server",
      retryable: true,
      status: 529,
    });
    expect(seen).toEqual([{ type: "text", text: "partial" }]);
  });

  it("fails clearly when a mock runs out of scripts", () => {
    expect(() => new MockProvider().stream(request())).toThrow(/no script/);
  });
});

describe("capabilities", () => {
  const tools = [{ name: "t", description: "", inputSchema: { type: "object" } }];
  const image = request({
    messages: [
      { role: "user", content: [{ type: "image", mediaType: "image/png", data: "AAAA" }] },
    ],
  });

  it("rejects tools and images a model doesn't support, before sending anything", () => {
    const p = new MockProvider({
      scripts: [textReply("x")],
      capabilities: { toolCalls: false, images: false },
    });
    expect(() => p.stream(request({ tools }))).toThrow(
      expect.objectContaining({ kind: "unsupported" }),
    );
    expect(() => p.stream(image)).toThrow(/doesn't accept images/);
    expect(p.requests).toEqual([]);
    expect(p.remaining).toBe(1);
  });

  it("can differ per model", () => {
    const p = new MockProvider({ capabilities: (m) => ({ toolCalls: m !== "tiny" }) });
    expect(p.capabilities("tiny").toolCalls).toBe(false);
    expect(p.capabilities("big")).toEqual({ streaming: true, toolCalls: true, images: true });
  });

  it("allows requests without tools or images on any model", () => {
    expect(() =>
      assertSupported("x", request(), { streaming: true, toolCalls: false, images: false }),
    ).not.toThrow();
  });
});

describe("the mock provider", () => {
  it("records a copy of each request without the signal", async () => {
    const controller = new AbortController();
    const p = new MockProvider({ scripts: [textReply("ok")] });
    const req = request({ system: "be brief", signal: controller.signal });
    await collect(p.stream(req));
    (req.messages[0]!.content[0] as { text: string }).text = "changed later";
    expect(p.requests).toEqual([
      {
        model: "mock-model",
        system: "be brief",
        messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }],
      },
    ]);
  });

  it("can script a reply from the request", async () => {
    const p = new MockProvider({
      scripts: [
        (r) => textReply(`you said ${(r.messages[0]!.content[0] as { text: string }).text}`),
      ],
    });
    expect((await collect(p.stream(request()))).text).toBe("you said hi");
  });

  it("lists models without sharing objects", async () => {
    const p = new MockProvider({ models: [{ id: "a", contextWindow: 1000 }] });
    const first = await p.listModels();
    first[0]!.id = "mutated";
    expect(await p.listModels()).toEqual([{ id: "a", contextWindow: 1000 }]);
  });
});

describe("error mapping", () => {
  it.each([
    [401, "", "auth"],
    [403, "", "auth"],
    [404, "", "not_found"],
    [408, "", "timeout"],
    [413, "", "context_length"],
    [429, "", "rate_limit"],
    [400, '{"error":{"message":"bad tool schema"}}', "invalid_request"],
    [400, "This model's maximum context length is 8192 tokens", "context_length"],
    [
      400,
      '{"type":"error","error":{"message":"prompt is too long: 210000 tokens"}}',
      "context_length",
    ],
    [422, "", "invalid_request"],
    [500, "", "server"],
    [503, "", "server"],
    [529, "", "server"],
    [418, "", "unknown"],
  ] as const)("maps %i %s to %s", (status, body, kind) => {
    expect(errorKindForStatus(status, body)).toBe(kind);
  });

  it("marks only transient errors as retryable", () => {
    const retryable = (kind: ConstructorParameters<typeof ProviderError>[0]) =>
      new ProviderError(kind, "", { provider: "x" }).retryable;
    expect(["rate_limit", "network", "timeout", "server"].every((k) => retryable(k as never))).toBe(
      true,
    );
    expect(
      [
        "auth",
        "invalid_request",
        "not_found",
        "context_length",
        "unsupported",
        "bad_response",
        "unknown",
      ].some((k) => retryable(k as never)),
    ).toBe(false);
  });

  it("parses Retry-After as seconds or a date", () => {
    expect(parseRetryAfter("2")).toBe(2000);
    expect(parseRetryAfter("0.5")).toBe(500);
    expect(
      parseRetryAfter("Wed, 21 Oct 2015 07:28:10 GMT", Date.parse("Wed, 21 Oct 2015 07:28:00 GMT")),
    ).toBe(10_000);
    expect(parseRetryAfter("soon")).toBeUndefined();
    expect(parseRetryAfter(null)).toBeUndefined();
  });

  it("builds readable errors from OpenAI-, Anthropic- and plain-style bodies", () => {
    expect(
      errorFromResponse("openai", 401, '{"error":{"message":"Incorrect API key provided"}}')
        .message,
    ).toBe("openai returned 401: Incorrect API key provided");
    expect(
      errorFromResponse(
        "anthropic",
        429,
        '{"type":"error","error":{"type":"rate_limit_error","message":"slow down"}}',
        "3",
      ),
    ).toMatchObject({
      kind: "rate_limit",
      retryAfterMs: 3000,
      message: "anthropic returned 429: slow down",
    });
    expect(errorFromResponse("ollama", 404, '{"error":"model \\"x\\" not found"}').message).toBe(
      'ollama returned 404: model "x" not found',
    );
    expect(errorFromResponse("x", 502, "<html>" + "a".repeat(1000)).message.length).toBeLessThan(
      230,
    );
  });
});
