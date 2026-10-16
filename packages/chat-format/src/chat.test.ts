import { describe, expect, it } from "vitest";
import v0Agent from "../../../fixtures/vault/LLM Chats/agent-search.md?raw";
import v0Question from "../../../fixtures/vault/LLM Chats/saturn-v-question.md?raw";
import notAChat from "../../../fixtures/vault/Notes/Looks like a chat.md?raw";
import v0Project from "../../../fixtures/vault/AI/Projects/apollo-research/chats/mission-list.md?raw";
import { pluginLoad } from "../../../scripts/lib/plugin-parser.js";
import type { Message } from "./body.js";
import { newChat, parseChat, serializeChat, type Chat } from "./chat.js";
import { ChatFormatError } from "./errors.js";
import { capToolResult, parseParts, renderParts, utf8Length, type ToolPart } from "./parts.js";
import { specExamples } from "./test-support/spec-examples.js";

// The package is typechecked without DOM or Node types (it must run anywhere), so tests reach
// these runtime globals through typed casts.
const { TextEncoder, performance } = globalThis as unknown as {
  TextEncoder: new () => { encode(s: string): Uint8Array };
  performance: { now(): number };
};

const files: [string, string][] = [
  ...specExamples,
  ["fixture v0 saturn-v-question.md", v0Question],
  ["fixture v0 agent-search.md", v0Agent],
  ["fixture v0 mission-list.md", v0Project],
];

/** Forget everything remembered from reading, as if the chat had been built in memory. */
function fromScratch(chat: Chat): Chat {
  return {
    ...chat,
    frontmatter: { ...chat.frontmatter, original: new Map() },
    body: {
      selectedText: chat.body.selectedText,
      preamble: chat.body.preamble,
      messages: chat.body.messages.map(({ source: _s, ...m }) => m as Message),
    },
  };
}

function expectCode(fn: () => unknown, code: string) {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(ChatFormatError);
    expect((e as ChatFormatError).code).toBe(code);
    return;
  }
  throw new Error(`expected ${code}`);
}

describe("whole-file round trip", () => {
  it("covers all three spec examples", () => expect(specExamples.size).toBe(3));

  for (const [name, file] of files) {
    it(`${name}: is written back byte for byte`, () => {
      const { chat, warnings } = parseChat(file);
      expect(warnings).toEqual([]);
      expect(serializeChat(chat)).toBe(file);
    });

    it(`${name}: is written the same from scratch`, () => {
      expect(serializeChat(fromScratch(parseChat(file).chat))).toBe(file);
    });
  }

  it("reports the version", () => {
    expect(parseChat(v0Question).chat.version).toBe(0);
    expect(parseChat(specExamples.get("example-1-simple.md")!).chat.version).toBe(1);
  });
});

describe("parts (example 2)", () => {
  const { chat } = parseChat(specExamples.get("example-2-tools.md")!);
  const [user, reply] = chat.body.messages;

  it("reads the attachment callout", () => {
    expect(user!.parts).toEqual([
      {
        type: "text",
        text: "Find my Apollo notes and summarise them. The mission patch is attached.",
      },
      {
        type: "attachments",
        items: [
          {
            meta: { name: "apollo-11-patch.png", type: "image/png", size: 48213 },
            label: "apollo-11-patch.png",
            href: "attachments/c2d9e4f1-0a3b-4b6c-9d8e-7f1a2b3c4d5e/apollo-11-patch.png",
            embed: true,
          },
        ],
      },
    ]);
  });

  it("reads tool calls in order, with inputs, results and statuses", () => {
    const parts = reply!.parts!;
    expect(parts.map((p) => p.type)).toEqual(["text", "tool", "tool", "tool", "text"]);
    const [, search, read, del] = parts as ToolPart[];
    expect(search).toMatchObject({
      name: "obsidian_search",
      meta: { id: "toolu_01A", status: "ok" },
      input: { query: "apollo" },
      result: "Notes/Apollo Program.md",
    });
    expect(read!.result).toContain('```print("liftoff")```');
    expect(read!.result!.split("\n")[1]).toBe("");
    expect(del).toMatchObject({
      meta: { status: "denied", reason: "User declined in Manual approval prompt" },
    });
    expect(del!.result).toBeUndefined();
  });

  it("re-renders only the message that changed", () => {
    const file = specExamples.get("example-2-tools.md")!;
    const { chat: edited } = parseChat(file);
    const tool = edited.body.messages[1]!.parts![1] as ToolPart;
    tool.result = "Notes/Apollo Program.md\nNotes/Apollo 11.md";
    const out = serializeChat(edited);
    expect(out).toBe(
      file.replace(
        "> Notes/Apollo Program.md\n> ```\n\n> [!tool]- obsidian_read_note",
        "> Notes/Apollo Program.md\n> Notes/Apollo 11.md\n> ```\n\n> [!tool]- obsidian_read_note",
      ),
    );
  });
});

