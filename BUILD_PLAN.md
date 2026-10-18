# Build Plan: Local-First AI Chat App

This file is the single source of truth for building the app. It is written to be run in a loop: each iteration picks ONE unchecked task, finishes it, verifies it, records it, and stops.

## 1. Loop protocol (read this first, every iteration)

1. Read this file, `PROGRESS.md`, and `BLOCKED.md` (create the last two if missing).
2. If `BLOCKED.md` has an unresolved entry, STOP and tell the user. Do not work around it.
3. Pick the first unchecked task (`- [ ]`) in the lowest-numbered phase whose earlier tasks are all checked.
4. Do only that task. If it is too big for one iteration, split it into sub-tasks in this file, then do the first.
5. Run the task's Verify step. Run the full test suite and linter for any package you touched.
6. If verification passes: tick the box, append one line to `PROGRESS.md` (date, task id, what changed, anything surprising), and commit with a message that starts with the task id.
7. If verification fails twice in a row on the same task: write what you tried and what you need to `BLOCKED.md` and STOP.
8. Stop after one task. Do not start the next one in the same iteration.

### Always-on rules

- Never run tests, shell tools, or write operations against the user's real Obsidian vault. Use the fixture vault in `fixtures/vault/` only.
- Never commit API keys, tokens, or personal paths. No hard-coded user paths anywhere.
- Never weaken a hard limit (section 3) to make a test pass.
- Prefer small, boring, well-tested code over clever code. Add tests alongside every feature.
- All colors, fonts, spacing, radii and shadows come from design tokens (Phase 2). No raw values in components.
- Keep the code publishable: MIT license, no secrets, clear README, safe defaults (Manual permission mode).
- Do not invent facts about the Obsidian plugin. Read its source (Phase 0) and cite file paths in the spec.
- If a decision marked DECIDE is reached, make the choice, write the reasoning in `docs/decisions.md`, and continue. Only stop for things listed under "Human checkpoints".

## 2. Product summary

A desktop AI chat app (Mac and Linux, Tauri) similar to Claude Desktop. Local-first: chats are plain markdown files, no database. It has its own chat folder and can also use chat folders inside an Obsidian vault. It shares one chat file format and one provider code package with the maintainer's Obsidian LLM plugin, and both projects are updated together. The AI can use tools: vault tools, MCP servers, and shell, gated by permission modes.

Platforms: macOS and Linux only for v1 (no Windows, no mobile app; the Obsidian plugin covers mobile via the shared format). Release: built for the author first, kept clean to publish later (MIT).

## 3. Hard limits (enforced in the Rust backend, in every mode including Bypass and Auto)

