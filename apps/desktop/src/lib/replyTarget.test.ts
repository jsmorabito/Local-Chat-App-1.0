import { parseChat } from "@local-chat/chat-format";
import { describe, expect, it } from "vitest";
import type { ProviderConfig } from "./backend";
import {
  initialPick,
  lastReplyPick,
  quickActionBlocker,
  replyLabel,
  suggestedModels,
} from "./replyTarget";

const WORK: ProviderConfig = {
  id: "p-1",
  label: "Work",
  preset: "openai",
  defaultModel: "gpt-4.1",
};
const CLAUDE: ProviderConfig = {
  id: "p-2",
  label: "Claude",
  preset: "anthropic",
  defaultModel: "claude-opus-5-5",
};

const chat = (provider: string, model: string, body = "") =>
  parseChat(`---\ntype: Chat\nmodel: "${model}"\nprovider: "${provider}"\n---\n${body}`).chat;

describe("choosing the provider and model for a reply", () => {
  it("starts from the chat's own provider and model", () => {
    expect(initialPick([WORK, CLAUDE], chat("p-2", "claude-sonnet-5-5"))).toEqual({
      providerId: "p-2",
      model: "claude-sonnet-5-5",
    });
  });

  it("matches a plugin file's preset name to a configured provider", () => {
    expect(initialPick([CLAUDE, WORK], chat("openai", "gpt-4o"))).toEqual({
      providerId: "p-1",
      model: "gpt-4o",
    });
  });

  it("falls back to the first provider when the chat's isn't configured", () => {
    expect(initialPick([WORK, CLAUDE], chat("p-gone", "x"))).toEqual({
      providerId: "p-1",
      model: "gpt-4.1",
    });
    expect(initialPick([WORK], null)).toEqual({ providerId: "p-1", model: "gpt-4.1" });
    expect(initialPick([], null)).toBeNull();
  });

  it("uses the provider's default model when the chat has none", () => {
    expect(initialPick([WORK, CLAUDE], chat("p-2", ""))).toEqual({
      providerId: "p-2",
      model: "claude-opus-5-5",
    });
  });

  it("suggests the default and the models this chat used with the provider", () => {
    const c = chat(
      "p-1",
      "gpt-5",
      [
        "",
        "## Assistant",
        "",
        '<!-- chat:msg {"id":"m_00000001","model":"gpt-5","provider":"p-1"} -->',
        "One",
        "",
        "## Assistant",
        "",
        '<!-- chat:msg {"id":"m_00000002","model":"claude-opus-5-5","provider":"p-2"} -->',
        "Two",
        "",
        "## Assistant",
        "",
        '<!-- chat:msg {"id":"m_00000003","model":"gpt-4o","provider":"openai"} -->',
        "Three",
      ].join("\n"),
    );
    expect(suggestedModels(WORK, c)).toEqual(["gpt-4.1", "gpt-5", "gpt-4o"]);
    expect(suggestedModels(undefined, c)).toEqual([]);
  });

  it("labels replies with model and provider", () => {
    expect(replyLabel({ model: "gpt-5", provider: "p-1" }, undefined, [WORK])).toBe("gpt-5 · Work");
    expect(replyLabel({ model: "gpt-5", provider: "p-gone" }, undefined, [WORK])).toBe("gpt-5");
    expect(replyLabel(undefined, "Claude Sonnet 4.6", [WORK])).toBe("Claude Sonnet 4.6");
    expect(replyLabel(undefined, undefined, [WORK])).toBeNull();
  });
});

