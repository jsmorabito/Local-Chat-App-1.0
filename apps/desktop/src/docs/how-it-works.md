---
title: How it works
section: Using Interfacer
order: 15
icon: book-open
summary: What happens when you send a message, in plain words.
featured: true
---

This page explains Interfacer from where you sit. It leaves out the code. Each part ends with a link for readers who want the detail.

## When you send a message

The assistant does not remember you between chats on its own. Each time you send a message, Interfacer puts together what it needs and sends it to the model you chose. The model sees:

- **Your messages** in this chat, and its own earlier replies.
- **Your standing instructions**, if you set up an [agent folder](agent-folder.md): your instructions file, your memory notes, and the list of skills you have.
- **The project's notes**, if the chat belongs to a project: its shared instructions and its pinned notes.
- **The chat's own prompt**, or your default prompt from Settings.
- **The tools it may use**, such as reading your notes or searching the web. Only the tools you have turned on are offered.
- **A few working habits**, when it has tools: do the task instead of describing it, look before it edits, take facts from tool results instead of memory, and check its work before saying it is done.

> [!tip] You can see exactly this for any chat. Open the chat's ⋯ menu and choose **Behind the scenes…**. It lists each part in the order it is sent, with its size. Nothing is sent when you look.

Want the exact order? See [How a request is built](how-a-request-is-built.md).

## Tools and approvals

The assistant can do more than talk. It can read and change your notes, run commands, search the web and use connected apps. It never gets to do these on its own say-so. Every action is checked first.

Some limits never change, in any mode. The assistant stays inside the folders you added. It cannot touch an Obsidian vault's settings folder. It cannot change the chat file it is working in.

On top of that, each chat has a **mode** that you choose above the message box:

- **Manual** is the careful default. The assistant can read, but it asks before it changes anything or runs anything.
- **Accept edits** lets it change your notes without asking. Commands still ask.
- **Plan** lets it read and think, and nothing else. When you like the plan, you approve it.
- **Auto** lets a second model review each action and allow, refuse or ask you.
- **Bypass** asks nothing. It turns on only after you confirm a warning, and only for that chat.

Deleting a note moves it to a `.trash` folder, so you can get it back.

More in [Permissions and approvals](permissions.md).

## Sending while it works

You don't have to wait for a reply to finish. Press **Enter** and the assistant wraps up at its next safe point (a step already running finishes), keeps what it did, and your message goes next. Press **Cmd+Enter** (**Ctrl+Enter** on Windows and Linux) to send it when the reply is done instead. The waiting message shows above the box, with Undo, and **Stop** gives it back to you. See [Sending while it works](sending-while-it-works.md).

## Memory, skills and schedules

What the assistant keeps lives in ordinary files in your agent folder. You can open them in any editor, change them, or delete them.

- **Memory** is two short notes: what it has learned about your work, and what it knows about you. It asks before it changes them.
- **Skills** are written instructions for a kind of task. It reads one before it does that task.
- **Schedules** are prompts that run on a timetable while Interfacer is open. Each run is a normal chat you can read.

Because these are plain files, nothing is hidden. If the assistant gets something wrong, fix the file. See [The agent folder](agent-folder.md), [Memory](memory.md), [Skills](skills.md) and [Scheduled tasks](schedules.md).

## Long chats

A model can only take in so much at once. When a chat gets long, Interfacer stops sending the oldest messages. It sends a short summary of them instead, and it tells you it did. It also clears old tool results first, because they are the bulkiest.

Nothing is deleted. Every message stays in the chat file. If you want the assistant to look at something old, you can ask it to search your chats. See [Models and providers](models-and-providers.md#long-chats).

## Where your data lives

Your chats are Markdown files in the folders you added, on your computer. Chats are not stored anywhere else by the app. What leaves your computer is what is sent to the model service you chose (nothing, if the model runs on your computer), plus anything you turn on yourself, such as web search.

Before text is sent, Interfacer hides things that look like secrets: API keys, tokens, private keys and card numbers. You can change this in Settings. It cannot know what is secret in your notes, so it hides patterns, not meaning. Your own API keys are kept in the system keychain and never written to a chat file.

See [Chats and libraries](chats-and-libraries.md) and [Models and providers](models-and-providers.md).
