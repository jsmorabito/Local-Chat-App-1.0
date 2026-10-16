# Decisions

Each entry has the decision, the options that were considered, and why. Newest entries go at
the bottom.

## D1 — Repository layout and tooling (task 0.1, 2026-10-16)

**Decision:** use the layout in the build plan, section 5: a pnpm workspace with `packages/*` and
`apps/*`, ESLint (flat config) plus Prettier, Vitest, and TypeScript pinned to `~6.0`.

**Why:** it matches the plan, and nothing found so far argues for a different layout.
TypeScript 7 is out, but `typescript-eslint` 8 supports only TypeScript versions below 6.1. The
plugin also uses TypeScript 6.0.3 (its `package.json`).

## D2 — Branches are separate linked files (task 0.3, 2026-10-16)

**Decision:** every branch is a complete, linear chat file. It has a `branch: {root, parent, at}`
frontmatter key, and the messages before the branch point are copied with the same IDs
(`chat-format.md` §6).

**Options considered:**

1. _All branches inside one file_, as alternative message blocks or a tree.
   - The old plugin would see every alternative as one long linear chat and send all of them to
     the model, or merge them into nonsense.
   - On its next save it would flatten the tree for good.
   - Parsing is harder, and the file grows without bound.
2. _Separate linked files_ (chosen).
   - Each file is an ordinary chat, so the old plugin opens and continues any branch correctly.
   - If the plugin drops the `branch` key on save (see `plugin-findings.md` §8), the worst case is
     that the branch becomes a standalone chat. No messages are lost.
   - Deleting a parent never breaks a branch.
3. _Branch files that store only the new messages and point at the parent._ This is smaller, but
   a branch can't be read without its parent. The old plugin would show branches as chats with
   no beginning, and a missing parent would mean data loss.

**Cost of option 2:** the shared messages are copied into each branch. Chats are text, so this is
small. Search needs to count a message ID once per thread, not once per file (Phase 4.4).

## D3 — Projects use the plugin's `PROJECT.md`, and chats point to projects (task 0.3, 2026-10-16)

**Decision:** a project is `<library>/Projects/<slug>/PROJECT.md`, in the plugin's existing
format plus an `id` key. Chats join a project with `project-id` (and keep `project:` with the
display name for the plugin). The project file doesn't list its chats (`chat-format.md` §7).

**Options considered:**

1. _Project file lists its member chats._ That means two sources of truth: moving, deleting or
   branching a chat would need to update the project file too, which risks conflicts when the
   app and the plugin both write.
2. _Folder membership only_ (the plugin today). This breaks the "works in either library"
   requirement, because a chat in another library can't be in the folder.
3. _Chat points to the project by `id`_ (chosen). Only the chat file changes, and renaming a
   project doesn't break the link (it does today, because the plugin matches by name). It keeps
   the plugin's folder layout, so both can see the same projects. `pinned-notes` already means
   "reference files added to every chat", so it is reused as-is.

Adding `id` to `PROJECT.md` is safe with the current plugin: it writes `PROJECT.md` only when
creating a project (`src/Projects/ProjectManager.ts:163-176` in the plugin repo) and reads
only the keys it knows (`src/Projects/ProjectManager.ts:208-245`).

## D4 — Message metadata lives in HTML comments in the message text (task 0.3, 2026-10-16)

**Decision:** per-message metadata (ID, time, model, provider, status), tool call details and
attachment details are stored as `<!-- chat:… {json} -->` comments and `[!tool]` /
`[!attachment]` callouts inside the message content (`chat-format.md` §3.2, §4, §5).

**Why:**

- The old plugin drops unknown frontmatter keys on save, but it keeps message text exactly
  (`plugin-findings.md` §1). So metadata in the text survives a plugin round trip, and metadata
  in frontmatter wouldn't.
- HTML comments are hidden in Obsidian's reading view and on GitHub.
- Callouts collapse in Obsidian, so a chat stays readable as a note.
- The other options all break one of the two compatibility rules:
  - a sidecar JSON file: two files to keep in sync, and moves would break the link
  - a trailing metadata section: the plugin would treat it as part of the last message
  - text on the heading line: the plugin's split regex needs the heading line to be exact

**Cost:** until the plugin adopts `packages/chat-format` (required change 2), it sends these
comments and callouts to the model as text. Tool results are capped at 64 KiB to limit that.

## D5 — A file can't grant itself Bypass or Auto mode (task 0.3, 2026-10-16)

**Decision:** the `permission-mode` in a chat file is only a request. `bypass` and `auto` take
effect only after the user confirms in the current session. Tools can never change the key
(`chat-format.md` §2.5).

**Why:** chat files live in folders that tools, other apps and the model itself (through vault
tools) can write. If the file were trusted, a prompt injection that edits the chat file would
turn off every permission prompt. This is similar to the hard limits in the build plan,
section 3, but it doesn't replace them.

## D6 — Tool results are stored, capped and redacted (task 0.3, 2026-10-16)

**Decision:** store the full input and result of each tool call. Results are capped at 64 KiB
and stored after secret redaction. Binary results are saved as attachments.

**Why:** regenerating a reply, branching and reviewing what the AI did all need the results,
and the plugin saves none of them today. The cap keeps files and model context bounded.
Redacting before storing means a secret that never reached the provider isn't kept on disk
either.
