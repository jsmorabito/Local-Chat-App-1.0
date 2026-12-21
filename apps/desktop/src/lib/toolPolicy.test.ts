import { ProviderError } from "@local-chat/providers";
import { describe, expect, it } from "vitest";
import type { ProviderConfig, ToolInfo } from "./backend";
import type { ToolHost } from "./tools";
import {
  contextErrorMessage,
  estimateToolTokens,
  groupLabel,
  groupTools,
  holdsConnectorTools,
  restrictTools,
  toolGroup,
  toolsEnabled,
} from "./toolPolicy";

const cfg = (over: Partial<ProviderConfig>): ProviderConfig => ({
  id: "p",
  label: "P",
  preset: "openai",
  ...over,
});

describe("when tools are sent", () => {
  it("sends them to cloud providers", () => {
    expect(toolsEnabled(cfg({ preset: "openai" }), "gpt-4.1")).toBe(true);
    expect(toolsEnabled(cfg({ preset: "anthropic" }), "claude-sonnet-5-5")).toBe(true);
    expect(
      toolsEnabled(cfg({ preset: "generic", baseUrl: "https://llm.example.com/v1" }), "x"),
    ).toBe(true);
  });

  it("sends them to local servers only for models known to use them", () => {
    expect(toolsEnabled(cfg({ preset: "ollama" }), "qwen3:8b")).toBe(true);
    expect(toolsEnabled(cfg({ preset: "ollama" }), "qwen3.5:9b")).toBe(true);
    expect(toolsEnabled(cfg({ preset: "lmstudio" }), "some-tiny-model")).toBe(false);
    const llama = cfg({ preset: "generic", baseUrl: "http://localhost:8080/v1" });
    expect(toolsEnabled(llama, "/models/Ternary-Bonsai-2-9B-PQ2_0.gguf")).toBe(false);
  });

  it("lets the provider's own setting decide, either way", () => {
    const llama = cfg({ preset: "generic", baseUrl: "http://127.0.0.1:8080/v1" });
    expect(toolsEnabled({ ...llama, useTools: true }, "bonsai")).toBe(true);
    expect(toolsEnabled(cfg({ preset: "openai", useTools: false }), "gpt-4.1")).toBe(false);
    expect(toolsEnabled(cfg({ preset: "ollama", useTools: false }), "qwen3:8b")).toBe(false);
  });

  it("always lets Claude Code use its tools", () => {
    expect(toolsEnabled(cfg({ preset: "claude-code" }), "sonnet")).toBe(true);
  });
});

describe("the message for a request that is too big", () => {
  const tooBig = new ProviderError(
    "context_length",
    "openai-compatible returned 400: request (141029 tokens) exceeds the available context size (16384 tokens), try increasing it",
    { provider: "openai-compatible", status: 400 },
  );

  it("blames the tools when some were sent, and points to the setting", () => {
    const text = contextErrorMessage(tooBig, 212)!;
    expect(text).toContain("212 tools");
    expect(text).toContain("Settings › Models");
    expect(text).toContain("141029 tokens");
    expect(text).not.toContain("openai-compatible returned");
  });

  it("says the conversation is too long when no tools were sent", () => {
    expect(contextErrorMessage(tooBig, 0)).toContain("conversation is too long");
  });

  it("leaves other errors alone", () => {
    const other = new ProviderError("auth", "nope", { provider: "p" });
    expect(contextErrorMessage(other, 5)).toBeNull();
    expect(contextErrorMessage(new Error("x"), 5)).toBeNull();
  });
});

const tool = (name: string): ToolInfo => ({
  name,
  description: `${name} does a thing`,
  inputSchema: { type: "object" },
  kind: "read",
});

