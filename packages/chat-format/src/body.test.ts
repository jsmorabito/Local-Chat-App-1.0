import { describe, expect, it } from "vitest";
import v0Agent from "../../../fixtures/vault/LLM Chats/agent-search.md?raw";
import v0Question from "../../../fixtures/vault/LLM Chats/saturn-v-question.md?raw";
import v0Project from "../../../fixtures/vault/AI/Projects/apollo-research/chats/mission-list.md?raw";
import { pluginLoad } from "../../../scripts/lib/plugin-parser.js";
import { parseBody, serializeBody, type ChatBody, type Message } from "./body.js";
import { ChatFormatError } from "./errors.js";
import { joinFile, splitFile } from "./file.js";
import { specExamples } from "./test-support/spec-examples.js";

const files: [string, string][] = [
  ...specExamples,
  ["fixture v0 saturn-v-question.md", v0Question],
  ["fixture v0 agent-search.md", v0Agent],
  ["fixture v0 mission-list.md", v0Project],
];

/** Drop all raw pieces, as if every message had been created in memory. */
function fresh(body: ChatBody): ChatBody {
  return {
    selectedText: body.selectedText,
    preamble: body.preamble,
    messages: body.messages.map(({ source: _source, ...m }) => m as Message),
  };
}

const bodyOf = (file: string) => parseBody(splitFile(file).body);

describe("body round trip", () => {
  for (const [name, file] of files) {
    const { body: text } = splitFile(file);
    const finalNewline = text.endsWith("\n");

    it(`${name}: is written back byte for byte`, () => {
      const { body, warnings } = parseBody(text);
      expect(warnings).toEqual([]);
      expect(serializeBody(body)).toBe(text);
      expect(joinFile(splitFile(file).frontmatter, serializeBody(body))).toBe(file);
    });

    it(`${name}: the canonical writer produces the same bytes`, () => {
      const { body } = parseBody(text);
      expect(serializeBody(fresh(body), { finalNewline })).toBe(text);
    });

    it(`${name}: has the same messages and roles the plugin sees`, () => {
      const { body } = parseBody(text);
      const plugin = pluginLoad(file);
      expect(body.messages.map((m) => m.role)).toEqual(plugin.messages.map((m) => m.role));
      expect(body.messages.filter((m) => m.modelLabel).map((m) => m.modelLabel)).toEqual(
        plugin.models,
      );
    });
  }
});

describe("version 0 files", () => {
  it("read the selected-text quote", () => {
    const { body } = bodyOf(v0Question);
    expect(body.selectedText).toBe("1. S-IC\n2. S-II");
    expect(body.messages[0]!.text).toBe("What do these stage names mean?");
  });

  it("read the note, tip and info callouts and strip them from the text", () => {
    const { body } = bodyOf(v0Agent);
    const reply = body.messages[1]!;
    expect(reply).toMatchObject({
      modelLabel: "Claude Sonnet 4.6",
      skill: "vault-search",
      toolSummary: [{ name: "obsidian_search", input: { query: "apollo" } }],
      text: "You have one note about Apollo: Apollo Program.",
    });
    expect(reply.meta).toBeUndefined();
  });

  it("handle an assistant reply with no callouts", () => {
    const { body } = bodyOf(v0Project);
    expect(body.messages[1]).toMatchObject({
      role: "assistant",
      text: expect.stringContaining("Apollo 7"),
    });
    expect(body.messages[1]!.modelLabel).toBeUndefined();
  });

  it("read a truncated tool input as {} like the plugin", () => {
    const text = '\n## Assistant\n\n> [!info]- 1 tool call\n>\n> **t**\n> `{"a":"xx…`\n\nok';
    expect(parseBody(text).body.messages[0]!.toolSummary).toEqual([{ name: "t", input: {} }]);
  });
});

