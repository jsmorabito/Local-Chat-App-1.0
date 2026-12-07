import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import v0Agent from "../../../fixtures/vault/LLM Chats/agent-search.md?raw";
import v0Question from "../../../fixtures/vault/LLM Chats/saturn-v-question.md?raw";
import v0Project from "../../../fixtures/vault/AI/Projects/apollo-research/chats/mission-list.md?raw";
import { ChatFormatError } from "./errors.js";
import {
  newFrontmatter,
  parseFrontmatter,
  serializeFrontmatter,
  writeBlockScalar,
  type Frontmatter,
} from "./frontmatter.js";
import { specExamples, splitFile } from "./test-support/spec-examples.js";

const files: [string, string][] = [
  ...specExamples,
  ["fixture v0 saturn-v-question.md", v0Question],
  ["fixture v0 agent-search.md", v0Agent],
  ["fixture v0 mission-list.md", v0Project],
];

const canonical = (fm: Frontmatter): Frontmatter => ({ ...fm, original: new Map() });

function expectError(text: string, code: string, line?: number) {
  try {
    parseFrontmatter(text);
  } catch (e) {
    expect(e).toBeInstanceOf(ChatFormatError);
    expect((e as ChatFormatError).code).toBe(code);
    if (line !== undefined) expect((e as ChatFormatError).line).toBe(line);
    return;
  }
  throw new Error(`expected ${code}`);
}

describe("frontmatter round trip", () => {
  it("covers the three spec examples", () => {
    expect(specExamples.size).toBe(3);
  });

  for (const [name, file] of files) {
    const text = splitFile(file).frontmatter;

    it(`${name}: unchanged keys are written back byte for byte`, () => {
      const { frontmatter, warnings } = parseFrontmatter(text);
      expect(warnings).toEqual([]);
      expect(frontmatter.unknown).toEqual([]);
      expect(serializeFrontmatter(frontmatter)).toBe(text);
    });

    it(`${name}: the canonical writer produces the same bytes`, () => {
      const { frontmatter } = parseFrontmatter(text);
      expect(serializeFrontmatter(canonical(frontmatter))).toBe(text);
    });
  }

  it("reads the version 1 fields of example 3", () => {
    const { frontmatter } = parseFrontmatter(
      splitFile(specExamples.get("example-3-branch.md")!).frontmatter,
    );
    expect(frontmatter.fields).toMatchObject({
      type: "Chat",
      chatFormat: 1,
      id: "9e8d7c6b-5a49-4382-9170-6f5e4d3c2b1a",
      permissionMode: "manual",
      systemPrompt: "You are a concise space-history tutor.\nAnswer in three sentences or fewer.\n",
      branch: {
        root: "3f6c2a1e-9b7d-4c1a-8e2f-5d4b3a291c07",
        parent: "3f6c2a1e-9b7d-4c1a-8e2f-5d4b3a291c07",
        at: "m_a1b2c3d4",
      },
    });
  });
});

describe("unknown keys", () => {
  const text = [
    "# written by hand",
    "type: Chat",
    "aliases:",
    "  - Saturn   # a comment",
    'title: "T"',
    "cssclasses: [wide, dark]",
    "x-future: {nested: {deep: 1}}",
    "",
  ].join("\n");

  it("are kept verbatim, in order, after the known keys", () => {
    const { frontmatter } = parseFrontmatter(text);
    expect(frontmatter.unknown.map((e) => e.key)).toEqual(["aliases", "cssclasses", "x-future"]);
    expect(serializeFrontmatter(frontmatter)).toBe(
      [
        "# written by hand",
        "type: Chat",
        'title: "T"',
        "aliases:",
        "  - Saturn   # a comment",
        "cssclasses: [wide, dark]",
        "x-future: {nested: {deep: 1}}",
        "",
      ].join("\n"),
    );
  });

  it("survive adding version 1 fields", () => {
    const { frontmatter } = parseFrontmatter(text);
    frontmatter.fields.chatFormat = 1;
    frontmatter.fields.id = "abc";
    const out = serializeFrontmatter(frontmatter);
    expect(out).toContain('title: "T"\nchat-format: 1\nid: "abc"\naliases:');
    expect(parse(out)).toMatchObject({
      aliases: ["Saturn"],
      cssclasses: ["wide", "dark"],
      "x-future": { nested: { deep: 1 } },
    });
  });
});

describe("known keys with odd values", () => {
  it("accepts scalars where strings are expected and keeps their original text", () => {
    const text = "type: Chat\ntitle: 2024\ncreated: 2026-01-01\ntags: llm-chats\n";
    const { frontmatter, warnings } = parseFrontmatter(text);
    expect(warnings).toEqual([]);
    expect(frontmatter.fields).toEqual({
      type: "Chat",
      title: "2024",
      created: "2026-01-01",
      tags: ["llm-chats"],
    });
    expect(serializeFrontmatter(frontmatter)).toBe(text);
  });

  it("reads the plugin's empty tags list (YAML null) as []", () => {
    const { frontmatter } = parseFrontmatter("type: Chat\ntags:\n");
    expect(frontmatter.fields.tags).toEqual([]);
    expect(serializeFrontmatter(frontmatter)).toBe("type: Chat\ntags:\n");
  });

  it("keeps a known key with an unusable shape verbatim and warns", () => {
    const text =
      'title: [a, b]\nchat-format: "one"\nbranch:\n  root: "r"\n  extra: 1\nagent: yes please\n';
    const { frontmatter, warnings } = parseFrontmatter(text);
    expect(warnings.map((w) => w.key)).toEqual(["title", "chat-format", "branch", "agent"]);
    expect(frontmatter.fields).toEqual({});
    expect(serializeFrontmatter(frontmatter)).toBe(text);
  });

  it("keeps unknown permission modes as written (callers treat them as manual)", () => {
    const { frontmatter } = parseFrontmatter('permission-mode: "yolo"\n');
    expect(frontmatter.fields.permissionMode).toBe("yolo");
  });

  it("writes a changed value in canonical style", () => {
    const { frontmatter } = parseFrontmatter("type: Chat\ntitle: plain\n");
    frontmatter.fields.title = 'He said "hi" \\ bye\nnext';
    const out = serializeFrontmatter(frontmatter);
    expect(out).toBe('type: Chat\ntitle: "He said \\"hi\\" \\\\ bye\\nnext"\n');
    expect(parse(out).title).toBe('He said "hi" \\ bye\nnext');
  });
});

