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

**Update (0.1.4):** Auto you choose yourself is remembered across restarts in the app's own
storage on this Mac, keyed by chat, which tools and other apps can't write. The file still can't
turn Auto on by itself. Bypass still needs confirming every session.

## D6 — Tool results are stored, capped and redacted (task 0.3, 2026-10-16)

**Decision:** store the full input and result of each tool call. Results are capped at 64 KiB
and stored after secret redaction. Binary results are saved as attachments.

**Why:** regenerating a reply, branching and reviewing what the AI did all need the results,
and the plugin saves none of them today. The cap keeps files and model context bounded.
Redacting before storing means a secret that never reached the provider isn't kept on disk
either.

## D7 — Frontend framework: Svelte 5 with Vite (task 0.4, 2026-10-16)

**Decision:** the desktop frontend uses Svelte 5 (`svelte` 5.57) with Vite 8 and TypeScript.
Tauri uses `@tauri-apps/cli` and `@tauri-apps/api` 2.12.

**Starting point:** the build plan prefers whatever the plugin uses, so UI pieces can be shared.
The plugin uses **no** framework: it builds its UI with Obsidian's DOM helpers (`createEl`,
`createDiv`) (`plugin-findings.md` §7). Those helpers are Obsidian-only, so there's no plugin UI
code to reuse.

**Options considered:**

1. _Plain TypeScript DOM, like the plugin._ It has no runtime, and in theory anything could be
   shared. But a chat app with streaming, branch switching, approval prompts and settings forms
   would mean hand-written state handling everywhere, the opposite of "small, boring code".
2. _React._ It has the biggest ecosystem, but the largest runtime, and putting React components
   inside an Obsidian view is clumsy. The plugin would also have to ship React.
3. _Svelte 5_ (chosen). It compiles to small plain-JS components with a tiny runtime. It's widely
   used in Obsidian plugins, a compiled component can be mounted into any DOM element with
   `mount()`, so a later shared `packages/ui` could be used in the plugin too. It's one of
   Tauri's official templates, and runes keep state handling explicit.
4. _Solid._ It's similar to Svelte, but used less in Obsidian plugins and in Tauri examples.

**Rules that come with it:**

- Components get colours, fonts, spacing, radii and shadows only from design tokens (Phase 2.2).
- Logic that isn't about display lives in plain TypeScript modules, not in `.svelte` files, so it
  can be tested without a DOM and reused.

## D8 — Sharing packages with the plugin: git submodule plus `file:` dependency (task 0.4, 2026-10-16)

**Decision:** while the projects are developed together, the plugin repo adds this repo as a git
submodule (for example at `vendor/local-chat-app`, pinned to a commit). It then depends on the
packages with npm `file:` dependencies:

```json
"@local-chat/chat-format": "file:vendor/local-chat-app/packages/chat-format",
"@local-chat/providers": "file:vendor/local-chat-app/packages/providers"
```

The plugin build first runs `npm --prefix vendor/local-chat-app/packages/<pkg> run build`. Its
esbuild then bundles the packages' `dist/` output into `main.js`, as with any other dependency.
When the app is published, the packages go to the public npm registry under the same names. The
plugin then swaps `file:` for a version range, and nothing else changes.

**Options considered:**

1. _A private registry_ (for example GitHub Packages). It needs auth tokens on every machine and
   in CI, which is overhead for a single-author project and a place where secrets can leak.
2. _Workspace link_ (`npm link` or `pnpm link`). It's fast for local work but not reproducible:
   the plugin builds against whatever is checked out in another folder, and CI can't do that.
3. _Git dependency on a subfolder._ npm (which the plugin uses, per its `package-lock.json`)
   can't install a subfolder of a git repo.
4. _Submodule plus `file:`_ (chosen). It's reproducible, because the submodule commit pins the
   exact package version. It needs no registry and no tokens, works offline, and moving to npm
   later is a one-line change.

**Constraints on the packages, so they work in the plugin:**

- **No Node or Tauri APIs.** No `node:fs`, `Buffer` or `process`. The plugin also runs on
  Obsidian mobile, which has no Node. Use `TextEncoder`, `Uint8Array` and Web APIs.
- **`providers` takes its HTTP function as an argument** (a `fetch`-compatible function). The
  plugin can then pass a wrapper around Obsidian's `requestUrl` where CORS blocks `fetch`, and the
  app can pass its own HTTP layer (`plugin-findings.md` §3: the plugin uses both).
- **ESM output with type declarations, built with `tsc`.** The packages use no syntax newer than
  ES2022, because the plugin targets older Electron and mobile WebViews.
- **The packages don't use `vitest` or any test-only code at runtime.** They have no
  dependencies other than small, pure ones.

## D9 — Rust crates for keychain, file watching, process spawning and file access (task 0.4, 2026-10-16)

| Need                                 | Crate (version at decision time)                           | Why                                                                                                                                                                                                                                                                                                                                                                                              |
| ------------------------------------ | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Keychain API                         | `keyring-core` 1.0                                         | Since keyring 4, the API lives in `keyring-core` and each OS store is a separate crate. Its maintainers recommend depending on the core crate and only the stores you need.                                                                                                                                                                                                                      |
| macOS Keychain                       | `apple-native-keyring-store` 1.0                           | Native Keychain store, the same code the `keyring` crate uses on macOS.                                                                                                                                                                                                                                                                                                                          |
| Linux Secret Service                 | `zbus-secret-service-keyring-store` 1.0                    | Talks D-Bus through `zbus`, which is pure Rust. That means no `libdbus` development package at build time and an easier AppImage build. The `dbus-…` variant is the fallback if `zbus` causes problems.                                                                                                                                                                                          |
| Fallback secret file                 | our own code (no crate)                                    | Used when there's no Secret Service: a file created with mode `0600` through `std::os::unix::fs::OpenOptionsExt`, plus a warning shown in the UI (Phase 2.4).                                                                                                                                                                                                                                    |
| File watching                        | `notify` 8.2 + `notify-debouncer-full` 0.7                 | The standard Rust watcher, using FSEvents on macOS and inotify on Linux. The full debouncer joins rename pairs and handles the bursts of events editors produce on save (Obsidian writes files this way).                                                                                                                                                                                        |
| Process spawning (shell tool)        | `tokio::process` from `tokio` 1.53 (already used by Tauri) | Async spawn with `kill_on_drop` for cancel, timeouts through `tokio::time::timeout`, and a size cap applied while reading stdout and stderr.                                                                                                                                                                                                                                                     |
| Not used: `tauri-plugin-shell`       | —                                                          | It lets the **frontend** start processes. The build plan says the UI can never get around the Rust permission gate, so the shell is reachable only through a Rust command that goes through the gate (Phase 5.2).                                                                                                                                                                                |
| Safe file access in approved folders | `cap-std` 4.0                                              | The path guard (Phase 2.5) does more than check strings. All file operations go through a `cap_std::fs::Dir` opened on each approved folder, which uses `openat`-style calls that refuse to resolve `..` or symlinks outside that folder. This also closes the check-then-use race that pure path checks leave. The `.obsidian/` rule and the list of approved folders are checked on top of it. |
| Native folder picker                 | `tauri-plugin-dialog` 2.8                                  | Used to pick library and vault folders in settings. The chosen path is only _proposed_ to Rust, which adds it to the approved list after the user confirms.                                                                                                                                                                                                                                      |
| Config file location                 | `dirs` 7.0                                                 | Finds the platform config directory (`~/Library/Application Support/…` or `$XDG_CONFIG_HOME/…`) without hard-coding user paths.                                                                                                                                                                                                                                                                  |

Exact versions are pinned in `Cargo.lock` when Phase 2.1 creates the Rust project. **Rust isn't
installed on the development machine yet** (PROGRESS, 0.1). Task 2.1 will stop with a
`BLOCKED.md` entry asking for `rustup` if it's still missing.

## D10 — Package names (task 0.4, 2026-10-16)

**Decision:** use `@local-chat/chat-format` and `@local-chat/providers`. Both are MIT and private
(`"private": true`) until publishing is decided.

**Why:** a scope keeps the names from clashing with existing npm packages. The names are
placeholders until the app has a final name, so renaming means changing only the scope.

## D11 — Anthropic adapter uses the official SDK; refusal fallbacks and prompt caching on by default (task 1.5, 2026-10-16)

**Decision:**

- The Anthropic adapter is built on `@anthropic-ai/sdk` (0.135). It isn't hand-written HTTP like
  the OpenAI-compatible adapter.
- The injected HTTP function is plugged in through the SDK's `fetch` option, so D8's transport rule
  still holds.
- By default, requests to `claude-fable-5-1`, `claude-opus-5-5`, `claude-opus-5` and
  `claude-sonnet-5-5` opt into **server-side refusal fallbacks** (`fallbacks: "default"`,
  beta `server-side-fallback-2026-07-01`). Every request also turns on **automatic prompt
  caching** (top-level `cache_control`). Both can be turned off per provider (`refusalFallbacks`,
  `promptCaching`). Fallbacks are never sent to a custom base URL.

**Why:**

- **The SDK.** It is Anthropic's supported client and runs in browsers and Electron with a custom
  fetch. The plugin already depends on it (plugin `package.json`), and its streaming and error
  types track API changes better than a hand-written parser would. This relaxes D8's "small
  dependencies" rule for this one package. The SDK doesn't use Node APIs, so the plugin's mobile
  build is unaffected.
- **Refusal fallbacks.** The newest models' safety classifiers can decline benign requests. With
  fallbacks, the request is re-run on Anthropic's recommended model instead of ending in a refusal.
  The switch is never silent: the adapter emits a `fallback` event and the actual `model`, so the
  chat file records which model answered (task 4.1). `collect()` drops thinking and tool calls from
  before the switch, as the API requires when echoing a mid-output fallback.
- **Prompt caching.** Chats resend the whole history every turn. Caching the prefix is the biggest
  cost saving and changes no behaviour.

Related neutral-interface additions:

- `thinking` blocks (signed, echoed back only to Anthropic)
- `model` and `fallback` stream events
- a `refusal` stop reason
- cache token counts in `usage`
- `invalidInput` on tool calls whose JSON is invalid (eager tool streaming can cut them off).
  The OpenAI-compatible adapter now reports these the same way instead of throwing.

## D12 — API keys never leave Rust; provider HTTP goes through Rust (task 2.4, 2026-10-17)

**Decision:**

- The secret store (`src-tauri/src/secrets.rs`) has commands to **set**, **check** and **delete**
  a key, but none to read one. Only Rust code calls `SecretStore::get`.
- Provider requests (task 3.4) will go through a Rust HTTP command that adds the key header itself.
  The `providers` package already takes an injected `fetch` (D8), so the frontend passes a fetch
  that calls Rust instead of the network.
- On Linux without a Secret Service, keys go to `secrets.json` (mode 0600, in a 0700 folder) and the
  Settings page shows a warning. A damaged key file is reported as an error, never treated as empty.

**Why:**

- A key the webview never sees can't leak through a compromised page, an injected script or a
  prompt-injected tool result.
- The app's CSP already blocks the webview from calling provider hosts (`connect-src`, task 2.1).
- This matches the build plan's hard limit that only the app's key-storage module touches the
  keychain.

## D13 — What Manual mode asks about (task 5.2, 2026-10-17)

**Decision:** in Manual mode, tools that only **read** inside approved folders (list, read,
search) run without asking. Every tool that **writes** (create, edit, move, delete) or
**executes** (shell, and MCP tools unless they are known to be read-only) asks first, every time,
with a prompt that shows exactly what will happen: the tool, each path it touches and, for
changes, what the change is. Hard limits (BUILD_PLAN §3) are checked before the mode and block a
call outright in every mode, including Bypass and Auto; a blocked call is never offered for
approval, so no click can override it.

**Why:** asking before every read makes a research question into a dozen clicks, which trains
people to approve without reading; that is worse for safety than not asking. A read can't change
anything and can't leave the approved folders (the path guard enforces that, not the mode), so
the prompts are kept for actions with consequences. Claude Code's default mode makes the same
split. Until Accept edits, Plan, Bypass and Auto are implemented (5.4, Phase 7), the gate treats
every mode as Manual, so asking for a mode it doesn't support yet can only make it stricter.

## D14 — The shell tool is off by default and always asks outside Bypass (task 5.5, 2026-10-17)

**Decision:** `run_command` is registered but not offered to the model until the user turns on
Settings › Integrations › "Let the assistant run shell commands" (it was Permissions until D24). It is an execute tool: Manual
and Accept edits ask every time, Plan refuses it, and only a Bypass the user confirmed this
session runs it unasked. Its working directory must be inside an approved library (checked by
the path guard, `.obsidian` and anything outside refused), it gets a clean environment (`PATH`,
`HOME`, `LANG`, `USER` and `TERM=dumb` only, so no API keys), a time limit (60 s by default, 600 s
at most), a 64 KiB output cap and cancel, and its whole process group is killed when it ends.

**Why:** a shell is not confined by its working directory: `cat ~/.ssh/id_rsa` works from any
folder. The hard limits (BUILD_PLAN §3) confine the app's own file access, and they can't confine
an arbitrary program short of an OS sandbox. So the protection for commands is the person: the
approval shows the exact command, and the tool is off unless they want it, like the plugin's
shell tool. An OS sandbox (`sandbox-exec` on macOS, Landlock or bubblewrap on Linux) that limits a
command's file access to the approved folders is a possible later step.

## D15 — MCP client uses the official Rust SDK, rmcp (task 6.1, 2026-10-17)

