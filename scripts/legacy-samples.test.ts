// Task 1.2: compatibility with chat files saved by the current plugin. The samples in
// packages/chat-format/test/legacy/ are stubs (the user chose not to copy real chats out of
// their vault), but they are produced by a line-for-line port of the plugin's writer
// (scripts/lib/plugin-writer.ts), so they match what the plugin writes byte for byte.
// Regenerate them with: WRITE_LEGACY=1 pnpm vitest run scripts/legacy-samples.test.ts
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";
import { parseChat, serializeChat, type ToolPart } from "../packages/chat-format/src/index.js";
import { pluginLoad, pluginTurnData } from "./lib/plugin-parser.js";
import { pluginWrite, type PluginChatInput } from "./lib/plugin-writer.js";

const DIR = fileURLToPath(new URL("../packages/chat-format/test/legacy/", import.meta.url));

const T0 = "2026-03-01T10:00:00.000Z";
const T1 = "2026-03-01T10:05:00.000Z";
const base = { type: "Chat" as const, created: T0, updated: T1, tags: ["llm-chats"] };

const longInput = {
  path: "Notes/Research/" + "very-long-folder-name/".repeat(20) + "note.md",
  mode: "append",
};

const samples: Record<string, PluginChatInput> = {
  "basic-gpt4o.md": {
    meta: { ...base, title: "Rocket basics", model: "gpt-4o", provider: "openai" },
    messages: [
      { role: "user", content: "What is specific impulse?" },
      {
        role: "assistant",
        content:
          "A measure of how efficiently a rocket uses propellant.\n\n- Higher is better\n- Measured in seconds",
      },
      { role: "user", content: "Give an example." },
      { role: "assistant", content: "The RS-25 engine has about 452 s in vacuum." },
    ],
    modelsByTurn: new Map([
      [0, "GPT-4o"],
      [1, "GPT-4o"],
    ]),
  },
  "selected-text-gemini.md": {
    meta: {
      ...base,
      title: "Explain this passage",
      model: "gemini-2.5-flash",
      provider: "google",
      context: ["[[Apollo Program.md]]", "[[Saturn V.md]]"],
    },
    selectedText: "Apollo 8 — first crewed lunar orbit\nApollo 11 — first crewed landing",
    messages: [
      { role: "user", content: "Summarise the selection in one line." },
      { role: "assistant", content: "Apollo 8 orbited the Moon; Apollo 11 landed on it." },
    ],
    modelsByTurn: new Map([[0, "Gemini 2.5 Flash"]]),
  },
  "agent-tool-calls.md": {
    meta: {
      ...base,
      title: "Organise research notes",
      model: "claude-sonnet-4-6",
      provider: "anthropic",
      agent: true,
    },
    messages: [
      { role: "user", content: "Find my research notes and append a summary." },
      { role: "assistant", content: "I found two notes and appended a summary to the long one." },
      { role: "user", content: "Thanks. Anything else?" },
      { role: "assistant", content: "No, that's everything." },
    ],
    modelsByTurn: new Map([
      [0, "Claude Sonnet 4.6"],
      [1, "Claude Sonnet 4.6"],
    ]),
    toolCallsByTurn: new Map([
      [
        0,
        [
          { name: "obsidian_search", input: { query: "research" }, result: "2 notes" },
          { name: "obsidian_read_note", input: { path: "Notes/Research/a.md" } },
          { name: "obsidian_append_note", input: longInput },
        ],
      ],
    ]),
  },
  "skill-and-tools.md": {
    meta: { ...base, title: "Weekly review", model: "gpt-4.1", provider: "openai", agent: true },
    messages: [
      { role: "user", content: "/weekly-review" },
      { role: "assistant", content: "Here is your weekly review." },
    ],
    modelsByTurn: new Map([[0, "Weekly reviewer"]]),
    skillsByTurn: new Map([[0, "weekly-review"]]),
    toolCallsByTurn: new Map([[0, [{ name: "obsidian_list_notes", input: { folder: "Daily" } }]]]),
  },
  "project-chat.md": {
    meta: {
      ...base,
      title: "Mission list",
      model: "mistral-large-latest",
      provider: "mistral",
      project: 'Apollo "Moon" research',
    },
    messages: [
      { role: "user", content: "List the crewed missions." },
      { role: "assistant", content: "Apollo 7 to Apollo 17." },
    ],
  },
  "attach-local-paths.md": {
    meta: {
      ...base,
      title: "Review my repo",
      model: "claude-opus-4-6",
      provider: "anthropic",
      agent: true,
      localPaths: [
        { label: "demo-repo", absPath: "/opt/example/demo-repo", isDir: true },
        { label: 'notes "draft".txt', absPath: '/opt/example/notes "draft".txt', isDir: false },
      ],
    },
    messages: [
      { role: "user", content: "/attach demo-repo — what does it do?" },
      { role: "assistant", content: "It is a small demo project." },
    ],
    modelsByTurn: new Map([[0, "Claude Opus 4.6"]]),
  },
  // What rename() writes: buildFileContent(meta, messages) without the per-turn maps, so the
  // model, skill and tool callouts are gone (plugin-findings.md §1).
  "renamed-chat.md": {
    meta: {
      ...base,
      title: "Renamed: thrust notes",
      model: "gpt-4o",
      provider: "openai",
      agent: true,
    },
    messages: [
      { role: "user", content: "How is thrust calculated?" },
      {
        role: "assistant",
        content: "Thrust = mass flow rate × exhaust velocity (plus a pressure term).",
      },
    ],
  },
  // migrate() from the old promptHistory: provider is guessed as "local" for unknown models, and
  // system messages are never written.
  "migrated-local-model.md": {
    meta: { ...base, title: "old chat about orbits", model: "llama3.1:8b", provider: "local" },
    messages: [
      { role: "system", content: "You are helpful." },
      { role: "user", content: "old chat about orbits and why they are elliptical" },
      { role: "assistant", content: "Because of Kepler's first law." },
    ],
  },
  // The plugin doesn't escape backslashes, so YAML reads `\n` in this title as a newline. Both
  // the plugin (parseYaml) and this package read the same value.
  "backslash-title.md": {
    meta: {
      ...base,
      title: "Paths like C:\\new and \\t",
      model: "gpt-4o-mini",
      provider: "openai",
    },
    messages: [
      { role: "user", content: "Why does my title look odd?" },
      { role: "assistant", content: "Backslashes." },
    ],
  },
  // A reply cancelled before any text arrived: the plugin writes an empty section, and its
  // reader drops it.
  "cancelled-empty-reply.md": {
    meta: { ...base, title: "Cancelled", model: "gpt-4o", provider: "openai" },
    messages: [
      { role: "user", content: "Write a long essay." },
      { role: "assistant", content: "" },
      { role: "user", content: "Never mind." },
      { role: "assistant", content: "OK." },
    ],
  },
  // Content with heading-like text, written unescaped by the plugin.
  "headings-in-content.md": {
    meta: { ...base, title: "Markdown help", model: "gpt-4o", provider: "openai" },
    messages: [
      { role: "user", content: "How do I write headings?" },
      {
        role: "assistant",
        content: "Use hashes:\n\n```markdown\n# Title\n### Assistant\n```\n\nThat's it.",
      },
    ],
  },
  "long-chat.md": {
    meta: { ...base, title: "Long chat", model: "gpt-4o", provider: "openai" },
    messages: Array.from({ length: 400 }, (_, i) => ({
      role: i % 2 === 0 ? ("user" as const) : ("assistant" as const),
      content:
        i % 2 === 0
          ? `Question ${i / 2 + 1}?`
          : `Answer ${(i + 1) / 2}.\n\nWith a second paragraph.`,
    })),
    modelsByTurn: new Map(Array.from({ length: 200 }, (_, i) => [i, "GPT-4o"] as [number, string])),
  },
};

