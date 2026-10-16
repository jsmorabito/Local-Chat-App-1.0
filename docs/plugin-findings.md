# Obsidian LLM Plugin — source findings

Source read: local checkout of the plugin (`large-language-models` v0.24.32, `package.json`),
branch `feat/loops-phase-1`, commit `3355a44`. The checkout is a fork
(`jsmorabito/Obsidian-LLM-Plugin`) of `eharris128/Obsidian-LLM-Plugin`. The checkout was only
read: nothing was built, run or changed.

All paths below are relative to the plugin repo root. Line numbers refer to that commit.

## 1. How chats are stored

### Folder and files

- Each chat is one markdown file inside the vault (`src/services/ChatHistory.ts:33-37`).
- The default folder is the `chatHistoryFolder` setting, falling back to `"LLM Chats"`
  (`src/services/ChatHistory.ts:41-43`, default value at `src/main.ts:212`).
- File-based history is on by default (`chatHistoryEnabled: true`, `src/main.ts:210`). The older
  `promptHistory` array in plugin data is migrated once into files (`src/services/ChatHistory.ts:592-630`);
  image-generation history is skipped (`src/services/ChatHistory.ts:598-602`).
- Chats that belong to a project live at `<projectsFolder>/<projectId>/chats/<file>.md`
  (`src/services/ChatHistory.ts:46-48`). `projectsFolder` is `<rootVaultFolder>/Projects`
  (`src/main.ts:831-835`), and `rootVaultFolder` defaults to `""`, which turns projects off
  (`src/main.ts:295`).
- Listing scans only the default folder plus `Projects/<id>/chats/` exactly three segments deep,
  newest first by file mtime (`src/services/ChatHistory.ts:521-540`).

### Filenames

- The filename is a kebab-case slug of the title: lowercased, special characters removed,
  spaces become hyphens, at most 80 characters (`src/services/ChatHistory.ts:67-75`).
- On a name clash it appends `-2`, `-3`, … (`src/services/ChatHistory.ts:81-90`).
- The title comes from a model call, falling back to the first 8 words of the first user
  message, or `"untitled-chat"` (`src/services/ChatHistory.ts:639-656`,
  generator at `src/Plugin/Components/ChatContainer.ts:2398`).

### Frontmatter

Shape (`ChatFileMeta`, `src/services/ChatHistory.ts:6-21`):

| Field        | Type                                  | Notes                                                                                                                                |
| ------------ | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `type`       | `"Chat"`                              | always written                                                                                                                       |
| `title`      | string                                | double-quoted, `"` escaped                                                                                                           |
| `created`    | ISO string                            | quoted                                                                                                                               |
| `updated`    | ISO string                            | quoted, bumped on every save (`src/services/ChatHistory.ts:365-367`)                                                                 |
| `model`      | string                                | the model at creation time only; never updated on later saves (`src/services/ChatHistory.ts:365-370`)                                |
| `provider`   | string                                | guessed from the model name prefix: `anthropic`, `openai`, `google`, `mistral`, else `local` (`src/services/ChatHistory.ts:661-675`) |
| `tags`       | string[]                              | new chats get `["llm-chats"]` (`src/services/ChatHistory.ts:387`)                                                                    |
| `project`    | string, optional                      | project **display name**, not its id (`src/services/ChatHistory.ts:15-16`, `:135`)                                                   |
| `agent`      | `true`, optional                      | chat ran through the Obsidian Agent                                                                                                  |
| `context`    | string[], optional                    | wikilinks `[[name]]` to the active and attached notes (`src/services/ChatHistory.ts:678-688`)                                        |
| `localPaths` | `{label, absPath, isDir}[]`, optional | absolute host paths attached with `/attach`                                                                                          |

- The frontmatter is written by hand, in a fixed field order, without a YAML library
  (`src/services/ChatHistory.ts:154-186`).
- It is read with Obsidian's `parseYaml` (`src/services/ChatHistory.ts:410`).
- **Unknown fields are dropped on save.** The plugin reads every field, then spreads the existing
  meta into the new meta (`src/services/ChatHistory.ts:365-370`), but `buildFrontmatter` writes
  only the fields it knows (`src/services/ChatHistory.ts:154-186`). Any field the app adds (for
  example a chat `id`) is lost the next time the plugin saves that chat.
