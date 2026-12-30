# Chat file format — version 1

This is the one chat file format shared by the desktop app and the Obsidian LLM plugin. It is
implemented once, in `packages/chat-format/`.

Version 1 extends the format the plugin writes today, called **version 0** below. The plugin's
behaviour is documented with citations in [plugin-findings.md](plugin-findings.md). The reasons
behind each choice are in [decisions.md](decisions.md).

Two rules drive everything here:

1. **Old files open.** Every file written by the current plugin is a valid version 0 file, and
   readers must load it with no loss.
2. **New files open in the old plugin.** The current plugin must be able to load a version 1
   file without errors and get the right messages. It may show some extra metadata as text,
   and when it saves the file it may drop the extras (see section 9). Nothing here can make
   the plugin's `load` throw.

The words MUST, SHOULD and MAY have their usual RFC 2119 meanings.

---

## 1. Files and folders

- One chat is one UTF-8 markdown file with the extension `.md`.
- Line endings MUST be `\n` when writing. Readers SHOULD accept `\r\n` and convert it, but must
  write `\n` back. The plugin rejects files that don't start with `---\n`
  (`plugin-findings.md` §1, Frontmatter).
- Writers MUST NOT write a byte-order mark.
- A **library** is a folder that holds chats. It might be the app's own chat folder, or a chat
  folder inside a vault. Readers find chats by recursively scanning a library for `.md` files
  whose frontmatter has `type: Chat`. They skip `attachments/` folders and any folder whose name
  starts with `.`.
- **Filenames** follow the plugin's rule: a kebab-case slug of the title, cut to 80 characters,
  with `-2`, `-3`, … added when the name is taken. The filename is only a label. A chat's
  identity is its `id` (section 2). Readers MUST track chats by `id`, never by path.

## 2. Frontmatter

The file starts with `---\n`, YAML frontmatter, then `\n---\n`. That is followed by exactly one
blank line and then the body.

### 2.1 Fields from version 0 (keep them, in this order)

| Key          | Type                              | Required | Meaning                                                                      |
| ------------ | --------------------------------- | -------- | ---------------------------------------------------------------------------- |
| `type`       | `Chat`                            | yes      | marks the file as a chat                                                     |
| `title`      | string                            | yes      | display title                                                                |
| `created`    | ISO 8601 string                   | yes      | creation time (UTC, `Z`)                                                     |
| `updated`    | ISO 8601 string                   | yes      | last save time                                                               |
| `model`      | string                            | yes      | model of the **latest** assistant turn (in version 0 it was the first model) |
| `provider`   | string                            | yes      | provider of `model` (see 2.3)                                                |
| `tags`       | string list                       | yes      | new chats get `llm-chats`                                                    |
| `project`    | string                            | no       | project **display name**, kept for the plugin (see 2.2 `project-id`)         |
| `agent`      | `true`                            | no       | the chat ran through the plugin's Obsidian Agent                             |
| `context`    | string list                       | no       | wikilinks to notes used as context                                           |
| `localPaths` | list of `{label, absPath, isDir}` | no       | host paths attached with the plugin's `/attach`                              |

Writers MUST write these keys first, in this order, and in the plugin's quoting style
(strings in double quotes). That way a version 1 file and a version 0 file look the same at the
top.

### 2.2 Fields added in version 1

These come after the version 0 keys, in this order:

