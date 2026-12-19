---
title: Subagents
section: Using Interfacer
order: 54
icon: layers
parent: agent-folder
summary: Hand a job to a helper that works in a clean conversation and reports back.
---

When a job would fill the chat with reading ("go through these five notes and list the open questions"), the assistant can call the `delegate` tool. A helper does the work in a clean conversation and returns only its final answer, so what it read does not use up the parent chat's context.

- **Each helper is a chat file**, tagged `subagent`, saved next to its parent and linked from the tool line, so you can open it and see what it did. Helper chats are left out of the main sidebar list and out of chat search; the sidebar has a "Show helper chats" group.
- **It never has more permission than the parent, and it never asks.** A parent in Manual, Plan or Auto gives the helper Plan (read only). A parent in Accept edits or Bypass gives it Accept edits.
- **Limits.** Ten model-and-tool steps, five minutes, one helper at a time per chat, and a result cut at 8,000 characters. Stopping the parent's reply stops the helper. Helpers cannot start helpers.
- **Model.** A helper uses the [helper model](models-and-providers.md#helper-model) when one is set.

A parent run by Claude Code does not get `delegate`: Claude Code has subagents of its own.