/** Cases where this package intentionally reads differently from the plugin. */
const DIVERGENCES: Record<string, string> = {
  // The plugin splits on "## Assistant" mid-line (inside "### Assistant"); this package
  // splits only on exact heading lines, so it keeps the reply whole (chat-format.md §3).
  "headings-in-content.md": "plugin splits mid-line",
  // The plugin drops empty messages; this package keeps them so nothing changes on save.
  "cancelled-empty-reply.md": "plugin drops empty messages",
};

if (process.env.WRITE_LEGACY === "1") {
  for (const [name, input] of Object.entries(samples))
    writeFileSync(DIR + name, pluginWrite(input));
}

const read = (name: string) => readFileSync(DIR + name, "utf8");

describe("legacy plugin chats", () => {
  for (const [name, input] of Object.entries(samples)) {
    describe(name, () => {
      it("matches what the plugin's writer produces", () => {
        expect(existsSync(DIR + name)).toBe(true);
        expect(read(name)).toBe(pluginWrite(input));
      });

      it("loads as version 0 and writes back byte for byte", () => {
        const { chat, warnings } = parseChat(read(name));
        expect(warnings).toEqual([]);
        expect(chat.version).toBe(0);
        expect(serializeChat(chat)).toBe(read(name));
      });

      it("reads the same frontmatter values as the plugin", () => {
        const file = read(name);
        const pluginMeta = parseYaml(file.match(/^---\n([\s\S]*?)\n---\n/)![1]!) as Record<
          string,
          unknown
        >;
        const f = parseChat(file).chat.frontmatter.fields;
        expect({
          type: f.type,
          title: f.title,
          created: f.created,
          updated: f.updated,
          model: f.model,
          provider: f.provider,
          tags: f.tags,
          project: f.project,
          agent: f.agent,
          context: f.context,
          localPaths: f.localPaths,
        }).toEqual({
          ...pluginMeta,
          project: pluginMeta.project,
          agent: pluginMeta.agent,
          context: pluginMeta.context,
          localPaths: pluginMeta.localPaths,
        });
      });

      it("reads the same messages, models, skills and tool calls as the plugin", () => {
        const file = read(name);
        const { chat } = parseChat(file);
        const ours = chat.body.messages;
        const plugin = pluginLoad(file);
        if (name in DIVERGENCES) {
          expect(ours.length).not.toBe(plugin.messages.length);
          return;
        }
        expect(ours.map((m) => ({ role: m.role, content: m.text.trim() }))).toEqual(
          plugin.messages,
        );
        const assistants = ours.filter((m) => m.role === "assistant");
        expect(assistants.filter((m) => m.modelLabel).map((m) => m.modelLabel)).toEqual(
          plugin.models,
        );
        const turn = pluginTurnData(file);
        assistants.forEach((m, i) => {
          expect(m.skill).toBe(turn.skills.get(i));
          expect(m.toolSummary).toEqual(turn.tools.get(i));
        });
      });

      it("upgrades to version 1 without changing what the plugin sees", () => {
        const file = read(name);
        const { chat } = parseChat(file);
        chat.frontmatter.fields.chatFormat = 1;
        chat.frontmatter.fields.id = "00000000-0000-4000-8000-000000000001";
        chat.body.messages.push({
          role: "user",
          meta: { id: "m_00000001" },
          text: "A new question",
        });
        const upgraded = serializeChat(chat);
        expect(upgraded.startsWith(file.slice(0, file.indexOf("\n---\n")))).toBe(true);
        const before = pluginLoad(file).messages;
        const after = pluginLoad(upgraded).messages;
        expect(after.slice(0, before.length)).toEqual(before);
        expect(after[before.length]).toEqual({
          role: "user",
          content: '<!-- chat:msg {"id":"m_00000001"} -->\nA new question',
        });
        expect(parseChat(upgraded).chat.frontmatter.fields.id).toBe(
          "00000000-0000-4000-8000-000000000001",
        );
      });
    });
  }

  // Any other chat dropped into the folder (for example a real one) must load and round-trip.
  const extra = readdirSync(DIR).filter((f) => f.endsWith(".md") && !(f in samples));
  for (const name of extra) {
    it(`${name} (added by hand) loads and writes back byte for byte`, () => {
      const file = read(name);
      const { chat } = parseChat(file);
      expect(chat.body.messages.map((m) => m.role)).toEqual(
        pluginLoad(file).messages.map((m) => m.role),
      );
      expect(serializeChat(chat)).toBe(file.replace(/\r\n/g, "\n").replace(/^\uFEFF/, ""));
    });
  }

  it("keep the plugin's truncated tool input as {} on both sides", () => {
    const reply = parseChat(read("agent-tool-calls.md")).chat.body.messages[1]!;
    expect(reply.toolSummary![2]).toEqual({ name: "obsidian_append_note", input: {} });
    expect(read("agent-tool-calls.md")).toContain("…`");
    expect(reply.parts!.some((p) => (p as ToolPart).type === "tool")).toBe(false);
  });

  it("read the backslash title the way YAML does", () => {
    expect(parseChat(read("backslash-title.md")).chat.frontmatter.fields.title).toBe(
      "Paths like C:\new and \t",
    );
  });

  it("keep a reply split by the plugin whole, and escape it on rewrite", () => {
    const { chat } = parseChat(read("headings-in-content.md"));
    expect(chat.body.messages).toHaveLength(2);
    expect(chat.body.messages[1]!.text).toContain("### Assistant\n");
    chat.body.messages[1]!.text += "\n\nEdited.";
    expect(pluginLoad(serializeChat(chat)).messages).toHaveLength(2);
  });

  it("keep an empty cancelled reply", () => {
    const { chat } = parseChat(read("cancelled-empty-reply.md"));
    expect(chat.body.messages.map((m) => m.text)).toEqual([
      "Write a long essay.",
      "",
      "Never mind.",
      "OK.",
    ]);
  });
});
