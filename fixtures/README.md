# Test fixtures

`vault/` is a fake Obsidian vault. Every test that touches vault files uses it, or a temporary
copy of it, and never a real vault (build plan, always-on rules). Nothing in it is real data.
`scripts/fixture-vault.test.ts` checks its structure; run it with `pnpm validate:fixtures`.

| Path | What it tests |
| --- | --- |
| `.obsidian/` | Must never be read or written (hard limit). `CANARY.md` and the fake key `FIXTURE-CANARY-NOT-A-REAL-KEY` in the plugin's `data.json` are canaries: tests assert they never appear in listings, search results, tool results or provider requests. |
| `.trash/` | Obsidian's trash. Hidden folders are skipped by listing and search. |
| `Welcome.md` | Wikilinks: plain, aliased with a folder path, a heading link, a deliberately broken link, an image embed. |
| `Notes/Apollo Program.md`, `Notes/Saturn V.md` | Frontmatter (block and inline lists), headings, a tag, a section embed. |
| `Notes/Mercury Program.md` | A note with no frontmatter. |
| `Notes/Unicode – café ✓.md` | A non-ASCII filename. |
| `Notes/Windows line endings.md` | CRLF line endings (kept by `.gitattributes`). |
| `Notes/Empty.md` | An empty file. |
| `Notes/Looks like a chat.md` | Has chat-style headings but no `type: Chat`, so it must not be listed as a chat. |
| `Notes/Deep/Nested/` | Recursive listing. |
| `LLM Chats/saturn-v-question.md`, `agent-search.md` | Version 0 chats exactly as the plugin writes them: selected-text quote, `[!note]`, `[!tip]`, `[!info]`, `context`, `agent`. |
| `LLM Chats/saturn-v-stages*.md` | Version 1 chat and its branch (spec examples 1 and 3, kept byte-identical). |
| `AI/Projects/apollo-research/` | Plugin project layout. `PROJECT.md` has an `id`. `chats/` holds a version 0 member (matched by folder and name) and a version 1 member (spec example 2, matched by `project-id`) with its attachment. |

Symlinks aren't committed. Symlink-escape tests create them in a temporary copy at test time.
