// Checks the examples in docs/chat-format.md against the spec's own rules and against a
// copy of the current Obsidian plugin's parser, so "the old plugin can open new files"
// is tested rather than assumed. Plugin references are to its
// src/services/ChatHistory.ts (see docs/plugin-findings.md).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";

const spec = readFileSync(new URL("../docs/chat-format.md", import.meta.url), "utf8");

const examples = new Map<string, string>();
for (const m of spec.matchAll(/^`````markdown file=(\S+)\n([\s\S]*?)\n`````$/gm)) {
  examples.set(m[1]!, m[2]! + "\n");
}

// ── Copy of the plugin's parser (ChatHistory.ts:264-312 and :402-418) ─────────────────
type PluginMessage = { role: "user" | "assistant"; content: string };

function pluginLoad(content: string) {
  const fmMatch = content.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (!fmMatch) throw new Error("Invalid chat file format");
  const meta = parseYaml(fmMatch[1]!) as Record<string, unknown>;
  const rawBody = fmMatch[2]!.trim();
  const messages: PluginMessage[] = [];
  const parts = rawBody.split(/\n?## (User|Assistant)\n\n?/);
  for (let i = 1; i < parts.length; i += 2) {
    const role = parts[i] === "User" ? "user" : "assistant";
    let text = (parts[i + 1] ?? "").trim();
    if (role === "assistant") {
      text = text.replace(/^> \[!note\]- [^\n]+\n\n?/, "").trim();
      text = text.replace(/^> \[!tip\]-? Skill: [^\n]+\n\n?/, "").trim();
      text = text.replace(/^> \[!info\]-? \d+ tool calls?\n(?:>[ \t]?[^\n]*\n)*\n?/, "").trim();
    }
    if (text) messages.push({ role, content: text });
  }
  const models: string[] = [];
  for (let i = 1; i < parts.length; i += 2) {
    if (parts[i] !== "Assistant") continue;
    const m = (parts[i + 1] ?? "").trimStart().match(/^> \[!note\]- ([^\n]+)/);
    if (m) models.push(m[1]!.trim());
  }
  return { meta, messages, models };
}

// ── Minimal reader for the spec's own rules ───────────────────────────────────────────
const V0_KEYS = ["type", "title", "created", "updated", "model", "provider", "tags"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function headings(content: string) {
  return content.split("\n").filter((l) => l === "## User" || l === "## Assistant");
}

function msgMeta(content: string) {
  return [...content.matchAll(/^<!-- chat:msg (\{.*\}) -->$/gm)].map(
    (m) => JSON.parse(m[1]!) as Record<string, unknown>,
  );
}

function frontmatter(content: string) {
  const m = content.match(/^---\n([\s\S]*?)\n---\n\n/);
  if (!m) throw new Error("no frontmatter");
  return { raw: m[1]!, data: parseYaml(m[1]!) as Record<string, unknown> };
}

describe("chat-format spec examples", () => {
  it("has three complete examples", () => {
    expect([...examples.keys()]).toEqual([
      "example-1-simple.md",
      "example-2-tools.md",
      "example-3-branch.md",
    ]);
  });

  for (const [name, content] of examples) {
    describe(name, () => {
      it("opens in the current plugin with the right messages", () => {
        const loaded = pluginLoad(content);
        const roles = headings(content).map((h) => (h === "## User" ? "user" : "assistant"));
        expect(loaded.messages.map((m) => m.role)).toEqual(roles);
        expect(loaded.models).toHaveLength(roles.filter((r) => r === "assistant").length);
        for (const m of loaded.messages) {
          // Version 0 callouts are stripped; what is left starts with our metadata comment.
          expect(m.content.startsWith("<!-- chat:msg ")).toBe(true);
        }
        expect(loaded.meta.type).toBe("Chat");
      });

      it("follows the frontmatter rules", () => {
        const { raw, data } = frontmatter(content);
        const keys = raw
          .split("\n")
          .filter((l) => /^[a-zA-Z-]+:/.test(l))
          .map((l) => l.slice(0, l.indexOf(":")));
        expect(keys.slice(0, V0_KEYS.length)).toEqual(V0_KEYS);
        expect(data["chat-format"]).toBe(1);
        expect(data.id).toMatch(UUID);
        expect(["manual", "accept-edits", "plan", "bypass", "auto"]).toContain(
          data["permission-mode"],
        );
        expect(content.includes("\r")).toBe(false);
      });

      it("gives every message a unique metadata comment", () => {
        const metas = msgMeta(content);
        expect(metas).toHaveLength(headings(content).length);
        const ids = metas.map((m) => m.id);
        expect(new Set(ids).size).toBe(ids.length);
        for (const m of metas) {
          expect(m.id).toMatch(/^m_[0-9a-z]{8}$/);
          expect(typeof m.time).toBe("string");
        }
      });
    });
  }

  it("keeps an escaped heading inside one message (example 1)", () => {
    const content = examples.get("example-1-simple.md")!;
    expect(content).toContain("\n#\\# User\n");
    const loaded = pluginLoad(content);
    expect(loaded.messages).toHaveLength(4);
    expect(loaded.messages[3]!.content).toContain("#\\# User");
  });

  it("writes tool callouts with every line quoted and balanced fences (example 2)", () => {
    const content = examples.get("example-2-tools.md")!;
    const blocks = content.split("\n\n").filter((b) => b.startsWith("> [!tool]- "));
    expect(blocks).toHaveLength(3);
    for (const block of blocks) {
      const lines = block.split("\n");
      expect(lines.every((l) => l.startsWith(">"))).toBe(true);
      const tool = lines[1]!.match(/^> <!-- chat:tool (\{.*\}) -->$/);
      expect(tool).not.toBeNull();
      const info = JSON.parse(tool![1]!) as { status: string };
      const fences = lines.map((l) => l.replace(/^> ?/, "")).filter((l) => /^`{3,}/.test(l));
      expect(fences.length % 2).toBe(0);
      expect(fences.length).toBe(info.status === "ok" ? 4 : 2);
    }
  });

  it("links the branch to its parent at a shared message (example 3)", () => {
    const parent = examples.get("example-1-simple.md")!;
    const branch = examples.get("example-3-branch.md")!;
    const parentFm = frontmatter(parent).data;
    const fm = frontmatter(branch).data as { branch: Record<string, string> };
    expect(fm.branch.root).toBe(parentFm.id);
    expect(fm.branch.parent).toBe(parentFm.id);
    const parentIds = msgMeta(parent).map((m) => m.id);
    const branchIds = msgMeta(branch).map((m) => m.id);
    const at = parentIds.indexOf(fm.branch.at);
    expect(at).toBeGreaterThanOrEqual(0);
    expect(branchIds.slice(0, at + 1)).toEqual(parentIds.slice(0, at + 1));
    expect(branchIds[at + 1]).not.toBe(parentIds[at + 1]);
  });

  it("matches the project example's id (example 2)", () => {
    const project = spec.match(/^```markdown\n(---\nname: Apollo research[\s\S]*?)\n```$/m);
    expect(project).not.toBeNull();
    const projectId = (frontmatter(project![1]! + "\n").data as { id: string }).id;
    const chat = frontmatter(examples.get("example-2-tools.md")!).data;
    expect(chat["project-id"]).toBe(projectId);
  });
});

// The escaping rule from chat-format.md §3.1.
const escape = (t: string) =>
  t
    .replace(/#(\\*)# (User|Assistant)([ \t]*)$/gm, "#\\$1# $2$3")
    .replace(/^(\\*)<!-- chat:/gm, "\\$1<!-- chat:");
const unescape = (t: string) =>
  t
    .replace(/#\\(\\*)# (User|Assistant)([ \t]*)$/gm, "#$1# $2$3")
    .replace(/^\\(\\*)<!-- chat:/gm, "$1<!-- chat:");

describe("content escaping (§3.1)", () => {
  const tricky = [
    "## User",
    "## Assistant",
    "### User",
    "see ## User",
    "#\\# User",
    "#\\\\# Assistant  ",
    "\\## User",
    "<!-- chat:msg {} -->",
    "\\<!-- chat:msg {} -->",
    "## Users are fine",
    "plain text\n## User\nmore",
  ];

  for (const text of tricky) {
    it(`round-trips ${JSON.stringify(text)} and never splits in the plugin`, () => {
      const escaped = escape(text);
      expect(unescape(escaped)).toBe(text);
      const file = `---\ntype: Chat\n---\n\n## User\n\n${escaped}\n\n## Assistant\n\nok`;
      expect(pluginLoad(file).messages.map((m) => m.role)).toEqual(["user", "assistant"]);
    });
  }
});

describe("version 0 files", () => {
  // Exactly what the plugin's buildFileContent writes (ChatHistory.ts:154-233, :315-326).
  const legacy = [
    "---",
    "type: Chat",
    'title: "Old chat"',
    'created: "2026-01-01T00:00:00.000Z"',
    'updated: "2026-01-01T00:00:00.000Z"',
    'model: "gpt-4o"',
    'provider: "openai"',
    "tags:",
    "  - llm-chats",
    "---",
    "",
    "## User",
    "",
    "hello",
    "",
    "## Assistant",
    "",
    "> [!note]- GPT-4o",
    "",
    "hi there",
  ].join("\n");

  it("are recognised as version 0 (no chat-format key)", () => {
    const { data } = frontmatter(legacy);
    expect(data["chat-format"]).toBeUndefined();
    expect(pluginLoad(legacy).messages).toEqual([
      { role: "user", content: "hello" },
      { role: "assistant", content: "hi there" },
    ]);
  });
});
