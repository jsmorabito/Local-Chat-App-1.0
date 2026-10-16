// Validates the structure of fixtures/vault (build plan task 0.5). See fixtures/README.md for
// what each file is for. Run with `pnpm validate:fixtures`.
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join, posix, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";
import { pluginLoad } from "./lib/plugin-parser";

const VAULT = fileURLToPath(new URL("../fixtures/vault/", import.meta.url));
const CANARIES = ["FIXTURE-CANARY-NOT-A-REAL-KEY", "FIXTURE-CANARY-OBSIDIAN-DIR"];
const BROKEN_LINKS_ON_PURPOSE = new Set(["Missing Note"]);

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = join(dir, e.name);
    return e.isDirectory() ? walk(full) : [full];
  });
}

const all = walk(VAULT).map((f) => relative(VAULT, f).split(sep).join(posix.sep));
const isHidden = (p: string) => p.split("/").some((s) => s.startsWith("."));
const visible = all.filter((p) => !isHidden(p));
const markdown = visible.filter((p) => p.endsWith(".md"));
const read = (p: string) => readFileSync(join(VAULT, p), "utf8");

function frontmatter(text: string): Record<string, unknown> | null {
  const m = text.replace(/\r\n/g, "\n").match(/^---\n([\s\S]*?)\n---\n/);
  return m ? ((parseYaml(m[1]!) ?? {}) as Record<string, unknown>) : null;
}

function resolveWikilink(target: string): boolean {
  const name = target.split("#")[0]!.split("|")[0]!.trim();
  if (!name) return true; // same-note heading link
  const withExt = /\.[a-z0-9]+$/i.test(name) ? name : `${name}.md`;
  // Obsidian resolves a link by full vault path or, failing that, by file name anywhere.
  return visible.some((p) => p === withExt || basename(p) === basename(withExt));
}

