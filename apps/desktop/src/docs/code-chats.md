---
title: Code chats
section: Using Interfacer
order: 54
icon: square-terminal
summary: Your Claude Code sessions beside your chats, to read, search, start and continue.
---

With **Code chats** on, your Claude Code sessions are listed in the sidebar in their own **Code chats** section, grouped by folder with the latest first, each with a code icon. It is experimental: turn it on in [Settings › General](#/settings/general), under Experimental.

The latest 10 are listed; **Show more code chats** adds more. A dot shows a session that is working, and an orange one a session that is waiting for you.

## Pin them and add them to projects

Use a code chat's **⋯** menu to **Pin** it or **Add to project**. Your own chats have **Add to
project** in the same menu. A project's page lists its chats and code chats on its Chats tab.

To put a whole folder in a project, point at the folder's name under **Code chats** and use its
**⋯** menu, or use **Code chat folders** on the project's page. Its code chats, new ones and those
in folders inside it too, then belong to that project. Your home folder is the exception: linking
it covers only chats run right in it. **Remove from project** on one chat takes
just that chat out.

Code chats you haven't pinned or added to a project are grouped by the folder they ran in, above
your other chats.
Interfacer keeps your pins and projects in its own settings folder, and never writes to Claude
Code's files.

## Group and sort

The funnel beside **Chats** in the sidebar groups the list by project, date or not at all, sorts
it by last update or name, and filters it by last activity or by kind of chat. Pinned chats stay
at the top, however long ago you used them. Your choices are remembered on this computer.

## Search

**Search** in the sidebar matches code chats by title, project and branch. From three letters it also searches what you and Claude said, in one message with all the words. Tool results aren't searched. The Library, Project and date filters apply to your own chats only, so code chats are left out while one is set.

## Read a session

Pick one to see your messages and Claude's replies. Tool calls are folded into one line that you can open. A long session shows its last 100 messages, with **Load earlier** above them. While the session is working, the page follows it.

Thinking, what helper agents said and Claude Code's own records are left out. A message you went back and replaced is left out too. Images show as `[image]`, and long tool results are cut short.

## Continue or start a session

- **Open in Claude** (macOS) opens it in the Claude desktop app. A session that started in a terminal is added to the app's sidebar when you do this.
- **Open in Terminal** runs `claude --resume` in the session's folder. You get an error if the folder is gone.
- **New code chat** starts one: pick a folder you have worked in, or choose another, then **Start in Claude** or **Start in Terminal**.

## What it reads

The page reads the files Claude Code keeps in `~/.claude` (or your `CLAUDE_CONFIG_DIR`): `projects` for the sessions and `sessions` for which are running. Interfacer never writes to them, and doesn't copy them into your chat folders. The assistant in your chats isn't given these sessions, though a command you let it run can read any file your account can.

The format of these files and the links into the Claude app aren't documented, so a Claude update can break them. A record the page doesn't know is skipped.