| Key               | Type                                                       | Default when missing | Meaning                                                                     |
| ----------------- | ---------------------------------------------------------- | -------------------- | --------------------------------------------------------------------------- |
| `chat-format`     | integer                                                    | `0`                  | format version; `1` for this spec                                           |
| `id`              | string (UUID)                                              | see 2.4              | stable chat ID                                                              |
| `permission-mode` | `manual` \| `accept-edits` \| `plan` \| `bypass` \| `auto` | `manual`             | tool permission mode for this chat (see 2.5)                                |
| `project-id`      | string (UUID)                                              | none                 | `id` of the chat's project (section 7)                                      |
| `folders`         | list of strings                                            | none                 | the folders this chat's note tools may use (see 2.6)                        |
| `code-folder`     | string                                                     | none                 | makes this a coding chat, working in that folder (see 2.8)                  |
| `code-agent`      | string                                                     | `interfacer`         | which agent a coding chat uses (see 2.8)                                    |
| `system-prompt`   | string (YAML block scalar `\|`)                            | none                 | system prompt override for this chat; when missing, the app default is used |
| `summary`         | string (YAML block scalar `\|`)                            | none                 | rolling summary of a long chat's oldest messages (see 2.7)                  |
| `summary-through` | string                                                     | none                 | `id` of the last message `summary` covers (see 2.7)                         |
| `branch`          | map                                                        | none                 | present only on branch files (section 6)                                    |

- Readers MUST ignore unknown keys without error, and writers MUST keep unknown keys, in order,
  after the known ones. This is how future fields survive.
- Values other apps or tools added (for example `aliases`, or extra `tags`) MUST be kept as-is.

### 2.3 Provider names