- The file must start exactly with `---\n…\n---\n`, otherwise `load` throws
  `Invalid chat file format` (`src/services/ChatHistory.ts:407-408`). So CRLF line endings and
  a BOM are rejected.
- Chats have **no persistent ID.** `crypto.randomUUID()` is generated for an in-memory registry
  only and is never written to the file (`src/Plugin/Components/ChatContainer.ts:2342-2343`).

### Message layout (body)

Written by `messagesToMarkdown` (`src/services/ChatHistory.ts:189-233`):

```markdown
---
type: Chat
title: "Example"
created: "2026-01-01T00:00:00.000Z"
updated: "2026-01-01T00:00:00.000Z"
model: "claude-sonnet-4-6"
provider: "anthropic"
tags:
  - llm-chats
---

> [!quote] Selected text
> optional editor selection, only if present

## User

question text

## Assistant

> [!note]- Claude Sonnet 4.6

> [!tip]- Skill: some-skill-id

> [!info]- 2 tool calls
>
> **obsidian_search**
> `{"query":"x"}`
>
> **obsidian_read_note**
> `{"path":"a.md"}`

answer text
```

- Messages are delimited by the headings `## User` and `## Assistant`, followed by a blank line
  (`src/services/ChatHistory.ts:211`, `:228`).
- The body is split with `/\n?## (User|Assistant)\n\n?/` (`src/services/ChatHistory.ts:286`).
  **Message content is not escaped, and the regex isn't anchored to the start of a line.**
  If content contains `## User` or `## Assistant` followed by a newline anywhere, even mid-line
  (for example `see ## User` or `### User`), the chat is split into extra messages when it is
  reloaded. This was confirmed by `scripts/chat-format-spec.test.ts`.
- System messages are never written (`src/services/ChatHistory.ts:209`).
- Empty messages are dropped on load (`src/services/ChatHistory.ts:308`).
- A leading `> [!quote]` callout holds the selected text (`src/services/ChatHistory.ts:199-206`,
  parsed at `:272-282`).
- Each assistant turn can start with up to three callouts, in this order:
  1. `> [!note]- <model or assistant label>`: which model answered
     (`src/services/ChatHistory.ts:213-216`, `:236-238`). On load it is matched only as the
     **first** callout of the section (non-multiline regex, `src/services/ChatHistory.ts:486`).
  2. `> [!tip]- Skill: <id>` (`src/services/ChatHistory.ts:217-220`, `:241-243`).
  3. `> [!info]- N tool call(s)`, listing each call as `**name**` plus its JSON input in
     backticks, truncated to 300 characters with `…` (`src/services/ChatHistory.ts:249-261`).
     **Tool results are not saved**, even though `ToolCallRecord` has an optional `result`
     (`src/Types/types.ts:105-109`). Parsing a truncated input gives up and uses `{}`
     (`src/services/ChatHistory.ts:505-509`).
- All three callouts are removed from the content on load, so they are never sent back to the
  model (`src/services/ChatHistory.ts:294-307`). They are returned as per-turn maps keyed by
  0-based assistant-turn index (`src/services/ChatHistory.ts:23-31`, `:424-493`).
- Note: the plugin's own rules doc says tool calls use a `[!tool-use]-` callout
  (`.claude/rules/chat-file-format.md`), but the code writes and reads `[!info]-`. The code is
  the source of truth here.

### Save, rename, move and delete

- `save(null, …)` creates a file. `save(path, …)` re-reads the file, merges its meta and rewrites
  the **whole** file (`src/services/ChatHistory.ts:336-399`). It doesn't check whether the file
  changed on disk since it was loaded, other than that `load` call.
- `rename` rewrites the frontmatter **without** the tool-call, skill and model maps, so it
  drops those callouts (`src/services/ChatHistory.ts:574-577`). It also renames into the
  **default** folder via `uniquePath`, which moves a project chat out of its project
  (`src/services/ChatHistory.ts:580-582`). Both look like plugin bugs.
- Moving a chat into or out of a project uses `fileManager.renameFile` (which updates links)
  and then patches `project:` (`src/services/ChatHistory.ts:105-149`), started from
  `setActiveProject` (`src/Plugin/Components/ChatContainer.ts:2256-2313`).