describe("malformed frontmatter", () => {
  it("rejects invalid YAML with a line number", () => {
    expectError('type: Chat\ntitle: "unterminated\n', "invalid-yaml", 2);
    expectError("type: Chat\njust some text\n", "invalid-yaml", 2);
    expectError("type: Chat\ntags: [a, b\n", "invalid-yaml", 2);
  });

  it("rejects duplicate keys", () => {
    expectError('title: "a"\ntype: Chat\ntitle: "b"\n', "duplicate-key", 3);
  });

  it("accepts empty frontmatter", () => {
    const { frontmatter } = parseFrontmatter("");
    expect(frontmatter.fields).toEqual({});
    expect(serializeFrontmatter(frontmatter)).toBe("");
  });

  it("accepts comment-only frontmatter", () => {
    const { frontmatter } = parseFrontmatter("# nothing here\n");
    expect(serializeFrontmatter(frontmatter)).toBe("# nothing here\n");
  });
});

describe("new frontmatter", () => {
  it("writes keys in spec order regardless of how fields were set", () => {
    const fm = newFrontmatter({
      branch: { root: "r", parent: "p", at: "m_00000001" },
      id: "i",
      tags: ["llm-chats", "needs quoting"],
      type: "Chat",
      chatFormat: 1,
      agent: true,
      localPaths: [{ label: "Repo", absPath: "C:\\code\\repo", isDir: true }],
    });
    const out = serializeFrontmatter(fm);
    expect(out).toBe(
      [
        "type: Chat",
        "tags:",
        "  - llm-chats",
        '  - "needs quoting"',
        "agent: true",
        "localPaths:",
        '  - label: "Repo"',
        '    absPath: "C:\\\\code\\\\repo"',
        "    isDir: true",
        "chat-format: 1",
        'id: "i"',
        "branch:",
        '  root: "r"',
        '  parent: "p"',
        '  at: "m_00000001"',
        "",
      ].join("\n"),
    );
    const reread = parseFrontmatter(out).frontmatter.fields;
    expect(reread).toEqual(fm.fields);
  });
});

describe("system prompt block scalars", () => {
  const samples = [
    "one line",
    "one line\n",
    "two\nlines\n",
    "trailing blank lines\n\n\n",
    "\nleading blank line",
    "  indented first line\nsecond",
    "has # hash and: colon\n- dash line\n---\n...\n",
    "tabs\there\n",
    "unicode ✓ café 🚀\n",
    "",
    "control \u0001 char",
    "carriage\r\nreturn",
    "   ",
  ];

  for (const s of samples) {
    it(`round-trips ${JSON.stringify(s)}`, () => {
      const yaml = writeBlockScalar("system-prompt", s);
      expect(parse(yaml)["system-prompt"]).toBe(s);
      const { frontmatter } = parseFrontmatter(yaml);
      expect(frontmatter.fields.systemPrompt).toBe(s);
      // A frontmatter-ending `---` line can never appear unindented inside the block.
      expect(yaml.split("\n").slice(1)).not.toContain("---");
    });
  }

  it("reads and writes a chat's folders", () => {
    const fm = newFrontmatter({ type: "Chat", title: "Research", folders: ["lib-1", "vault-2"] });
    const text = serializeFrontmatter(fm);
    expect(text).toContain('folders:\n  - "lib-1"\n  - "vault-2"\n');
    expect(parseFrontmatter(text).frontmatter.fields.folders).toEqual(["lib-1", "vault-2"]);
    const none = serializeFrontmatter(newFrontmatter({ type: "Chat", folders: [] }));
    expect(none).toContain("folders: []\n");
    expect(parseFrontmatter(none).frontmatter.fields.folders).toEqual([]);
    expect(parseFrontmatter("type: Chat\n").frontmatter.fields.folders).toBeUndefined();
  });
});

describe("rolling summary keys", () => {
  it("reads and writes the summary and the id of the last message it covers", () => {
    const text =
      'id: "c1"\nsummary: |\n  The user is planning a launch.\n  Decided: ship Friday.\nsummary-through: "m_00000042"\n';
    const { frontmatter, warnings } = parseFrontmatter(text);
    expect(warnings).toEqual([]);
    expect(frontmatter.fields.summary).toBe(
      "The user is planning a launch.\nDecided: ship Friday.\n",
    );
    expect(frontmatter.fields.summaryThrough).toBe("m_00000042");
    expect(serializeFrontmatter(frontmatter)).toBe(text);
    frontmatter.fields.summary = "Changed: now Monday.";
    const again = parseFrontmatter(serializeFrontmatter(frontmatter)).frontmatter;
    expect(again.fields.summary).toBe("Changed: now Monday.");
    expect(again.fields.summaryThrough).toBe("m_00000042");
  });
});