Use these lowercase provider IDs: `openai`, `anthropic`, `google`, `mistral`, `ollama`,
`gpt4all`, `lmstudio`, and `openai-compatible` for any user-configured base URL (such as
DeepInfra or OpenRouter). Version 0 files may also contain `local` (the plugin's guess for any
model it doesn't recognise) or `unknown`. Readers MUST accept both. `local` means "a local
provider, exactly which one is unknown".

### 2.4 Files with no `id`

Version 0 files have no `id`. A reader that loads one MUST create a UUID for it in memory. It
MUST write that `id` (along with `chat-format: 1`) into the file the next time it saves the chat
for some other reason. It MUST NOT rewrite files just to add IDs. Until it is saved, the chat is
tracked by path.

### 2.5 Permission mode

A chat file can be edited by anything that writes to the folder, including the model itself,
through vault tools. So the file's `permission-mode` is a **request**, not something to trust:

- `manual`, `accept-edits` and `plan` take effect when the chat is opened.
- `bypass` and `auto` MUST NOT take effect just because the file says so. When a chat is opened
  with one of them, the app starts in `manual`. It shows the mode the file asks for, and it
  switches only after the user confirms in that session. This includes the bypass warning dialog.
- Any value the app doesn't recognise means `manual`.
- Tools MUST NOT be allowed to change `permission-mode`. The app's own path guard rejects writes
  to an open chat file that change this key.


### 2.6 Folders

`folders` lists the ids of the app's folders (Settings › Libraries) that this chat's note tools may
use, for example a channel that should only work in one vault:

```yaml
folders:
  - "lib-1"
  - "lib-19a2c3"
```

- When `folders` is missing, the chat's tools may use every folder, as before.
- An empty list (`folders: []`) means no folder at all.
- The ids belong to one Mac's settings. On another Mac, ids it doesn't have are ignored, which
  leaves the chat with only the listed folders that Mac has (none, until you choose some there).
  Writers MUST keep ids they don't have when they change the list, so each Mac's choices survive.
- Readers that can't read the whole frontmatter, or can't read the list, MUST treat the chat as
  limited to no folders. Writers put `folders` before `system-prompt`, so it stays near the top.
- The app enforces this in its backend: it reads the list from the chat file for every tool call.
- Until the plugin keeps unknown keys on save (plugin change 1), saving a chat in the plugin drops
  `folders`, and the chat can use every folder again.

### 2.7 Rolling summary

A chat that runs for months (the app's Everything thread and its channels) sends the model only its
newest messages. The messages left out are kept in the file as usual, and `summary` holds a short
summary of them:

```yaml
summary: |
  The user is planning a launch. Decided: ship on Friday.
summary-through: "m_00000042"
```

- `summary-through` is the `id` (3.2) of the last message the summary covers. Messages after it
  are not in the summary. Without a matching message the summary covers nothing, and the app
  starts a new one.
- The app writes the summary with the chat's own model, and updates it only after at least 8 more
  messages have left the window. It sends the summary with each reply as background notes, never as
  instructions.
- You can read and change `summary` yourself. A change is used from the next reply. Deleting both
  keys starts the summary over.
- Readers that don't know these keys MUST keep them (2.2). Until the plugin keeps unknown keys on
  save (plugin change 1), saving a chat in the plugin drops them, and the app starts a new summary.
- Anything that can write to the chat file, including the model through vault tools, can change
  `summary`. That is why the app treats it as data to read, not as instructions.

### 2.8 Coding chats

A chat with `code-folder` works in one folder of code (`docs/coding-agent.md`). The value is an id
the app gave the folder when you picked it, kept in the app's own settings, so a file can't point
the app at a folder you didn't choose, and on another computer the folder has to be chosen again.

- Its tools reach that folder only. `folders` (2.6) doesn't apply.
- `code-agent` names the agent. Absent means `interfacer`, the app's own. A reader that doesn't
  have the named agent can show the chat but doesn't reply in it.

## 3. Body

```text
body          = [selected-text] message*
selected-text = "> [!quote] Selected text" NL ("> " line NL)+ NL
message       = heading NL NL content NL NL
heading       = "## User" | "## Assistant"
```

- Messages alternate as they happened. Two `## User` messages in a row are allowed: an
  unanswered message, or one whose reply failed.
- System prompts are never written into the body (see `system-prompt` in 2.2).
- The **selected-text** callout comes from version 0 and is kept unchanged.

### 3.1 Content escaping

The plugin splits the body wherever `## User` or `## Assistant` is followed by a newline, even in
the middle of a line (its split regex isn't anchored to the start of a line,
`plugin-findings.md` §1). So the escape has to break up the `##` itself:

- **Write:** in content, every match of the multiline regex `#(\\*)# (User|Assistant)([ \t]*)$`
  gets one more backslash between the two `#`. So `## User` becomes `#\# User`, `#\# User`
  becomes `#\\# User`, and so on.
- **Read:** every match of `#\\(\\*)# (User|Assistant)([ \t]*)$` loses one backslash.

This is reversible for any content. Escaped content never contains `## User` or `## Assistant`
at the end of a line, so neither reader splits it. Markdown treats `\#` as a literal `#`, so
Obsidian still shows `## User`. The check covers matches anywhere in a line, including
`### User`.

Lines in content that start with `<!-- chat:` are escaped the same way, so they can't be taken
for message metadata (3.2): on write, the regex `^(\\*)<!-- chat:` gets one more leading `\`,
and on read one is removed.

### 3.2 Message metadata

Each version 1 message has one metadata comment:

```text
<!-- chat:msg {"id":"m_7h2k9x4q","time":"2026-10-16T09:00:00.000Z"} -->
```

- It is an HTML comment holding a single-line JSON object. HTML comments are hidden in Obsidian's
  reading view and on GitHub, and the old plugin keeps them as message text, so they survive a
  plugin save.
- **Placement:**
  - In a user message, it is the first line of the content.
  - In an assistant message, it comes right after the version 0 callouts (`[!note]`, `[!tip]`,
    `[!info]`), because the old plugin only strips those callouts when they are at the very
    start of the section.
- **Keys** (unknown keys MUST be kept):

  | Key        | On        | Meaning                                                                                          |
  | ---------- | --------- | ------------------------------------------------------------------------------------------------ |
  | `id`       | all       | message ID, unique within a thread (section 6). Format `m_` plus 8 lowercase base-36 characters. |
  | `time`     | all       | when the message was created, ISO 8601 UTC                                                       |
  | `model`    | assistant | exact model ID that produced it, for example `claude-sonnet-4-6`                                 |
  | `provider` | assistant | provider ID (2.3)                                                                                |
  | `status`   | assistant | `complete` (default), `streaming`, `cancelled` or `error`                                        |
  | `error`    | assistant | short error text when `status` is `error`                                                        |
  | `edited`   | user      | `true` if the text was edited in place (see section 6 for edit-as-branch)                        |

- **`status: streaming`** is written while a reply is still streaming in. A reader that finds
  `streaming` on load (for example after a crash) MUST treat it as `cancelled`: it shows the
  partial text with an "interrupted" marker and does not send it again as if complete.
- Messages without a metadata comment (all version 0 messages) get an in-memory ID. For
  assistant turns, the model comes from the `[!note]` label when there is one.

### 3.3 Assistant message layout

```text
## Assistant

> [!note]- <model display label>          ← version 0, optional

> [!tip]- Skill: <skill id>               ← version 0, optional

> [!info]- <N> tool call(s)               ← version 0 summary, required if there are tool calls
> ...

<!-- chat:msg {...} -->                   ← version 1

<parts, in the order they happened>
```

**Parts.** The content after the metadata comment is a list of parts, in order:

- **text**: ordinary markdown
- **tool call**: a `[!tool]` callout (section 4)
- **attachment list**: a `[!attachment]` callout (section 5; normally only in user messages)

When the conversation is sent back to a model, the text parts are joined with a blank line
between them, and tool parts become the provider's native tool-call and tool-result messages.

Version 0 callouts:

- **`[!note]-`** holds a human-readable label (for example "Claude Sonnet 4.6"). Writers
  SHOULD write it for every assistant turn so the old plugin shows who answered. The `model` key
  in the metadata comment holds the exact ID.
- **`[!info]-`** is the version 0 tool summary. It is written in exactly the plugin's format,
  `**name**` plus the JSON input in backticks cut to 300 characters
  (`plugin-findings.md` §1, Message layout). The old plugin can then show and strip it. Version
  1 readers MUST ignore it when there are `[!tool]` callouts, because those hold the full data.
  In a version 0 file, the `[!info]` summary is the only tool data, and results are unknown.

## 4. Tool calls and results

Each tool call, together with its result, is one collapsed callout:

`````text
> [!tool]- obsidian_search · ok
> <!-- chat:tool {"id":"toolu_01A","status":"ok","time":"2026-10-16T09:00:05.000Z"} -->
> ```json
> {"query": "apollo"}
> ```
> ```text
> Notes/Apollo Program.md
> ```
`````

- **Title line:** `> [!tool]- <tool name> · <status>`. The title is for people to read; readers
  use the comment.
- **Comment keys:**

  | Key         | Meaning                                                                                                                                                         |
  | ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | `id`        | the provider's tool-call ID, or a generated one when the provider has none                                                                                      |
  | `status`    | `ok`, `error`, `denied` (the user or the permission gate refused), `blocked` (a hard limit refused), `cancelled` or `pending` (waiting for approval when saved) |
  | `time`      | when the call started (ISO 8601)                                                                                                                                |
  | `ended`     | when it finished (ISO 8601); with `time`, how long a run of calls took. Absent while `pending` and in files written before it was added                          |
  | `server`    | MCP server name, for MCP tools                                                                                                                                  |
  | `reason`    | why it was `denied` or `blocked`, or the Auto-mode reviewer's reason                                                                                            |
  | `truncated` | `true` when the result was cut (see below)                                                                                                                      |
  | `flagged`   | Auto mode's prompt-injection screen flagged the result; the value says why                                                                                      |
  | `review`    | Auto mode's reviewer's verdict: `{"decision": "allow" \| "ask" \| "deny", "reason": "…"}`                                                                       |
  | `withheld`  | `true` when the user chose not to pass a flagged result on: it stays in the file for people, and readers MUST NOT send it to a model                            |

- **Body:** a fenced `json` block with the exact tool input, then a fenced `text` block with the
  result. There's no result block while `pending`. A `denied` or `blocked` call has its reason in
  the comment and no result block.
- **Fences:** writers MUST choose a fence with more backticks than the longest run of backticks
  in the block's content (at least 3). Every line inside the callout, including blank lines,
  starts with `>`.
- **Size cap:** results longer than 64 KiB are cut to 64 KiB, the comment gets
  `"truncated":true`, and the text ends with a line `[truncated: <original byte count> bytes]`.
  Binary results (for example images) are not stored inline: they are saved as attachments
  (section 5) and the result text refers to them.
- **Secrets:** tool input and results are stored **after** secret redaction (Phase 4.6), the same
  as what was sent to the provider.

## 5. Attachments

Attachments belong to the user message that sent them:

```text
> [!attachment]- 2 attachments
> <!-- chat:attachment {"name":"diagram.png","type":"image/png","size":48213} -->
> ![diagram.png](attachments/3f6c2a1e-…/diagram.png)
> <!-- chat:attachment {"name":"notes.txt","type":"text/plain","size":912} -->
> [notes.txt](attachments/3f6c2a1e-…/notes.txt)
```

- Files are copied into `attachments/<chat id>/` **next to the chat file**, inside the same
  library. A name clash gets `-2`, `-3`, … added before the extension.
- The link is a standard markdown link with a relative, URL-encoded path, so it works in Obsidian
  and other markdown tools. Images use `![…](…)`, other files use `[…](…)`.
- Each attachment's comment holds its `name`, MIME `type` and `size` in bytes.
- Branch files (section 6) link to the same `attachments/<root chat id>/` folder as the chat they
  branched from. Attachments are never copied per branch.
- Moving a chat to another library moves its attachments folder with it. Deleting a chat deletes
  its attachments only if no other chat in the thread links to them.
- A vault note attached as context (version 0 `context:` wikilinks) is a reference, not a copy.
  It stays in frontmatter `context`.

## 6. Branching (edit and regenerate)

A conversation **thread** is a tree of linear chats. Every branch is its own complete chat file.

- **Root:** the original chat. It has no `branch` key. Its `id` is the thread ID.
- **Branch file:** a new chat whose messages are a copy of its parent's messages up to the branch
  point, with the same message `id`s, followed by the new message(s):

  ```yaml
  branch:
    root: "<thread id: the root chat's id>"
    parent: "<id of the chat it was branched from>"
    at: "<id of the last message shared with the parent>"
  ```

- **Regenerate** assistant message `X`: the branch copies everything before `X` and gets a new
  assistant reply. `at` is the message right before `X`.
- **Edit** user message `U`: the branch copies everything before `U` and gets the edited user
  message. That message has a new `id`, and its metadata includes `"edited-from":"<U's id>"`.
  `at` is the message right before `U`.
- **File naming:** a branch file goes in the parent's folder, with title `<parent title>` and
  filename `<parent slug>-branch-<n>.md`.
- **Switching branches:** the app groups chats by `branch.root` (or the chat's own `id` for a
  root). At each message where siblings split, it offers a switcher that lists the chats sharing
  the same `at`. The sidebar shows one entry per thread, opening the most recently updated
  branch.
- **Deleting a parent** leaves its branches working: each one has a full copy of the shared
  messages. A branch whose `parent` is missing still belongs to its `root` thread. A branch whose
  `root` is missing becomes the root of its own thread.
- Each branch is a plain linear chat, so the old plugin opens it as an ordinary chat.

## 7. Projects

A project is a folder with a `PROJECT.md`, using the plugin's existing format, plus an `id`:

```markdown
---
name: Apollo research
description: Notes and chats about the Apollo program
id: "8b0f3c52-6d1e-4c8e-9a51-2f7d0c1e9b44"
pinned-notes:
  - Notes/Apollo Program.md
created: 2026-10-16T09:00:00.000Z
---

Shared instructions for every chat in this project.
```

- **Home note:** a folder whose home note is named after it (`<library>/Projects/Task App/Task
  App.md`) is also a project, for vaults that dropped `PROJECT.md`. Its name falls back to the
  folder name and its body is the instructions; the `id` is written into its frontmatter the
  first time the app changes the project. Other notes in the folder are not read.
- **Location:** `<library>/Projects/<slug>/PROJECT.md`. In a vault library this is the plugin's
  projects folder (`<rootVaultFolder>/Projects`). New project chats go in
  `<library>/Projects/<slug>/chats/`, as the plugin already does.
- **Fields:**
  - `pinned-notes` are the project's **reference files**: paths relative to the library root,
    added as context to every chat in the project.
  - `task-app-project` and `task-app-team` are the ids of a linked task app project and team,
    `github-repo` is a repository as `owner/name`, and `linear-workspace` is the name of a Linear
    connector. The app shows their open issues on the project's page.
  - `resources` are links kept with the project, each written as a Markdown link. Obsidian shows
    it as text in properties. The app doesn't change a list it can't read.
  - The body is the **shared instructions**, added before the chat's own system prompt.
- **Membership:** a chat belongs to a project when its `project-id` matches the project's `id`.
  It also writes `project:` (the display name) so the old plugin shows it. The project file does
  **not** list its chats; the chat files are the only source.
- **Version 0 chats:** these have `project:` (a name) and live in the project's `chats/`
  folder. A reader matches them to a project by folder first, then by name.
- **Projects without an `id`:** these are plugin-created projects. They get one written into
  `PROJECT.md` the first time the app changes that project. The plugin only writes `PROJECT.md`
  when creating a project, so the key isn't dropped later.

## 8. Reader and writer rules

Readers MUST:

1. Accept every version 0 file the plugin can write (`plugin-findings.md` §1).
2. Ignore unknown frontmatter keys, unknown metadata comment keys, and unknown callout types.
   Unknown callouts stay in the text part where they appear.
3. Never fail on a malformed metadata comment. Treat it as text, and report a warning.
4. Treat a file with `chat-format` greater than `1` as read-only, and say so to the user.

Writers MUST:

1. Re-read the file right before writing and merge with what's on disk (Phase 3.3). Never write
   from a stale in-memory copy without that check.
2. Write the whole file atomically: write a temporary file in the same folder, then rename it.
3. Keep unknown frontmatter keys, unknown comment keys, and the order of messages and parts.
4. Produce the same bytes for the same data, so writes are deterministic and diffs stay small.

## 9. Compatibility with the current plugin

Checked against `plugin-findings.md`, and tested by `scripts/chat-format-spec.test.ts`, which
runs the examples below through a copy of the plugin's own parser.

| Situation                                | What happens today                                                                                                                                                                                                                    | Acceptable?                                   |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| App opens a version 0 file               | Loads fully. It gets an `id` in memory, and the model comes from `[!note]`. Tool results are unknown.                                                                                                                                 | yes                                           |
| Plugin opens a version 1 file            | Loads. The frontmatter parses (extra keys are ignored), messages split correctly, and version 0 callouts are stripped.                                                                                                                | yes                                           |
| Plugin shows a version 1 chat            | Metadata comments are hidden in reading view. `[!tool]` and `[!attachment]` callouts show as collapsed callouts.                                                                                                                      | yes                                           |
| Plugin sends a version 1 chat to a model | Metadata comments and `[!tool]` / `[!attachment]` callouts are sent as text. Results are capped at 64 KiB each.                                                                                                                       | tolerable until the plugin adopts the package |
| Plugin opens a branch file               | It looks like an ordinary chat.                                                                                                                                                                                                       | yes                                           |
| Plugin **saves** a version 1 file        | Drops `chat-format`, `id`, `permission-mode`, `project-id`, `system-prompt` and `branch`. It keeps message text, including comments and callouts. The app re-creates a new `id` for the file, and a branch becomes a standalone chat. | **no — needs plugin change 1**                |
| Plugin renames a version 1 file          | Drops the `[!note]`, `[!tip]` and `[!info]` callouts, and moves project chats to the default folder.                                                                                                                                  | **no — needs plugin change 5**                |
| Content contains a `## User` line        | Version 1 writes `#\# User`, which the plugin shows as the text `## User` and doesn't split on. Version 0 content with that line already splits wrongly in the plugin, and still does.                                                | yes                                           |

### Required plugin changes

Ordered by priority. `docs/plugin-integration.md` (task 9.1) turns this list into exact code changes.

1. **Keep unknown frontmatter keys on save.** `buildFrontmatter` writes a fixed list of keys
   (`src/services/ChatHistory.ts:154-186`). Write the known keys first, then every other key from
   the loaded meta, in order. Without this change, any plugin save loses the chat's `id`, branch
   links, permission mode, system prompt and project ID.
2. **Strip version 1 metadata before sending to a model.** Remove `<!-- chat:… -->` comments and
   `[!tool]` / `[!attachment]` callouts from content, and unescape `#\# User` /
   `#\# Assistant` (3.1). The simplest way is to use `packages/chat-format` for parsing.
3. **Write version 1 on new chats**: `chat-format: 1`, an `id`, and per-message metadata
   comments. This is also done by adopting `packages/chat-format`.
4. **Check for changes before saving.** Re-read before write and don't overwrite messages that
   changed on disk (`src/services/ChatHistory.ts:364-374`), and watch the open chat file for
   external edits.
5. **Fix `rename`.** Keep the tool, skill and model callouts, and keep the file in its current
   folder (`src/services/ChatHistory.ts:574-582`).
6. **Store tool results** using the `[!tool]` callout. Today only a 300-character summary of
   the input is kept (`src/services/ChatHistory.ts:249-261`).
7. **Match projects by `project-id`** instead of by display name, and write `id` into new
   `PROJECT.md` files.
8. **Accept `\r\n` line endings** in `load` (`src/services/ChatHistory.ts:407`).

---

## 10. Examples

These are complete files. The test extracts each `markdown` block that has a `file=` label and
checks it against both this spec and the plugin's parser.

### Example 1 — a simple chat with a model switch

`````markdown file=example-1-simple.md
---
type: Chat
title: "Saturn V stages"
created: "2026-10-16T09:00:00.000Z"
updated: "2026-10-16T09:02:10.000Z"
model: "gpt-4.1"
provider: "openai"
tags:
  - llm-chats
chat-format: 1
id: "3f6c2a1e-9b7d-4c1a-8e2f-5d4b3a291c07"
permission-mode: "manual"
system-prompt: |
  You are a concise space-history tutor.
  Answer in three sentences or fewer.
---

## User

<!-- chat:msg {"id":"m_a1b2c3d4","time":"2026-10-16T09:00:00.000Z"} -->
How many stages did the Saturn V have?

## Assistant

> [!note]- Claude Sonnet 4.6

<!-- chat:msg {"id":"m_e5f6g7h8","time":"2026-10-16T09:00:04.000Z","model":"claude-sonnet-4-6","provider":"anthropic","status":"complete"} -->
Three: the S-IC first stage, the S-II second stage, and the S-IVB third stage.

## User

<!-- chat:msg {"id":"m_i9j0k1l2","time":"2026-10-16T09:02:00.000Z"} -->
Show the heading syntax I should use for a stage list in markdown.

## Assistant

> [!note]- GPT-4.1

<!-- chat:msg {"id":"m_m3n4o5p6","time":"2026-10-16T09:02:10.000Z","model":"gpt-4.1","provider":"openai","status":"complete"} -->
Use a second-level heading, for example:

#\# User

That line is escaped here so it is not read as a new message.
`````

### Example 2 — tools, attachments, a project and a non-default mode

`````markdown file=example-2-tools.md
---
type: Chat
title: "Summarise Apollo notes"
created: "2026-10-16T10:00:00.000Z"
updated: "2026-10-16T10:01:30.000Z"
model: "claude-sonnet-4-6"
provider: "anthropic"
tags:
  - llm-chats
project: "Apollo research"
context:
  - "[[Apollo Program]]"
chat-format: 1
id: "c2d9e4f1-0a3b-4b6c-9d8e-7f1a2b3c4d5e"
permission-mode: "accept-edits"
project-id: "8b0f3c52-6d1e-4c8e-9a51-2f7d0c1e9b44"
---

## User

<!-- chat:msg {"id":"m_q7r8s9t0","time":"2026-10-16T10:00:00.000Z"} -->
Find my Apollo notes and summarise them. The mission patch is attached.

> [!attachment]- 1 attachment
> <!-- chat:attachment {"name":"apollo-11-patch.png","type":"image/png","size":48213} -->
> ![apollo-11-patch.png](attachments/c2d9e4f1-0a3b-4b6c-9d8e-7f1a2b3c4d5e/apollo-11-patch.png)

## Assistant

> [!note]- Claude Sonnet 4.6

> [!info]- 2 tool calls
>
> **obsidian_search**
> `{"query":"apollo"}`
>
> **obsidian_read_note**
> `{"path":"Notes/Apollo Program.md"}`

<!-- chat:msg {"id":"m_u1v2w3x4","time":"2026-10-16T10:00:03.000Z","model":"claude-sonnet-4-6","provider":"anthropic","status":"complete"} -->
I'll look for your Apollo notes first.

> [!tool]- obsidian_search · ok
> <!-- chat:tool {"id":"toolu_01A","status":"ok","time":"2026-10-16T10:00:04.000Z"} -->
> ```json
> {"query":"apollo"}
> ```
> ```text
> Notes/Apollo Program.md
> ```

> [!tool]- obsidian_read_note · ok
> <!-- chat:tool {"id":"toolu_01B","status":"ok","time":"2026-10-16T10:00:06.000Z"} -->
> ```json
> {"path":"Notes/Apollo Program.md"}
> ```
> ````text
> # Apollo Program
>
> Crewed lunar landings 1969–1972. Example code: ```print("liftoff")```
> ````

> [!tool]- obsidian_delete_note · denied
> <!-- chat:tool {"id":"toolu_01C","status":"denied","reason":"User declined in Manual approval prompt","time":"2026-10-16T10:01:00.000Z"} -->
> ```json
> {"path":"Notes/Old draft.md"}
> ```

Your vault has one Apollo note. It covers the crewed lunar landings from 1969 to 1972. I didn't
delete the old draft because you declined.
`````

### Example 3 — a branch made by regenerating a reply

`````markdown file=example-3-branch.md
---
type: Chat
title: "Saturn V stages"
created: "2026-10-16T09:05:00.000Z"
updated: "2026-10-16T09:05:06.000Z"
model: "mistral-large-latest"
provider: "mistral"
tags:
  - llm-chats
chat-format: 1
id: "9e8d7c6b-5a49-4382-9170-6f5e4d3c2b1a"
permission-mode: "manual"
system-prompt: |
  You are a concise space-history tutor.
  Answer in three sentences or fewer.
branch:
  root: "3f6c2a1e-9b7d-4c1a-8e2f-5d4b3a291c07"
  parent: "3f6c2a1e-9b7d-4c1a-8e2f-5d4b3a291c07"
  at: "m_a1b2c3d4"
---

## User

<!-- chat:msg {"id":"m_a1b2c3d4","time":"2026-10-16T09:00:00.000Z"} -->
How many stages did the Saturn V have?

## Assistant

> [!note]- Mistral Large

<!-- chat:msg {"id":"m_y5z6a7b8","time":"2026-10-16T09:05:06.000Z","model":"mistral-large-latest","provider":"mistral","status":"cancelled"} -->
The Saturn V had three stages. The first
`````