- File access only inside approved folders (the app's chat folder(s), approved vault folder(s), and any folder the user explicitly adds in settings).
- Never read or write `.obsidian/` inside a vault.
- Never access the OS keychain except through the app's own key-storage module.
- Path traversal (`..`), symlinks that escape approved folders, and absolute paths outside approved folders are rejected.
- The UI can never override these. Every tool call passes through the Rust permission gate.
- Each limit has a test that tries to break it.

## 4. Decisions already made

- Build from scratch with Tauri (Rust backend, TypeScript frontend). Borrow ideas from Odysseus (MIT) and Asyar (core is GPL-3.0: learn from its design, do NOT copy its core code).
- Storage: markdown files, no database. Multiple chat "libraries" (folders); the app lists chats from all of them with a label showing which library each is in. Chats have a unique ID in frontmatter so renames and moves are tracked. Both app and plugin watch files and re-read before saving to avoid overwrite conflicts.
- App and plugin must read and write the SAME chat format (two-way compatible). Format is defined once in a spec and implemented once in a shared package.
- Providers: OpenAI, Anthropic, Google, Mistral, Ollama, GPT4All (matching the plugin) plus a generic OpenAI-compatible provider (base URL, key, model), which covers DeepInfra (`https://api.deepinfra.com/v1/openai`) and similar. API keys live in the OS keychain. DeepInfra is not 100% OpenAI-compatible, so test tool calling and image input per provider.
- Tools: built-in vault tools (list, read, search, create, edit, move, delete), MCP servers (auto-import existing configs where possible), and shell execution.
- Permission modes, set per chat, default Manual:
  - Manual: ask before every write, delete, or shell command.
  - Accept edits: file edits inside approved folders are automatic; deletes and shell still ask.
  - Plan: read and search only; the AI proposes a plan; nothing changes until the user approves and switches mode.
  - Bypass: everything allowed without asking, behind a warning, with a persistent on-screen indicator. Hard limits still apply.
  - Auto: fixed rules first (reads and searches in approved folders allowed; hard limits always blocked), then an AI reviewer for gray areas returning allow, ask, or deny. After 3 consecutive denials or 20 total in a session, fall back to Manual. The reviewer also screens tool results for prompt injection before they reach the main model.
- Features for v1: attachments (files and images), system prompts (per chat and default), projects, chat search, rich rendering (markdown, syntax-highlighted code, optionally math and diagrams), model switching mid-chat, edit and regenerate with branching.
- Design: functional first, designed later. Use design tokens from the start so restyling is cheap.
- Secret redaction: before sending messages to a provider, replace recognizable secrets (API keys, tokens, private keys) with placeholders; user can disable per category.

## 5. Repository layout (DECIDE in Phase 0 if a better layout fits)

Monorepo (pnpm workspaces):

- `packages/chat-format/` parse and serialize chat markdown; the spec lives in `docs/chat-format.md`. No UI, no Tauri dependencies.
- `packages/providers/` provider adapters, streaming, tool-call translation. No UI, no Tauri dependencies.
- `apps/desktop/` the Tauri app (`src-tauri/` Rust, frontend in TypeScript).
- `fixtures/vault/` a fake Obsidian vault with notes, wikilinks, frontmatter, and a `.obsidian/` folder (for tests).
- `docs/` spec, decisions, architecture notes.

The packages must be usable by the Obsidian plugin repo too (publish to a private registry, git submodule, or workspace link: DECIDE in Phase 0 and document it).

## 6. Phases and tasks

Every task has an acceptance check. "Tests" means automated tests that run with one command.

### Phase 0: Discovery and setup

- [x] 0.1 Create the monorepo, MIT license, README stub, lint and format config, test runner, and CI-ready scripts (`pnpm test`, `pnpm lint`, `pnpm build`). Verify: all three commands run and pass on an empty project.
- [x] 0.2 Read the Obsidian LLM plugin source (repo: eharris128/Obsidian-LLM-Plugin, or the local checkout if provided). Write `docs/plugin-findings.md`: how chats are stored (folder, filenames, frontmatter, message layout), how providers are called, settings shape, which UI framework it uses, how it handles streaming and tool calls. Cite file paths. Verify: every claim has a file path.
- [x] 0.3 Write `docs/chat-format.md`: the shared chat file spec, based on the plugin's real format, extended with: unique chat ID, model and provider per message, permission mode, project reference, branching, attachments, tool calls and tool results. Include 3 complete example files. DECIDE how branching is represented (branches inside one file vs. linked files) and how projects are represented; explain the choice in `docs/decisions.md`. Rule: a chat saved by the old plugin must still open in the new app, and the plugin must still open new files (unknown fields are ignored, not errors). Verify: spec reviewed against plugin findings for compatibility, listing any plugin changes required.
- [x] 0.4 DECIDE the frontend framework (prefer whatever the plugin already uses so UI pieces can be shared), the package-sharing method with the plugin repo, and the Rust crates for keychain, file watching, and process spawning. Record in `docs/decisions.md`.
- [x] 0.5 Build `fixtures/vault/`. Verify: a script validates the fixture structure.
- **Human checkpoint A:** the user reviews `docs/chat-format.md` and `docs/decisions.md` before Phase 1. Write `BLOCKED.md` with "Awaiting approval of format spec" and STOP.

### Phase 1: Shared packages

- [x] 1.1 `chat-format`: parser and serializer that round-trip every example in the spec byte-for-byte where possible. Tests include malformed files, unknown fields, and very long chats.
  - [x] 1.1a Package scaffold (`@local-chat/chat-format`, Node-free, built with `tsc`) plus the frontmatter parser and serializer: known keys in canonical order and quoting, unknown keys kept verbatim, clear errors for malformed frontmatter. Verify: frontmatter of every spec example round-trips byte for byte; tests for unknown keys, malformed YAML, duplicate keys and odd values.
  - [x] 1.1b Body parser and serializer: selected-text quote, `## User`/`## Assistant` messages, §3.1 escaping, `chat:msg` metadata comments, version 0 `[!note]`/`[!tip]`/`[!info]` callouts, and CRLF input. Verify: tests for each, including version 0 files from `fixtures/vault/`.
  - [x] 1.1c `[!tool]` and `[!attachment]` callouts, plus the top-level `parseChat`/`serializeChat`. Verify: all 3 spec examples round-trip byte for byte; tests for malformed files, unknown fields and a very long chat (10,000 messages).
- [x] 1.2 `chat-format`: compatibility tests using real chat files saved by the current plugin (copy samples into `packages/chat-format/test/legacy/`). Verify: all legacy samples load.
- [x] 1.3 `providers`: common interface (send messages, stream tokens, cancel, list models, tool-call support flag, error types). Include a mock provider for tests.
- [x] 1.4 `providers`: OpenAI-compatible adapter (covers OpenAI, Mistral, DeepInfra, OpenRouter, LM Studio). Tests use recorded fixtures, no real network.
- [x] 1.5 `providers`: Anthropic adapter, including streaming and tool use.
- [x] 1.6 `providers`: Google, Ollama, and GPT4All adapters.
- [x] 1.7 `providers`: secret redaction module (API keys, tokens, JWTs, private keys, card numbers) with tests for false positives on normal prose.
- **Human checkpoint B:** none needed unless real API keys are required for live tests. Live tests are optional, run only when `LIVE_TESTS=1` and keys are present in the environment.

### Phase 2: App skeleton

- [x] 2.1 Tauri app that launches on macOS and Linux with an empty window. Verify: `pnpm tauri dev` starts; a build script produces a Mac bundle and a Linux AppImage in CI config (no need to run both locally).
- [x] 2.2 Design tokens (colors, type scale, spacing, radii, shadows, light and dark) in one file, and a tiny style guide page that renders them. No raw values elsewhere (add a lint rule).
- [x] 2.3 App layout shell: sidebar, main chat area, input box, settings route. Plain and functional.
- [x] 2.4 Settings storage (non-secret) in a config file, plus keychain-backed secret storage in Rust (macOS Keychain, Linux Secret Service). If no Secret Service on Linux, fall back to a 0600 file and show a visible warning. Tests for both paths.
- [x] 2.5 Rust-side path guard implementing section 3, with tests that attempt `..`, symlink escape, `.obsidian/`, and absolute paths.

### Phase 3: Core chat (file-based)

- [x] 3.1 Libraries: settings UI to add, remove, and label chat folders. Sidebar lists chats from all libraries with the label.
- [x] 3.2 Create, open, rename, move (between libraries), and delete chats as markdown files using `chat-format`. Delete requires confirmation. Tests against a temp directory.
  - [x] 3.2a Rust chat file commands (read, write, create with a unique name, rename, move between libraries with attachments, delete into the library's `.trash` folder), all through the path guard, plus a TypeScript chat service that reads and writes with `chat-format`. Verify: Rust tests against temp folders; TS tests with mocked IPC.
  - [x] 3.2b UI: open and show a chat from the sidebar; create the file on the first message; rename (title and file name), move to another library, and delete with a confirmation. Verify: component tests and a check in the running app.
- [x] 3.3 File watching: external edits (from Obsidian or the plugin) update the open chat; saving re-reads the file first and handles conflicts without data loss. Tests simulate concurrent edits.
  - [x] 3.3a Rust: a watcher on every library (`notify` + debouncer) that emits chat-file change events, and conditional writes using a content version token, so a save is refused with the current disk text when the file changed or vanished. Verify: tests, including a real watcher on a temp folder and concurrent external edits.
  - [x] 3.3b TypeScript: a chat-format-aware three-way merge (by message id and frontmatter field; restores v1 keys an older plugin dropped; a conflict copy when both sides changed the same thing), save-with-retry on conflict, and live reload of the open chat on external changes. Verify: merge tests simulating concurrent edits, and component tests with mocked events.
- [x] 3.4 Streaming chat with one provider end to end (use the OpenAI-compatible adapter), with cancel. Chat saves to its file as it streams and recovers from a crash mid-stream.
  - [x] 3.4a Rust: a provider registry in settings (id, preset, base URL; key in the secret store) and a streaming HTTP command over a Tauri channel, with cancel. Rust attaches the key, only for requests to that provider's base URL (the webview supplies a path, never a host). Verify: tests against a fake local HTTP server (streaming, key injection, refused paths, cancel, errors).
  - [x] 3.4b Frontend: a fetch that goes through the Rust command; streaming an assistant reply into the chat file with periodic merge-safe saves (`status: streaming`, then complete, cancelled or error); a stop button; chats that crashed mid-stream show the reply as interrupted and don't send it again. Verify: tests with a mocked channel and the mock provider.
- [x] 3.5 Rich rendering: markdown, code blocks with syntax highlighting, copy buttons. Math and diagrams behind a setting.
  - [x] 3.5a Markdown for assistant messages (no raw HTML, sanitized output, no remote images, links never navigate the app window), code blocks with syntax highlighting coloured from design tokens, and copy buttons. Verify: render tests including hostile input (script tags, `javascript:` links, event attributes, remote images), and the streaming view still updates.
  - [x] 3.5b Math (KaTeX) and diagrams (Mermaid), each behind a setting and off by default, loaded only when on. Verify: render tests with the setting on and off; a broken diagram shows its source and an error instead of breaking the message.
- [x] 3.6 Provider settings UI for all providers plus the generic OpenAI-compatible one (base URL, key, model list fetched from `/models` when supported). Keys go to the keychain only.
  - [x] 3.6a Rust: commands to add, edit and remove providers (preset, label, base URL, default model), validated in Rust (known preset, https except localhost, no credentials in the URL). A provider's key is deleted when the provider is removed or when its effective base URL changes, so a key never goes to a host it wasn't entered for. TS wrappers with an in-memory fallback. Verify: Rust tests (validation, key cleared on a host change and kept otherwise, removal) and wrapper tests.
  - [x] 3.6b Settings › Providers screen: list, add, edit and remove providers; enter, replace or remove a key (shown only as set or not set); fetch the model list from `/models` through Rust for OpenAI-compatible presets, otherwise type a model id; pick the default model. Verify: component tests with mocked IPC (add with key, edit that clears the key, remove, model list, errors).
  - [x] 3.6c Anthropic and Gemini adapters through Rust (with D11's refusal fallbacks working on the `rust://` base), including their model lists. Verify: an adapter round trip per preset family with the mocked channel.

### Phase 4: Chat features

- [x] 4.1 Model and provider switching mid-chat; each message records which model produced it.
- [x] 4.2 System prompts: default plus per-chat override, stored in the chat file.
- [x] 4.3 Attachments: files and images, size limits, stored per the spec, only sent to providers that support them.
  - [x] 4.3a Rust: add attachments to a chat from the native file picker (the webview never names a source path) or from pasted bytes, copied into `attachments/<chat id>/` next to the chat with `-2` on clashes; safe file names; MIME type from the extension, checked against the file's first bytes for images; size limits per file and per message; read an attachment back (base64) for sending, only from that chat's attachments folder. Verify: Rust tests (copy and naming, clashes, limits, MIME sniffing, refused paths such as `..`, other chats' folders and `.obsidian`, read-back).
  - [x] 4.3b Frontend: attach button and paste in the composer, attachment chips before sending, the `[!attachment]` callout written per the spec, attachments shown in messages, images sent only to models that take images and text files sent as text, with a clear notice otherwise. Verify: component and request tests with the mock provider.
- [x] 4.4 Chat search across all libraries (full text, filter by library, project, date). Index must update on file changes.
  - [x] 4.4a Rust: an in-memory full-text index of every chat in every library (title and message text, without metadata comments), built on first search and kept current from the file watcher (changed, removed, libraries added or removed); a search command with all-terms matching, quoted phrases, case-insensitive, filters by library, project id and date range, ranked results with snippets. Verify: Rust tests (matching, phrases, filters, ranking, snippets, non-ASCII text, updates and removals, files that aren't chats, large files skipped).
  - [x] 4.4b Search UI: a search box in the sidebar with library, project and date filters; results with title, library, date and a highlighted snippet; opening a result opens the chat; results refresh when chats change. Verify: component tests with mocked IPC.
- [x] 4.5 Edit a message and regenerate; branching per the spec, with a branch switcher in the UI. Tests ensure branches survive save and reload and still open in the old plugin (or are ignored safely).
  - [x] 4.5a Branch logic: build a branch chat for "regenerate assistant message X" and "edit user message U" per chat-format.md §6 (copied messages keep their ids, `branch: {root, parent, at}`, edited message gets a new id and `edited-from`), write it next to the parent as `<slug>-branch-<n>.md`, and work out where the chats of a thread diverge (for the switcher). Verify: tests for both operations, naming, branching from a branch, a parent without an id, save and reload, divergence points, and that the branch file loads in the ported plugin parser.
  - [x] 4.5b UI: edit (inline) on user messages and regenerate on assistant messages, each creating a branch, opening it and streaming the new reply; a "‹ 2 / 3 ›" switcher at each message where the thread's chats diverge. Verify: component tests with the mock provider.
- [x] 4.6 Secret redaction wired into every provider call, with a visible indicator and a per-category setting.

### Phase 5: Tool loop and permissions

- [x] 5.1 Tool-calling loop (model requests tool, app checks permission, runs it, returns result, repeats) with a step limit and cancel. Tool calls and results display in the chat and are saved per the spec.
- [x] 5.2 Permission gate in Rust: every tool call goes through it. Implement Manual mode first, with an approval prompt showing exactly what will happen. Test that denying works and that hard limits cannot be bypassed.
  - [x] 5.2a Rust gate: a tool registry (each tool declares whether it reads, writes or executes, and describes exactly what a call will do, including every path it touches); the decision (hard limits first, in every mode, then the mode); Manual mode; approvals held in Rust and answered by request id; cancel; commands and an approval event. Verify: Rust tests with test tools (read runs, write asks, approve, deny, cancel, unknown tool, bad input, hard limits blocked in every mode without asking).
  - [x] 5.2b Frontend: a `ToolHost` backed by the Rust gate, the approval prompt in the chat (what will happen, Allow / Deny), wired into replies. Verify: component tests with mocked IPC (allow, deny, a call blocked by a hard limit, cancel while waiting).
- [x] 5.3 Vault tools (list, read, search, create, edit, move, delete) in Rust, scoped to approved folders. Understand wikilinks and frontmatter; skip `.obsidian/`. All tests use `fixtures/vault/`.
  - [x] 5.3a Read tools: `list_notes`, `read_note` (by path or wikilink name, with its links resolved and its tags from frontmatter and text) and `search_notes` (words, phrases, `#tags`), all through the gate as reads, skipping dot folders. Verify: Rust tests on a copy of `fixtures/vault/` (including that the `.obsidian` canary never appears in any result).
  - [x] 5.3b Write tools: `create_note`, `edit_note` (exact find-and-replace or append, shown as a diff in the approval), `move_note` and `delete_note` (to the library's `.trash`), through the gate as writes. Verify: Rust tests on a copy of `fixtures/vault/` (approval shows the change, nothing changes before Allow, hard limits, no overwrite).
- [x] 5.4 Per-chat mode selector (dropdown, number-key shortcuts) with modes Manual, Accept edits, Plan, Bypass. Plan mode: read-only tools only, plus an approve-plan step. Bypass: warning dialog and a persistent indicator. Tests for each mode's allow and ask matrix.
  - [x] 5.4a Rust: the allow / ask / deny matrix for Manual, Accept edits, Plan and Bypass (hard limits still first), and Bypass only for a chat the user confirmed in a native dialog this session (D5), so a chat file or the webview alone can't turn it on. Verify: a matrix test over every mode and tool kind, plus Bypass unconfirmed, confirmed and revoked.
  - [x] 5.4b UI: the mode dropdown with Alt+1…4 shortcuts, Plan's "Approve plan" step, the Bypass warning (Rust's native dialog) and a persistent indicator while Bypass is on. Verify: component tests with mocked IPC.
- [x] 5.5 Shell tool: runs only after permission per the mode, working directory inside approved folders, timeout, output size cap, cancel. Never runs in tests outside a temp directory.
- [x] 5.6 Mode is stored per chat in the file and restored on open; Manual is the default for new chats and for any chat that lacks the field.

### Phase 6: MCP

- [x] 6.1 MCP client: add servers manually in settings (command and arguments, or URL with headers); tools appear in the tool loop and go through the permission gate.
  - [x] 6.1a Rust, stdio servers: add, edit, remove and enable servers by command and arguments (environment values kept in the secret store, never in settings.json; servers change only through these commands), connect at startup and on change, list their tools, and expose each as an execute tool (`mcp__<server>__<tool>`) through the gate, with a time limit and cancel. Verify: Rust tests against a fake MCP server built from `examples/` (listing, calling, a tool error, cancel, a crashed server, env kept out of settings).
  - [x] 6.1b Streamable HTTP servers: URL and headers (header values in the secret store), https except localhost, same gate path. Verify: Rust tests against a local fake HTTP MCP server.
  - [x] 6.1c Settings › MCP: list servers with status and tools, add and edit (command, arguments, environment, or URL and headers), enable, remove, reconnect. Verify: component tests with mocked IPC.
- [x] 6.2 Auto-import MCP server configs from Claude Desktop and similar tools, with a confirmation screen before enabling anything.
  - [x] 6.2a Rust: find MCP servers in the known config files of Claude Desktop, Claude Code, Cursor, Windsurf and VS Code (JSON with comments allowed), check each like a manually added one, mark ones already added or unsupported, and import only the ones the user picks. Environment and header values stay in Rust (held from the scan, then put in the secret store), never sent to the webview. Verify: Rust tests with a fake home folder (every source format, broken files, duplicates, unsupported transports, import of a chosen subset, values not in the scan result).
  - [x] 6.2b The confirmation screen in Settings › MCP: "Find servers from other apps", the list with source, exact command or URL and variable names, nothing selected by default, and "Add selected". Verify: component tests with mocked IPC.
- [x] 6.3 Per-server and per-tool enable toggles; first-use permission prompt for write or execute tools even in Accept edits.
  - [x] 6.3a Rust: per-tool off switches for MCP servers (an off tool isn't offered and is refused if called), and Accept edits asking the first time each MCP tool is used, with an "always allow this tool in Accept edits" answer that is saved per tool and can be taken back. Manual still asks every time, Plan still refuses, the shell is never trusted this way. Verify: Rust tests (off tools hidden and refused, first use asks, always-allow stops the asking only in Accept edits and only for that tool, revoking brings it back, the setting survives a reconnect).
  - [x] 6.3b UI: per-tool switches and "always allowed" marks in Settings › MCP, and the extra answer in the approval prompt. Verify: component tests with mocked IPC.

### Phase 7: Auto mode

- [x] 7.1 Rules engine: allow reads and searches in approved folders; always block hard-limit violations; mark everything else as "needs review". Pure function with a big table of tests.
- [x] 7.2 AI reviewer: a separate model call (user picks which model in settings) that sees the recent conversation plus the proposed action and returns allow, ask, or deny with a short reason. Tests with mocked reviewers covering malformed output (treat as "ask").
  - [x] 7.2a The reviewer itself (`lib/reviewer.ts`): builds the review request (the last few messages, the exact action, why it needs review; untrusted text fenced), reads the answer strictly (one JSON object with a known decision and a reason, else "ask"), and turns every failure (error, timeout, refusal, cut-off, tool call) into "ask". Verify: unit tests with mocked reviewers.
  - [x] 7.2b Rust: in Auto, a call the rules engine marks "needs review" is held and sent to the app as a review request; `answer_tool_review` settles only a call waiting on review (never an approval prompt, and approval answers never settle a review); allow runs it, deny refuses it with the reviewer's reason, ask shows the normal prompt with the reviewer's reason; cancel works while waiting. Reads and hard-limit blocks never reach the reviewer; other modes never use it. Verify: Rust tests.
  - [x] 7.2c App: pick the reviewer model in Settings › Permissions; the app answers review requests by running the reviewer (7.2a) with the recent conversation, and answers ask when no reviewer is picked; the approval prompt shows the reviewer's reason. Verify: component tests with mocked IPC and a mocked reviewer.
- [x] 7.3 Prompt-injection screen on tool results (web content, file contents) before they reach the main model; suspicious results are flagged and the action requires approval.
  - [x] 7.3a The screen itself (`lib/injection.ts`): fixed patterns (overrides, fake system messages and template tokens, role changes, hidden characters as strong signals; talking to the AI, tool or command requests, sending data out, hiding things from the user as weak ones; one strong or two weak flag), then the reviewer model when one is picked, read strictly (anything but a clean "no" flags; errors and timeouts flag). Verify: a big table of injections and ordinary notes, and mocked models.
  - [x] 7.3b Wire it in: in Auto, every successful tool result is screened before the main model sees it; a flagged result is held, shown to the user with why, and reaches the model only if they allow it (else the model is told it was withheld); after a flag, the rest of that reply runs as Manual. The tool part records the flag. Verify: component tests with mocked IPC and a mocked reviewer.
- [x] 7.4 Fallback: 3 consecutive or 20 total denials switches the chat to Manual and tells the user. Show the reviewer's reason in the UI for each decision.
  - [x] 7.4a Rust: count the reviewer's denials per chat this session (an allow ends a run, an ask doesn't count); the 3rd in a row or the 20th in all switches the chat to Manual in Rust (an Auto request is then decided as Manual) and marks that outcome `fallback`; `resume_auto` (the user choosing Auto again) starts a fresh run, keeping the session total. Every reviewed outcome carries the reviewer's verdict and reason. Verify: Rust tests.
  - [x] 7.4b UI: on a `fallback` outcome the chat switches its mode picker to Manual and says why; choosing Auto again calls `resume_auto`; each tool call in the chat shows the reviewer's verdict and reason, also saved in the tool part. Verify: component tests with mocked IPC.

### Phase 8: Projects

- [x] 8.1 Project model per the spec: name, shared instructions, reference files, member chats. Stored as files; works in either library.
  - [x] 8.1a The model, in the shared `chat-format` package (`project.ts`): read and write `PROJECT.md` (name, description, id, reference files, created, shared instructions), keeping unknown keys, comments and unchanged values byte for byte, and writing only what the plugin's line-based reader understands (one-line name and description, block lists); the plugin's folder slug; finding a path's project folder; matching a chat to a project (by `project-id`, else by folder, else by an unambiguous name). Verify: unit tests with the fixture project and the plugin's own template and reader.
  - [x] 8.1b Rust: find every project in every library (`…/Projects/<slug>/PROJECT.md`, at any depth, hidden folders skipped), read and write `PROJECT.md` through the path guard, create a project folder (`<library>/Projects/<slug>/` with `chats/`, a free slug, an id), and add an id to a plugin project the first time it changes; the app's backend wrappers. Verify: Rust tests on a copy of the fixture vault.
- [x] 8.2 UI: create projects, add chats, edit shared instructions, attach reference files that are included in every chat in the project.
  - [x] 8.2a Every reply in a project chat gets the project's shared instructions and reference files before the chat's own system prompt, in the plugin's blocks ("# Project Instructions: …", "# Pinned Project Notes"), read fresh for each reply; reference files are read-only through the path guard (text only, cut at 100 KB, hidden files refused); unreadable files and a missing project are reported. Verify: Rust and unit tests, component tests with mocked IPC.
  - [x] 8.2b Projects page (`#/projects`, linked from the sidebar): every project in every library with its library; create one in a chosen library's projects folder; edit its name, description and shared instructions (version-checked saves; a change made outside reloads with a notice); add reference files picked from the project's library notes (dot folders never listed) and remove them. Verify: component tests with mocked IPC.
  - [x] 8.2c Chats in projects: a project's page lists its chats and starts a new one (saved in its `chats/` folder with `project-id` and `project`); the chat view shows its project and can add the chat to a project or take it out (sets or clears `project-id` and `project`). Verify: component tests with mocked IPC.
- [x] 8.3 Search and sidebar grouping by project.

### Phase 9: Plugin integration and release readiness

- [x] 9.1 Document exactly what must change in the Obsidian plugin to adopt `chat-format` and `providers` (list files and functions). Do NOT modify the plugin repo unless the user provides a checkout and asks.
- [ ] 9.2 Two-way test: chats created by the app open and continue in the plugin, and vice versa. Needs the plugin built locally (Human checkpoint C). **Deferred (2026-10-18): the user chose to skip it for now; skip this task until they ask for it. See BLOCKED.md.**
- [ ] 9.3 Linux pass: test on X11 and Wayland, check keychain fallback, AppImage runs. Needs a Linux machine (Human checkpoint D). **Deferred (2026-10-18): the user will work on the Linux version later; skip this task until they ask for it. See BLOCKED.md.**
- [ ] 9.4 Security review pass: re-run all hard-limit tests, check that no secrets reach logs, confirm Manual is the default everywhere, confirm Bypass shows its warning.
- [ ] 9.5 README, install instructions for Mac and Linux, and a short "how permissions work" doc.
- [ ] 9.6 Design pass preparation: list every screen, and confirm every style value comes from tokens so the design can be redone in Figma without touching logic.

## 7. Human checkpoints (the loop must stop here and write `BLOCKED.md`)

- A: approve the chat format spec and decisions (after 0.5).
- C: plugin built locally for compatibility testing (before 9.2).
- D: a Linux machine available for testing (before 9.3).
- Any time live API keys are needed, a task would delete or overwrite the user's real files, or a hard limit seems to conflict with a requirement.
- The visual design is intentionally left until after the features work; do not stop for it.

## 8. Definition of done for v1

All boxes ticked; `pnpm test`, `pnpm lint`, and `pnpm build` pass; hard-limit tests pass; a chat made in the app opens in the plugin and the reverse; the app runs on Mac and Linux; Manual is the default mode; no secrets or personal paths in the repository.
