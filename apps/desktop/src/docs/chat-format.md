---
title: Chat file format
section: Developers
order: 80
icon: file
summary: What is inside a chat file, in short. The full specification is in the repository.
---

A chat file is Markdown that the Obsidian plugin opens as well. The format is implemented once, in `packages/chat-format/`, and written down in `docs/chat-format.md` in the repository. This page is the short version.

Two rules drive it:

1. **Old files open.** Every file the plugin wrote before this app existed is a valid version 0 file and loads with no loss.
2. **New files open in the old plugin.** The plugin loads a version 1 file without errors and gets the right messages. It may show extra metadata as text, and it may drop the extras when it saves.

## Shape of a file

```markdown
---
type: Chat
title: "Planning the launch"
created: "2026-10-16T09:00:00.000Z"
updated: "2026-10-16T09:12:41.000Z"
model: "claude-sonnet-5-5"
provider: "anthropic"
tags:
  - llm-chats
---

## User

What should we do first?

## Assistant

Start with the release notes.
```

The keys above are the version 0 fields, written first and in that order. Version 1 adds more (an `id`, a permission mode, `folders`, branch links, a rolling `summary`), which readers must keep even when they do not understand them.

## Things to know

- **A chat's identity is its `id`**, not its path or file name. Readers track chats by `id`.
- **Message metadata** (ids, model, status) is kept in an HTML comment in each message, which Obsidian hides in reading view.
- **Tool calls and results** are written as callouts so a chat stays readable as a note. Results are capped and redacted before they are stored.
- **Branches** are separate linked files (`branch: {root, parent, at}`), with the shared messages copied.
- **Projects** are folders with a `PROJECT.md`; a chat points to its project by `project-id`.
- **Line endings** are `\n` when writing, and readers accept `\r\n`.

> [!note] The permission mode in a file is a request, not a grant. A file cannot give itself Bypass or Auto: it opens in Manual until you choose the mode (decision D5 in [Design decisions](decisions.md)).

For the field tables, escaping rules and examples, read `docs/chat-format.md`. The reasons behind each choice are in [Design decisions](decisions.md).