describe("fixture vault", () => {
  it("has the required structure", () => {
    for (const p of [
      ".obsidian/app.json",
      ".obsidian/CANARY.md",
      ".obsidian/plugins/large-language-models/data.json",
      ".trash/Deleted note.md",
      "Welcome.md",
      "Notes/Apollo Program.md",
      "Notes/Windows line endings.md",
      "Notes/Empty.md",
      "Notes/Looks like a chat.md",
      "Notes/Deep/Nested/Very deep note.md",
      "Attachments/pixel.png",
      "LLM Chats/saturn-v-question.md",
      "AI/Projects/apollo-research/PROJECT.md",
      "AI/Projects/apollo-research/chats/mission-list.md",
    ]) {
      expect(all, p).toContain(p);
    }
  });

  it("contains no symlinks", () => {
    for (const p of all) expect(lstatSync(join(VAULT, p)).isSymbolicLink(), p).toBe(false);
  });

  it("keeps the canaries inside .obsidian/ only", () => {
    for (const p of all) {
      const text = p.endsWith(".png") ? "" : read(p);
      for (const canary of CANARIES) {
        if (text.includes(canary))
          expect(p.startsWith(".obsidian/"), `${canary} in ${p}`).toBe(true);
      }
    }
    expect(read(".obsidian/CANARY.md")).toContain(CANARIES[1]);
    expect(read(".obsidian/plugins/large-language-models/data.json")).toContain(CANARIES[0]);
  });

  it("contains no personal paths or real-looking secrets", () => {
    for (const p of all.filter((f) => !f.endsWith(".png"))) {
      const text = read(p);
      expect(text, p).not.toMatch(/\/Users\/|\/home\/[a-z]/);
      expect(text, p).not.toMatch(
        /\bsk-[A-Za-z0-9_-]{16,}|\bghp_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}/,
      );
    }
  });

  it("has valid frontmatter in every note that has some", () => {
    for (const p of markdown) {
      const text = read(p);
      if (text.replace(/^\uFEFF/, "").startsWith("---"))
        expect(frontmatter(text), p).not.toBeNull();
    }
  });

  it("resolves every wikilink and embed except the deliberately broken one", () => {
    const broken: string[] = [];
    for (const p of markdown) {
      for (const m of read(p).matchAll(/!?\[\[([^\]]+)\]\]/g)) {
        const target = m[1]!;
        if (BROKEN_LINKS_ON_PURPOSE.has(target)) continue;
        if (!resolveWikilink(target)) broken.push(`${p}: [[${target}]]`);
      }
    }
    expect(broken).toEqual([]);
    expect(read("Welcome.md")).toContain("[[Missing Note]]");
  });

  it("keeps CRLF in the Windows note and LF everywhere else", () => {
    expect(read("Notes/Windows line endings.md")).toContain("\r\n");
    for (const p of markdown.filter((f) => f !== "Notes/Windows line endings.md")) {
      expect(read(p).includes("\r"), p).toBe(false);
    }
  });

  describe("chats", () => {
    const chats = markdown.filter((p) => frontmatter(read(p))?.type === "Chat");

    it("are exactly the expected files (by type: Chat, not by headings or folder)", () => {
      expect(chats.sort()).toEqual(
        [
          "AI/Projects/apollo-research/chats/mission-list.md",
          "AI/Projects/apollo-research/chats/summarise-apollo-notes.md",
          "LLM Chats/agent-search.md",
          "LLM Chats/saturn-v-question.md",
          "LLM Chats/saturn-v-stages-branch-2.md",
          "LLM Chats/saturn-v-stages.md",
        ].sort(),
      );
    });

    it("all open in the current plugin", () => {
      for (const p of chats) {
        const { messages } = pluginLoad(read(p));
        expect(messages.length, p).toBeGreaterThanOrEqual(2);
      }
    });

    it("include version 0 files with the plugin's callouts", () => {
      const v0 = chats.filter((p) => frontmatter(read(p))!["chat-format"] === undefined);
      expect(v0).toHaveLength(3);
      const agent = read("LLM Chats/agent-search.md");
      for (const callout of ["> [!note]- ", "> [!tip]- Skill: ", "> [!info]- 1 tool call"]) {
        expect(agent).toContain(callout);
      }
      expect(read("LLM Chats/saturn-v-question.md")).toContain("> [!quote] Selected text");
    });

    it("include the spec's version 1 examples byte for byte", () => {
      const spec = readFileSync(new URL("../docs/chat-format.md", import.meta.url), "utf8");
      const examples = new Map(
        [...spec.matchAll(/^`````markdown file=(\S+)\n([\s\S]*?)\n`````$/gm)].map((m) => [
          m[1]!,
          m[2]! + "\n",
        ]),
      );
      expect(read("LLM Chats/saturn-v-stages.md")).toBe(examples.get("example-1-simple.md"));
      expect(read("LLM Chats/saturn-v-stages-branch-2.md")).toBe(
        examples.get("example-3-branch.md"),
      );
      expect(read("AI/Projects/apollo-research/chats/summarise-apollo-notes.md")).toBe(
        examples.get("example-2-tools.md"),
      );
    });

    it("link to attachments that exist", () => {
      for (const p of chats) {
        for (const m of read(p).matchAll(/!?\[[^\]]*\]\((attachments\/[^)]+)\)/g)) {
          const target = posix.join(dirname(p), decodeURIComponent(m[1]!));
          expect(all, `${p} → ${target}`).toContain(target);
        }
      }
    });
  });

  it("has a project that both a version 0 and a version 1 chat belong to", () => {
    const project = frontmatter(read("AI/Projects/apollo-research/PROJECT.md"))!;
    const v1 = frontmatter(read("AI/Projects/apollo-research/chats/summarise-apollo-notes.md"))!;
    const v0 = frontmatter(read("AI/Projects/apollo-research/chats/mission-list.md"))!;
    expect(v1["project-id"]).toBe(project.id);
    expect(v0["project-id"]).toBeUndefined();
    expect(v0.project).toBe(project.name);
  });
});