describe("keeping a chat with the provider that is answering it", () => {
  const withReply = (frontmatter: string) =>
    parseChat(
      `---\ntype: Chat\n${frontmatter}---\n\n## User\n\nHi\n\n## Assistant\n\n<!-- chat:msg {"id":"m_2","model":"gpt-4.1","provider":"p-1","status":"complete"} -->\nHello\n`,
    ).chat;

  it("finds the provider and model of the last reply", () => {
    expect(lastReplyPick([CLAUDE, WORK], withReply(""))).toEqual({
      providerId: "p-1",
      model: "gpt-4.1",
    });
    expect(lastReplyPick([CLAUDE], withReply(""))).toBeNull();
    // Two providers of one kind can't be told apart by the kind, so neither is guessed.
    const WORK_B: ProviderConfig = { ...WORK, id: "p-3", label: "Work B" };
    const byKind = parseChat(
      '---\ntype: Chat\n---\n\n## Assistant\n\n<!-- chat:msg {"id":"m_9","model":"m","provider":"openai","status":"complete"} -->\nHi\n',
    ).chat;
    expect(lastReplyPick([WORK, WORK_B], byKind)).toBeNull();
    expect(lastReplyPick([WORK], byKind)).toEqual({ providerId: "p-1", model: "m" });
    expect(lastReplyPick([WORK], null)).toBeNull();
  });

  it("falls back to the last reply's provider, not the first one, when the frontmatter names none", () => {
    expect(initialPick([CLAUDE, WORK], withReply(""))).toEqual({
      providerId: "p-1",
      model: "gpt-4.1",
    });
    // A provider that is gone from the settings is treated the same way.
    expect(initialPick([CLAUDE, WORK], withReply('provider: "p-gone"\n'))).toEqual({
      providerId: "p-1",
      model: "gpt-4.1",
    });
  });

  it("still uses the frontmatter's provider when it exists", () => {
    expect(initialPick([CLAUDE, WORK], withReply('provider: "p-2"\nmodel: "m"\n'))).toEqual({
      providerId: "p-2",
      model: "m",
    });
  });
});

describe("quick action readiness", () => {
  const p = (extra: object) => ({ id: "p", label: "Work", preset: "openai", ...extra });

  it("needs a provider", () => {
    expect(quickActionBlocker([])).toMatch(/Add a provider/);
  });

  it("needs the first provider to have a default model, unless it is a local server", () => {
    expect(quickActionBlocker([p({})])).toMatch(/model for Work/);
    expect(quickActionBlocker([p({ defaultModel: "  " })])).toMatch(/Set a model/);
    expect(quickActionBlocker([p({ defaultModel: "gpt-4.1" })])).toBeNull();
    // A local server can name its own models, so the quick action picks one.
    expect(quickActionBlocker([p({ preset: "ollama" })])).toBeNull();
  });

  it("only looks at the provider a new chat starts on", () => {
    expect(quickActionBlocker([p({}), p({ id: "q", defaultModel: "x" })])).toMatch(/Set a model/);
  });
});

describe("the quick action's own provider and model", () => {
  const a = { id: "a", label: "Local", preset: "ollama", defaultModel: "small" };
  const b = { id: "b", label: "Cloud", preset: "openai", defaultModel: "gpt-4.1" };

  it("starts a new chat on the chosen provider and model", () => {
    expect(initialPick([a, b], null, { providerId: "b", model: "gpt-5" })).toEqual({
      providerId: "b",
      model: "gpt-5",
    });
  });

  it("uses that provider's default model when none is named", () => {
    expect(initialPick([a, b], null, { providerId: "b", model: "  " })).toEqual({
      providerId: "b",
      model: "gpt-4.1",
    });
  });

  it("falls back to the first provider if the chosen one is gone, and never overrides a chat's own", () => {
    expect(initialPick([a, b], null, { providerId: "gone", model: "x" })).toEqual({
      providerId: "a",
      model: "small",
    });
    expect(initialPick([a, b], null, null)).toEqual({ providerId: "a", model: "small" });
  });

  it("checks the chosen provider, not just the first, for a model", () => {
    const bare = { id: "c", label: "Bare", preset: "openai" };
    // The first is fine, the chosen one has no model anywhere.
    expect(quickActionBlocker([a, bare], { providerId: "c", model: "" })).toMatch(/model for Bare/);
    // Naming a model here is enough.
    expect(quickActionBlocker([a, bare], { providerId: "c", model: "gpt-5" })).toBeNull();
    // Nothing chosen: the first provider decides, as before.
    expect(quickActionBlocker([a, bare], { providerId: null, model: "" })).toBeNull();
  });
});