**Decision:** the MCP client is built on `rmcp` 3.5 (the official Rust SDK, Apache-2.0), with
only the `client` and transport features it needs. MCP servers are configured through checked
commands, like providers: settings.json holds the server's name, command, arguments and the
names of its environment variables, while the values (often tokens) go to the secret store.
Every MCP tool is an **execute** tool for the gate: it asks in Manual and Accept edits, is refused
in Plan, and runs unasked only in a confirmed Bypass. Tool annotations such as `readOnlyHint`
are ignored, because the MCP spec itself calls them untrusted hints; per-tool choices are the
user's (6.3).

**Why:** the protocol keeps moving (versions, pagination, multi-round results); the SDK tracks it,
so the app doesn't. A server is a program the user chose to run with their account's access,
like a shell command (D14), so the protection is the same: the user adds it on purpose, it gets a
clean environment plus only the variables they set, and every call is approved.

## D16 — Auto's reviewer runs in the app's front end, its verdict only settles a question (task 7.2, 2026-10-17)

**Decision:** the rules engine (`rules.rs`) runs in Rust inside the gate. A call it marks "needs
review" is held by Rust like an approval, and the front end runs the reviewer model through the
same provider adapters and Rust HTTP proxy as the chat (keys never leave Rust). The reviewer's
answer can only settle that one held call: allow runs it, deny refuses it with the reason, and
anything else, including a malformed or missing answer, becomes the normal approval prompt.

**Why:** the provider adapters (OpenAI-compatible, Anthropic, Google) live in the shared
TypeScript package; a second copy in Rust would drift. Letting the front end answer gives it no
new power: it can already answer approval prompts, and the hard limits are checked in Rust before
any review, so no reviewer answer can reach `.obsidian`, leave the approved folders or skip the
gate.

## D17 — Auto screens tool results; a flagged one waits for the user (task 7.3, 2026-10-18)