describe("choosing tools", () => {
  const host = (): ToolHost & { ran: string[] } => {
    const ran: string[] = [];
    return {
      ran,
      definitions: () =>
        ["read_note", "mcp__Task_App__add", "mcp__Linear__list"].map((name) => ({
          name,
          description: "",
          inputSchema: {},
        })),
      execute: async (call) => {
        ran.push(call.name);
        return { status: "ok", result: "done" };
      },
    };
  };

  it("offers only the chosen tools", async () => {
    const limited = restrictTools(host(), ["read_note", "mcp__Task_App__add"]);
    expect((await limited.definitions()).map((d) => d.name)).toEqual([
      "read_note",
      "mcp__Task_App__add",
    ]);
    expect(await restrictTools(host(), []).definitions()).toEqual([]);
  });

  it("always offers the to-do tool, even to a provider limited to a few tools", async () => {
    const inner = host();
    const withTodo: ToolHost = {
      ...inner,
      definitions: async () => [
        ...(await inner.definitions()),
        { name: "todo", description: "x", inputSchema: { type: "object" } },
      ],
    };
    const limited = restrictTools(withTodo, ["read_note"]);
    expect((await limited.definitions()).map((d) => d.name)).toEqual(["read_note", "todo"]);
    expect((await limited.execute({ id: "1", name: "todo", input: {} })).status).toBe("ok");
  });

  it("refuses a call to a tool that wasn't offered, and runs one that was", async () => {
    const inner = host();
    const limited = restrictTools(inner, ["read_note"]);
    const refused = await limited.execute({ id: "1", name: "mcp__Linear__list", input: {} });
    expect(refused.status).toBe("denied");
    expect((await limited.execute({ id: "2", name: "read_note", input: {} })).status).toBe("ok");
    expect(inner.ran).toEqual(["read_note"]);
  });

  it("names the app a tool comes from", () => {
    expect(toolGroup("read_note")).toBe("Built in");
    expect(toolGroup("mcp__Task_App__add_task")).toBe("Task_App");
    expect(groupLabel("Task_App")).toBe("Task App");
    // Names that differ only by underscores stay separate groups.
    expect(
      groupTools(
        ["mcp__Task_App__a", "mcp__Task App__b"].map((name) => ({
          name,
          description: "",
          inputSchema: {},
          kind: "read" as const,
        })),
      ),
    ).toHaveLength(2);
    expect(toolGroup("mcp__Linear__list_issues")).toBe("Linear");
  });

  it("groups tools with the app's own first, then connected apps by name", () => {
    const groups = groupTools(
      ["mcp__Linear__b", "mcp__Attio__a", "read_note", "mcp__Linear__a"].map(tool),
    );
    expect(groups.map((g) => g.group)).toEqual(["Built in", "Attio", "Linear"]);
    expect(groups[2]!.tools.map((t) => t.name)).toEqual(["mcp__Linear__b", "mcp__Linear__a"]);
  });

  it("estimates a size that grows with the tools", () => {
    const one = estimateToolTokens([tool("a")]);
    expect(one).toBeGreaterThan(0);
    expect(estimateToolTokens([tool("a"), tool("b")])).toBeGreaterThan(one);
    expect(estimateToolTokens([])).toBe(0);
  });
});

describe("holdsConnectorTools", () => {
  const small = { name: "mcp__A__x", description: "x", inputSchema: {} };
  const big = { name: "mcp__B__y", description: "y".repeat(25_000), inputSchema: {} };
  const own = { name: "read_note", description: "z".repeat(30_000), inputSchema: {} };

  it("holds back connector tools only when they are big, in auto", () => {
    expect(holdsConnectorTools("auto", [small])).toBe(false);
    expect(holdsConnectorTools("auto", [small, big])).toBe(true);
    expect(holdsConnectorTools(undefined, [small, big])).toBe(true);
    // The app's own tools never count toward it.
    expect(holdsConnectorTools("auto", [small, own])).toBe(false);
  });

  it("follows always and off, and has nothing to hold without connectors", () => {
    expect(holdsConnectorTools("always", [small])).toBe(true);
    expect(holdsConnectorTools("off", [small, big])).toBe(false);
    expect(holdsConnectorTools("always", [own])).toBe(false);
  });
});
