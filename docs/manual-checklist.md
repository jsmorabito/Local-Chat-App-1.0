# Things to try in the dev build

A hands-on check of what was added from the Hermes list. Tick each box as you go. Where a step
says "asks", expect an approval prompt; where it says "doesn't ask", a prompt is a bug.

**Before you start.** Quit the installed Local Chat app (it holds the hotkey and window). Use the
dev build only. Pick a chat folder, a throwaway agent folder (Settings › Libraries › Agent), and
at least one model with a working key. Dev builds keep keys in `secrets.dev.json`, so add the key
again here if needed. Check each screen once in light and once in dark (Settings › General › Theme).

**Turn on the switches first.** Settings › General › Experimental has a switch for scheduled tasks
(section 4), helpers (5), summarizing long chats (6), commands that keep running (14, which also
needs "Let the assistant run commands" in Integrations) and "Always allow" for commands (8). All
start off, so those features won't appear until you turn them on. Also check the off state: with a
switch off, the feature is gone (no tool, no button, nothing runs).

## 1. The agent folder and memory

- [ ] Settings › Libraries › Agent: choose a folder. Without one, a chat says memory and skills are off.
- [ ] Ask the assistant to "remember that I prefer short answers". It asks before writing `Memory/MEMORY.md`. Allow it; open the file in Finder and read it.
- [ ] Start a new chat and ask what you prefer. It knows, without you saying so.
- [ ] Type `/remember` in the message box. The slash menu opens and the command shows in the accent color.
- [ ] Put a line in `AGENTS.md` in the agent folder (for example "End every answer with 'Done.'"). A new reply follows it.

## 2. Skills the assistant writes

- [ ] After a small task, ask "save what you just did as a skill". It asks before writing a new `SKILL.md`.
- [ ] Settings › Skills lists it. Open it and read it.
- [ ] Type `/` and find the skill in the slash menu. Pick it; the message box fills in "Use the … skill to".
- [ ] Ask the assistant to change that skill. It can't edit an existing one without asking you (it only makes new ones).

## 3. Searching past chats

- [ ] Ask "what did we say about <something from an old chat>?". It uses the search tool and quotes the chat, and doesn't ask.
- [ ] Type `/search` and try the slash command.
- [ ] A chat limited to certain folders doesn't find chats outside them.

## 4. Scheduled tasks

- [ ] Switch off: Schedules says scheduled tasks are off and Run now is disabled. Turn the switch on.
- [ ] Sidebar › Schedules opens the page. Ask the assistant to add a schedule (every minute is fine for a test). It asks first.
- [ ] A `Schedules/<name>.md` file appears in the agent folder.
- [ ] "Run now" makes a normal chat titled with the schedule and date.
- [ ] A scheduled run that wants to write or run a command is refused, and says what it skipped. It never asks.
- [ ] Break the prompt on purpose and watch it turn itself off after three failures.
- [ ] Delete the test schedule when done.

## 5. Subagents

- [ ] Ask for something with parts that can run apart ("summarize these three notes separately"). The assistant hands tasks to helpers; the chat shows "Handing a task to a helper".
- [ ] The helper chats appear grouped under the main chat.
- [ ] A helper can't write or run anything that would ask.

## 6. Long chats and compaction

- [ ] Have a long chat (paste a big file a few times, or a long back-and-forth). When old parts are folded into a summary, the chat says so and keeps working.
- [ ] Ask about something from the folded part. The answer is still right.

## 7. Helper model

- [ ] Settings › Models › Helper model: pick a cheaper model. Titles and summaries use it (check on the Usage page, item 11).
- [ ] Set it back to "No helper model" and confirm things still work.

## 8. Approval prompts

- [ ] Turn on shell commands (Settings › Integrations). Ask the assistant to run `git status`. The prompt offers "Allow for this chat" and "Always allow `git status`".
- [ ] Choose "Allow for this chat". Run the same command again: it doesn't ask. Run a different command: it asks.
- [ ] Choose "Always allow". Settings › Permissions › "Approvals you've given" lists it, with a button to take it back. Take it back; it asks again.
- [ ] `git status; rm x` always asks, even with the pattern allowed.
- [ ] Notes the assistant learns from (memory, skills, schedules, `Persona.md`) never offer "Allow for this chat".

## 9. Import from other tools

- [ ] Settings › Libraries › Agent › Import from other tools. It lists skills and memory files found on this Mac and copies nothing yet.
- [ ] Import one skill; it lands in the agent folder's Skills folder and isn't copied over one that exists.
- [ ] "Merge into memory" puts a quoted request in a new chat's message box. You read it, send it, and approve each memory change.
- [ ] A skill with scripts is marked, and nothing ran.

## 10. Skills from GitHub

- [ ] Settings › Skills › Add from GitHub. Paste a public repository or folder that has skills (for example `github.com/anthropics/skills`).
- [ ] It lists the skills, with what would be copied. "Show SKILL.md" lets you read one.
- [ ] Install one; it appears in the Skills list and shows where it came from, with "Check for updates" (never automatic).
- [ ] Edit the skill, then "Update": it won't replace your edit and names the changed files.
- [ ] The assistant can't install skills by itself.

## 11. Usage

- [ ] Settings › Usage shows today, 7 days and 30 days, by model and by purpose, after a few replies.
- [ ] A reply, a title, a schedule run and a helper each show under the right purpose.
- [ ] Turn the log off: new replies stop being counted. Turn it on; "Clear" empties it.

## 12. Persona

- [ ] Put a `Persona.md` at the top of the agent folder ("Speak like a calm ship's captain"). A new reply takes on the tone.
- [ ] Changing it through the assistant asks first.
- [ ] A scheduled run and a helper don't use it.

## 13. Check setup

- [ ] Settings › General › Check setup › Check lists what is fine and what needs attention.
- [ ] Break something on purpose (remove a model's key, or rename a library folder) and check again. The line says what is wrong and "Open" goes to the page that fixes it.
- [ ] "Test connections" reports each provider as reached, key refused, or couldn't connect.
- [ ] "Copy report" and paste it somewhere: no paths, addresses, keys or chat titles in it.

## 14. Background commands

- [ ] Shell commands on (Settings › Integrations). Ask: "start a dev server with `python3 -m http.server 8123` in the background". It asks, and the prompt says it keeps running.
- [ ] A strip appears under the message box with the name, time and Stop.
- [ ] Ask it to read the server's output and to list what is running. Neither asks.
- [ ] Press Stop in the strip; it disappears. Check `lsof -i :8123` finds nothing.
- [ ] Start another; press Stop on the reply. It ends. Start another; switch to a different chat. It ends.
- [ ] Start one and rename the chat. It keeps running.
- [ ] Plan mode refuses to start one. A scheduled run can't start one.
- [ ] Quit the dev app normally with something running; afterwards nothing is left on the port.

## Slash menu and general

- [ ] Type `/` in the main message box, the floating window and the quick window. The menu opens and the command text stays visible in the accent color.
- [ ] Everything above looks right in both light and dark.

## Not built (so don't look for them)

Profiles, the sandboxed shell, a messaging gateway and a code execution tool were considered and left
out. See `docs/decisions.md`.
