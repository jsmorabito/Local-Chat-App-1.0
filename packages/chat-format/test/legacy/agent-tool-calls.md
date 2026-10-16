---
type: Chat
title: "Organise research notes"
created: "2026-03-01T10:00:00.000Z"
updated: "2026-03-01T10:05:00.000Z"
model: "claude-sonnet-4-6"
provider: "anthropic"
tags:
  - llm-chats
agent: true
---

## User

Find my research notes and append a summary.

## Assistant

> [!note]- Claude Sonnet 4.6

> [!info]- 3 tool calls
>
> **obsidian_search**
> `{"query":"research"}`
>
> **obsidian_read_note**
> `{"path":"Notes/Research/a.md"}`
>
> **obsidian_append_note**
> `{"path":"Notes/Research/very-long-folder-name/very-long-folder-name/very-long-folder-name/very-long-folder-name/very-long-folder-name/very-long-folder-name/very-long-folder-name/very-long-folder-name/very-long-folder-name/very-long-folder-name/very-long-folder-name/very-long-folder-name/very-long…`

I found two notes and appended a summary to the long one.

## User

Thanks. Anything else?

## Assistant

> [!note]- Claude Sonnet 4.6

No, that's everything.