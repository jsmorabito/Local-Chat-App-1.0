---
title: The agent folder
section: Using Interfacer
order: 50
icon: folder
summary: The one folder every reply starts from: instructions, memory, skills, schedules and reports.
featured: true
---

The **agent folder** is a library you choose in **Settings › Libraries**. It is where the assistant's standing context lives, so every chat starts from the same place. It is usually an Obsidian vault, which means you can read and edit all of it in Obsidian.

The app needs one: if none is chosen, it asks when it opens.

## What goes in it

| Path                     | What it is                                                                                         |
| ------------------------ | -------------------------------------------------------------------------------------------------- |
| `AGENTS.md`              | Standing instructions, sent at the start of every reply. Long files are cut, and the chat says so. |
| `Persona.md`             | Optional. Voice and manner only. It never overrides `AGENTS.md`, permissions or what you ask.      |
| `Memory/`                | Two short notes the assistant keeps itself. See [Memory](memory.md).                               |
| `Skills/`                | Written instructions for kinds of task. See [Skills](skills.md).                                   |
| `Schedules/`             | Prompts that run on a timetable. See [Scheduled tasks](schedules.md).                              |
| `Reports/`               | Where the assistant saves what it makes. You can choose another folder name in Settings.           |
| `Notes/Checklist.md`     | The checklist in Tasks.                                                                            |
| `Notes/Floating note.md` | The note in the floating window.                                                                   |

> [!note] A write to `Persona.md`, a memory note, a `SKILL.md` or a schedule always asks first, in every mode, because each steers everything that comes after.

## Helpers and quick chats

[Subagents](subagents.md) and scheduled runs get the agent folder's instructions, memory and skills but not `Persona.md`, so a report stays plain and on task.