describe("rendering tool parts", () => {
  it("picks a fence longer than any backtick run and round-trips", () => {
    const part: ToolPart = {
      type: "tool",
      name: "run_shell",
      meta: { id: "c1", status: "ok", "x-future": [1] },
      input: { command: "echo ```` hi" },
      result: "line with ````` five\n\n## User\n> quoted",
    };
    const text = renderParts([
      { type: "text", text: "before" },
      part,
      { type: "text", text: "after" },
    ]);
    expect(text).toContain("> `````json\n");
    expect(text).toContain("> ``````text\n");
    const reparsed = parseParts(text);
    expect(reparsed.warnings).toEqual([]);
    expect(reparsed.parts[1]).toMatchObject({ ...part, inputText: JSON.stringify(part.input) });
  });

  it("survives a full file round trip, including a heading line in the result", () => {
    const chat = newChat({ title: "t", id: "i" });
    chat.body.messages.push({
      role: "assistant",
      meta: { id: "m_00000001" },
      text: "",
      parts: [
        {
          type: "tool",
          name: "t",
          meta: { id: "c", status: "ok" },
          input: {},
          result: "## Assistant\n## User",
        },
      ],
    });
    const out = serializeChat(chat);
    expect(pluginLoad(out).messages).toHaveLength(1);
    expect((parseChat(out).chat.body.messages[0]!.parts![0] as ToolPart).result).toBe(
      "## Assistant\n## User",
    );
  });
});

describe("tool result size cap", () => {
  const part = (result: string): ToolPart => ({
    type: "tool",
    name: "t",
    meta: { id: "c" },
    input: {},
    result,
  });

  it("leaves small results alone", () => {
    const p = part("small");
    expect(capToolResult(p)).toBe(p);
  });

  it("cuts long results at a character boundary and marks them", () => {
    const long = "é".repeat(40_000); // 80,000 bytes
    const capped = capToolResult(part(long));
    expect(capped.meta.truncated).toBe(true);
    expect(capped.result!.endsWith("\n[truncated: 80000 bytes]")).toBe(true);
    const kept = capped.result!.split("\n")[0]!;
    expect(utf8Length(kept)).toBe(64 * 1024);
    expect(kept).toBe("é".repeat(32 * 1024));
  });

  it("counts UTF-8 bytes like TextEncoder", () => {
    for (const s of ["a", "é", "€", "🚀", "a\u0000b", "日本語"]) {
      expect(utf8Length(s)).toBe(new TextEncoder().encode(s).length);
    }
  });
});

describe("malformed files", () => {
  it("rejects files that aren't chats", () => {
    expectCode(() => parseChat(""), "no-frontmatter");
    expectCode(() => parseChat("## User\n\nhi"), "no-frontmatter");
    expectCode(() => parseChat("---\ntitle: [unclosed\n---\n"), "invalid-yaml");
    expectCode(() => parseChat(notAChat), "not-a-chat");
    expectCode(() => parseChat("---\ntype: Note\n---\n"), "not-a-chat");
    expectCode(() => parseChat("\u0000\u0001garbage�---\n"), "no-frontmatter");
  });

  it("opens a newer format version read-only", () => {
    const { chat } = parseChat("---\ntype: Chat\nchat-format: 2\n---\n\n## User\n\nhi\n");
    expect(chat.readOnly).toBe(true);
    expectCode(() => serializeChat(chat), "read-only");
  });

  it("opens a chat with only frontmatter", () => {
    const file = '---\ntype: Chat\ntitle: "Empty"\n---\n';
    const { chat } = parseChat(file);
    expect(chat.body.messages).toEqual([]);
    expect(serializeChat(chat)).toBe(file);
  });

  const broken = [
    ["no comment", "> [!tool]- t · ok\n> ```json\n> {}\n> ```"],
    ["bad JSON input", "> [!tool]- t · ok\n> <!-- chat:tool {} -->\n> ```json\n> {nope\n> ```"],
    ["unclosed fence", '> [!tool]- t · ok\n> <!-- chat:tool {"id":"x"} -->\n> ```json\n> {}'],
    ["unquoted line", "> [!tool]- t · ok\n>no space\n> ```json\n> {}\n> ```"],
    [
      "extra block",
      "> [!tool]- t · ok\n> <!-- chat:tool {} -->\n> ```json\n> {}\n> ```\n> ```text\n> a\n> ```\n> ```text\n> b\n> ```",
    ],
    [
      "attachment without link",
      '> [!attachment]- 1 attachment\n> <!-- chat:attachment {"name":"a"} -->',
    ],
    [
      "attachment with bad comment",
      "> [!attachment]- 1 attachment\n> <!-- chat:attachment nope -->\n> [a](a)",
    ],
  ];

  for (const [name, callout] of broken) {
    it(`keeps a malformed callout (${name}) as text, warns, and writes it back unchanged`, () => {
      const file = `---\ntype: Chat\n---\n\n## Assistant\n\nbefore\n\n${callout}\n\nafter\n`;
      const { chat, warnings } = parseChat(file);
      expect(warnings.map((w) => w.code)).toEqual([
        callout!.includes("attachment") ? "malformed-attachment" : "malformed-tool",
      ]);
      expect(chat.body.messages[0]!.parts).toEqual([
        { type: "text", text: `before\n\n${callout}\n\nafter` },
      ]);
      expect(serializeChat(chat)).toBe(file);
      expect(serializeChat(fromScratch(chat))).toBe(file);
    });
  }

  it("warns about CRLF and a BOM and writes LF without the BOM", () => {
    const { chat, warnings } = parseChat(
      String.fromCharCode(0xfeff) + v0Question.replace(/\n/g, "\r\n"),
    );
    expect(warnings.map((w) => w.code)).toEqual(["bom", "crlf"]);
    expect(serializeChat(chat)).toBe(v0Question);
  });
});

