---
title: Coding chats
section: Using Interfacer
order: 55
icon: square-terminal
summary: A chat that reads and changes the files in a folder and runs commands there, with any model.
---

A coding chat works in one folder on your computer. It is experimental: turn **Coding chats** on in
[Settings › General](#/settings/general), under Experimental.

Choose **New coding chat** in the sidebar and pick a folder. Then pick a model and say what you
want done. The model needs tools turned on.

## What it can do

- Read, find and search files. In a git repository, searches leave out what `.gitignore` lists;
  elsewhere they leave out the usual build and dependency folders.
- Edit and create files. The prompt shows what changes before you allow it.
- Run commands in the folder, when **Let the assistant run commands** is on in
  [Settings › Integrations](#/settings/integrations). They use your shell's `PATH`.
- Use connectors, the web and the to-do list, like other chats.

The folder's `CLAUDE.md`, or else `AGENTS.md`, is sent with each message. Your note tools, memory
and skills aren't offered in a coding chat. A reply can take up to 100 tool steps.

## What it asks about

The chat's [permission mode](#/docs/permissions) applies. In addition:

- Reading a file that usually holds keys, such as `.env`, asks first, except in Bypass. Searches
  skip those files.
- Changing `CLAUDE.md` or `AGENTS.md` asks, even in Accept edits.
- Nothing is written inside `.git`, and a file that changed since the model read it isn't
  overwritten.

**A command can reach any file your account can**, not only the folder. Read commands before you
allow them, and be careful with Auto and Bypass.

A chat remembers its folder on this computer. On another, choose it again at the top of the chat.
