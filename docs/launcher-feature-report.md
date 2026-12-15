# Launcher feature report

Written 2026-12-14, before Launcher was removed from this machine. It lists what Launcher does,
so you can choose what to build into Local Chat's launcher later.

**Sources:** Launcher's README and user guides (`~/Launcher/docs/guide/`), and row counts from its
local database. The Launcher MCP server would not connect when this was written, so nothing here
was checked by running the app. I did not read Launcher's source.

**Licence:** Launcher is a fork of Asyar. Its app is GPL-3.0; its SDK is MIT. Local Chat is MIT. Use
this report as a feature list only. Write each feature fresh, and do not copy or translate
Launcher or Asyar code (see the `launcher-feature-decision` memory). Public crates such as enigo
and fuzzy-matcher are fine.

## What you actually used

Counts from `org.launcher/launcher_data.db`. They show which features were more than a demo.

| Feature                                                                 | Evidence                            |
| ----------------------------------------------------------------------- | ----------------------------------- |
| Clipboard history                                                       | 1,056 items stored                  |
| App and command search                                                  | 271 indexed items, 16 saved queries |
| AI agents                                                               | 1 agent, 2 threads, 5 messages      |
| Connectors (OAuth)                                                      | 3 connector accounts, 3 tokens      |
| Your own extensions                                                     | Linear and Tasks (see below)        |
| Cloud sync                                                              | 94 journal entries                  |
| Theme                                                                   | Catppuccin (an Asyar extension)     |
| Runs                                                                    | 3 run-history rows                  |
| Snippets, notes, scripts, shortcuts, aliases, MCP servers, pinned files | Zero rows. Never used.              |

Your two extensions:

- **Linear:** create an issue and browse or open issues in any connected workspace. Uses a
  connector for sign-in, registers tools so agents can call it, and opens links in the browser.
- **Tasks:** create, browse and search tasks in your Task app. Same shape as Linear.

## Core features

### Search and launch

- Fast fuzzy search over installed apps, commands, files, snippets, notes and portals.
- Type `@` to search only runnable commands.
- Press Up on an empty search bar to recall recent queries.
- Per-item alias (1-10 characters, for example `c` opens Chrome) and per-item global hotkey.
  A Shortcuts view lists every binding. Hotkeys accept F1-F24 and a Hyper key (all four modifiers).
- Context modes: a prefix such as `ask ai` or a URL puts a chip in the search bar. Esc leaves it.
- Commands can take up to three typed arguments, filled in with Tab.
- Escape behaviour is a setting: step back, hide, or reset.

### Calculator (always on, no trigger word)

