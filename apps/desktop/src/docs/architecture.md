---
title: Architecture
section: Developers
order: 70
icon: layers
summary: How the app is put together: the window, the Rust backend and the shared packages.
featured: true
---

Interfacer is a Tauri 2 app. The window is a Svelte 5 front end; the work that touches your files, keys and processes is Rust.

## The pieces

| Part        | Where                    | What it does                                                                                  |
| ----------- | ------------------------ | --------------------------------------------------------------------------------------------- |
| Front end   | `apps/desktop/src`       | Svelte 5 (runes) and TypeScript. Pages in `routes/`, parts in `components/`, logic in `lib/`. |
| Backend     | `apps/desktop/src-tauri` | Rust commands for files, chats, keys, tools, voice, the browser and updates.                  |
| Chat format | `packages/chat-format`   | Reads and writes chat files. Shared with the Obsidian plugin.                                 |
| Providers   | `packages/providers`     | One interface to every model service, with streaming, tool calls and redaction.               |

## The window and the backend

The front end calls the backend through `lib/backend.ts`. That file also has fallbacks, so the same pages work in a browser preview or a test with no Tauri behind them. Commands are written in `src-tauri/src` and registered in `lib.rs`. Events (a chat file changed, voice state, an artifact was made) come back as listeners, each handed to a `createScope()` so it stops when its component goes.

Routes are hashes (`#/chat/<key>`, `#/settings/models`, `#/docs/permissions`) parsed in `lib/router.ts`, which works in the Tauri webview without a server. A chat's key is `"<library id>/<path>"`.

## Where the model's reply is written

Replies are streamed by the window, in `lib/streamReply.ts`, not by Rust. Rust hosts the tools and the permission gate. See [The tool loop](tool-loop.md) for how one reply runs.

## The permission gate

Every tool call goes to the gate in Rust (`gate.rs`) before it runs. It checks the path guard (`pathguard.rs`), the chat's mode and, in Auto, the rules engine (`rules.rs`) and the reviewer. The window cannot skip it. See [Permissions and approvals](permissions.md).

## Other windows

The floating chat, the quick action window the talk key opens, the launcher and the dictation pill are small windows of the same app. They load the same front end at their own routes (`#/quick`, `#/action`, `#/launcher`, `#/pill`), and a link in one of them opens in the main window.

## Why these choices

The reasons for the main choices (Svelte, sharing packages with the plugin, keeping keys in Rust, MCP through the official Rust SDK) are recorded in [Design decisions](decisions.md).
