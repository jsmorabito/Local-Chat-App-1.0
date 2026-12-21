---
title: Permissions and approvals
section: Using Interfacer
order: 40
icon: shield
summary: Hard limits that never change, and the permission mode that decides what asks first.
featured: true
---

The assistant can use tools: your notes, shell commands, web search, a browser and connectors (MCP servers). Every tool call goes through a permission check in the app's Rust backend before anything happens. The check has two layers: **hard limits**, which nothing can turn off, and the chat's **permission mode**, which you choose.

## Hard limits

These apply in every mode, Bypass and Auto included. A chat file or the assistant cannot change them.

- **Only your approved folders.** Reads and writes stay inside the libraries you added.
- **Not its own file.** A chat can read its own file but never change or delete it, so it cannot change its own settings.
- **A chat's own folders.** A chat with a `folders` list can only use those folders.
- **Never `.obsidian`.** A vault's settings folder is never read or written.
- **No escaping.** Paths with `..`, links that lead out of a folder and absolute paths outside your libraries are refused.
- **Keys stay in the keychain.** They are never written to chat files or sent to the chat window.

A call that breaks a hard limit is **blocked**: it does not run, you are not asked, and the assistant is told why.

## Permission modes

Choose the mode in the menu above the message box, or press `Alt` with `1` to `5`. Each chat keeps its own mode. New chats start in Manual unless you change it in **Settings › Permissions**.

| Mode                     | Reading and searching notes | Changing notes | Commands and MCP tools |
| ------------------------ | --------------------------- | -------------- | ---------------------- |
| **Manual** (Alt+1)       | Runs                        | Asks first     | Asks first             |
| **Accept edits** (Alt+2) | Runs                        | Runs           | Asks first             |
| **Plan** (Alt+3)         | Runs                        | Refused        | Refused                |
| **Bypass** (Alt+4)       | Runs                        | Runs           | Runs                   |
| **Auto** (Alt+5)         | Runs                        | Reviewed       | Reviewed               |

> [!warning] Bypass is never a starting mode. It turns on only after you confirm a warning, for that one chat, and only until you turn it off or quit. A chat file that says `bypass` or `auto` opens in Manual until you choose the mode yourself.

## Auto mode

Auto decides most calls for you in three steps. Fixed rules run reads inside your folders and block anything that breaks a hard limit. A **reviewer** model, the one you pick in Settings › Permissions, sees the recent conversation and the exact call and answers allow, deny or ask. Every tool result is also screened for text that tries to give the assistant instructions; a flagged result is held for you to withhold or pass on.

If the reviewer denies three calls in a row, or twenty in a session, the chat falls back to Manual.

## Commands, apps and Mac actions

Shell commands, opening apps and the Mac actions (volume, clipboard, notifications, Shortcuts, screenshots) are all off until you turn them on in Settings, and each asks first unless you chose "Without asking" for it.

## Unattended runs

[Scheduled tasks](schedules.md) and [subagents](subagents.md) run with nobody watching, so they use only Plan or Accept edits. Anything that would ask is refused and reported.

The full rules, including web search, the browser and connectors, are in `docs/permissions.md` in the repository.