Math, percentages and tips, unit conversion, cooking measures (ingredient to grams), currency and
crypto with cached rates, natural-language dates ("days until christmas"), world clocks ("time in
tokyo"), number bases, colour conversion and ratios. Enter copies the answer. The answer also shows
as a live subtitle on the result row. Settings: refresh interval, preferred currency, number format.

### Clipboard history

- Text, rich text, images and file paths, with the source app and window title.
- Grouped by Pinned, Today, Yesterday, This Week, This Month, Older. Markdown, code and LaTeX previews.
- Favourites survive "clear". Paste as plain text. Multi-select, then merge into one paste.
- Retention window from 1 minute to 90 days.
- Privacy: ignores items the OS marks concealed or transient, has a password-manager app denylist,
  and redacts known secret formats (AWS, GitHub, GitLab, Stripe, Slack, OpenAI, Anthropic, JWT,
  PEM keys, Luhn-valid card numbers).

### File search

- Own index of the home folder with skip rules (caches, `node_modules`, build output, VM images).
  Settings let you narrow folders and add excludes.
- Image thumbnails, text previews, and Quick Look-style previews on macOS.
- Pin favourites. Send a file to AI chat with its content filled in. Reveal, copy path or name,
  open in Terminal.
- "Search everywhere" falls back to Spotlight on demand.

### Snippets

- Keyword expansion in any app, without opening the launcher (needs Accessibility on macOS).
- Placeholders: selected text, clipboard, UUID, date, time, date and time, weekday, with custom
  date formats. A `{` key opens a placeholder picker.
- A private tag keeps a snippet out of cloud sync.

### Notes

- Markdown notes with search, pinning, duplicate, export and copy as Markdown.
- Quick capture: `note <text>`. Daily log: `today <text>` appends to a note titled with the date.
- Sticky notes: a note detaches into an always-on-top desktop window.

### Portals and quicklinks

Named URL launchers with an emoji icon. A `{query}` placeholder takes text after Tab. Also
`{Selected Text}` and `{Clipboard Text}`.

### Scripts

- Watched folders: every executable script becomes a command, picked up without a restart.
- Header comments set the title, icon and up to three typed arguments.
- Modes: silent, compact, full output, inline. Inline re-runs on a timer (10 seconds minimum) and
  shows the output as the row's subtitle.
- A Script Library view lists scripts and explains problems (bad header, not executable).

### Window management

- 17 layout presets: halves, quarters, thirds, two-thirds, maximize, center.
- Moving a window across monitors, saved custom layouts, and "Restore previous" to undo.
- A window switcher with fuzzy search, close, and copy title.

### Screen OCR

Drag a box on screen and the text goes to the clipboard. Runs on-device (Apple Vision) and passes
through secret redaction. Works well with a global hotkey.

### System commands

Lock, sleep, hibernate, restart, shut down, log out. Restart, shut down and log out ask first.
Each can have a hotkey.

### Browser integration

A companion extension for Chromium browsers lets Launcher search bookmarks, history and open tabs,
and switch to a tab. Each browser must be approved by you, and you can revoke it. A setting picks
which browser opens links.

### Usage stats

Local launch counts, most-used items, recent activity and estimated time saved. Can be cleared.
Suggests which frequent items deserve an alias or hotkey.

### Walkthrough

An onboarding checklist that ticks items off when you actually use the feature, and only shows
what you have not tried. Extensions can add tasks.

## AI features

- **Agents:** each has its own provider, model, system prompt, and toolset. They have persistent
  threads, streaming replies, cancel, copy last reply, LaTeX, syntax highlighting and Mermaid.
  A built-in assistant opens with Tab on an empty launcher. History is capped (default 100
  threads) and pinned threads are kept.
- **Providers (bring your own key):** OpenAI, Anthropic, Google, Ollama, OpenRouter, and any
  OpenAI-compatible endpoint. Keys live in the OS keychain.
- **Built-in agent tools (eight):** calculator, clipboard read/write, file read/write, shell,
  web fetch, launcher search. Web search is a separate tool (DuckDuckGo fallback, or Brave or
  Tavily keys). Gemini and OpenAI hosted search can be switched on.
- **Silent agents:** the standout feature. Pick an input (selected text, clipboard, a typed
  argument, or nothing) and an output (replace the selection, copy, paste at cursor, or a HUD
  with the last line). Bind a hotkey. Select text anywhere, press the key, and the result replaces
  it with no window. Used for grammar fix, translate, shorten. A built-in Grammar Fix ships.
- **MCP servers:** add manually or import from Claude Desktop, Cursor, Cline, Continue and Zed.
  Per-agent tool assignment, first-call permission prompts for write and exec tools, a strict
  mode, and an audit table. Bun and uv are downloaded on first use, with consent and a checksum.
- **Secret redaction before the provider call:** pasted keys and tokens are masked in messages.
- **AI extension builder:** describe an extension in plain language and an agent scaffolds, builds
  and checks it. Uses your own Anthropic key.
- **Runs tracker:** live status dots for running agents and scripts. Failed runs stay until you
  dismiss them. Finished agent threads stay until you close them.

## Extensions and platform

- **Extension store**, **Create Extension** scaffold, a CLI (`dev`, `build`, `publish`), and a My
  Extensions view.
- **Sandbox:** each installed extension runs in an isolated iframe. Its declared permissions are
  checked twice, once in the front end and once in the backend. Permissions: clipboard, file,
  network, shell, open-url, notifications, store, tools, runs, connectors.
- **Extension capabilities:** actions in the action panel (⌘K) at extension and command level,
  deep links (`launcher://extensions/<id>/<command>?param=…`), background schedules (1 minute to
  24 hours, run while the launcher is closed), live subtitles, HUD toasts, and a tray menu.
- **Connectors:** OAuth accounts that extensions share. This is how your Linear and Tasks
  extensions sign in.
- **Themes**, with a Catppuccin theme available. UI languages: English, Brazilian Portuguese,
  Simplified and Traditional Chinese.
- **Platforms:** macOS, Windows, Linux (X11). Wayland needs a compositor-bound summon command.

## Data, privacy and sync

- Everything is local in SQLite. No telemetry and no account needed. Clipboard text, snippet
  expansions, AI messages and extension preferences are encrypted at rest with AES-256-GCM. The
  key is in the OS keychain.
- Backup and restore as a zip: choose categories, optionally password-protect sensitive fields,
  and pick replace, merge or skip per category on restore.
- Optional cloud sync of changed items only, with optional end-to-end encryption (passphrase,
  Argon2id, 24-word recovery phrase).
- Raycast importer: snippets, quicklinks (as portals), app hotkeys and aliases from a `.rayconfig`.
- Launcher's own benchmark script compares it with Raycast (startup, memory, idle CPU).

## Suggested order for Local Chat

This fits "Interfacer", an AI-enhanced way to work with your computer, and the MIT constraint.

1. **Silent agents.** Highest value, and it matches what Local Chat already does (models,
   providers, tool choice). It needs a selected-text read, a paste-back, and a hotkey.
2. **Quick actions on the clipboard.** History with privacy filters, then secret redaction before
   anything reaches a model.
3. **Calculator, aliases and hotkeys.** Small, and they make the launcher feel complete.
4. **Screen OCR.** Small, uses the macOS Vision framework, and feeds chats.
5. **Window management.** Self-contained and well specified.
6. **Snippets, notes, portals, scripts.** You never used these in Launcher, so wait until you want
   them. Notes may overlap with Local Chat's Markdown chats and the Obsidian plugin.
7. **Connectors and extensions (Linear, Tasks).** Do this through MCP tools rather than a store.
   The Linear and Tasks workflows are easy to reproduce as MCP servers.
8. **Skip for now:** the extension store and SDK (licensing and scope), cloud sync, Raycast
   import, browser companion, themes store.