- Delete moves the file to trash with `fileManager.trashFile`, and only falls back to
  `adapter.remove` when the file isn't indexed yet (`src/services/ChatHistory.ts:544-555`).

### File watching

- **There's no watcher on chat files.** The plugin registers vault `modify`, `delete` and
  `rename` events only for:
  - the RAG index (`src/main.ts:712-775`)
  - project files (`src/main.ts:925-958`)
  - loop files (right after `src/main.ts:958`)

  An open chat isn't reloaded when something else edits its file. The next plugin save
  re-reads the file and then overwrites its messages with the in-memory list
  (`src/services/ChatHistory.ts:364-374`, called from `src/Plugin/Components/ChatContainer.ts:2315-2340`).

- Chat files are recognised by path prefix for a view action button
  (`src/main.ts:549-554`).

## 2. Projects

- A project is a folder `<rootVaultFolder>/Projects/<id>/` containing `PROJECT.md`
  (`src/Projects/ProjectManager.ts:1-24`, `:75-89`).
- `PROJECT.md` frontmatter has `name`, `description`, `pinned-notes` (vault paths injected as
  context), `default-assistant` and `created`. The body holds shared system instructions
  (`src/Projects/ProjectManager.ts:11-23`, type at `src/Types/types.ts:196-213`, parser at
  `src/Projects/ProjectManager.ts:208`).
- Project files are hot-reloaded through vault events (`src/main.ts:925-958`).
- A chat links to its project in two ways: by sitting inside its folder
  (`src/services/ChatHistory.ts:46-48`) and by the `project:` display name
  (`src/services/ChatHistory.ts:166`). Renaming a project leaves stale `project:` values.

## 3. How providers are called

- Provider types are string constants: `claude`, `claudeCode`, `openAI`, `gemini`, `GPT4All`,
  `ollama`, `lmStudio` and `mistral` (`src/utils/constants.ts:10-17`). Endpoints are `chat`,
  `messages`, `images` and `claudeCodeAgent` (`src/utils/constants.ts:19`, `:34-38`).
- Models are a static map from display name to `{model, type, endpoint, url, contextWindow,
maxOutputTokens}` (`src/Types/types.ts:82-89`, `src/utils/models.ts:4`, `:79`). Ollama and
  LM Studio entries are built at runtime from the server's model list
  (`src/utils/models.ts:396`, `:416`; fetched from `/api/tags` and `/v1/models` at
  `src/utils/utils.ts:140-147`).
- Sending is one long `if` chain on `modelType` and `modelEndpoint` in `ChatContainer`:

  | Provider             | Line(s) in `src/Plugin/Components/ChatContainer.ts` | Notes                                                     |
  | -------------------- | --------------------------------------------------- | --------------------------------------------------------- |
  | Claude Code agent    | `507-517`                                           |                                                           |
  | Gemini               | `635`                                               |                                                           |
  | Anthropic `messages` | `686`                                               |                                                           |
  | Ollama               | `747`                                               |                                                           |
  | LM Studio            | `786`                                               |                                                           |
  | Mistral              | `835`                                               |                                                           |
  | GPT4All              | `878`                                               | must come before the generic OpenAI `chat` branch (`876`) |
  | OpenAI `chat`        | `889`                                               |                                                           |

- SDKs used (`package.json` dependencies):
  - `openai` for OpenAI, plus Ollama, Mistral and LM Studio through their OpenAI-compatible
    base URLs (`src/utils/utils.ts:152-160`, `:172-178`; `src/services/OpenAIClientFactory.ts:17-37`)
  - `@anthropic-ai/sdk` (`src/services/AgentLoop.ts:10`, `src/Plugin/Components/ChatContainer.ts:690`)
  - `@google/genai`, where Gemini maps `assistant` to `model` and passes `systemInstruction`
    (`src/utils/utils.ts:259-286`)
  - `@anthropic-ai/claude-agent-sdk` for Claude Code (`src/services/ClaudeAgentSDKInstaller.ts`, `src/Plugin/Components/ChatContainer.ts:527`)
- GPT4All is a plain non-streaming POST to `http://localhost:4891<url>` with a hard-coded host
  (`src/utils/utils.ts:90-103`).
- All clients run in the renderer with `dangerouslyAllowBrowser: true`
  (for example `src/utils/utils.ts:152-156`).
