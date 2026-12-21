import { describe, expect, it } from "vitest";
import { parseChat } from "@local-chat/chat-format";
import { describeRequest } from "./behindTheScenes";

const chat = (front = "") =>
  parseChat(`---\ntype: Chat\n${front}---\n\n## User\n\nHi there\n`).chat;
const tool = { name: "read_note", description: "Reads a note", inputSchema: { type: "object" } };

describe("describeRequest", () => {
  it("uses the chat's own prompt over the default and lists the parts in send order", () => {
    const b = describeRequest({
      chat: chat('system-prompt: "Be brief"\n'),
      context: "Vault is at X",
      defaultPrompt: "Default",
      tools: [tool],
    });
    expect(b.parts.map((p) => p.label)).toEqual([
      "Instructions, memory, project and folders",
      "System prompt for this chat",
      "How to work with tools",
      "Note about tool results",
    ]);
    expect(b.parts.map((p) => p.text)).not.toContain("Default");
  });

  it("falls back to the default prompt and sends no tool note without tools", () => {
    const b = describeRequest({ chat: chat(), context: "", defaultPrompt: "Default", tools: [] });
    expect(b.parts).toEqual([{ label: "Default system prompt (Settings)", text: "Default" }]);
    expect(b.tools).toEqual([]);
  });

  it("lists a model's extra steering only for models that get it", () => {
    const base = { chat: chat(), context: "", defaultPrompt: null, tools: [tool] };
    const labels = (model: string) => describeRequest({ ...base, model }).parts.map((p) => p.label);
    expect(labels("gpt-4.1")).toContain("Extra steering for this model");
    expect(labels("claude-sonnet-5-5")).not.toContain("Extra steering for this model");
  });

  it("sizes tools largest first and counts the messages", () => {
    const big = { ...tool, name: "big", description: "x".repeat(500) };
    const b = describeRequest({
      chat: chat(),
      context: "",
      defaultPrompt: null,
      tools: [tool, big],
    });
    expect(b.tools.map((t) => t.name)).toEqual(["big", "read_note"]);
    expect(b.messageCount).toBe(1);
    expect(b.messageChars).toBe("Hi there".length);
    expect(b.totalChars).toBe(b.systemChars + b.toolChars + b.messageChars);
  });

  it("counts a saved summary in the size and says when it is sent", () => {
    const withSummary = chat('summary: "Earlier we talked about X"\nsummary-through: "m1"\n');
    const a = describeRequest({ chat: withSummary, context: "", defaultPrompt: null, tools: [] });
    const b = describeRequest({ chat: chat(), context: "", defaultPrompt: null, tools: [] });
    expect(a.parts[0]!.label).toContain("sent once the chat is long");
    expect(a.systemChars).toBe("Earlier we talked about X".length);
    expect(b.systemChars).toBe(0);
  });
});
