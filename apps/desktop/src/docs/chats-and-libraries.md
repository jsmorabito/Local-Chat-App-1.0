---
title: Chats and libraries
section: Using Interfacer
order: 20
icon: message-square
summary: Chats are Markdown files in folders you approve, shared with the Obsidian plugin.
featured: true
---

## Chats are files

One chat is one UTF-8 Markdown file. The top of the file holds the chat's settings (its title, model, permission mode and so on) and the rest holds the messages, with each reply's tool calls written as callouts. Nothing about a chat lives in a database, so a chat you delete in a file manager is gone from the app too, and a chat you edit in an editor shows the edit.

The full description is in [the chat file format](chat-format.md).

## Libraries

A **library** is a folder that holds chats. Interfacer finds chats by scanning a library for Markdown files whose frontmatter says `type: Chat`. You can have several libraries, for example one for the app and one inside each Obsidian vault. Add and remove them in **Settings › Libraries**, where each one has a label and a role.

The app never reads or writes outside your libraries, never touches a vault's `.obsidian` folder, and refuses paths that try to leave a library. These are hard limits that no permission mode changes (see [Permissions and approvals](permissions.md)).

## Branches

Editing a message or regenerating a reply makes a **branch**: a separate, complete chat file linked to the one it came from. Each branch opens as an ordinary chat, in the app and in the plugin. Deleting the original never breaks a branch.

## Projects

A **project** is a folder with a `PROJECT.md`. Its body is shared instructions that go before the chat's own system prompt, and its pinned notes are reference files added to every chat in the project. Projects use the plugin's existing format, so projects made in Obsidian show up here.

A project's page has four tabs:

- **Overview**: its name and description (click to change them), what it is linked to, its resources (links such as design files, each with its site's icon), its reference files and its shared instructions. What you type is saved as you go.
- **Chats**: its chats and code chats, latest first.
- **Issues**: the open issues of what the project is linked to: a task app team or project, a GitHub repository, or a whole Linear workspace (each workspace is its own connector). Set these on the Overview tab. Interfacer only reads them; click one to open it.
- **Artifacts**: the pages in the project's `Artifacts` folder, and the reports about it. A report is about a project when it has `project:` with its name, a tag or a `[[link]]` with its name, or sits in a folder of that name in your reports folder.

**Open file** at the bottom of the Overview tab opens the project's Markdown file. If the project is in an Obsidian vault, it opens in Obsidian; otherwise it opens in the app your computer uses for Markdown files. A vault that is above the chat folder is found only with Settings › Integrations › Obsidian on.

## Deleting and recovering

Deleting a note or chat moves it to the library's `.trash` folder, where you can recover it.

## Searching

The sidebar search box searches titles and message text across your libraries. The assistant has its own `search_chats` tool, which uses the same index and can limit a search by date.

To find your newest notes, the assistant's `list_notes` tool takes `sort: "modified"` and a `limit`. It lists notes newest first with the date each was last changed (UTC), across every library when none is named, so "my 5 most recent notes" is one call. Without it, a model has to guess which notes are recent.
