---
title: Memory
section: Using Interfacer
order: 51
icon: brain
parent: agent-folder
summary: Two short notes the assistant keeps about the work and about you.
---

Memory is two Markdown files in the agent folder:

- `Memory/MEMORY.md` holds what the assistant has learned about the work: conventions, decisions, how things are set up.
- `Memory/USER.md` holds what it knows about you: preferences, role, how you like to work.

Every reply starts with a snapshot of both. They are described to the model as background, not instructions.

## How it changes

The assistant writes memory with a `memory` tool and nothing else does. It can add an entry, replace one or remove one. Each entry is one short line, and each file has a size limit, so when one is full the assistant has to merge or remove old entries before adding a new one. A change shows up in the next chat, not the current one.

Memory needs an agent folder; without one the tool says so. Because memory is sent with every reply, **a write to a memory note always asks for approval**, in every mode. You can also open the files and edit them yourself.
