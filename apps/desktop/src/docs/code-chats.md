---
title: Code chats
section: Using Interfacer
order: 54
icon: square-terminal
summary: Read your Claude Code sessions and continue them in the Claude app or a terminal.
---

The **Code** page lists your Claude Code sessions, newest first, with each one's title, project folder, branch and last activity. It is experimental: turn on **Code chats** in [Settings › General](#/settings/general), under Experimental.

## Read a session

Pick one to see your messages and Claude's replies. Tool calls are folded into one line that you can open. A long session shows its last 100 messages, with **Load earlier** above them.

Thinking, what helper agents said and Claude Code's own records are left out. A message you went back and replaced is left out too. Images show as `[image]`, and long tool results are cut short.

## Continue a session

- **Open in Claude** (macOS) opens it in the Claude desktop app. A session that started in a terminal is added to the app's sidebar when you do this.
- **Open in Terminal** runs `claude --resume` in the session's folder. You get an error if the folder is gone.

## What it reads

The page reads the files Claude Code keeps in `~/.claude/projects` (or your `CLAUDE_CONFIG_DIR`). Interfacer never writes to them, and doesn't copy them into your chat folders. The assistant in your chats isn't given these sessions, though a command you let it run can read any file your account can.

The format of these files and the link into the Claude app aren't documented, so a Claude update can break either. A record the page doesn't know is skipped.
