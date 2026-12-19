import { describe, expect, it } from "vitest";
import {
  OPENAI_COMPATIBLE_PRESETS,
  buildRequestBody,
  parseChatCompletion,
  parseChatCompletionStream,
} from "./openai-compatible.js";
import type { ChatRequest, StreamEvent } from "./types.js";

async function* chunks(...lines: object[]): AsyncGenerator<string> {
  for (const l of lines) yield `data: ${JSON.stringify(l)}\n\n`;
  yield "data: [DONE]\n\n";
}
const delta = (d: object, finish: string | null = null) => ({
  choices: [{ delta: d, finish_reason: finish }],
});
const all = async (it: AsyncIterable<StreamEvent>) => {
  const out: StreamEvent[] = [];
  for await (const e of it) out.push(e);
  return out;
};

describe("reasoning from a Chat Completions server", () => {
  it("is collected from reasoning_content and sent as one thinking block", async () => {
    const events = await all(
      parseChatCompletionStream(
        "deepseek",
        chunks(
          delta({ reasoning_content: "I should " }),
          delta({ reasoning_content: "look it up." }),
          delta({ content: "Checking." }),
          delta(
            { tool_calls: [{ index: 0, id: "c1", function: { name: "lookup", arguments: "{}" } }] },
            "tool_calls",
          ),
        ),
      ),
    );
    const thinking = events.find((e) => e.type === "thinking");
    expect(thinking).toMatchObject({
      block: { text: "I should look it up.", provider: "deepseek", field: "reasoning_content" },
    });
  });

  it("is collected from the `reasoning` field Ollama uses", async () => {
    const events = await all(
      parseChatCompletionStream(
        "ollama",
        chunks(delta({ reasoning: "hmm" }), delta({ content: "Hi" }, "stop")),
      ),
    );
    expect(events.find((e) => e.type === "thinking")).toMatchObject({
      block: { text: "hmm", field: "reasoning" },
    });
  });

  it("is read from a response that isn't streamed", async () => {
    const events = await all(
      parseChatCompletion(
        "deepseek",
        JSON.stringify({
          choices: [
            { message: { content: "Hi", reasoning_content: "thinking" }, finish_reason: "stop" },
          ],
        }),
      ),
    );
    expect(events.find((e) => e.type === "thinking")).toMatchObject({
      block: { text: "thinking", field: "reasoning_content" },
    });
  });
});

describe("sending reasoning back", () => {
  const request = (field: "reasoning_content" | "reasoning"): ChatRequest => ({
    model: "deepseek-reasoner",
    messages: [
      { role: "user", content: [{ type: "text", text: "Look it up" }] },
      {
        role: "assistant",
        content: [
          { type: "thinking", text: "I should look it up.", provider: "x", field },
          { type: "tool_call", id: "c1", name: "lookup", input: {} },
        ],
      },
      {
        role: "user",
        content: [{ type: "tool_result", callId: "c1", content: "42", isError: false }],
      },
    ],
  });

  it("echoes reasoning_content on the assistant message that made tool calls", () => {
    const body = buildRequestBody(OPENAI_COMPATIBLE_PRESETS.generic, request("reasoning_content"));
    const assistant = (body.messages as { role: string; reasoning_content?: string }[]).find(
      (m) => m.role === "assistant",
    );
    expect(assistant?.reasoning_content).toBe("I should look it up.");
  });

  it("doesn't send a `reasoning` block back, since servers that use that name don't ask for it", () => {
    const body = buildRequestBody(OPENAI_COMPATIBLE_PRESETS.generic, request("reasoning"));
    expect(JSON.stringify(body.messages)).not.toContain("reasoning");
  });
});