- **There's no generic OpenAI-compatible provider** with a user-set base URL and key. Only fixed
  hosts exist: Mistral's URL, and the Ollama and LM Studio host settings
  (`src/services/OpenAIClientFactory.ts:17-37`).
- **Messages are text only.** `Message` is `{role, content: string}` (`src/Types/types.ts:77-80`),
  and nothing in `ChatContainer` sends image input. Attachments are notes added as text context
  (`src/Types/types.ts:11-23`) or `/attach` local paths read through tools.

## 4. Streaming and cancel

- Every provider except GPT4All streams:
  - OpenAI-style providers loop over `ChatCompletionChunk` with `for await`
    (`src/Plugin/Components/ChatContainer.ts:757`, `:806`, `:848`, `:898`).
  - Anthropic uses `stream.on("text")` plus `finalMessage()`
    (`src/Plugin/Components/ChatContainer.ts:690-724`).
  - Gemini uses `generateContentStream` (`src/Plugin/Components/ChatContainer.ts:639-648`).
- Cancel uses one `AbortController`:
  - OpenAI-style and Gemini loops check `signal.aborted` and stop reading
    (`src/Plugin/Components/ChatContainer.ts:550`, `:648`, `:758`, `:807`, `:849`, `:899`).
  - Anthropic calls `stream.abort()` (`src/Plugin/Components/ChatContainer.ts:697-698`).
- The chat file is written only after a response finishes (`historyPushToFile`,
  `src/Plugin/Components/ChatContainer.ts:2315`). There's no saving during streaming, so a crash
  mid-stream loses that response.

## 5. Tool calls

- Agent (tool) mode is supported for `claude`, `ollama`, `lmStudio`, `mistral` and `openAI`.
  It isn't supported for Gemini or GPT4All (`src/Plugin/Components/ChatContainer.ts:1642-1650`).
  Local models are further split into reliable and unreliable tiers
  (`src/Plugin/ObsidianAgent/ToolSupportTier.ts:1-40`).
- `AgentLoop` streams, detects tool calls inside the stream, asks for permission, runs the tool
  and sends the next request (`src/services/AgentLoop.ts:1-8`). It has two paths:
  - Anthropic: `tool_use` and `tool_result` blocks (`src/services/AgentLoop.ts:167-279`)
  - OpenAI-compatible: `tool_calls` and `role: "tool"` (`src/services/AgentLoop.ts:330-434`)

  Entry points are at `src/Plugin/Components/ChatContainer.ts:2091-2099`.

- There's a step limit: `maxToolCalls` (default 10), after which the agent stops with a message
  (`src/services/AgentLoop.ts:91`, `:245-248`, `:392-394`; setting at `src/Types/types.ts:279-296`).
- Tool definitions are provider-neutral and converted per provider
  (`src/services/ToolAdapters.ts:21`, `:37`).
- Each tool has a risk tier, `safe`, `write` or `danger` (`src/Types/types.ts:102`), assigned in
  `src/services/ObsidianToolRegistry.ts:37-311`:
  - safe: read, search and list notes; semantic and grep search; web search; read local file;
    list local folder; chat history
  - write: create, modify, frontmatter, append, insert, patch and open notes
  - danger: execute Obsidian command, run shell command
- Permission modes (`src/Types/types.ts:94-99`, gate at `src/services/AgentLoop.ts:110-133`):

  | Mode             | Behaviour                                              |
  | ---------------- | ------------------------------------------------------ |
  | `ask` (default)  | runs safe tools; asks for everything else              |
  | `ask-everything` | always asks                                            |
  | `auto-approve`   | never asks                                             |
  | `read-only`      | runs safe tools only; denies the rest silently         |
  | `staging`        | safe and write allowed; danger denied (headless loops) |

  The mode is a per-view setting (`src/Types/types.ts:111-113`, `:127`). It isn't stored per
  chat file.

- The shell tool is off unless the user opts in (`src/Types/types.ts:290-295`). It runs with an
  optional **absolute** `cwd` (defaulting to the vault base path), a timeout of 15 s (at most
  60 s) and a 2 MB output buffer (`src/services/ObsidianToolRegistry.ts:803-810`).
