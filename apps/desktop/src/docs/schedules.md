---
title: Scheduled tasks
section: Using Interfacer
order: 53
icon: clock
parent: agent-folder
summary: Prompts that run on a timetable while the app is open.
---

A schedule is a Markdown file in `Schedules/` in the agent folder. Its frontmatter holds the timetable (`cron`), the `model`, the permission `mode`, `enabled` and the last run's result; the body is the prompt. You can edit it in Obsidian, and the app watches the folder.

The **Schedules** page lists each schedule with its next run, its last result and a **Run now** button. The assistant can propose a new one with its `schedule` tool, which always asks you first.

## How a run works

- **Each run is a normal chat**, saved in your chat folder and titled with the schedule and the date, so you can read it, continue it and search it.
- **The app must be open.** Replies are written by the app's window, so a schedule fires only while Interfacer runs (it can sit in the menu bar). A missed run is not caught up: on start the app runs a schedule at most once for the whole time it was closed, and says so in the chat.
- **Nobody is there to approve anything.** A run uses Plan or Accept edits only, never Manual, Auto or Bypass. Anything that would ask is refused and the run says what it skipped.
- **Limits.** One run at a time, a cap on tool calls and time per run, and a schedule turns itself off after three failed runs in a row.

Times are in the computer's local time.