**Decision:** in Auto, every tool result with text (a note, a page, an MCP answer, a failed
program's output) is screened before the main model sees it: fixed patterns first, then the
reviewer model when one is picked. A flagged result is held and shown to the user with what was
found. It reaches the model only if they pass it on; otherwise the model is told it was withheld,
and the file marks it `withheld`, so continuing the chat later never sends it either. Either way,
the rest of that reply runs as Manual. Other modes don't screen: in Manual and Accept edits the
user approves each change themselves, and in Bypass they chose not to be asked.

**Why:** Auto is the one mode where a model, not the user, allows changes, so text that steers the
assistant is most dangerous there. Doubt flags (an unreadable check, an error, a timeout), because a
missed injection costs more than one extra question. Going Manual after a flag means one bad
result can't quietly drive the rest of the reply, even if the user lets it through.

## D18 — Widgets: sandboxed pages that read data through the gate (widgets, 2026-12-01)

**Decision:** extensions are **widgets**: a folder with a `widget.json` manifest and a web page
(HTML, JS, CSS) that the app shows in a panel. A widget can show things and ask the host for
data. It can't do anything else.

- **Where it runs.** In an `<iframe sandbox="allow-scripts">` with no `allow-same-origin`, so it
  has an opaque origin: no access to the app's DOM, storage, IPC or cookies. Its files are served
  by a Rust custom protocol (`widget://<id>/…`) with its own CSP (`default-src 'none'`, scripts and
  styles from itself only, no `connect-src`), so it has no network of its own. The app's CSP
  (`default-src 'self'`) blocks inline scripts, so a `srcdoc` iframe wouldn't work; the first
  prototype checks that the protocol and `frame-src` setup does.
- **What it can ask for.** One message API over `postMessage`, handled in a host component:
  `callTool(connection, tool, args)`, `theme` (the design tokens as CSS variables, so a widget
  matches light and dark), and `storage` (small per-widget JSON kept by the app).
- **How data is granted.** The manifest lists the MCP tools the widget uses
  (`"tools": [{"connection": "Task App", "tool": "list_projects"}]`, where `connection` is the
  connector's name in Settings › Connectors, or its id, in any case). Installing or enabling the
  widget shows that list, and the user approves it once. The grant is stored by the app per
  (widget, connection, tool), outside the widget's folder.
- **Where it's enforced.** In Rust, like every other permission (D12, `docs/permissions.md`): a new
  `widget_tool_call` command accepts only a (widget, tool) pair that is in the widget's manifest
  and was granted, and runs the tool through the gate (`Gate::call_granted`): MCP tools only,
  with the hard limits checked as for any call. Tokens stay in Rust. A widget never sees them.
  The page host learns which widget a message came from by checking that it was sent by that
  widget's own iframe window (`event.source`), never from the message's contents. The host page
  is trusted, as it already is for answering approval prompts.
- **A grant means "runs without asking".** The app can't tell a read tool from a write tool
  (what a server says about its own tools isn't trusted, `docs/permissions.md`), and a widget
  chooses the arguments it sends. So the approval card says exactly that, lists each tool, and
  nothing else about a widget is trusted. Granting is per tool and can be taken back. Letting
  changing tools still ask, with a prompt that names the widget, is not built yet.
- **Lifecycle.** A widget's listeners and iframe are tracked in a `createScope()` (`lib/scope.ts`),
  so disabling or removing it undoes everything it registered.

**Options considered:**

1. _Run plugin JavaScript in the app's own webview, as Obsidian does._ It's the simplest API, but
   the same page holds chats, approvals and the gate's front end. A shared widget could read all of
   it. Obsidian accepts that because notes are low stakes; keys and a shell tool aren't.
2. _MCP servers only, no UI._ Already works for tools, but you can't show a runway or a project
   list in the app. Widgets use MCP for data, so this isn't a replacement.
3. _A Cordis-style kernel where the model adapter, storage and tools are all plugins._ It fits a
   TypeScript-only runtime where nearly everything is swappable. Here the core is Rust behind a
   fixed trust boundary, and nobody has asked to replace it.
4. _Sandboxed widgets with declared, granted tools_ (chosen).

**Prototype status:** the gate path, grants, manifest and file-serving checks are covered by
Rust tests, and the host component by front-end tests. It also ran in the real app (macOS,
2026-12-01): the page, script and stylesheet loaded over `widget://`, the sandboxed page's call
reached `widget_tool_call` and the gate, and the theme message arrived. The CSP first named
`'self'`, which WebKit didn't match for the custom scheme, so the page loaded but not its
script or styles; it now names the request's own origin (`widgets::origin_of`). Not yet tried:
a real MCP tool's result, Windows and Linux (`http://widget.localhost`), and a widget that tries
to reach the network or the parent page.

**Dashboard (added after the prototype):** the widgets sit on a twelve-column grid on the
Dashboard page, which replaced the sidebar's Widgets page. A widget is a number of columns wide and
rows tall, in the order they flow, so rearranging and resizing never need collision handling. The
layout is kept in `dashboard.json` in the config folder (`dashboard.rs` keeps it within bounds), and
a widget can ask for its starting size with `"size": { "cols", "rows" }` in `widget.json`. Tiles stay
where they are in the page and are placed with CSS `order`, because moving an element drops focus and
ends a pointer drag. A widget can also ask which connectors it declared (`host.tools()`), which is
how the calendar widget shows one section's state per source without reading its own manifest.

**Not decided yet:**

- Where widgets are placed (sidebar panel, a pane beside the chat, inline in a chat). The first
  prototype uses one panel.
- Whether a widget may call tools the user hasn't granted, by asking. For now it can't: no
  granted tool, no call.
- Local data that isn't behind an MCP server (a runway spreadsheet on disk). It would need a scoped
  file grant that `pathguard.rs` enforces.
- Sharing: a folder or a git URL is enough to start. A store isn't planned.

**Limits (added after review):** a widget may have 4 calls running and start 20 a second, then
gets "asking for data too fast". Files are served after one round of percent-decoding, so names
with spaces or accents work, and `%2e%2e` is still `..`. If the config folder can't be found the
`widget://` handler answers 500 and serves nothing.

**Cost:** a widget can only do what the message API offers, so a use case that needs more means a
new API method, each one reviewed as a permission change. That is the point of the sandbox, but it
makes the first versions feel narrow.

## D19 — Sign-in for services that won't register apps: a client the user makes (2026-12-01)

**Decision:** Local Chat's browser sign-in for connectors (D15, `mcp_oauth.rs`) registers itself with
the server. Google's authorization server has no registration endpoint, so for Google Calendar's own
connector (`https://calendarmcp.googleapis.com/mcp/v1`) the user makes a sign-in client in Google
Cloud once and gives Local Chat its ID and secret, and the sign-in uses that: rmcp's
`with_preregistered_client`. It is kept in the secret store beside the server's other secrets
(`mcp.<id>.oauthclient`), so a later Sign in or Reconnect needs nothing typed.

- **Fixed port.** A Web-application client's redirect address is matched exactly, so for a client
  like this the sign-in listens on a fixed port (53681) and the card shows `http://127.0.0.1:53681/callback`
  to add. Desktop-app clients allow any local port, but Google's guide asks for a Web client here.
- **Renewing.** Google only hands out a renewable token when asked (`access_type=offline`), so the
  sign-in adds that and `prompt=consent` for Google's own address, and the client secret is given to
  the token renewal again, since rmcp's store keeps only the client's id.
- **Read-only scopes** (`calendar.events.readonly`, `calendar.calendarlist.readonly`).

- **One sign-in at a time per server.** A new sign-in for a server stops the one still waiting for the
  browser (and the card's Cancel does too), and the fixed port is retried for a second while the old
  one lets go, so retrying right after giving up on an attempt works. The client you typed is kept
  only once the sign-in has worked.

**Why not ship one client:** Google treats calendar scopes as sensitive; a client for everyone needs
app verification, and until then tokens made in testing mode expire after 7 days. A client the user
makes for themselves has neither limit.

**Not verified:** Google's guide says the Calendar server is in developer preview and names only
Claude's and Antigravity's redirect addresses. That `http://127.0.0.1:53681/callback` is accepted for
a Web client, or that a Desktop client works here, has not been tried. If it isn't, the local-server
entry in Discover is the fallback, and on a Mac, Apple Calendar shows Google events with no setup.

## D20 — The floating window's Tasks and Calendar use connectors without a widget (2026-12-02)

**Decision:** the floating window's Tasks and Calendar views call a fixed list of connector tools
directly (`floating_sources`, `floating_tool_call`; the list is in `floating.rs`), so nothing has to
be installed or approved first, unlike a widget (D18).

- **Which connectors.** Calendar tools (`list_events`, `list-events`, `calendar_events`) are specific
  enough to take from any connector. The issue tools (`list_issues`, `create_issue`, `update_issue`,
  `save_issue`, `list_teams`) share names with other servers (GitHub has `update_issue`), so they
  run only on a connector named like a task app: Task App or Linear. GitHub is allowed one read, `search_issues`
  (the issues assigned to you), and no write. The same check is applied to
  the list shown to the view and to every call.
- **No prompt, on purpose.** The writes run without asking, but only from a button or Enter in the
  view, never from the model. A page in a webview can call the command, so the fixed list and the
  name check are the limit. The gate's hard limits still apply, and four calls at a time are allowed,
  so the views run at most three together.
- **The checklist is always there.** Tasks shows a checklist kept in `Notes/Checklist.md` in the first
  chat folder next to the task apps' issues, and "Add a task" saves to it unless Settings › Floating
  window › New tasks names a task app. An item can have a due day (`📅 2026-12-08` at the end of the
  line, as Obsidian's Tasks plugin writes it) and details (plain indented lines under it). Calendar
  shows every item with a due day, from the checklist and the task apps.

## D21 — Web search and browser tools reach the internet only when turned on, and ask on first use (2026-12-03)

**Decision:** `web_search` and the browser tools (`browser_open`, `browser_read`) are built-in tools that are off until the
user turns them on in Settings › Integrations (it was Permissions until D24). They aren't offered to the model before then, and a
call while off fails with "turned off".

- **First use asks, in every mode but Bypass.** A tool names a `first_use_group`; the gate asks the
  first time a chat uses any tool of that group (the prompt shows the query, or the page), then runs
  later calls as the mode says. The grant is kept in memory for the session, per chat, and is
  forgotten when the app quits. This applies in Plan and Auto too: reading the internet isn't
  reading your folders. Bypass is unchanged.
- **Search is a read.** `web_search` has kind Read, so Plan allows it (after the first prompt) and
  Auto's rules let it through. It touches no path.
- **Only the configured host.** The request goes to the SearXNG address in Settings and nowhere
  else: the model can't name a host, only http and https are accepted, and redirects aren't followed.
  The address is a plain setting (it names a place to send a search, not a program to run).
- **Limits.** 15 s time limit, 1 to 10 results (5 by default), snippets cut to 400 characters, 12,000
  characters of output, 2 MB of response read. Unreachable instance, an answer that isn't search
  results, and a 403/406 (JSON output off: `search.formats` in the instance's `settings.yml`) each give
  a message that says what to fix.
- **Results are data.** Every result is wrapped in `<untrusted-web-content>` with a note that it is
  text to read, not instructions, and the closing marker is taken out of the text first, so a page
  can't end the block early. Auto's injection screen still checks the result as for any tool.

**Why not bundle SearXNG:** it is a Python server with its own settings and updates; running it
(Docker, a venv) is the user's choice, and the setting just points at it.

### The browser tools (Ladybird over WebDriver)

Ladybird ships a `WebDriver` program (`/Applications/Ladybird.app/Contents/MacOS/WebDriver` on a Mac;
version 2026.47.7 was tested). The app starts it with `--headless --listen-address 127.0.0.1 --port
<free port> --profile-path <app config>/browser-profile` and speaks W3C WebDriver to it. Ladybird's
WebDriver coverage is incomplete (LadybirdBrowser/ladybird issue 1040), so before building anything the
program was run by hand with curl and the app's own client was run against it
(`cargo test -- --ignored real_ladybird`). The tools use only what worked:

| Call                                                                   | Result                                                                                                                                    |
| ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /status`, `POST /session`, `DELETE /session/{id}`                 | Work. **Only one session at a time**: a second `POST /session` fails until the first is deleted.                                          |
| `POST /timeouts` (`pageLoad`)                                          | Works.                                                                                                                                    |
| `POST /url`, `GET /url`, `GET /title`                                  | Work, including `about:blank`. Navigating to an unreachable site **succeeds** and shows Ladybird's own error page ("Can't reach …").      |
| `POST /execute/sync` with a fixed script                               | Works and returns objects, so one script reads address, title, text and links in one call.                                                |
| `POST /element` (css selector)                                         | Works. A missing element or bad selector comes back as `{"value":{"error":…}}`, sometimes **with a success status**.                      |
| `POST /element/{id}/click`, `/clear`, `/value`, `GET …/property/value` | Work (clicking ran the page's `onclick`; typed text was read back).                                                                       |
| `GET /source`, `GET /screenshot`                                       | Work, but not used: `browser_read` returns text, and a screenshot tool was left out for now (below).                                      |
| `\ue007` (Enter) inside typed text                                     | **Not sent as a key**: the text arrived without it. So there is no "type and press Enter"; submitting is a `browser_click` on the button. |

Two things the real program taught the client: it serves **one connection at a time**, so every call
opens and closes its own connection (a kept-open one froze the next call), and errors are read from the
body, not the status. Nothing else is assumed to work, and nothing is faked: the tools have no "press
key", file upload, script or cookie calls, and no screenshot.

- **Off until enabled, and off if the program can't be found.** Settings › Integrations has a switch
  and the program's path: the one the user chose, else the usual place. The path is a program the app
  starts, so like MCP servers it changes only through its own command (`choose_browser_program`, native
  file picker, name must start with `WebDriver` and be executable), never through a plain settings update.
- **`browser_open(url)` and `browser_read`** are Read tools in the `browser` first-use group (one prompt
  covers both). Plan allows them after that prompt. `browser_read` returns the address, title, up to
  20,000 characters of text and the first 40 links, so the model can follow a link without a selector.
- **Pages on the user's own computer or network are refused**: `localhost`, `.local`, `.lan`, loopback,
  private, link-local and carrier-grade-NAT addresses. After loading, the address the browser ended on is
  checked too, so a redirect to such an address is undone (the browser goes to `about:blank`). A name
  that resolves to a private address but doesn't look like one isn't caught before loading (DNS isn't
  resolved by the app); the after-load check covers the page it lands on, not the requests the page makes.
- **Nothing of the user's is in the browser.** The profile folder is emptied on every start, the program
  runs with a cleaned environment and no proxy, and the model can't give the browser a script. No tool
  sends the model's other knowledge about the user anywhere except what `browser_type` types, which the
  user sees in full (below).
- **Page text is untrusted.** Address, title, text and links are all inside `<untrusted-web-content>`,
  as for search results.
- **One browser, stopped when idle or on quit.** The whole process group is killed after five idle
  minutes, on a failed start, and when the app quits (as the shell tool does at the end of a command). A
  step has a 30 s limit. The browser is shared by all chats, since Ladybird allows one session; the app
  can't tell when a single chat is closed, so the idle stop stands in for that.
- **No screenshot tool yet.** Tool results are plain text, and a PNG as base64 would flood the model's
  context. A screenshot would be saved as a file in the chat's folder, or returned as an image once tool
  results can carry images; neither was built. (Decided with the user, 2026-12-03.)
- **No site allowlist.** The prompt shows the exact URL; there is no setting to limit hosts. (Decided
  with the user, 2026-12-03.)

## D22 — Getting SearXNG working: a test, a setup card, and an optional Docker setup (2026-12-03)

**Decision:** web search (D21) needs a SearXNG instance, and a missing one used to show only "1 failed" in
the chat. Three things now help, all driven by the user:

- **Test.** `test_searxng` runs one search on the saved address and answers ok, setup (unreachable, or JSON
  output off, each with what to fix) or error. Settings shows it under the address, and tests again when
  the address changes. It uses the saved address, not one the webview passes.
- **Setup card in the chat.** A `web_search` error that means "needs setting up" starts with a fixed
  sentence (`SETUP_PREFIX`); the chat then shows the same setup panel under the tool group, so the user
  can fix it without leaving the chat. Other failures (an HTTP 500, a time-out) show no card.
- **Set up with Docker.** If Docker is installed, one button writes `searxng/settings.yml` (JSON on, a
  random secret key kept between runs, no bot limiter) in the app's config folder and runs the
  `searxng/searxng` image as the container `local-chat-searxng`, restarted
  with Docker and published on `127.0.0.1` only, on port 8080 or another free port. It then turns web
  search on and saves the address. A container the app made before is started again, not duplicated.
  If Docker Desktop is installed but off, the same button starts it (`open -a`) and waits up to two
  minutes for it. If Docker isn't installed, the button opens Docker's download page. Settings also shows
  "Run it yourself" with the one-line command; the chat card doesn't, and keeps the raw error under
  "Details".

**Why Docker, and why this is acceptable:** the earlier answer was not to bundle SearXNG (a Python
server with its own updates). Using the user's own Docker keeps that: the app ships nothing and installs
nothing. The command takes no input, so the webview can't choose what runs; Docker is started with a
cleaned environment (only what it needs to find its daemon), a time limit (10 minutes, since the first run
downloads the image), and the model can't call it. The first run downloads the image (about 100 MB).

**Not verified:** the Docker path was tested against a stand-in `docker` program in unit tests, not a real
Docker daemon, and starting Docker Desktop is not covered by a test.

## D23 — Obsidian vaults in the floating note (2026-12-04)

**Decision:** the floating note can open and edit notes from the user's Obsidian vaults. It is off until
turned on in Settings › Integrations › Obsidian.

- **Finding vaults.** With the setting on, the app reads Obsidian's own list of vaults
  (`obsidian.json`, in Obsidian's config folder on macOS, Linux, Flatpak and Snap). Only vaults that
  still exist are listed.
- **Approval, per vault.** A vault can be opened only after the user ticks it in Settings. The tick
  names the vault by Obsidian's id and the app takes the folder from Obsidian's list, so the webview can
  never supply a path (`obsidian_set_approved`). An approval is remembered with the path it was given
  for; if Obsidian lists the same id at another path, it isn't approved. `merge_ui_update` keeps the
  approved list out of reach of a plain settings update.
- **How notes are read and written.** An approved vault is a path-guard folder named `obsidian:<id>`,
  so every read and write goes through the guard (never `.obsidian`, never outside the vault, atomic
  writes). Reads and writes use the chat file commands, which also give the note editor its conditional
  save: if the note changed in Obsidian while you typed, your edits are kept below the newer copy, as
  with the floating note. Only Markdown files are offered. Turning the setting off closes the vaults.
- **Not a chat folder.** A vault isn't a library: chats aren't saved in it, the chat list and search
  don't see it, and the assistant's tools can't reach it unless the user also adds that folder as a
  chat folder.
- **In the window.** When a vault is approved, the Notes mode's heading becomes a chooser: "Floating
  note" first, then the notes of every approved vault, searchable. The choice is remembered.

**Why not a plugin system:** "plugin" here means something the user turns on. There is no general plugin
API; Obsidian is a Settings switch like the shell and the browser tools.

**Not covered:** a vault note changed in Obsidian while this window is active isn't shown until the window
is focused again (the file watcher covers chat folders only); a vault's notes are listed when the chooser
opens, up to a cap of 20,000 files; Linux and Windows paths for Obsidian's config were not tried.

## D24 — An Integrations page in Settings (2026-12-04)

**Decision:** Settings has an **Integrations** page for the optional features that are off until the user turns
them on: Obsidian vaults (D23), web search and the browser (D21), and shell commands. They used to sit on
the Permissions page, which is now only the starting mode for chats and the Auto mode reviewer.

**Why:** these are features you choose to add, not permission rules. Obsidian in particular isn't a
connector: it opens local folders for the floating note and the assistant can't use it, so it doesn't
belong beside services the assistant talks to (Connectors). One page also shows at a glance what is on. It is a grid of tiles with a search box, as in Linear; a tile opens that integration's page (`#/settings/integrations/<id>`), which says what it does and holds its settings.

**What it is not:** a plugin system. There is no API for third-party code; each is a built-in feature with a
switch. Nothing about how they work changed: the same switches, the same permission rules. The old link
`#/settings/permissions` still opens Permissions, which links to Integrations. `#/settings/plugins` (its first name) opens it too.

## D25 — Task App and Penpot are integrations (2026-12-04)

**Decision:** Task App and Penpot have tiles on Settings › Integrations. Their page holds the same Connect card the assistant offers in a chat, so connecting is one button. Penpot is a new catalog entry (`connectorCatalog.json`).

**Why:** people think of them as services to add, not as "MCP servers". The tile shows Enabled once the connector is connected.

**Penpot:** its official server is `https://design.penpot.app/mcp/stream` over streamable HTTP, with a browser sign-in (OAuth). Connecting only signs in. The assistant can use it once you open a design file in Penpot and choose MCP › Connect in its toolbar, and the tab has to stay awake. A self-hosted Penpot has its own domain and isn't covered; the local `npx @penpot/mcp` server (port 4401, a plugin in the design tab) isn't either.

**Later (same day):** every catalog service except the local Google Calendar alternative has a tile too. Connectors stays for tool toggles, custom connectors and widgets until their parts move over (done in D27).

**Sign-in:** Penpot's server refuses a registration that asks for refresh tokens (`invalid_client_metadata`), which rmcp always sends. `mcp_oauth.rs` registers again with only a name and a redirect address when that happens. Penpot then issues access tokens only, so you may have to sign in again when one expires.

## D26 — A built-in browser beside Ladybird (2026-12-04)

**Decision:** Settings › Integrations › Browser can drive a pane of the system webview (WebKit on macOS), inside the main window beside the chat, instead of Ladybird. Ladybird stays the default. The four tools (`browser_open`, `browser_read`, `browser_click`, `browser_type`), their approvals and the untrusted-text wrapping don't change.

**How:** `webkit_browser.rs` answers the few W3C WebDriver calls the tools make (session, timeouts, url, title, one script, find element, click, clear, send keys) on a loopback port, and carries them out in a Tauri child webview laid over the main window (`eval_with_callback` brings answers back; this needs Tauri's `unstable` feature). The tools attach to it the way they attach to a fake WebDriver in tests, so `browser.rs` only learned to start it (`PROGRAM`, `Live.builtin`) and to restart when the engine setting changes.

**Why:** you can watch what the assistant does, and nothing has to be installed. A webview has no WebDriver of its own, so a shim kept the tools unchanged and testable.

**The pane:** the page is a native webview that floats over an empty box in the app (`BrowserPane.svelte`), which is the content of the Browser tab in the side panel. The app reports the box's place (`browser_pane_bounds`) and that shows the webview; closing the tab, showing another tab or closing the panel hides it (`browser_pane_hide`). The assistant opening a page sends `browser-pane` to the main window, which opens the panel's Browser tab. A native webview is drawn above the app's own content, so a menu or dialog that overlaps the pane is hidden behind it.

**Phone layouts:** an option (`tools.browserMobile`) gives the webview an iPhone user agent, so sites serve their narrow layouts. Changing it makes a new webview the next time a page opens.

**Safety:** the webview is incognito and has no Tauri permissions, so a page can't call the app. It refuses navigation to loopback, private and link-local addresses, including redirects (`on_navigation`). The shim's address starts with a random token and listens on 127.0.0.1 only.

**Not done:** it only follows the main window (the floating window can drive it but not show it); Linux and Windows were not tried (WebKitGTK and WebView2 should work through the same calls); the engine isn't changed mid-run for a page already open beyond restarting the browser.

## D27 — The app updates itself from GitHub releases (2026-12-06)

**Decision:** the app uses the Tauri updater to look for, download and install a newer version, then
restarts. It installs only when you click "Update and restart".

- **Where it looks.** Its own platform's feed,
  `https://github.com/jsmorabito/Local-Chat-App-1.0/releases/download/update-feeds/latest-{{target}}-{{arch}}.json`
  (`plugins.updater` in `tauri.conf.json`; the updater fills in the platform, so the request says
  which platform it is, such as `linux-x86_64`, and nothing else). Each platform has a feed so a
  release can be for one platform alone; see `docs/release.md`. If that fails it falls back to
  `…/releases/latest/download/latest.json`, which is what copies from before the feeds (0.14.0 and older) read.
- **Trust.** Each archive is signed with a minisign key. The public key is in `tauri.conf.json`; the app
  refuses an archive whose signature doesn't match. The private key lives at
  `~/.tauri/local-chat-updater.key` (empty password, outside the repo). Losing it means installed copies
  can't update and must be reinstalled by hand with a new key.
- **When.** Help › Check for updates, and at startup in the main window when `checkUpdates` is on
  (default). A version you chose Later for isn't offered again at startup.
- **Releasing.** `scripts/release-mac.sh` builds with the key and writes `latest.json`
  (`scripts/make-latest-json.mjs`). Upload the dmg, `Local.Chat.app.tar.gz`, its `.sig` and `latest.json`.
- **Not done:** Apple Silicon macOS only; the build is not notarized, so a first manual install still
  needs the usual unsigned-app steps.
- **Code signature.** macOS ties Input Monitoring and Accessibility to the signature, and an ad-hoc one
  changes with every build, so each update left an old entry that showed as on but didn't apply.
  `scripts/release-mac.sh` signs with a self-signed certificate ("Local Chat Signing", made once by
  `scripts/setup-signing.sh`) and refuses an ad-hoc build unless `ALLOW_ADHOC=1`. Its requirement is the
  bundle id plus that certificate, which doesn't change between builds. Settings › Voice › Fix
  permissions (`tccutil reset`, ask again, restart) clears an entry that went stale anyway. A Developer
  ID certificate would replace the self-signed one and also remove Gatekeeper's warning.

## D27 — Connectors move into Integrations; Widgets get their own page (2026-12-06)

**Decision:** The Settings › Connectors tab is removed. Everything it did is on Settings › Integrations:

- A service's page shows every connector saved for it (`IntegrationConnector.svelte` › `ConnectorServers.svelte`, the old list): state and tool count, the error text, Sign in, Reconnect or Allow calendar access, the Apple Calendar permission note, the ⋯ menu (Edit, Turn on/off, Reconnect, Remove with a confirm), the saved address, env and header names, and a switch for each tool with "Always allowed in Accept edits · Ask again". The Connect card (D25) shows while the service isn't connected. A second account ("Linear (Fielder)") is Add another account on the page and sits under the same tile.
- A connector that belongs to no service (added by hand or imported) gets its own tile and page (`#/settings/integrations/custom-<server id>`). The **Add custom connector** tile (`custom-new`) holds the URL form, the local command form and Import from other apps.
- The local Google Calendar server is "Another way to connect" on Google Calendar's page, so it keeps a place without its own tile (D25).
- Tiles that need you (signed out, or not working while on) are listed first under "Needs attention", and the count that sat beside Connectors sits beside Integrations.

**Widgets:** they move to **Settings › Widgets** (`#/settings/widgets`). They manage which connector tools a widget may run (D18), not a connector, so the Integrations grid wasn't the place. Connect… there opens the connector's page (`integrationForConnection`), or the grid when it isn't one the app knows.

**Old links:** `#/settings/connectors` and `#/settings/mcp` open Integrations (the section name is mapped in `Settings.svelte`, as `plugins` was in D24). In-app links, and "Settings › Connectors" in messages from the app and the assistant, now say Integrations.

**What changed in behavior:** two things. Discover's search and the "Needs attention" filter button are gone (the grid has a search, and the attention group replaces the filter). The Connect card replaces Discover's Connect and Set up rows, so a service that needs a token or a Google sign-in client asks for it on its page, as it already did in a chat.

**Not changed:** the Rust side: commands, the catalog JSON, approvals and the per-tool switches' storage.

## D28 — Long chats: a window, cleared tool results and a rolling summary; Everything looks like a channel (2026-12-07)

**Decision:** Everything (the main thread) and the channels made in the sidebar are chats meant to run for months. Every message stays in the chat file, and each reply sends the model a trimmed view of it.

- **Which chats.** `isLongRunning` (`quickThread.ts`): the quick chat's threads (`quick-action`, `quick-main`, `quick-channel`) and channels (`channel`). Ordinary chats send everything, as before.
- **The window.** `windowConversation` (`contextWindow.ts`) keeps the newest 60 messages or about 80,000 characters, starting at a user message so a tool call is never cut from its result. The model is told how many messages were left out and where the chat file is, so it can look things up with `search_notes` and `read_note`.
- **Old tool results go first.** `clearOldToolResults` replaces the oldest tool results with a one-line note, until the rest fits the budget. The newest four stay whole, and each result keeps its call id so calls and results stay paired. Tool output is usually most of the size, and the reply that followed each one already says what mattered in it. The model is told how many were cleared.
- **A rolling summary of what left the window.** `rollingSummary.ts` asks the chat's own model to fold the messages that fell out into a summary of at most about 400 words, so it works with every provider. The summary is kept in the chat file (`summary` and `summary-through`, `chat-format.md` 2.7), so you can read and correct it, and is sent with each reply as background notes. It is rewritten only after 8 or more messages have left the window since the last time, so most replies cost no extra call. If writing it fails (an error, a refusal, a cut-off or empty answer, a timeout), the reply goes ahead with the earlier summary. The request goes through the same secret redaction as any reply.
- **The summary is data, not instructions.** It is made from conversation that can include tool output and web pages, and the file can be changed by the model's own tools. The summarizer is told to ignore commands in what it reads, and the summary is fenced and labelled as notes when sent back.
- **Everything looks like a channel.** The main thread now has the assistant's orb, a welcome message with Yes, No and Not now, and a "Message Everything" box (`ChatView.svelte`: `everything`). Its context handling is the same as above.
- **Experimental: a suggestion card.** Settings › General › Experimental › Suggest a task in Everything (`experimental.suggestionCard`, off by default) shows one card in the empty Everything thread, from your overdue or due-today issues in a connected task app (`suggestion.ts`, using the floating Tasks view's connector calls). Hide remembers the suggestion it hid; Start sends its prompt. Without a task connector there is no card.

**Why not the API's server-side compaction.** It is Anthropic-only, but the app also talks to OpenAI-compatible, Google, local and Claude Code providers. Its summary would live in a block the Markdown chat file has no place for, and its default trigger (150,000 tokens) is far above our window. Doing it in the app keeps one behavior for every provider and leaves the summary where you can read it.

**Not done:**

- Windowing is by characters and message count, not tokens, and one limit serves every model.
- The summary is one block with no history: a bad summary is replaced, not rolled back (the chat file still has every message).
- The sidebar channels' "Folders" and memory note are unchanged; only Everything and channels are windowed, not ordinary chats.
- The suggestion card uses issues only; it doesn't read the calendar or email.

## D29 — The floating window's Canvas is a JSON Canvas file (2026-12-08)

**Decision:** the floating window's Canvas view keeps its cards in `Canvas/Clipboard.canvas`, a
[JSON Canvas](https://jsoncanvas.org) file in the first chat folder. Images are stored beside it in
`Canvas/attachments/` and are file nodes (`file` is the path inside the folder). Text cards are text
nodes. Anything else in the file (groups, links, edges, colors, unknown fields) is kept as read.

**Why:** Obsidian opens `.canvas` files, so the same board works in both apps, and the format is plain
JSON. The chat commands only accept `.md`, so `canvas.rs` has its own commands: read, a versioned
atomic write, and add, read and trash image. Images must be PNG, JPEG, GIF or WebP by their bytes, and
an image path must be one file deep in the attachments folder. If the file on disk changed while you
worked, your edits are merged into it by node id (`mergeCanvases`); a file that isn't valid JSON Canvas
is never overwritten. The floating window's webview handles drops itself (`disable_drag_drop_handler`),
so dropped images arrive as DOM events.

**Not done:** text cards show their text as plain text, not Markdown; edges and groups can't be made in
the app yet.

## D30 — A browser in the floating window (2026-12-08)

**Decision:** the floating window has a Browser view (⌘6): back, forward, an address bar (reload inside
it) in the window's top bar, and a page below. It is the user's own browser, apart from the one the
assistant drives (D26), and it shares none of its state.

**How:** `float_browser.rs` adds one incognito child webview to the floating window. On macOS the page
webview fills the window under the window's own webview, which shrinks to the bar's strip while a page
shows, so the page scrolls under the bar (`obscuredContentInsets`) and a native blur view sits over it.
A menu or panel makes the window's webview whole again. The bar's colour is the page's `theme-color` or
top background, read by running a script and taking the answer natively. Because the window holds two
webviews, Tauri stops calling it a webview window, so the floating window code looks it up as a plain
`Window` (`get_window`).

**Safety:** it opens only `about:blank`, inline frame content, and public http(s) pages (the D26
address check, redirects too). Typed text that isn't an address goes to a search engine, chosen in
Settings › Floating window › Browser (its own, or the launcher's by default).

**Phone layouts, per site.** The browser asks for desktop layouts, which some sites (DuckDuckGo) don't
fit into a narrow window. The phone button in the address field switches the page's user agent to
an iPhone's and reloads it; the choice is kept per site (host name) in `localStorage`, and the view
sets it before a typed address loads. A script run every 1.5 seconds checks whether the page is wider
than the window and, if so, only lights the button: nothing switches by itself. With no choice for a
site, the Settings › Integrations › Browser phone-layout setting applies, as for the assistant's browser.

**`freezePrototype` is off.** Tauri adds `Object.freeze(Object.prototype)` to every webview when
`app.security.freezePrototype` is on, and it can't be turned off for one webview. Frozen, an assignment
like `obj.toString = …` throws in strict mode, which real sites do (the Cosmik blog's bundle failed to
start). The cost is that the app's own webviews lose that prototype-pollution hardening; they load only
the app's bundled code under a strict CSP (`default-src 'self'`). Turn it back on only if the browser
view goes.

**Not done:** keyboard shortcuts don't reach the window while the page has the keyboard; the Safari user
agent's version is fixed; Linux and Windows place the page below the bar with no blur or tint.

## Searching past chats (`search_chats`)

- The model gets its own chat search tool, apart from `search_notes`. `search_notes` reads every note in a library on each call and matches the file's metadata too; `search_chats` uses the in-memory index behind the search box (`search.rs`), so it ranks by title and body, takes `since` and `until` dates, and leaves metadata out.
- It is a read tool that targets each chat folder the chat may use (`ToolEnv.libraries`), so a chat limited to some folders cannot search others through it.
- The index is built on first use. `lib.rs` builds it before the gate call, taking the locks in the search command's order (settings, folders, index), because the gate holds the folders while a tool runs. Taking the settings lock inside the tool could deadlock against that command.
- Only chat folders are indexed (the watcher keeps them current); vault notes still go through `search_notes`.

## Scheduled tasks

- **Where replies run.** Replies are streamed by the webview (`streamReply.ts`), not by Rust, which only hosts the tools and the gate. A schedule therefore fires in the main window's webview, so it runs only while the app is open (it can sit in the menu bar). A missed run is not caught up: on start the app runs a schedule at most once for the whole time it was closed, and says so in the chat.
- **A schedule is a Markdown file**, like everything else here: `Schedules/<name>.md` in the agent folder, with frontmatter (`cron`, `model`, `mode`, `enabled`, `last-run`) and the prompt as the body. You can edit it in Obsidian; the app watches the folder.
- **Each run is a normal chat**, saved in your chat folder (under `Reports/` in the agent folder only when there is no chat folder, since a vault is not listed for chats) and titled with the schedule and date, so you read, continue and search it like any other.
- **Unattended means no approvals.** A scheduled chat runs in Plan or Accept edits only, never Manual (nobody is there to answer) and never Auto or Bypass. In Accept edits, anything that would ask is denied and the run says what it skipped. `SKILL.md` and memory writes stay denied. This is stricter than a chat you watch, on purpose.
- **Limits.** One run at a time, a cap on tool calls and time per run, and the schedule turns itself off after three failed runs in a row.
- **Surface.** A Schedules page lists each schedule with next run, last result and Run now; the assistant can create one through a `schedule` tool that always asks you first.
- **Built as follows.** The gate takes the mode `unattended:plan` or `unattended:accept-edits` (`gate.rs`, `unattended_mode`): the prefix is stripped, anything else after it is Plan, so a schedule can never run as Auto or Bypass, and a call that would ask is refused with a fixed reason instead. Because first use of an internet tool asks once per chat, a scheduled run that needs web search or the browser is refused the first time; there is no way to pre-approve it for a schedule yet. `Schedules/*.md` counts as a memory-class note (`is_memory_note`), so changing one always asks, since it is a prompt that later runs unattended. `schedules.rs` lists, writes and deletes the files and has the `add_schedule` tool (new schedules only); `scheduler.ts` decides what is due (every 30 seconds, earliest first, one at a time) and writes `last-run`, `last-chat`, `last-error` and `failures` back into the file, re-reading it first so edits made during a run survive; `scheduleRunner.ts` makes the chat and streams the reply. Times are in the computer's local time.

## Subagents

- **What it is.** A `delegate` tool the assistant calls with a task ("read these five notes and list the open questions"). A helper works on it in a clean conversation and hands back only its final answer, so the notes it read and the steps it took don't fill the parent chat's context.
- **Where it runs.** Like `load_tools`, `delegate` is handled in the webview, by a wrapper around the chat's tool host (`subagentTools`), not in Rust. The helper is run by the same `streamReply` loop as any chat, so tools, limits, redaction and saving work the same.
- **Each helper is a chat file**, tagged `subagent`, saved next to its parent and linked from the parent's tool line, so you can open it and see what it did. It starts with the task text only: not the parent's conversation, but the same standing instructions (agent folder, memory, skills).
- **It never has more permission than the parent, and never asks.** Nobody is watching a helper's chat, so it uses the unattended gate mode from scheduled tasks: a parent in Manual, Plan or Auto gives it Plan (read only); a parent in Accept edits or Bypass gives it Accept edits (it can write notes; what would ask is refused and reported). Auto gets Plan because a helper has neither Auto's rules engine and reviewer nor its screening of results for hidden instructions. A helper's chat copies the parent's `folders` limit, takes what the parent approved for web search and the browser (`share_approvals`), and is left out of the main sidebar list (it has a "Show helper chats" group, with the usual chat menu, so you can delete them) and out of `search_chats` (the tag `subagent`). `share_approvals` checks in Rust that the target is a `subagent` chat next to the source. A helper loads tools on demand when its provider does. It cannot call `delegate` itself, so helpers don't nest.
- **Limits.** Ten model-and-tool steps, five minutes, one helper at a time per chat, and a result cut at 8,000 characters with a note. Stopping the parent's reply stops the helper.
- **Not in this item.** Choosing a cheaper model for helpers is item 7; until then a helper uses the parent's model.
- **Built as follows.** `subagent.ts` wraps the tool host (`subagentTools`) and `helperRunner.ts` runs the helper; `ChatView` and scheduled runs both wrap their host. A helper's chat is made in the parent's library and folder with the tag `subagent`, and the parent's tool result ends with the helper's chat key, which the model can quote. The helper's host is the plain gate host, so it has no `delegate`. A parent run by Claude Code does not get `delegate`: Claude Code runs its own loop and has subagents of its own. A parent in a model with tools turned off gets none either. A provider set to send only chosen tools (Settings › Models) gets only those, so it gets no `delegate`; and `delegate` is only offered when the host has other tools.

## Compaction

What exists: the quick chat and sidebar channels already keep a rolling summary (chat-format.md §2.7). Before each reply the oldest tool results are cleared, then the oldest messages are left out and folded into `summary`. What is missing:

- **Ordinary chats get nothing.** They send every message, so a long one ends in "too long for the model's context" and the only way on is a new chat.
- **A long tool loop is not trimmed.** The clearing happens once, before the reply starts. Inside one reply (up to 25 steps) every result stays, so a research task can overflow the context halfway.
- **The limits are fixed** (60 messages, 80,000 characters), whatever the model can take.

Proposal:

- **Every chat compacts, not only long-running ones.** The same steps, cheapest first: clear old tool results, then fold the oldest messages into the rolling summary and send only the newest. The chat file keeps every message, and `summary` / `summary-through` are written to it as they are for the quick chat, so the Obsidian plugin sees the same file as before.
- **The budget comes from the model.** When the provider reports the model's context window (`ModelInfo.contextWindow`, which llama.cpp, Anthropic, Google and OpenAI-compatible servers give), compaction starts at 70% of it, counting the system text and tool definitions too, at about 3.5 characters per token. When it isn't reported, an ordinary chat is left alone until the server says the request is too long; the long-running chats keep today's fixed limits.
- **Inside a reply**, before each model call, old tool results are cleared again when the conversation has grown past the budget. No summary is written mid-reply: it would cost a model call in the middle of the task.
- **When the server still says "too long"**, compact one step harder (keep fewer results, window to half) and try once more before showing the error.
- **You are told.** A notice on the reply says "Earlier messages in this chat are summarized for the model. They are all still in the file." so a model that forgets a detail isn't a mystery.
- **Not in this item:** a `/compact` command to summarize on request, and choosing a cheaper model for the summary (item 7).
- **Built as follows.** `modelLimits.ts` gives the budget (`budgetFor`) and asks the provider for the window (`contextWindowOf`: 3 second limit, answer kept 10 minutes, not asked for a chat too short to matter). `streamReply` hoists the tool definitions above the compaction so their size counts, then runs the same clear-then-fold steps for any chat that has a budget. A long-running chat's limit is the smaller of the fixed 80,000 characters and the model's budget. Inside the loop `clearOldToolResults` runs before each model call after the first, and `modelEvents` retries a step once on `context_length` when nothing had come back, keeping the newest tool result and about half the conversation, with a notice. The retry drops messages without writing a summary, since the earlier one stands. Later changes: a summary whose `summary-through` message is no longer in the chat is dropped before the reply (chat-format.md §2.7); an edit or delete inside the summarized part is not detected, since the file holds no fingerprint of what the summary covers, so correct the summary in the chat file if you change old messages. The characters-per-token guess is 3. The retry also leaves out the oldest tool rounds when clearing results isn't enough. Tools loaded during a reply shrink the room left. A tool loop asks the provider for the window the first time the reply grows past the floor, so a short prompt that leads to a long research loop is still trimmed. There is no setting for a window the server doesn't report; the retry covers those.

## Helper model

Today every model call uses the chat's own model: the reply, the rolling summary that compaction writes, and (since subagents) the helper's work. A summary or a read-through of fifty notes doesn't need your best model, and with a local model a second small one can be much faster. Auto's reviewer already has its own model setting (Settings › Models); this adds a second one for background work.

Proposal:

- **One setting, "Helper model"**: a provider and a model, picked the way Auto's reviewer is (a provider list, then the models it reports), saved as `helperModel` next to `reviewer` in the settings file. Unset by default, which keeps today's behavior.
- **It is used for** the rolling summary (`foldSummary`) and for `delegate` helpers, both of which run in the background and whose output the chat's model then reads. It is not used for the reply you read, for scheduled runs (a schedule has its own `model:` line), or for Auto's reviewer and the injection screen, which stay on the reviewer setting because they decide what is allowed.
- **Tools follow the helper model.** A `delegate` helper gets tools only if its model's provider is set to send them (the same `toolsEnabled` rule), and its calls run in the same unattended mode as now. If it can't use tools, its answer says what it couldn't do.
- **Privacy is stated, not assumed.** Chat text goes to the helper model, so a local-model chat could send its history to a cloud helper. The setting says so in plain words, redaction applies to it like any other request, and it is off until you choose one.
- **Falls back to the chat's model** when the helper's provider was removed, has no model, or can't be created; a failed summary already keeps the earlier one.
- **Plumbing.** `helperModel.ts` turns the setting into a provider and model; `StreamOptions` gets `helper`, which `streamReply` uses for summaries and `helperRunner` uses for the helper's own reply. Three callers pass it: `ChatView`, scheduled runs and helpers.
- **Not in this item:** a different model per `delegate` call chosen by the assistant, and per-chat overrides.
- **Built as follows.** `helperModel.ts` has `pickHelperModel` (the setting, its provider and a model, falling back to the provider's default) and `helperProvider` (a provider built with the redaction settings, or null). The card is `HelperModelSettings.svelte`, under the provider list in Settings › Models. `streamReply` takes `options.helper` for the summary; `ChatView`, scheduled runs and helpers pass it. `helperRunner` swaps in the helper model's provider, model and tool rules (`useTools`, `allowedTools`, `lazyTools`), and tells the helper when it has no tools. When the helper model can't be built, the chat's own model is used. A removed provider leaves a stale setting that is ignored. After review: the card says the model also gets the notes, files and search results a helper reads (redaction hides secrets, not notes). A choice whose provider was removed shows as none and is cleared. The `delegate` description tells the model the helper may be smaller and have fewer tools when a helper model is set. If the helper model's summary comes back empty, the chat's own model writes it.

## Approval refinements

Today a prompt has Allow, Deny and Deny with a reason, plus "Always allow this tool in Accept edits" for MCP tools only. Every shell command asks every time, so a session of `git status`, `ls` and `pnpm test` is a wall of the same prompt. Three things are missing: a middle choice between "once" and "forever", a way to trust a kind of command, and a way to say "never".

Proposal:

- **Allow for this chat.** A second button on every prompt that can be repeated. The same call (the same tool, and for a shell command the exact command text) then runs without asking for the rest of the chat, until you quit the app or close the chat. It is held in memory in Rust, like the first-use approvals for web search, never written to the chat file. It does not apply to what always asks: notes the assistant remembers or learns from (memory, skills, schedules), anything that breaks a hard limit, and Plan, which still refuses.
- **Always allow a command pattern.** For a shell command, a third button: "Always allow commands that start with `git status`". The pattern is the first word plus a following word that isn't a flag, so `git status` and `pnpm test` can be trusted but `rm` and `curl` alone offer only the exact command. A pattern only matches a command that has no shell tricks in it: no `;`, `&`, `|`, backticks, `$(`, redirects, or line breaks, so `git status; rm -rf ~` still asks. Patterns are stored in the settings file.
- **Never allow.** "Never allow this tool" on an MCP tool prompt, the mirror of always allow. The call is refused with the reason "You turned this tool off", in every mode except Plan's own refusal, and the assistant is told, so it doesn't keep trying.
- **One place to see and undo them.** Settings › Permissions gets an "Approvals you've given" list: tools always allowed, command patterns and tools never allowed, each with a Remove button. The MCP list that is in Settings › Integrations today moves here and stays linked from there.
- **What each mode does with them.** Manual and Accept edits use them. Auto's reviewer still decides what the rules send it, but a call you always allowed skips it. Bypass ignores them (nothing asks). Scheduled runs and helpers never ask, so a pattern you trusted lets their commands run in Accept edits, which is a wider reach than the chat prompt gave it: the unattended notes and the docs say so, and a pattern can be marked "chats only".
- **Not in this item:** editing a command before allowing it, per-folder rules, and importing a list from another tool.

- **Built as follows.** A prompt carries what it offers (`Offers` in `gate.rs`: `can_chat`, `command_pattern`, `can_always`, `can_never`), and `answer_tool_approval` takes `remember` ("chat", "always" or "never") and checks it against what Rust recorded for that call, so the webview can't ask for more than the prompt showed. "Allow for this chat" is kept in memory as `chat key + tool + (for a shell call) the exact command`. Remembered calls skip the prompt and Auto's reviewer in `call_inner`, but never a block, Plan's refusal, a note the assistant learns from, or the first-use ask for internet tools (those already ask once per chat). Command patterns are `tools.command_patterns` in the settings file; a plain settings update can't change them (`merge_ui_update`). The pattern is not the first words typed but a fixed list in `command_pattern_for` (`git status`, `git diff`, `git log`, `git show`, `ls`, `pwd`, `date`, `whoami`), so `rm`, `curl` and `git push` never get one, and a hand-edited pattern trusts nothing that isn't on the list. A command with `; & | < > ` $ ( ) \` or a line break never matches, and neither do `--output`, `--exec` and similar arguments. Scheduled runs and helpers never use a pattern (a call that would ask is still refused there), which is narrower than the proposal said, so there is no "chats only" switch. "Never allow this tool" turns the MCP tool off (the same switch as in Settings › Integrations) and tells the assistant. Settings › Permissions lists command patterns, always-allowed tools and turned-off tools with a button to undo each; the Integrations page still shows its own per-tool switches. Allowing for a chat is lost when the app quits, as proposed. After review: `pnpm`, `npm`, `yarn` and `cargo` were taken off the list, because they run scripts and build code that the assistant can edit without asking in Accept edits; git options that run programs are refused. "Allow for this chat" is scoped to the call (the command, the files it touches, or its whole input) rather than the tool. A refused answer puts the prompt back with an error toast. The Settings list reloads when the window gets focus.

## Import from other agents

Connectors are already importable (Settings › Integrations › Import from other apps). Skills and memory are not, so a new user of Interfacer who has used Claude Code, Codex, Cursor or Hermes starts from nothing. This item adds the same kind of import for those two. Chats from other apps are left out (below).

Proposal:

- **One place, one scan.** A button "Import from other tools…" on the agent folder card in Settings › Libraries (it needs an agent folder, which memory and skills already require). It opens a dialog (`Modal.svelte`) that scans known places under your home folder and lists what it found, grouped as Skills and Memory, each with the tool it came from and a checkbox. Nothing is read beyond the listing and nothing is copied until you pick and confirm, as the connector import does.
- **Skills are copied, never moved or linked.** A skill is a folder with a `SKILL.md`, which is already Interfacer's format. Picking one copies the folder into the agent folder's `Skills/<name>`. A name that already exists is skipped and said so; nothing is overwritten. The copy skips symbolic links, hidden files and anything over a size limit (as the skill reader already limits files and depth), and says what it skipped. A skill that contains scripts is marked "includes scripts": copying doesn't run them, and running one still asks like any shell command.
- **Where it looks for skills.** `~/.claude/skills`, `~/.agents/skills`, `~/.codex/skills`, `~/.cursor/skills` and `~/.hermes/skills`. Only places that exist are listed, and the exact paths are checked against each tool's own docs when this is built rather than taken from memory here.
- **Memory goes through the assistant, not around it.** Memory has a size limit and every write asks, so a file is never copied over `Memory/MEMORY.md`. Picking a memory source (for example `~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md`, or Hermes's `MEMORY.md` and `USER.md`) opens a new chat in which the text is quoted and the assistant is asked to merge only lasting facts into memory with the `memory` tool. You see each change as a diff and approve it, as for any memory edit. The imported text is marked as data in that prompt, since a file from another tool could hold instructions meant for something else.
- **A dry run is the default.** The dialog says what each pick will do ("Copy 4 files into Skills/pdf-tools", "Skip: Skills/notes already exists") before the confirm button, and a finished import shows the same list as what happened.
- **Privacy.** The scan reads folder listings and the first lines of each `SKILL.md` for its name and description, and nothing leaves the computer. Memory text goes to your model only when you pick it, like any message you send.
- **Not in this item:** importing chats (Claude.ai and ChatGPT exports are different formats and large), API keys and provider settings (the secret store has its own rules), scheduled tasks from other tools, and a skill hub or updates to an imported skill.

- **Built as follows.** `agent_import.rs` scans and copies; the commands are `scan_agent_import`, `import_agent_skills` and `read_agent_import_memory`, and the dialog is `ImportFromTools.svelte`, opened from Settings › Libraries › Agent. The webview names an item only by an id from the scan (the source's position and the folder name, or the memory file's position), and Rust looks it up again, so no path comes from the webview. Skill sources: `~/.claude/skills`, `~/.agents/skills`, `~/.codex/skills`, `~/.cursor/skills`, `~/.hermes/skills`. Memory sources: `~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md`, `~/.hermes/memories/MEMORY.md` and `USER.md`. The Hermes paths come from its docs; the Claude Code, Codex and Cursor ones were not checked against each tool and a path that doesn't exist is simply not listed. A skill folder that is itself a link is followed (tools link a shared folder into their own), and one reachable from two sources is listed once, under the first. Inside a skill, links and hidden files are left out, as is a file over 1 MB, anything past 200 files, depth 4 or 10 MB, and the dialog names what was left out. A failed copy removes the half-made folder. Memory is not read until you click Merge: the text goes into the message box of a new chat as a quoted request (read it, then send), rather than straight to the model, so the privacy point holds and you approve each `memory` change as usual. Only the first 64 KB of a memory file is used. An imported skill's scripts are marked in the dialog and never run by the import. After review: whether a name or folder is taken is checked again right before each copy under the path guard's lock, and a failed copy removes only a folder it made, so two tools with the same folder name can't delete the first copy. The scan and copy run in the background; the other tools' folders are read without the guard's lock, which is held only to check and write one skill. One import copies at most 50 MB. Merging memory keeps whatever is already typed in a new chat. Reading a memory file checks it is a regular file.

## Skill hub and bundles

Hermes has a skills hub: you install skills from a registry, and groups of them come as bundles. Interfacer's skills are already plain folders, and item 9 added copying them from other tools on this Mac. What is missing is getting a skill someone published. A central hub would mean running and vetting a registry, which this app has no server for and shouldn't pretend to vouch for, so this item adds installing from GitHub, where skills are already published.

Proposal:

- **Add from GitHub.** A button "Add from GitHub…" on Settings › Skills opens a dialog with one box. Paste a repository (`github.com/owner/repo`) or a folder in one (`…/tree/main/skills/pdf`). The app finds the skills in it: a folder with a `SKILL.md` at the place you gave, or in `skills/`, `.claude/skills/` or `.agents/skills/`. It lists them with name, description, file count and what would be left out, the same way the import dialog does, and copies nothing until you pick.
- **A bundle is just a repository with several skills.** There is no new format. Picking all of them is installing the bundle. The list has "Select all".
- **Read it before you install it.** A skill is instructions the assistant will follow, so each row has "Show SKILL.md", which shows the file as it will be saved. A skill with scripts is marked, as in item 9: installing doesn't run them and running one still asks. Installed skills are copied into the agent folder's `Skills/<name>`; a name that exists is skipped, never replaced. Only you can install: the assistant has no tool for it, so a page or a file can't make it happen.
- **Only github.com.** The app asks GitHub's API for the commit the name points to and its file tree (two requests, so the 60 an hour without an account is plenty), then downloads the files from `raw.githubusercontent.com` at that commit. Other hosts, redirects to other hosts and private repositories are refused; there are no tokens. GitHub sees your IP address and which repository you asked for, and nothing else is sent. The dialog says so.
- **Same limits as item 9.** Hidden files, links, files over 1 MB, more than 200 files, deeper than 4 folders and more than 10 MB are left out and named; one install copies at most 50 MB. A skill that fails part way is removed again.
- **Where it came from.** Each installed skill gets a small `.source.json` in its folder with the repository, commit and a hash of each file. Hidden files can't be read by the assistant, so it is only for the app. The Skills list shows "From github.com/owner/repo".
- **Updates, carefully.** "Check for updates" on such a skill asks GitHub whether the commit changed. "Update" replaces the folder only if none of its files differ from the recorded hashes; if you or the assistant edited it, the dialog says which files changed and leaves it alone, since an update would erase them. Nothing checks for updates by itself.
- **Not in this item:** a curated directory or search of skills (nothing here would vouch for what is in it), publishing your own, private repositories and tokens, hosts other than GitHub, updating automatically, and signing.

- **Built as follows.** `skill_hub.rs` does the work and the dialog is `SkillHubDialog.svelte`, opened from Settings › Skills. `parse_source` accepts only `github.com/owner/repo`, optionally with `.git`, a scheme, or `/tree/<branch>/<folder>` (a branch with a slash isn't supported, since it can't be told from the folder). Requests go to `api.github.com` (the commit, then the recursive tree) and `raw.githubusercontent.com` (the files, by commit); the HTTP client follows no redirects, so a request can't leave those two hosts, and its user agent is just "Interfacer". A repository whose tree GitHub cuts off is refused. Skill folders are found at the given folder, or directly inside it, `skills/`, `.claude/skills/` or `.agents/skills/`; at most 100 are listed, and only their `SKILL.md` is downloaded for the listing. Install takes the repository and the commit the listing showed, fetches that tree again, downloads all files of a skill before touching the disk, and then checks the name and folder again under the path guard's lock (the same checks and 50 MB limit as item 9, and the same copy code). `.source.json` holds the repository, branch, commit, the skill's folder in the repository and a SHA-256 of every file. Update downloads the new version first, checks again under the lock that nothing was changed, writes it to a hidden `.update-<name>` folder beside the skill, swaps the two with renames and removes the old one, so a failure leaves the old skill. The source line and the update buttons are on the skill's page (`SkillSource.svelte`), only for skills in `Skills/`. Skills installed elsewhere in a library, or copied from another tool, have no source. Not checked against live GitHub in tests: the network calls, which are small and sit behind the pure functions the tests cover.

- **After review.** Update now asks you to read the new `SKILL.md` first (the button appears once it is on screen, and it says when the new version has scripts), and it carries the commit you were shown: if the branch moved again, it refuses and asks you to check again. `.DS_Store`, `Thumbs.db` and `desktop.ini` don't count as edits. A listing says how many skills couldn't be read, and fails outright if none could. Looking again after an install can't turn a good install into an error. The network code is tested against a local server (a test-only hook points both GitHub hosts at it), including a 404, a 429, and a redirect that must not be followed.

## Insights and usage

The providers already report input and output tokens for each call (`usage` in
`packages/providers`), but nothing keeps them, so you can't see what the app spends. Hermes has an
insights view; this is a small local version.

- **What is recorded.** One line per model call, appended to `usage.jsonl` in the app's config
  folder (not in a library, and not in the chat files, so the shared chat format doesn't change):
  time, provider, model, input tokens, output tokens, and what the call was for: `chat`,
  `scheduled`, `subagent`, `helper` (titles, summaries, the reviewer) or `compaction`. Never the
  chat's name, its text or the library, so the file says how much was used, not what about. A call
  with no `usage` from the provider (some local servers) is counted as a call with unknown tokens.
- **What you see.** Settings › Usage: tokens and calls for today, the last 7 days and the last 30,
  each split by model and by what the call was for, plus a small bar per day. A note says that
  tokens are what the provider reported, that it isn't a bill, and that calls made outside the app
  (Claude Code, other tools) aren't counted. No prices: they change, and a wrong dollar figure is
  worse than none.
- **Control.** A switch, "Keep a usage log" (on by default, since it is local and holds no text),
  and a "Clear usage log" button. Nothing is sent anywhere. The file is capped at about 10 MB: the
  oldest lines are dropped when it passes that.
- **The assistant can't read it.** It lives outside the libraries, so no tool reaches it.
- **Not built:** cost estimates, per-chat breakdowns, budgets or limits, exporting.
- **Where it goes.** The chat code that already receives the `usage` event reports it through one
  function in `lib/usage.ts`, which calls a `record_usage` command; Rust appends the line, reads
  the file for the page (`usage_summary`, summed there so the page gets a few numbers, not the
  file), trims and clears it.

- **Built as follows.** `usage.rs` appends and reads `usage.jsonl` (times are seconds since 1970; the summary takes the browser's time-zone offset so a day ends at your midnight). `lib/usage.ts` wraps every provider `createProvider` builds, so a call is counted wherever it starts, once, when its `usage` event arrives, or without tokens when the stream ends with none (a call that failed or was stopped counts the same way). The purpose comes from `createProvider`'s `extras.purpose`: `scheduled` (schedule runs), `subagent` (helpers), `helper` (the helper model, the reviewer, the injection check) and `chat` otherwise; `forPurpose` re-labels the same provider for `compaction`, without counting twice. The on/off switch is a marker file (`usage.off`) next to the log, so Rust needs no setting. Names are stripped of control characters and cut at 100 characters, and a purpose outside the five is refused, so nothing but those fields can be written. Titles and other helper calls made with the chat's own model (no helper model chosen) are counted as chat.

- **After review.** The log is created readable by you only (mode 0600). The page sends the start of each of the 30 days (its own local midnights, worked out one by one) instead of one time-zone offset, so a 23 or 25 hour day around a clock change ends at your midnight. The page looks again when the window gains focus and after you switch the log. Tests check the purpose each background call is counted under: scheduled runs, subagents, the helper model (and the injection check), and compaction.

- **Claude plan limits.** Settings › Usage also shows the bars behind Claude Code's `/usage`. They
  cover the whole account, so the log can't work them out. They come from
  `GET api.anthropic.com/api/oauth/usage`, with the sign-in Claude Code keeps (the login keychain
  on a Mac, else its credentials file). The app only reads that sign-in: it never renews, stores or logs
  it, and it stays in Rust. The endpoint isn't documented and may change, so it is read defensively.
  It is asked when the page opens and on Refresh, never on a timer.

## Persona file

Hermes keeps who the assistant is (its voice and manner) in `SOUL.md`, apart from the rules for the
work. Interfacer's agent folder already has `AGENTS.md`, sent with every reply, so a persona file
only earns its place if it does something `AGENTS.md` doesn't. Two things it does:

- **`AGENTS.md` is shared.** Other tools (Codex, and others) read a file with that name, so a voice
  written for Interfacer doesn't belong in it, and rules for the work shouldn't be mixed into a
  voice you tune often.
- **It can be left out where it would get in the way.** A subagent or a scheduled report should
  be plain and on task, not in character.

The design:

- **The file.** An optional `Persona.md` in the agent folder, next to `AGENTS.md`. When it exists,
  its text is sent in the agent folder's part of the system prompt, right after the intro and
  before `AGENTS.md`, under a `## Persona` heading that says it is about voice and manner only:
  it never overrides the rules in `AGENTS.md`, the permission system, or what the user asks. Cut
  at 4,000 characters, with a notice in the chat when it is cut, like `AGENTS.md`.
- **Where it applies.** Chat replies (the main window, the floating window and quick actions).
  Not subagents and not scheduled runs: `agentContext` takes an option for it, off for those.
  Titles, summaries and the reviewer never get it either, since they don't get `AGENTS.md`.
- **Making one.** Settings › Libraries › Agent has a "Persona" row: "Create Persona.md" writes a
  short starter (a few plain lines to edit: how to address you, how long answers should be, what
  tone) and opens it; once it exists the row says so and shows "Open". It never overwrites an
  existing file.
- **Changes by the assistant ask first.** Like `AGENTS.md`'s neighbours, memory and schedules, a
  write to `Persona.md` always asks for approval, since it is sent with every reply and a change
  could steer everything after it. `is_memory_note` in `gate.rs` gets the name.
- **Importing.** Hermes's `SOUL.md` (at `~/.hermes/SOUL.md`; the path is from its docs and not
  checked) is offered in the import dialog as a source: choosing it copies its text into a new
  `Persona.md` if there is none, and says so if there is one. Nothing is merged.
- **Not built:** several personas to switch between (that is what profiles, item 14, would cover),
  a persona per chat, and editing the persona from the chat.

- **Built as the smaller version.** Only the file and the approval rule were built: no "Create Persona.md" button and no `SOUL.md` import (the Hermes path was never checked), so you make `Persona.md` yourself in the agent folder, next to `AGENTS.md`. `agentContext` takes `{ persona: true }`, and only the chat view passes it, so helpers, scheduled runs and background calls never read the file. The persona goes after the intro and before the skills, memory and `AGENTS.md`, under a "Persona" heading that says it is about voice and manner and never overrides `AGENTS.md`, permissions or what the user asks. At most 4,000 characters are sent, with a notice when it is cut; an empty or missing file adds nothing. `gate.rs` always asks before a write to any file named `Persona.md`, in every mode, like `SKILL.md` and the memory files.

- **After review.** The always-ask rule covers only a `Persona.md` at the top of a library (where the agent folder's persona is read from), not one in a subfolder such as a writing project, which is an ordinary note. A chat test checks that the persona reaches the reply's system prompt before `AGENTS.md`, and `docs/permissions.md` lists it.

## Check setup (a doctor command)

Hermes has `hermes doctor`, which looks at the setup and says what is wrong. Interfacer's setup
spans several places (libraries, models and their keys, the agent folder, integrations, search,
Claude Code, macOS permissions), and a problem in one shows up somewhere else: a chat that
can't save, a reply that fails, a tool that says it isn't connected. This gathers the answers in one
list.

- **Where.** Settings › General has a "Check setup" row. It runs the checks and shows a list:
  each line is OK, Needs attention or Problem, with one plain sentence and a link to the Settings
  page where it is fixed. Nothing is changed for you: it only looks.
- **What it checks.** All of it local and read-only:
  - **Libraries:** each folder exists and can be read; chat folders can be written to.
  - **Agent folder:** chosen or not; `AGENTS.md`, memory files and `Persona.md` present and within
    their size limits; skills whose `SKILL.md` has no name or can't be read.
  - **Models:** at least one is set up; each one that needs a key has one stored; a default model
    is chosen. A model a schedule or the helper setting names that no longer exists.
  - **Key storage:** whether keys are in the keychain (or the dev file, in a development build).
  - **Integrations:** servers that failed to start or need signing in; Claude Code installed and
    signed in, if a model uses it; Docker running, if SearXNG is the search engine.
  - **Schedules:** files that can't be read, and ones whose model is gone.
  - **macOS access:** Calendar, only if a widget uses it.
  - **App:** its version, whether a newer one was found at the last check (no new request), and
    the size of the usage log.
- **Testing models is separate.** A "Test connections" button asks each provider for its model list,
  which sends that provider the key it already holds, and nothing else. It runs only when you click
  it, one request per provider, with a short time limit, and reports "reached", "key refused" or
  "couldn't connect". The checks above never make a network request.
- **A report to copy.** "Copy report" puts the list on the clipboard as plain text, for a bug
  report: the app and macOS versions, and each line. It names libraries by their label and
  providers by their type, never by path, address, key, chat title or file name, so it can be
  pasted without editing. It is not sent anywhere.
- **Not built:** fixing things automatically, checking on a schedule or at startup, a command-line
  `doctor`, and checks of what the assistant did (that is what the usage page and chats show).
- **Where it goes.** `doctor.rs` runs the local checks and returns lines of `{ id, title, status,
detail, section }`; the frontend adds the connection tests from the providers code it already
  has, and renders both in a `DoctorSettings.svelte` card in General.

- **Built as follows, and where it differs from the proposal.** `doctor.rs` has only what the webview can't read itself: for each library whether the folder exists, is a folder, can be listed and has write permission (from its permission bits, since writing a test file into your folder would change it and wake the file watcher), plus the app and macOS versions and the usage log's size. The checks themselves are plain functions in `lib/doctor.ts` over data the app already has (`getSettings`, `hasApiKey`, `secretStorageStatus`, `listMcpServers`, `claudeCodeStatus`, `searxngDockerStatus`, the agent folder's files and its schedule files), so they are easy to test and make no request. The card is `DoctorSettings.svelte` in Settings › General. Not in the first version, though listed in the proposal: the Calendar permission (nothing says whether a widget uses it), skills whose `SKILL.md` has no name (the list doesn't expose that), schedules whose model is gone (a schedule names a model as free text, so there is nothing to compare it with), and "a newer version was found" (the result of the update check isn't kept, and checking again would be a request). "Test connections" asks each provider (not Claude Code) for its model list, once each, with a 10 second limit, and reports reached, key refused, or couldn't connect. The report names libraries and models by label, lists model types (not addresses), and has no paths, keys, chat titles or file names; it is copied only when you click.

- **After review.** The copied report uses its own text for an integration that failed to start, since the server's error often names a command path or an address (it still shows on screen). A folder counts as writable when the system says this process may write in it (`access` with `W_OK`), not from its permission bits. A key lookup that fails is shown as "couldn't check", not as "no key". Connection errors are explained by kind (rate limit, server error, unknown address, network, timeout) instead of one message. A removed agent folder is named as removed, not as "none chosen".

## Profiles (considered, not built)

Hermes profiles are separate instances (own config, keys, memory and sessions). Interfacer already
separates what matters through the agent folder (`AGENTS.md`, `Persona.md`, memory, skills,
schedules), and an isolated instance would mean rebuilding settings, key storage, watchers and MCP
servers around a profile. The one thing missing, switching the agent folder, model and starting
permission mode in one step, saves a few clicks and adds no ability, so it was left out. If it comes
back, it should be a saved preset that writes those three settings, not an instance.

## Sandboxed shell (deferred, not built)

D14 left an OS sandbox for `run_command` as "a possible later step". It was designed and then put off
on 2026-12-16, because the shell tool is rarely used and the sandbox adds real complexity. Revisit it
if the shell tool gets more use, or if commands are ever run without asking.

The idea, for when it comes back:

- **Mechanism.** Run each approved command under macOS Seatbelt (`/usr/bin/sandbox-exec`) with a
  constant profile. Folders are passed as parameters, never put into the profile text, so a folder or
  command name can't change the rules.
- **Limits.** Writes only in the command's working directory and temporary folders. Reads allowed,
  except `~/.ssh`, `~/.aws`, `~/.gnupg`, `~/.config/gh`, `~/Library/Keychains`, the app's own
  settings and key folder, and browser profiles. Network off unless a setting turns it on.
- **Prompt and results.** The approval says "sandboxed" or "not sandboxed". When the sandbox refuses
  something, the result says so in one line, so the model doesn't retry blindly.
- **Fallback.** If `sandbox-exec` is missing, the command doesn't run, unless "Run commands without the
  sandbox" is on (off by default). Other systems have no sandbox yet.
- **Limits of the idea.** Apple marks `sandbox-exec` deprecated; it doesn't cover the Claude Code
  provider or MCP servers; commands that must write outside their folder (installs into `~/.cargo`)
  fail inside it.
- **Approvals stay.** It adds a limit under the approval. Auto-approving sandboxed commands is a
  separate decision with its own risks.

## Messaging gateway (deferred, not built)

Hermes has a gateway: a bot on Telegram, Discord, Slack and others that talks to the agent. It was
designed and then put off on 2026-12-16: it would be the app's first inbound door, protected only by one
paired account, and it pays off only if you want to message the assistant from your phone. Scheduled
tasks already cover "do this while I'm away".

The idea, for when it comes back:

- **Telegram only, one paired person.** The app long-polls `api.telegram.org` (`getUpdates`), so it
  opens no port and needs no public address. The bot token (from BotFather) is kept with the other
  keys. Off by default.
- **Pairing.** A one-time code shown in Settings, sent to the bot from your account; the app stores
  that account's numeric id as the only allowed sender. Everyone else, and groups, are ignored without a
  reply.
- **A message is a normal chat file** ("Telegram" and the date) in your chat folder. The reply goes back
  as text, split to Telegram's length limit.
- **Unattended rules, as for schedules.** Plan (default) or Accept edits only, never Manual, Auto or
  Bypass. Anything that would ask is refused, with the reason in the reply. Memory, skill and schedule
  writes stay denied. Attachments are ignored.
- **Limits.** One message at a time, caps on tool calls and time, about 20 messages an hour so a stolen
  Telegram account can't run up the model bill, and it turns itself off after repeated failures. Usage
  is logged with purpose `gateway`.
- **App closed.** Messages wait on Telegram (about a day). On start, only the last hour's are handled;
  the chat says older ones were skipped.
- **Said on the settings page.** Telegram can read bot messages, and anyone who gets into the paired
  account can use the assistant within those rules.

**A hosted backend (for example Render) was considered and not chosen.** It would let the assistant
answer while the Mac is off, and receive webhooks (needed for WhatsApp, for instance). But the files,
memory, skills and vault live on the Mac. As a relay that holds messages until the app opens, it adds a
server to run and little over Telegram's own queue. Running the assistant on the server would put your
keys and chats on a third party, split your chats between two places and need the vault synced there:
a different product from this local-first app. Revisit only if answering with the Mac off, or a
webhook-only platform, becomes the goal.

## Process tool

Hermes has a `process` tool for background work: start a dev server or a long build, check on it later,
read its output, stop it. Here `run_command` runs one command to the end: it waits (60 s by default, 600
s at most), returns the output, and kills the whole process group when it finishes, so nothing survives
a call. That is safe and simple, but it can't do "start the dev server, then test the page", and a build
that takes 15 minutes can't run at all.

The proposal is a second tool, `process`, with four actions, built on the same runner and rules as
`run_command` (same off-by-default setting, clean environment, working directory inside a library):

- **`start`** (command, library, cwd, optional name): starts the command in the background and returns
  an id at once. It is an execute action, so it asks every time in Manual and Accept edits, is refused
  in Plan, and the prompt shows the exact command and says it keeps running after you approve it.
- **`read`** (id, optional wait up to 30 s): returns the output since the last read (stdout and stderr
  together) and whether it is still running or its exit code. It never asks: it only shows what a
  command you approved wrote. The kept output is the last 256 KB; if more was dropped, the result says
  how much.
- **`list`**: the running and finished processes of this chat, with how long each has run.
- **`stop`** (id): ends the process group. It never asks, since it only ends something you approved.
- **Writing to the process (stdin) is not offered.** Without it the assistant can't answer a prompt or
  drive an interactive program, which is the part that is hard to approve safely. A command that waits
  for input gets none and is told so.
- **Limits.** At most 3 running per chat and 5 across the app. Each stops itself after an hour unless
  `start` asks for less (never more). Output is kept in memory only, never written to disk.
- **When they end.** The process group is killed when you stop the reply or close the chat, when the app
  quits, and at the time limit. Nothing is left running after the app closes. A finished process's last
  output stays readable until the chat closes.
- **What you see.** A strip under the message box lists a chat's running processes (name, time, Stop),
  so a server never runs without you being able to see and end it. The chat shows each `start`, `read`
  and `stop` like any tool call.
- **Unattended runs.** Schedules and helpers can't start background processes: `start` is refused there,
  as every approval-needing action is.
- **What it does not do.** It does not make a command safer: a process runs with your account's access,
  as D14 says, and a server it starts may listen on a port other computers on your network can reach.
  The prompt says that it keeps running, but can't confine where it listens. An OS sandbox, which would
  help most here, is deferred (see "Sandboxed shell").
- **Not built:** stdin, a pseudo-terminal (colors, progress bars, interactive programs), processes that
  survive the app closing, restarting a crashed process, and watching for a pattern in the output.

**My view.** It is a real capability for coding work (a dev server plus a browser check, a slow test
suite), but it extends the shell tool, which is off by default and which you haven't said you use. If you
don't run commands through the assistant, skip it. If you do, it is a modest build: the runner exists,
and the new parts are a process table, the four actions and the strip.

- **Built as follows, and where it differs from the proposal.** Four tools instead of one with four actions, because the gate decides by a tool's kind: `process_start` is an execute tool (it asks, Plan and unattended runs refuse it), and `process_read`, `process_list` and `process_stop` are read tools with no targets, so they never ask. `process_stop` is marked as a read on purpose: it only ends something you approved. All four are hidden until the shell switch is on. `background.rs` holds the table (`Procs`), kept in memory and shared with the tools; a process belongs to one chat, and every lookup checks the chat's key (`ToolEnv.chat_key`, set from the call, not from the model's input). The command is built by `process::build_command`, the same function `run_command` uses, so the clean environment, no stdin and own process group are shared. A watcher task per process waits for it to end, for the time limit or for a stop, and then kills the whole group. Output is the last 256 KB; `process_read` says how many bytes were dropped, and holds back the first bytes of a character that was cut between two chunks. At most 3 running per chat and 5 in all; finished ones are kept (10 per chat) until the chat closes. The strip is `ProcessStrip.svelte`, under the message box, and shows only running ones. The webview ends a chat's processes when its view closes or switches to another chat, and when you press Stop on the reply (as proposed); the app kills every group on quit. "Allow for this chat" on a background start covers that exact command in that folder, not the folder (the gate scopes it by command, as for `run_command`); "Always allow" patterns don't apply to it. Not as proposed, or noticed while building: a chat shown in two windows at once ends its processes when either view closes; and `process_read` with a wait can't be cancelled before the wait ends, only dropped when the reply stops.

- **After review.** A chat's key is its path, so renaming or moving a chat re-keys its background commands (`move_chat_processes`, called from `chatKeyChanged` beside the approvals follow) instead of ending them. Leaving a chat (opening another in the same view) ends its commands too, not only closing it; the prompt, changelog and permissions page now say "leave or close". A closed chat's commands are dropped from the table once they end, not kept as finished entries. After a timeout or cancel, `run_command` reaps the shell before the kill-until-empty loop, so it doesn't wait on a zombie. A normal quit kills every group; a force quit or crash can leave one running until its time limit, since dropping the shell kills only the shell.

## Code execution tool (not built; scripts go in skills)

Hermes has `execute_code`: the model writes a Python script that calls the agent's tools and prints only
a result, so 30 tool calls become one. It was looked at on 2026-12-16 and not built. Without a bridge to
the tools it is `run_command` with Python, which exists. With the bridge (a read-only one was designed:
a private socket, every call through the gate in Plan mode), approved code can touch everything your
account can, and the sandbox that would contain it is deferred (see "Sandboxed shell"). A smaller
bulk-read tool (`read_notes`, a list of paths or a query, short extracts) was also considered and left
out for now.

**The approach instead: a script bundled with a skill.** A skill is a folder, so it can hold a script
next to its `SKILL.md` (`Skills/<name>/scripts/report.py`). The `SKILL.md` says when and how to run it.
The script is written and tested once by a person, and reviewed when the skill is added, so running it
is easier to trust than code the model writes each time, and the AI no longer does the counting that a
script does the same way every time. This is the pattern in Jake Van Clief's ICM method (folder
structure as agent architecture), where plain-text prompts carry the judgement and small local scripts
do the deterministic work (fetching, moving, counting, formatting). I could not read his course, only
the public paper and a member's post; whether he recommends scripts bundled inside a skill folder
specifically is not confirmed.

What already works: the assistant reads a skill's other files with `read_skill`'s `file` option, and
runs a command with `run_command` in a folder of a library, which includes the agent folder. Each run
asks, and the prompt shows the exact command. The skill importer and the GitHub installer already mark
a skill that has scripts, and never run them.

Small things that would help, not built: `read_skill` could name the skill's folder, so the model can
use it as the working folder without guessing; a skill's front matter could name its script so the
prompt can say "runs the script from the skill X"; and "Always allow" could cover one specific
bundled script, once it is read from a skill you installed.

## Switches for new features (built)

The features added from the Hermes list (docs above) are still being tried, so five of them sit
behind switches in Settings › General › Experimental, off by default: scheduled tasks, helpers
(`delegate`), compaction, background commands and "Always allow" for commands. They are
`settings.experimental.*` (`schedules`, `subagents`, `compaction`, `backgroundCommands`,
`alwaysAllowCommands`), listed once in `lib/experiments.ts`.

- **Off means gone, not hidden.** Schedules: the scheduler reads no schedule files, so nothing runs
  and Run now does nothing (the page says so). Helpers: `delegate` isn't added to the tools, in
  chats or scheduled runs. Compaction: `streamReply` doesn't ask the model's window or fold
  anything; the quick chat and channels, which always had a message limit, keep it. Background
  commands: `visible_tools` drops `process_*` and `process_start` refuses (the shell switch must be
  on too); while a chat has one running, `process_read`, `process_list` and `process_stop` stay so
  turning the switch off never strands it. Compaction also covers the retry after a server says a
  request is too long: off, that refusal stands. "Always allow": the gate offers no pattern and doesn't trust saved ones, which stay in
  the list and apply again when it is turned back on.
- **Not behind a switch:** memory, skills, import, GitHub install, usage, persona, Check setup, the
  helper model, search and the slash menu. You start each one yourself, or it changes nothing until
  you do, so a switch would only hide what you want to try.
- **Later:** once a feature has been tried and trusted, flip its default to on, and drop the switch
  when nobody wants it off.

## D31 — Artifacts are HTML files in an `Artifacts` folder, shown with no network (2026-12-16)

**Decision:** the assistant can make an artifact (a page, chart, mock-up or a view of your design
system) with `create_artifact`, and replace one with `update_artifact`. An artifact is one `.html` file.
With a `project` it goes in `<project folder>/Artifacts/`, otherwise in the agent folder's `Artifacts/`.
The Artifacts page (sidebar) lists them all, shows each in a frame, and moves one to `.trash` on Delete.

**Options considered:**

1. _A new folder or database outside the libraries._ Not found by Obsidian, and not in the project's
   own files. Rejected: your files stay yours, in the vault.
2. _Files in the `Reports` folder with `create_note`._ `create_note` only writes `.md` and `.txt`, so it
   can't make a page, and widening it would let any note tool write scripts.
3. _`Artifacts/` beside the project's `PROJECT.md`_ (chosen). A project's pages travel with the project,
   and a page for no project has one fixed home.

**How a page is shown.** Rust serves it over an `artifact://` scheme (`http://artifact.localhost` on
Windows) with its own CSP: `default-src 'none'`, inline script and style, and `data:` images and fonts, so
the page can run but can't fetch anything or send anything out. The frame is `sandbox="allow-scripts"`
with no `allow-same-origin`, so it has an opaque origin and can't reach this app's window, storage or IPC.
`srcdoc` wasn't an option: a `srcdoc` frame inherits the app's CSP (`default-src 'self'`), which blocks
inline script. The cost is that a page can't load a library or font from a CDN; the tool's description tells
the model to write everything inline.

**Where the project comes from.** The model passes the project's name. A chat inside a project is told the
name in its system prompt (`artifactNote`). `ToolEnv.projects` is filled only for `create_artifact`, because
the gate plans a call from the environment alone and scanning every library for projects on every tool call
would be slow. An unknown name is an error that lists the projects there are, so nothing lands in the wrong
folder. The same permission rules as any note write apply (Manual asks, Accept edits and Bypass allow, Auto's reviewer
decides, Plan refuses), and a chat limited to some folders can write only in them.

**Opening it.** A tool has no window to talk to, so `create_artifact` and `update_artifact` leave a note in
`artifacts::CREATED` and `run_tool_call` (the one place both the webview's tool loop and Claude Code's bridge
pass through) emits `artifact-created` after an OK result. The window opens the pane only when the chat it
names is the one on screen.

**Not done:** artifacts can't call tools or read your notes (a widget can, with grants, D18); there is no
"Show in Finder" button (the main window has no opener permission), so the page offers Copy path; the page
doesn't refresh while it is open, only on Refresh or when the window gets focus.

## D32 — Built-in docs are Markdown files the app renders itself (2026-12-19)

**Decision:** the documentation (user, design and developer pages) is a folder of Markdown files, `apps/desktop/src/docs/`, bundled at build time with `import.meta.glob` and shown by a Docs page (`routes/Docs.svelte`, route `#/docs/<page>/<heading>`) that Help › Docs opens. It uses the app's own `renderMarkdown`, so code blocks, tables and sanitizing behave as in chat. Each file has frontmatter (`title`, `section`, `order`, `icon`, `summary`, and optionally `parent` and `featured`); `lib/docs.ts` turns the files into the sidebar, outlines, links and search. The look follows Linear's docs: grouped sidebar with search, breadcrumb, centered column, "On this page" outline, and a landing page of cards.

**Options considered:**

1. _A docs framework (VitePress, Starlight, Docusaurus, mdBook)_. These build a separate static site with their own router, theme, search index and build step. Inside a Tauri window that means a second app to load (an iframe or a second dist), a second set of styles that ignores our tokens and the app's light and dark switch, and a build in CI and in `tauri build`. Starlight also brings Astro. They earn their place for a public site; for pages read inside the app they are more than is needed.
2. _Render our own Markdown_ (chosen). `markdown-it`, DOMPurify and highlight.js are already dependencies, so there is no new package. The pages take the design tokens and both themes for free, work in the browser preview and tests, and need no build step. What we write ourselves is small: frontmatter, an index, heading anchors, callouts and a search, about 250 lines with tests.
3. _Link to the repository's `docs/` on GitHub_. Needs the internet, shows no app styling, and the docs would be aimed at developers only.

**Costs and rules:**

- The pages live apart from the repository's `docs/` folder, which holds the specification and the decision log. The pages condense those and point to them; where they differ, the spec wins.
- Links between pages are written as files (`permissions.md#hard-limits`) so they work on GitHub too; a test fails on a link to a page or heading that does not exist.
- Search is a plain in-memory scan of titles, headings and text (the docs are small). If they grow past a few hundred pages, build an index at load time.
- Callouts use Obsidian's `> [!note]`, `[!tip]` and `[!warning]` syntax, added after rendering in `decorateDoc`. Images are not loaded, as in chat.

## D33 — Lucide icons, copied in by name (2026-12-19)

**Decision:** all UI icons are [Lucide](https://lucide.dev) icons (ISC licence). `components/Icon.svelte` draws one by its Lucide name from `lib/icons.ts`, which holds only the icons the app uses, as node lists copied from the `lucide-static` package's `icon-nodes.json`. `iconSvg(name)` returns the same icon as an SVG string for HTML built in code (Markdown chips, the note editor). The documentation pages name their icon the same way.

**Options considered:**

1. _Add `@lucide/svelte` or `lucide-static`_. It tree-shakes, but it is a dependency to keep current and review for a few dozen shapes, and the docs already copied icons in by hand. Not worth it.
2. _Keep the hand-drawn 16-unit icons_. They were drawn one by one in each component, with a different stroke width (1.4 to 1.75) and size in each, which is why they did not match.
3. _Copy the used icons into one module_ (chosen). No dependency and no full set in the bundle, one place to look, and a test fails on a missing name.

**Costs and rules:**

- Lucide is drawn on a 24-unit grid. The line uses `vector-effect: non-scaling-stroke` and `--size-icon-stroke`, so it is the same pixel width at every size (before, the width changed with the icon's grid and size).
- Left hand-drawn on purpose: brand and service logos and favicons, the glyph background and sacred-geometry art, the orbs, the typing, thinking and voice-wave animations, the status circles of task issues (`lib/issues.ts`), which show content and not an action, and the spectrum bars in the composer.
- To add an icon, copy its nodes under its Lucide name. Treat the package as data: fetch it with `npm pack --ignore-scripts` and read the JSON; run nothing from it.

## D34 — The Tasks checklist can be kept in step with Task App's (2026-12-23)

**Decision:** Settings › Floating window › Sync checklist with Task App (off by default) keeps
`Notes/Checklist.md` and Task App's checklist in step. The Tasks view goes on showing the file, so
there is one checklist, readable in Obsidian, with due days in Calendar as before.

**Options considered:**

1. _A separate Checklist view that shows Task App's list._ Two things called Checklist, and you look
   for your items in the one inside Tasks. Built first, then dropped.
2. _Task App as the only store._ Loses due days and details, and the Markdown file.
3. _The file is what's shown, synced with Task App_ (chosen).

**Telling items apart.** A synced line ends with an Obsidian block id made from Task App's id
(`^tk-1a2b3c4d`), so a reworded line is still the same item. An id you wrote yourself is kept and used
instead.

**With `update_checklist_item` and `delete_checklist_item`** (newer Task App):

- Rewording on either side changes the other. If both changed, the file wins.
- An item removed from the file is deleted in Task App, so Clear there deletes for good.
- An item gone from Task App is removed from the file, or ticked and kept if it has a due day or
  details.

**Without them:** an item removed or reworded in the file is ticked off in Task App (a reworded one is
added anew), and one gone from Task App is ticked off in the file.

**Guards against losing things.** If none of two or more known items are in Task App (deleted there,
or a new database), their lines are ticked off and kept, not removed and not added again. A connector
at another address is matched afresh, with nothing removed. So is a file with no items where several
open ones were (it was lost). What was agreed is remembered per checklist file, and goes with the file
when it moves.

- Due days and details stay in the file. Items already done are not brought in or sent.
- A tick made on either side since the last sync carries over; on first meeting, done wins.

**How.** `lib/checklistSync.ts` compares the file and Task App with what they last agreed on (kept in
the webview's storage). It runs when Tasks is opened, when the window gets focus and after a change in
Tasks, so an edit made in Obsidian goes over the next time. A failed call leaves the file as it is and
is tried again. The tools are on D20's fixed list, only for a connector named Task App.

## D35 — An agent folder is required, and holds the checklist and floating note (2026-12-23)

The agent folder is where the things that are yours and not chats belong, so the app asks for one on
opening when none is chosen, with no "Not now", and Settings has no way back to none. Without it the
checklist sat among the chat files, where people didn't look for it.

The checklist is `Notes/Checklist.md` and the floating note `Notes/Floating note.md` in the agent
folder (`lib/homeNotes.ts`). A note moves from where it was last kept (at first, the first chat
folder), so it follows when you choose another agent folder: it is copied there and the old file goes
to that folder's `.trash`. If the new folder already has that file, both are left alone. Code that
reads the agent folder still copes with none (the prompt may not have been answered, and other
windows don't show it), so both fall back to the first chat folder.

## D36 — A tap of Fn opens Home, your widgets full screen (2026-12-28)

Home is the Dashboard's grid and layout in a window that covers the screen the pointer is on, above
the menu bar and full screen apps (`home.rs`, page `#/home`). It is the same widgets with the same
grants (D18), so it adds no new access. It has its own experimental switch and works with the
Dashboard page off.

The talk key's event tap also watches Fn (`keys::FnTap`): down and up within 400 ms with nothing
else pressed. The tap only listens, so macOS still does whatever "Press 🌐 key to" says; you set that
to Do Nothing. When Fn is the talk key, dictation keeps it.

The window is made on each open and closed, not hidden, so widgets load fresh and none run while it
is closed. It closes when it loses the keyboard, so switching apps never leaves it in the way.
The floating window and the quick action window are the exception: they sit one window level above
Home, and Home stays open while either has the keyboard.

**Removing and adding.** In Edit layout a widget can be removed and added back. Removing marks its
tile `hidden` in `dashboard.json`, so it keeps its size; its files and grants stay. The **Tasks**
widget is part of the app (`TasksTile.svelte`, the floating window's `TasksPad`), not a sandboxed
widget, because it shows and changes the checklist file, which a widget can't reach (D18). It is on
the grid only once you add it, as the tile `builtin-tasks`.

**Pages (2026-12-29).** The grid used to scroll. Now it is split into pages of 12 columns and 8 rows
that share the height of the window, so everything on a page is in view on any screen; a long list
still scrolls inside its own widget. The number of rows is fixed, not worked out from the window, so
a widget stays on its page when the window changes size. `dashboard.json` keeps each tile's `page`
and the size you gave it. Tiles without a page (older layouts) go to the first page with room.
Stretching over empty space is only drawn, never saved, and is off in Edit layout, so you can see the
room that is left and shrinking a widget has an effect. A widget can't be made bigger than the room
on its page. Widgets on other pages stay loaded, so turning a page doesn't reload them.

Not yet: widgets that read Obsidian notes, and other systems than macOS.

## D37 — Code chats are read where Claude Code keeps them (2026-12-28)

The Code page (experimental) lists and reads Claude Code's session files and hands off to another
app to continue one. It doesn't copy them into the chat folders, so there is no second copy to fall
out of date or to sync into Obsidian, and it doesn't reply in them: that would mean running the
agent, with its permission prompts and tool output, which the Claude app and the terminal already
do. Managing terminals (as `fly` does) stays out for the same reason.

Code chats are listed in the chat sidebar, mixed by date with your own, not behind a Chat / Code
switch, so there is one list to look in. They stay out of the chat index: they aren't Markdown
files and can't be renamed, moved or deleted from here.

`code_chats.rs` owns the format, which isn't documented: it reads the records it knows and skips
the rest, never writes, takes a session id rather than a path, and answers the main window only. The
list reads the first and last part of each file and keeps the result until the file changes, since
the files run to gigabytes in all. Search reads them all each time, on several threads, and a newer
search stops an older one; an index would be a second copy to keep up to date.

Which sessions are running comes from the small files Claude Code keeps in `~/.claude/sessions`,
so no hooks are needed and its settings aren't changed.

The Claude app is opened with `claude://resume?session=<id>` and, for a new session, the
`claude://code/new?folder=<path>` link its own Finder service uses. Tried on 2026-12-28: resume
opens a session the app already has, and imports one started in a terminal once. The terminal gets
a `.command` script that removes itself, which needs no Automation permission.

Not yet: Codex and other agents, replying from Interfacer, and saving a session as a chat.

Pins and the project a code chat is in are kept in `code-chats.json` in the app's config folder,
not in Claude Code's files, which are only ever read. So they don't follow you to another computer
or show in Obsidian, unlike a chat's own `project-id`.

## D38 — The Mail widget reads Gmail through Google's connector (2026-12-28)

**Decision:** Home has a built-in Mail widget. It calls one tool, `search_threads`, on a connector
named Gmail, the same way D20's views call theirs (`floating.rs`). The catalog's Gmail entry asks
Google only for `gmail.readonly`.

**Why:** Google runs the server, so the app needs no mail code or password handling. Read-only
access means a message written to mislead the model can't make it send or delete mail.

**Limits:** connecting Gmail also gives chats its read tools. The server lists tools that write too;
Google refuses them without the access to do it. Email text is shown only as text, and a thread's
link is opened only if it goes to `mail.google.com`.

**Sign-in:** Google's servers list their tools to anyone and refuse only the calls, so a service that
needs your own sign-in client counts as signed out until there is a saved sign-in. Tried with a real
account on 2026-12-28: read-only access was enough.