describe("unknown fields", () => {
  const file = [
    "---",
    "type: Chat",
    'title: "Unknowns"',
    "x-plugin-setting: {a: 1}",
    "---",
    "",
    "## User",
    "",
    '<!-- chat:msg {"id":"m_00000001","x-new":true} -->',
    "hello",
    "",
    "> [!warning] A callout type this format doesn't know",
    "> stays as text",
    "",
    "> [!attachment]- 1 attachment",
    '> <!-- chat:attachment {"name":"a.txt","x-hash":"abc"} -->',
    "> [a.txt](attachments/i/a.txt)",
    "",
    "## Assistant",
    "",
    '<!-- chat:msg {"id":"m_00000002"} -->',
    "> [!tool]- t · ok",
    '> <!-- chat:tool {"id":"c","status":"ok","x-cost":0.01} -->',
    "> ```json",
    "> {}",
    "> ```",
    "",
  ].join("\n");

  it("are all kept, even when another message changes", () => {
    const { chat, warnings } = parseChat(file);
    expect(warnings).toEqual([]);
    expect(chat.body.messages[0]!.parts!.map((p) => p.type)).toEqual(["text", "attachments"]);
    expect((chat.body.messages[0]!.parts![0] as { text: string }).text).toContain("> [!warning]");
    chat.body.messages[1]!.meta!.status = "complete";
    const out = serializeChat(chat);
    expect(out).toBe(
      file.replace('{"id":"m_00000002"}', '{"id":"m_00000002","status":"complete"}'),
    );
    for (const key of [
      "x-plugin-setting",
      '"x-new":true',
      '"x-hash":"abc"',
      '"x-cost":0.01',
      "[!warning]",
    ]) {
      expect(out).toContain(key);
    }
  });
});

describe("a very long chat", () => {
  it("round-trips 10,000 messages quickly", () => {
    const chat = newChat({
      title: "Long",
      id: "00000000-0000-4000-8000-000000000000",
      tags: ["llm-chats"],
    });
    for (let i = 0; i < 10_000; i++) {
      const id = `m_${i.toString(36).padStart(8, "0")}`;
      const user = i % 2 === 0;
      const message: Message = {
        role: user ? "user" : "assistant",
        meta: { id, time: "2026-10-16T00:00:00.000Z" },
        text: "",
      };
      if (user) {
        message.text = `Question ${i}: what about ## User and \`code\`?`;
      } else {
        message.modelLabel = "Model";
        message.parts = [
          { type: "text", text: `Answer ${i}.\n\n- a list\n- with items` },
          ...(i % 10 === 1
            ? [
                {
                  type: "tool" as const,
                  name: "obsidian_search",
                  meta: { id: `c${i}`, status: "ok" },
                  input: { query: `q${i}` },
                  result: "a\nb",
                },
              ]
            : []),
        ];
      }
      chat.body.messages.push(message);
    }
    const start = performance.now();
    const out = serializeChat(chat);
    const { chat: back, warnings } = parseChat(out);
    const again = serializeChat(back);
    const elapsed = performance.now() - start;

    expect(warnings).toEqual([]);
    expect(back.body.messages).toHaveLength(10_000);
    expect(back.body.messages[9_999]!.meta!.id).toBe(`m_${(9_999).toString(36).padStart(8, "0")}`);
    expect(back.body.messages[0]!.text).toBe("Question 0: what about ## User and `code`?");
    expect(again).toBe(out);
    expect(pluginLoad(out).messages).toHaveLength(10_000);
    expect(elapsed).toBeLessThan(5_000);
  });
});
