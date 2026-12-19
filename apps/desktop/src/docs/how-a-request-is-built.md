---
title: How a request is built
section: Developers
order: 75
icon: layers
summary: What goes into the model's system prompt on each send, and in what order.
featured: true
---

Several pieces of text reach the model on every send. They are joined into one system prompt, and the tool definitions go beside it, not inside it. This page lists the pieces in the order they are sent, and where each comes from.

## The order

```text
 1. Agent folder          intro, Persona.md, skills list, memory, AGENTS.md
 2. Project and folders   project instructions, pinned notes, artifact note,
                          the chat's folder limit, channel memory
 3. Extra context         anything the view was given on top (rare)
        └─ 1 + 2 + 3 are the "context", joined with blank lines
 4. The chat's prompt     the chat's own system prompt, else Settings' default
 5. Long chats only       notes about cleared tool results, the rolling summary
 6. Tool guidance         added on every tool step, when tools are on offer:
                          how to work, steering for some models, a note on results
```

The tool definitions (each tool's name, description and input schema) are sent separately from this text. Messages follow as the conversation.

## Where each piece comes from

1. **Agent folder** (`lib/agentFolder.ts`, `agentContext`). If you chose an agent folder: a short intro saying where reports and files go, then `Persona.md`, the list of skills, the memory notes and `AGENTS.md`. See [The agent folder](agent-folder.md). `Persona.md` is added only for chat replies.
2. **Project and folders** (`lib/projectContext.ts` and `projectContextFor` in `ChatView.svelte`). The project's shared instructions, its pinned notes and a note about artifacts; then, for a chat limited to some folders, which ones it may use. A sidebar channel also gets the quick chat's older memory note.
3. **Extra context.** Whatever the parent view passes as `context`.
4. **The chat's prompt.** `combineSystem` puts the context first and the chat's own system prompt after it. If the chat has none, the default prompt from Settings is used.
5. **Long chats.** `streamReply.ts` adds notes about tool results it cleared and the rolling summary of messages it left out. See [The tool loop](tool-loop.md).
6. **Tool guidance** (`withToolNote` in `lib/tools.ts`). With tools on offer, each model call ends the system prompt with `WORK_GUIDANCE`, extra steering for some models and `TOOL_RESULTS_NOTE`.

> [!tip] You can see all of this for a real chat. In a chat's ⋯ menu, **Behind the scenes…** shows each part in send order with its size, the tools with their sizes and a rough token count. Nothing is sent.

## Other windows build their own

- **Quick chat** and the floating window start from `quickSystem` in `lib/quickThread.ts`: the quick assistant's instructions and the older memory note.
- **Helpers** (see [Subagents](subagents.md)) get the agent folder's context without `Persona.md`, and the task as their only message.
- **Scheduled runs** get the agent folder's context and a note about the run, such as which actions will be refused.

`lib/behindTheScenes.ts` mirrors how the request is assembled so the dialog matches what is sent. When you change how the prompt is built, change it there too, and update this page.
