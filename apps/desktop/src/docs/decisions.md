---
title: Design decisions
section: Developers
order: 90
icon: book-open
summary: The choices behind the app, and where the full reasoning is written down.
---

`docs/decisions.md` in the repository records each decision with the options considered and why one was picked. Newest entries are at the bottom. This page lists what they are about.

## Format and storage

- **Branches are separate linked files.** Each branch is a complete chat any reader can open (D2).
- **Projects use the plugin's `PROJECT.md`**, and chats point to projects by id (D3).
- **Message metadata lives in HTML comments** in the message text (D4).
- **Tool results are stored, capped and redacted** (D6).

## Safety

- **A file cannot grant itself Bypass or Auto** (D5).
- **API keys never leave Rust**, and provider requests go through Rust (D12).
- **Manual mode's questions, the shell tool being off by default** (D13, D14).
- **Auto's reviewer runs in the front end, and screens tool results** (D16, D17).

## Platform

- **Svelte 5 with Vite** for the front end (D7).
- **Sharing packages with the plugin** by a git submodule and a `file:` dependency (D8).
- **Rust crates** for the keychain, file watching, process spawning and file access (D9).
- **MCP through the official Rust SDK** (D15).

## Features

- **Widgets** are sandboxed pages that read data through the gate (D18).
- **Web search and the browser** reach the internet only when turned on, and ask on first use (D21).
- **The app updates itself** from GitHub releases (D27).
- **Long chats** use a window, cleared tool results and a rolling summary (D28).
- **Artifacts** are HTML files in an `Artifacts` folder, shown with no network (D31).
- **Scheduled tasks, subagents, compaction and the helper model** have their own entries near the end.

Each entry says what was built and, where it differs, what was left out. Read the entry before you change a feature it describes. See also [Permissions and approvals](permissions.md) and [Chat file format](chat-format.md).