describe("version 1 metadata", () => {
  it("reads chat:msg comments on both roles", () => {
    const { body } = bodyOf(specExamples.get("example-1-simple.md")!);
    expect(body.messages.map((m) => m.meta?.id)).toEqual([
      "m_a1b2c3d4",
      "m_e5f6g7h8",
      "m_i9j0k1l2",
      "m_m3n4o5p6",
    ]);
    expect(body.messages[1]!.meta).toMatchObject({
      model: "claude-sonnet-4-6",
      provider: "anthropic",
      status: "complete",
    });
    expect(body.messages[0]!.text).toBe("How many stages did the Saturn V have?");
  });

  it("keeps unknown metadata keys and their order", () => {
    const text =
      '\n## User\n\n<!-- chat:msg {"z":1,"id":"m_00000001","x-future":{"a":[1,2]}} -->\nhi\n';
    const { body } = parseBody(text);
    expect(Object.keys(body.messages[0]!.meta!)).toEqual(["z", "id", "x-future"]);
    body.messages[0]!.meta!.time = "2026-01-01T00:00:00.000Z";
    expect(serializeBody(body)).toBe(
      '\n## User\n\n<!-- chat:msg {"z":1,"id":"m_00000001","x-future":{"a":[1,2]},"time":"2026-01-01T00:00:00.000Z"} -->\nhi\n',
    );
  });

  it("keeps a malformed comment as text and warns", () => {
    const text =
      "\n## User\n\n<!-- chat:msg {not json} -->\nhi\n\n## Assistant\n\n<!-- chat:msg [1,2] -->\nok\n";
    const { body, warnings } = parseBody(text);
    expect(warnings.map((w) => w.messageIndex)).toEqual([0, 1]);
    expect(body.messages[0]!.meta).toBeUndefined();
    expect(body.messages[0]!.text).toBe("<!-- chat:msg {not json} -->\nhi");
    // Unchanged, it is written back as read; rewritten, it is escaped so it can't pass for metadata.
    expect(serializeBody(body)).toBe(text);
    const rewritten = serializeBody(fresh(body));
    expect(rewritten).toContain("\n\\<!-- chat:msg {not json} -->\nhi");
    expect(parseBody(rewritten).warnings).toEqual([]);
    expect(parseBody(rewritten).body.messages[0]!.text).toBe("<!-- chat:msg {not json} -->\nhi");
  });

  it("writes a metadata comment alone when the text is empty (a reply that just started streaming)", () => {
    const body: ChatBody = {
      messages: [
        { role: "user", meta: { id: "m_00000001" }, text: "hi" },
        {
          role: "assistant",
          modelLabel: "GPT-4.1",
          meta: { id: "m_00000002", status: "streaming" },
          text: "",
        },
      ],
    };
    const out = serializeBody(body);
    expect(out).toBe(
      '\n## User\n\n<!-- chat:msg {"id":"m_00000001"} -->\nhi\n\n## Assistant\n\n> [!note]- GPT-4.1\n\n<!-- chat:msg {"id":"m_00000002","status":"streaming"} -->\n',
    );
    // Streaming more text into the parsed message adds the separator.
    const parsed = parseBody(out).body;
    expect(parsed.messages[1]!.text).toBe("");
    parsed.messages[1]!.text = "Three";
    parsed.messages[1]!.meta!.status = "complete";
    expect(serializeBody(parsed)).toBe(
      out.replace('"status":"streaming"} -->\n', '"status":"complete"} -->\nThree\n'),
    );
  });
});

describe("escaping", () => {
  it("unescapes heading-like lines on read and escapes them on write (example 1)", () => {
    const file = specExamples.get("example-1-simple.md")!;
    const { body } = bodyOf(file);
    const last = body.messages[3]!;
    expect(last.text).toContain("\n## User\n");
    expect(serializeBody(fresh(body))).toBe(splitFile(file).body);
  });

  it("never lets new content split a message, in this parser or the plugin's", () => {
    const tricky = "see ## User\n## Assistant\n### User\n#\\# User\n<!-- chat:msg {} -->";
    const body: ChatBody = {
      messages: [
        { role: "user", text: tricky },
        { role: "assistant", text: "ok" },
      ],
    };
    const out = serializeBody(body);
    expect(parseBody(out).body.messages.map((m) => m.text)).toEqual([tricky, "ok"]);
    expect(pluginLoad(`---\ntype: Chat\n---\n${out}`).messages.map((m) => m.role)).toEqual([
      "user",
      "assistant",
    ]);
  });

  it("splits only on exact heading lines when reading", () => {
    const text = "\n## User\n\nsee ## User\n## User extra\n\n## Assistant\n\nok";
    expect(parseBody(text).body.messages.map((m) => m.role)).toEqual(["user", "assistant"]);
  });
});

