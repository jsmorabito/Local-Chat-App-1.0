# Coding agent, stage 1

A chat can be given a code folder. The model you pick can then read, search, edit and run
commands in it, with the permission modes you already have. Stage 1 is built; it hasn't been tried on a real task yet.

This is separate from **Code chats**, which reads Claude Code's sessions (D37). Those stay as they
are.

## What you get

1. **New coding chat**: choose a folder and a model.
2. The assistant gets code tools for that folder, and runs commands there.
3. The project's `CLAUDE.md` or `AGENTS.md` is sent with each message.
4. Edits show as diffs in the approval prompt.

It is behind an experimental switch, and needs "Let the assistant run commands" for commands.

Later stages: a review of all changes with undo (2), git and worktrees (3), a terminal and
preview (4), hooks and parallel sessions (5).

## Design

### The agent

A coding chat has an **Agent**, saved in its frontmatter:

- `interfacer` (the default): this design. Any model, including Claude.
- `claude-code`: the real Claude Code, run in the folder with its own tools, settings and history.
  Built after stage 1. Its permission prompts in Interfacer still need a prototype.

The folder, the chat view and Allow/Deny are shared, so adding the second agent doesn't rework the
first. Only `interfacer` exists for now; a chat naming an agent the app doesn't have can be read,
but not replied to.

### The folder

- Code folders are kept in their own list in settings, not with your libraries, so chat lists,
  search, note tools and other chats never see them. Each call from a coding chat gets its own
  path guard holding only that folder.
- The chat's frontmatter gets `code-folder: "<id>"`. The chat itself stays a Markdown file in your
  chat folder, so search and projects work as they do now.
- Rust reads the field from the chat file on each call, as it does `folders`. A coding chat's tools
  use only its code folder. Note tools are not offered in it.
- Choosing a folder happens in a system dialog, so a chat file or the assistant can't add one.
  On another computer the id is unknown, and the chat asks you to choose the folder again.

### Tools

New tools in `code_tools.rs`, separate from the note tools, which assume Markdown.

| Tool          | Kind  | Does                                                          |
| ------------- | ----- | ------------------------------------------------------------- |
| `code_read`   | read  | Reads a file with line numbers, or a range of it              |
| `code_list`   | read  | Finds files by name pattern, skipping what `.gitignore` lists |
| `code_search` | read  | Searches contents by regular expression, with the same skips  |
| `code_edit`   | write | Replaces text that appears exactly once, or every match       |
| `code_write`  | write | Creates a file, or replaces one it has read                   |

`run_command`, the background `process_*` tools, `todo`, `delegate`, web search, the browser and
connectors are the ones you have now. Note, memory and skill tools are left out.

An edit is refused if the file changed since the model last read it, so it can't overwrite work
you did in your editor. There is no delete tool: deleting goes through `run_command`.

### Prompt and loop

- A short coding system prompt: read before editing, keep changes small, run the checks, say what
  failed.
- `CLAUDE.md` (or `AGENTS.md` if there is none) from the folder's root, capped in size.
- 100 tool steps per reply instead of 25. You can still stop it or send a message.
- Claude through the Claude Code option uses these same tools over the existing bridge.

## Safety

| Risk                                                                                               | What the design does                                                     |
| -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Writing into `.git` can make a later `git status` run a program                                    | Code tools never write inside `.git`                                     |
| Secret redaction changes what the model sees, so an edit could write `[REDACTED:…]` into your file | An edit or write that adds a placeholder is refused                      |
| Reads run without asking, so a `.env` file could reach a cloud model                               | `.env*` and key files ask first                                          |
| Accept edits lets the model change a script, which a later command runs                            | Commands still ask every time                                            |
| A command can reach any file your account can                                                      | Same as today: it asks in Manual and Accept edits. No sandbox in stage 1 |

The last one matters most in **Auto** and **Bypass**, where commands can run without you. A
sandbox is worth doing before you rely on either for coding.

## The shell's `PATH`

An app started from the Dock has a `PATH` too short to find `pnpm`, `cargo` or `node`, so a coding
chat's commands take `PATH` from your login shell. The rest of the environment stays as clean as
for other commands.

## Still to do in stage 1

Try a real task in this repository with two or three models, to see which are good enough.

## Decided

Your agent is built first. Unless you say otherwise:

1. **Where it starts:** a **New coding chat** button, not a folder picker on every chat.
2. **One folder per chat.** No second repository in the same session.
3. **No sandbox yet.** The alternative is to build it first, which delays everything else.
