# Blocked

## UNRESOLVED — Human checkpoint A: awaiting approval of format spec (2026-10-16)

Phase 0 is done (tasks 0.1–0.5). The build plan says to stop here until the user reviews the
following:

- [`docs/chat-format.md`](docs/chat-format.md): chat format version 1, with its compatibility
  table and the 8 required plugin changes (section 9).
- [`docs/decisions.md`](docs/decisions.md): decisions D1–D10. The main ones to review:
  - D2: branches are separate linked files
  - D3: projects use `PROJECT.md`, and chats point to their project by `project-id`
  - D4: per-message metadata goes in HTML comments
  - D5: a chat file can't grant itself Bypass or Auto mode
  - D7: Svelte 5 for the frontend
  - D8: the plugin uses the packages through a git submodule plus `file:` dependencies
  - D9: the Rust crates

**To resolve:** approve, or say what to change. Then replace this entry with
`Resolved: <date> — <approved / changes made>`, and the loop continues with Phase 1.

**Already known for later:** Rust isn't installed on this machine. Phase 1 doesn't need it, but
task 2.1 will block without it.