describe("sections", () => {
  it("allows two user messages in a row and empty sections", () => {
    const text = "\n## User\n\nfirst\n\n## User\n\nsecond\n\n## Assistant\n\n## User\n\nthird";
    const { body } = parseBody(text);
    expect(body.messages.map((m) => [m.role, m.text])).toEqual([
      ["user", "first"],
      ["user", "second"],
      ["assistant", ""],
      ["user", "third"],
    ]);
    expect(serializeBody(body)).toBe(text);
  });

  it("keeps odd spacing and text before the first heading", () => {
    const text =
      "\nSome note the user typed.\n\n## User\nno blank line\n\n\n\n## Assistant\n\n\nextra blank lines\n";
    const { body } = parseBody(text);
    expect(body.preamble).toBe("\nSome note the user typed.\n\n");
    expect(body.messages[0]!.text).toBe("no blank line");
    expect(serializeBody(body)).toBe(text);
  });

  it("round-trips an empty body", () => {
    for (const text of ["", "\n"]) expect(serializeBody(parseBody(text).body)).toBe(text);
  });

  it("writes canonical text for a brand-new body", () => {
    const body: ChatBody = {
      selectedText: "a\nb",
      messages: [
        { role: "user", text: "q" },
        {
          role: "assistant",
          modelLabel: "M",
          skill: "s",
          toolSummary: [{ name: "t", input: { x: 1 } }],
          text: "a",
        },
      ],
    };
    expect(serializeBody(body, { finalNewline: false })).toBe(
      '\n> [!quote] Selected text\n> a\n> b\n\n## User\n\nq\n\n## Assistant\n\n> [!note]- M\n\n> [!tip]- Skill: s\n\n> [!info]- 1 tool call\n>\n> **t**\n> `{"x":1}`\n\na',
    );
  });

  it("separates a message that used to end the file from one appended after it", () => {
    // The plugin writes no final newline, so the last message has no trailing separator.
    const { body } = bodyOf(v0Question);
    body.messages.push({ role: "user", text: "Appended" });
    const out = serializeBody(body);
    expect(out).toContain("of the Saturn V.\n\n## User\n\nAppended\n");
    expect(parseBody(out).body.messages.map((m) => m.text)).toEqual([
      "What do these stage names mean?",
      "S-IC, S-II and S-IVB are the first, second and third stages of the Saturn V.",
      "Appended",
    ]);
  });

  it("removes a reused callout's separator when the text after it is deleted", () => {
    const { body } = bodyOf(v0Agent);
    body.messages[1]!.text = "";
    body.messages[1]!.toolSummary = undefined;
    expect(serializeBody(body).endsWith("> [!tip]- Skill: vault-search")).toBe(true);
  });
});

describe("files", () => {
  it("accept CRLF line endings and a BOM, and report them", () => {
    const crlf = String.fromCharCode(0xfeff) + v0Question.replace(/\n/g, "\r\n");
    const split = splitFile(crlf);
    expect(split.hadCrlf).toBe(true);
    expect(split.hadBom).toBe(true);
    const { body } = parseBody(split.body);
    expect(body.selectedText).toBe("1. S-IC\n2. S-II");
    // Writers always write \n, so the result is the LF version of the file.
    expect(joinFile(split.frontmatter, serializeBody(body))).toBe(v0Question);
  });

  it("reject a file with no frontmatter", () => {
    expect(() => splitFile("## User\n\nhi")).toThrow(ChatFormatError);
    expect(() => splitFile("---\ntype: Chat\n")).toThrow(/frontmatter/);
  });

  it("accept empty frontmatter", () => {
    expect(splitFile("---\n---\n\n## User\n\nhi")).toMatchObject({
      frontmatter: "",
      body: "\n## User\n\nhi",
    });
  });
});
