# Blocked

## UNRESOLVED — Task 1.2 needs real chat files saved by the plugin (2026-10-16)

Task 1.2 asks for compatibility tests against **real** chat files saved by the current plugin,
copied into `packages/chat-format/test/legacy/`. I checked the plugin repo (read-only): it holds
no saved chats. Its e2e test vault has notes only. Real chats exist only in your vault, and two
rules stop me from getting them myself:

- The build plan forbids running tools against your real Obsidian vault.
- The repo must stay publishable, with no personal content or paths. Version 0 chats can hold
  absolute host paths in `localPaths`, and the chat text itself is yours.

**What would make the samples most useful:** 5–10 chats that between them include a
selected-text quote, an agent chat with tool calls (`[!info]`), a skill (`[!tip]`), a project
chat, an `/attach` chat (`localPaths`), a renamed chat, and an old chat migrated from
`promptHistory`.

**Options. Pick one and replace this entry with `Resolved: <date> — <choice>`:**

1. **You copy them in.** Copy chats you're comfortable publishing into
   `packages/chat-format/test/legacy/`. Edit text or paths you'd rather not share, but don't
   change the structure (headings, callouts, frontmatter keys and quoting). Iteration 1.2
   then writes the tests.
2. **You let me read your chats folder.** Explicitly allow a read-only exception for one folder
   (for example `Dev Vault/LLM Chats`). I would pick samples and copy them out. I'd replace the
   message text and any paths with placeholders while keeping their structure byte for byte, and
   show you the sanitized files before committing anything.
3. **Skip real samples for now.** Mark 1.2 as deferred to 9.2 (the two-way plugin test). Phase 1
   continues with 1.3. The existing tests already cover version 0 files built in the plugin's
   exact format (`fixtures/vault/LLM Chats/`), but not ones it actually wrote.

## Resolved

- Human checkpoint A, awaiting approval of the format spec (2026-10-16). Resolved 2026-10-16: the
  user approved `docs/chat-format.md` and `docs/decisions.md` as written.