- `read_local_file` and `list_local_folder` are rated `safe`, so in the default `ask` mode they
  run without asking (`src/services/ObsidianToolRegistry.ts:234-261`). They take host paths
  outside the vault. The app's hard limits (section 3 of the build plan) must not copy this.
- MCP: the plugin is an MCP **server** that exposes vault tools (list, read, search, create,
  edit, move, delete) over Streamable HTTP on `127.0.0.1` with a bearer token
  (`src/mcp/server.ts:11-24`, settings at `src/Types/types.ts:326-333`). It isn't an MCP
  client. Its path guard rejects absolute paths, `..` that escapes the root, null bytes and
  percent-encoded traversal (`src/mcp/pathGuard.ts:10-56`), but it doesn't check symlinks or
  `.obsidian/` (no `.obsidian` or `configDir` checks anywhere in `src/mcp/`).
- Tool calls are recorded per turn in `ChatContainer` and written as the `[!info]` callout
  described above. Results aren't saved (`src/services/ChatHistory.ts:249-261`).

## 6. Settings shape

- Settings are stored in the plugin's `data.json` with Obsidian's `loadData` / `saveData`
  (`src/main.ts:1478-1480`, `:1529`), merged with defaults (`src/main.ts:197`).
- **API keys are plain text in settings**: `claudeAPIKey`, `geminiAPIKey`, `mistralAPIKey`,
  `openAIAPIKey`, `claudeCodeOAuthToken`, and `linearWorkspaces[].apiKey`
  (`src/main.ts:94-99`). There's no keychain.
- Main groups (`LLMPluginSettings`, `src/main.ts:84-156`):
  - per-view settings for the modal, widget and FAB views (`ViewSettings`,
    `src/Types/types.ts:115-128`): model, endpoint, chat parameters, context settings and
    agent permission mode
  - chat history (`chatHistoryEnabled`, `chatHistoryFolder`)
  - provider hosts: `ollamaHost`, `lmStudioHost`
  - feature gates (`src/Types/types.ts:335-352`)
  - tool settings (`src/Types/types.ts:279-296`)
  - `rootVaultFolder`
  - `agentsFilePath` (default `AI/AGENTS.md`, injected into every chat, `src/main.ts:296`)
  - settings for RAG, memory, projects, assistants, MCP server, Whisper and loops
- There's no per-chat system prompt field. System context comes from:
  - assistants (`src/Types/types.ts:220-244`)
  - project instructions (`src/Types/types.ts:210-212`)
  - the agents file (`src/main.ts:296`)
  - skills (`src/Skills/SkillRegistry.ts`, `src/Types/types.ts:168-175`)

## 7. UI framework

- There's no UI framework: no React, Svelte, Vue or Preact in `package.json` dependencies or
  under `src/`. The UI is built with Obsidian's DOM helpers (`createEl`, `createDiv`), with about
  330 calls under `src/`. For example, `ChatContainer` holds raw `HTMLElement` fields
  (`src/Plugin/Components/ChatContainer.ts:110`).
- The bundler is esbuild (`esbuild.config.mjs`, `package.json` scripts). Tests are
  WebdriverIO end-to-end tests against a real Obsidian (`wdio.conf.mts`, `test/specs/`). There
  are no unit tests.

## 8. Consequences for the shared format (input to 0.3)

These follow directly from the findings above:

1. Keep the plugin's layout as the baseline: the frontmatter fields, `## User` and
   `## Assistant`, and the `[!note]`, `[!tip]` and `[!info]` callouts. Old files must load
   unchanged.
2. New metadata will be lost on any plugin save until the plugin preserves unknown frontmatter
   keys (`src/services/ChatHistory.ts:154-186`). This is a **required plugin change**.
3. Branching, full tool results, per-message provider, attachments and a permission mode need
   new syntax. The plugin's parser must ignore it, or at least not damage it, when it reads the
   file. Today, any extra callout or block inside an assistant section is kept as message text
   (`src/services/ChatHistory.ts:294-307`).
4. Message content containing `## User` or `## Assistant` at the end of any line breaks parsing
   (`src/services/ChatHistory.ts:286`). The spec needs an escaping rule.
5. The plugin has no chat ID, no file watcher, and no conflict check on save. Two-way safety
   needs plugin changes as well (sections 1 and 4 above).
