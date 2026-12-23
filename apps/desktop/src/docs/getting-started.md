---
title: Start guide
section: Getting started
order: 10
icon: rocket
summary: Set up a chat folder and a model, and send your first message.
featured: true
---

Interfacer is a desktop chat app for working with AI models. Every chat is a Markdown file in a folder you choose, so you can read, search, edit and back up your chats with any tool. The same files open in the Obsidian plugin.

## What you need

- **A folder for your chats.** This can be a folder of its own or a chat folder inside an Obsidian vault. Interfacer only reads and writes inside the folders you approve.
- **A model.** Either an account with a provider such as Anthropic, OpenAI or Google (you paste an API key), or a model running on your own computer, such as Ollama or LM Studio. Claude Code is also supported as a provider.

## Set up

1. Open **Settings › Libraries** and add a folder. Interfacer calls a folder it may use a _library_. See [Chats and libraries](chats-and-libraries.md).
2. Open **Settings › Models**, add a provider and pick a default model. See [Models and providers](models-and-providers.md).
3. Go back to the chat page and send a message. The chat appears in the sidebar and as a new file in your library.

> [!tip] Open the settings from anywhere with the Help button in the window, or with `⌘ ,`.

## Choose how much the assistant may do

Each chat has a permission mode, shown above the message box. New chats start in **Manual**: the assistant can read your notes, and it asks before it changes anything or runs anything. Read [Permissions and approvals](permissions.md) before you turn on a looser mode.

## Next steps

- Choose your [agent folder](agent-folder.md) when the app asks, and give the assistant standing instructions and memory in it.
- Learn what a chat file looks like in [the chat file format](chat-format.md).
- Find your way around the code in [Architecture](architecture.md).
