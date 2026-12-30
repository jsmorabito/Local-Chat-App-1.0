# Changelog

What changed in each version of Local Chat, newest first. The app shows this file under Help ›
Changelog.

## Unreleased

- **Open file** at the bottom of a project's Overview tab opens its Markdown file: in Obsidian if the project is in a vault, otherwise in the app your computer uses for Markdown files.
- Home and the Dashboard have pages, and never scroll. The widgets on a page share the window and stretch over any empty space, so you see all of them at once. Change page with the dots at the bottom, Page Up and Page Down, or a sideways swipe. In Edit layout, press + for a new page, and drag a widget onto a dot to move it there. If your widgets don't all fit on one page, the rest are now on the next ones.
- **Coding chats (experimental).** Turn them on in Settings › General › Experimental, then use **New coding chat** and pick a folder. The model you choose can read, search and change the files there and run commands, asking you as the chat's permission mode says. The folder's `CLAUDE.md` or `AGENTS.md` is sent with each message. Reading a file that usually holds keys, such as `.env`, asks first.
- A chat's folder limit now holds when you edit its file by hand and leave a space before the colon (`folders :`). Before, the chat could use all your folders.
- In Settings, an error message at the top of a page no longer covers the page title.
- Page titles and headings are more even. The Voice, Launcher, Floating window and Skills settings pages had much larger titles than other pages, and the two smallest headings in a chat reply were smaller than the text under them. Most small group headings now look the same, and the Tasks panel no longer writes them in capitals.
- A code chat whose last reply ends with a question now has the orange dot, in the sidebar and in **Needs you**, instead of the finished one. It stays until you answer or dismiss it.
- **Needs you** marks its rows with the sidebar's dots: pulsing while a chat works, still once it has finished, and orange while it waits for you. A finished code chat now has the still dot in the sidebar too, until you open it or dismiss it from its ⋯ menu.
- **Open code chats in** (Settings › General, under Code chats) sends a click on a code chat straight to the Claude app or a terminal. It starts as Interfacer. A chat's ⋯ menu still has **Read in Interfacer**.
- Code chats now appear in the **Needs you** widget on Home. Before, they only showed on the Dashboard.
- The **Needs you** widget now also shows the chats and code chats that are working, and the ones that have finished. A finished one stays until you open or dismiss it.
- The Project widget no longer says you have no projects when they couldn't be loaded.
- Home has an Ask box. Type a question or a task as soon as Home opens and press Enter: it is sent in the quick action window, over Home.
- Under Home's date, a line shows your next event, how many tasks are overdue or due today, and the one to do first. Click the event or task to open it.
- With Apple Calendar, **Choose calendars** on Home picks the calendars that Home and the floating window show. Chats can still read them all.
- Home and the Dashboard have a **Needs you** widget: replies waiting for your approval, results held for you to check, code chats waiting for you, and scheduled runs from the last day. Click one to open it. Add it from Edit layout › Add widget.
- Google Calendar no longer shows as connected before you have signed in to it.
- Add a Mail widget to Home to see your Gmail inbox, all of it or only unread. Click a thread to
  open it in Gmail. It connects under Settings › Integrations › Gmail with a Google sign-in client,
  and only reads your mail.
- A project's Overview is a page you can edit in place: click its name or description, link
  teams and repositories from a row of chips, and find reference files under Resources. Changes
  save as you go, with no Save button.
- Keep links with a project, such as its Penpot files, under Resources on its page. Each shows
  its site's icon.
- A project's page has an Artifacts tab: its pages, and the reports that name it.
- A project's page has Overview, Chats and Issues tabs. Link a Task App (or Linear) team or
  project, a GitHub repository or a Linear workspace on the Overview tab to see its open
  issues.
- Submenus open beside their menu, and the sidebar's group and sort button shows when you
  point at the Chats heading.
- Link a folder to a project, so all the code chats run in it show under that project.
- A project opens on its own page, with a breadcrumb bar leading back to Projects.
- The funnel beside Chats in the sidebar groups your chats by project or date, sorts them by last
  update or name, and filters them by last activity or kind.
- Pin code chats, and add code chats or your own chats to a project from their ⋯ menu. A
  project's page lists its chats on a Chats tab. Other code chats are grouped by folder.
- **Code chats (experimental).** Turn it on in Settings › General › Experimental to see your Claude Code sessions in the sidebar with your other chats. You can search what was said in them, read one with its tool calls folded, see which are working or waiting for you, and continue one or start a new one in the Claude app (macOS) or a terminal. Interfacer only reads the session files.
- The calendar widget has **New event**, which adds an event to Apple Calendar. If you already have the widget, copy `examples/widgets/calendar/` over your copy.
- Home and the Dashboard have a **Pinned** widget: cards for the chats, projects, artifacts, tasks and links you want in reach. Add it from Edit layout › Add widget, then press **+** to search for something or paste a link. Right-click a card to open, rename, move or unpin it.
- Home and the Dashboard have a **Project** widget: pick a project to see its next task, what was recently finished and its latest chats, and start a chat or add a task from there.
- Home shows what it last had as soon as it opens, then updates it. This covers the Mail, Tasks, Project and Pinned widgets and the calendar and Active projects widgets. If you added either of those two before this, copy its folder from `examples/widgets/` over your copy.
- Home fades in when you open it and out when you close it, unless you've asked macOS to reduce motion.
- On a Mac, Home now has a frosted glass background, so you can see your apps and desktop behind it.
- The floating window and the quick action window now stay on top of Home, and using one no longer closes it.

## 0.23.0 — 2026-12-28

- Home and the Dashboard have a **Tasks** widget, the same list as in the floating window: your checklist and task apps, where you can add, tick off and reschedule tasks. Add it from Edit layout › Add widget.
- In Edit layout on Home and the Dashboard, you can remove a widget and add it back with **Add widget**, at the size it had. Add widget also offers the built-in Calendar and Active projects if you don't have them. Removing keeps the widget's files and permissions.
- **Home on the Fn key (experimental, macOS).** Turn it on in Settings › General › Experimental, then tap Fn (the Globe key) to see your Dashboard widgets full screen over any app. Tap Fn again, press Escape or switch apps to close it. It needs Input Monitoring, and “Press 🌐 key to” set to Do Nothing in System Settings › Keyboard. It does nothing while Fn is your talk key.
- The calendar widget and the floating window's Calendar now show your Apple Calendar events. They showed none before, and a busy calendar's answer was cut off partway.
- On a Mac, connectors that run a program, such as Apple Calendar, now start when Interfacer is opened from the Dock or Finder. Node installed with Homebrew wasn't found before.
- The calendar widget has week and day views, and **Calendars** to choose which calendars it shows. It keeps your choices. If you added the widget before this, copy `examples/widgets/calendar/` over your copy to get them.
- In Edit layout, drag a widget to the left edge to make it fill the left half of the screen (or press Shift and the left arrow on its grip).
- Home stays open while you connect a service from it, and waits behind your browser until the sign-in is done. Escape now closes it after you've clicked in a widget too (copy the new `host.js` over widgets you added earlier).
- Edit layout no longer shows a line of instructions above the widgets, so they stay where they are when you press it.
- In the calendar widget’s week and day views, all-day events sit above the hours, a multi-day one as a single bar, and the list on the right is gone (Month view keeps it). If you added the widget before this, copy `examples/widgets/calendar/` over your copy.
- With no widgets yet, the Dashboard and Home now offer to add a calendar and an active projects list for you.

## 0.22.1 — 2026-12-24

- On Linux, the tray icon is now white when your desktop is dark, so you can see it on a dark panel.

## 0.22.0 — 2026-12-24

- Settings › Usage now shows how much of your Claude plan you've used: the 5-hour session and weekly limits, with when each resets. It needs Claude Code signed in with a Claude subscription. Opening the page asks Anthropic for the numbers, using Claude Code's sign-in.

## 0.21.1 — 2026-12-23

- When a task app isn't working, Tasks now says what to do, with Try again or Sign in, instead of showing the technical error. The error is under Details.
- A task app that isn't connected when Interfacer starts is now shown, instead of its tasks silently missing.
- Being offline is no longer reported as needing to sign in again.

## 0.21.0 — 2026-12-23

- You're now asked to choose an agent folder when Interfacer opens without one, and it can't be skipped or set back to none.
- The checklist and the floating note are now kept in your agent folder, under Notes. The ones you have move there, unless that folder already has its own. They follow if you choose another agent folder.
- Settings › Floating window has Sync checklist with Task App. With it on, items you add, tick, reword or delete in Task App or in Tasks change in both, and are written to Notes/Checklist.md, each line ending with a short ID. Deleting is permanent, Clear included. An older Task App ticks items off instead of rewording or deleting them. If Task App was already connected, you may need to update it and reconnect it first.
- Adding to the checklist in Tasks now keeps the line open for the next item, and pasting several lines adds one item per line.
- Tasks and Calendar now wait and try again when the app says they are asking too fast, instead of showing an error.

## 0.20.3 — 2026-12-22

- Closing the main window and opening it again now fits it to the screen too.

## 0.20.2 — 2026-12-22

- On Linux with a merged title bar, the top row is a little taller, so the window buttons sit where they do in the fly terminal.

## 0.20.1 — 2026-12-22

- On Linux with a merged title bar, the close, minimize and maximize symbols now stay inside their buttons, which are a little larger.

## 0.20.0 — 2026-12-22

- The main window now fits the screen it is on: on a small one it opens smaller instead of being cut off.
- On Linux, Settings › General has Merge title bar: red, yellow and green window buttons move into the app's top row, in place of a separate title bar. It takes effect when the app next starts.

## 0.19.0 — 2026-12-22

- On KDE, dictation now has hold-to-talk: hold your shortcut, speak and let go, or tap it to keep listening and tap again to send. Set the shortcut under Local Chat › Dictate in System Settings › Keyboard › Shortcuts.

## 0.18.0 — 2026-12-22

- On Linux, dictation is much faster for short recordings: it no longer processes 30 seconds of audio when you spoke for a few.
- Settings › Voice has compressed Tiny and Base models, which are much faster on older processors.

## 0.17.1 — 2026-12-22

- On Linux, dictation no longer crashes the app on older processors (those without AVX2 and FMA).

## 0.17.0 — 2026-12-22

- On Linux, you can now dictate. Turn it on in Settings › Voice, then give a keyboard shortcut or macro key the command `local-chat-trigger --dictate`: press it once to start listening and again to send.

## 0.16.1 — 2026-12-22

- On Linux, web search, quicklinks and links could fail to open: the browser started with the app's own libraries and crashed.

## 0.16.0 — 2026-12-22

- The launcher does sums, percentages, and unit and currency conversion. Press Enter to copy the answer.
- The launcher ranks first what you picked last time for the same text.
- Quicklinks: type a keyword and some words (`gh`, `lin`, or your own) to search that site.
- The launcher finds chats and notes, and can search file names in your home folder (off until you turn it on in Settings › Launcher).

## 0.15.2 — 2026-12-22

- On Linux, opening apps from the launcher still failed after the app had updated itself and
  restarted, until you restarted it by hand. The restarted app carried the old copy's AppImage
  folders in its environment. It now starts clean, and the programs it starts leave out every
  AppImage folder, not only its own.

## 0.15.1 — 2026-12-21

- On Linux, the AppImage no longer stops the launcher from opening apps ("Couldn't open the
  app"). The programs it starts, such as `gio`, System Settings and Claude Code, now get the
  environment without the AppImage's own library paths, which made them fail.

## 0.15.0 — 2026-12-21

- **The assistant can find your newest notes in one step.** `list_notes` can now sort by last change and shows each note's date, across all your libraries at once. "Read my 5 most recent notes" used to take a model a dozen calls (and a small model gave up); now it takes one to find them. Docs: Chats and libraries.
- **A slow Auto reviewer no longer stalls the chat.** With a slow or unreachable reviewer model (a local 9B model, for example), every tool result waited up to 30 seconds, was held, and the chat fell back to Manual. Now a reviewer that can't answer holds one result for you to decide, the chat stays in Auto, and the rest of its results are checked by the fixed patterns only until you quit. A real match still holds the result and falls back to Manual. Docs: Permissions.
- **A to-do list for long tasks.** The assistant can now write the steps of a long request down and tick them off as it goes, and if it stops with steps still open it is reminded once to carry on. This helps most with smaller models that stop after the first step. It never asks for approval, and providers limited to a few tools get it too. Docs: The tool loop.
- Each platform now has its own update feed, so a release can be for Linux or the Mac alone. The
  app reads its own platform's feed and falls back to the old one. See `docs/release.md`.
- On Linux, the floating chat and action windows no longer show the desktop's title bar above
  their own. Their bar has red, dim and dim dots where macOS draws the traffic lights (only Close works),
  and the window has rounded corners.
- `scripts/install-linux.sh` builds and installs Local Chat as a launcher on Linux, and
  `docs/linux-setup.md` explains the setup, including the lock screen and desktop customisations.
- The launcher on Linux finds system actions as you type: shut down, restart, log out, lock and
  sleep, and pages of System Settings such as wallpaper, display, sound and network. Shut down,
  restart and log out ask you to press Enter a second time. It also turns Wi-Fi and Bluetooth on
  or off, mutes, switches between dark and light mode, takes a screenshot and empties the trash
  (which asks first).

## 0.14.0 — 2026-12-20

- **Releases include a Linux AppImage the in-app updater can update (Linux).** Publishing a release builds and signs the AppImage and adds a `linux-x86_64` entry to `latest.json`, next to the Mac one. It needs the `TAURI_SIGNING_PRIVATE_KEY` repository secret; see `docs/release.md`.
- **The small windows blur what is behind them on Linux.** The floating window, the launcher and the quick action window ask the desktop for a blur when it supports the `ext-background-effect` protocol (KDE Plasma 6.8 does), shaped to their rounded corners. Set `LOCAL_CHAT_NO_BLUR=1` to turn it off.
- **The floating window and the other small windows are opaque on Linux when the desktop can't blur,** where nothing can blur what is behind them. They were see-through and hard to read.
- **`local-chat --note` opens the floating window on its notes view (Linux).** Bind it to a desktop shortcut; pressing it again hides the window.
- **The launcher works on Linux.** It lists and opens your installed apps. Bind a desktop shortcut to `local-chat --launcher` to open it, and start the app with `local-chat --hidden` to keep it ready without a window.
- **Reasoning models work in tool loops.** DeepSeek's reasoning models (and other servers that send `reasoning_content`) answered the second step of a tool loop with an error, because their reasoning wasn't sent back. Interfacer now keeps it for the rest of the reply and echoes it with the tool calls. It is not shown or saved in the chat file. Docs: The tool loop.
- **Emoji in a file name no longer trip the hidden-character check.** In Auto, a note list with a file name containing a joined emoji (like a detective or a family) was held as "Hidden or invisible characters". The zero-width joiner is now flagged only when it doesn't follow an emoji.
- **A made-up tool name now gets a helpful answer.** When a model asks for a tool that doesn't exist (`read_notes` for `read_note`), the answer names the closest real tools, or lists a few it can use, so it can correct itself instead of deciding it has no such ability.
- **A new chat keeps showing the provider you picked.** Starting a chat with a provider other than the default (Ollama, say) answered with that provider, but the pickers under the message box switched back to the default one once the chat opened, so your next message would have gone to the wrong provider. New chats now record the picked provider and model in the file from the start.
- **No more false alarms on a wrong tool name, and models are told the exact names.** In Auto, the app's own "There is no tool named …" answer was sent to the prompt-injection check, which could flag it and switch the reply to Manual. It is no longer checked. Models other than Claude are also told to use only the tools they were given, spelled exactly, so a guess like `read_file` for `read_note` is less likely.
- **Replies finish properly at the step limit, and stop repeating themselves.** When a reply uses up its tool steps, the model now gets one last request without tools to say what it did and what is left, instead of the reply just ending. An exact call that has already given the same result twice isn't run a third time; the model is told to try something else. Docs: The tool loop.
- **Claude Code follow-ups keep more of earlier tool results.** Old results are kept up to 6,000 characters in what Claude Code is sent (it was 1,500), and a longer one says it was shortened instead of "cut off", so the model no longer runs the same tool again to fetch what it thinks is missing.
- **Cut-off and empty replies are handled.** A reply that stopped because the model ran out of room is no longer saved as finished: the app asks the model to continue where it stopped (up to three times) and joins the text, or shows an error if it keeps hitting the limit. An empty reply is retried twice before an error shows. Docs: The tool loop.
- **Busy providers are retried.** A rate limit, an overloaded server, a timeout or a dropped connection no longer ends the reply with an error straight away. Interfacer waits (2, 4, then 8 seconds, or whatever the provider asks for, up to a minute) and tries again up to three times, saying "Rate limited, trying again in 4s (1 of 3)" in place of "Thinking". It only retries before the reply has started, so nothing is repeated. For OpenAI-compatible providers and Gemini. Docs: Models and providers › When a provider is busy.
- **New chat puts the cursor in the message box.** Press New chat and start typing; no click needed.
- **One set of icons.** Every button, menu and list icon in the app is now a Lucide icon, so they share one style and weight. They look the same size as before; a few shapes changed to the Lucide version (the stop mark is a small rounded square, the three dots are round dots). Logos, the orbs and the animations are unchanged.
- **Send a message while the assistant is working.** The box no longer waits for a reply to finish. Press Enter to redirect it: a step already running finishes, the rest are skipped, what it did so far is kept (the model sees it), and your message goes next. Press Cmd+Enter (Ctrl+Enter on Windows and Linux) to send it once the reply is done instead. On a Mac, Ctrl+Enter opens the text menu, so it is not used. The waiting message shows above the box with Undo, Stop gives it back to the box, and a failed reply doesn't send it into the error. Docs: Using Interfacer › Sending while it works.
- **Built-in docs.** Help › Docs opens documentation for how Interfacer works and is built: a start guide, chats and libraries, models, permissions, the agent folder (memory, skills, scheduled tasks and subagents), the chat file format, the architecture, the design system and how to contribute. It has a sidebar with search, a breadcrumb, an outline of the page on the right, a Copy page button and a light and dark switch. The pages are Markdown files in `apps/desktop/src/docs/`.
- **The assistant now has standing guidance on how to work with its tools.** Whenever a chat has tools, the model is told to do the task instead of describing it, ask only when it can't go on, read before it edits, take facts from tool results instead of memory, fix a failed call before giving up, and check its work before saying it is done. Models other than Claude (GPT, Gemini, DeepSeek, Qwen and similar) get one extra line against stopping at a plan. Behind the scenes shows both parts. Your own system prompt is unchanged and comes first.
- **Reports on the Artifacts page.** The notes in your agent folder's reports folder (`Reports`, or the folder you chose in Settings) now appear in a Reports section below your artifacts, newest first, with the folder they are in. Open one to read it as Markdown. The search box filters them too.
- **Sign in from a Tasks error.** When a task app's sign-in has run out, the Tasks view now says so and shows a Sign in button that opens the browser and reloads your tasks, instead of a raw "Auth required" error.
- **The assistant tells you where to turn on Mac actions.** Asked to open an app or change the volume while that is off, it now points you to Settings › Permissions with a link, instead of saying it can't. A link to a Settings page in a message opens it (from a small window, in the main window).
- **Mac actions for the assistant (and quick voice chat).** Settings › Permissions › Mac actions has seven groups you can turn on one by one: open a file or show it in Finder, quit/hide/switch to an app, volume and mute, the clipboard, notifications, run a shortcut from the Shortcuts app, and a screenshot saved into a library folder. Each has "Offer" (the tools exist) and "Without asking" (they run unasked in Accept edits and Auto; Manual always asks, and scheduled runs never run them unasked). None runs a shell. Turning a group on, or letting it run without asking, asks you in a confirm window first. A file that can run code (a script, an app, an installer) can be shown in Finder but is never opened. macOS may ask you to allow Local Chat the first time.
- **The assistant can open apps, so quick voice chat can say "open Obsidian".** Turn on "Offer" in Settings › Permissions › Open apps. The assistant then gets an `open_app` tool that opens an app, or an `obsidian://` link in Obsidian (to jump to a vault or note). Like the Mac actions it has "Without asking"; with that on, choose "Any app" or "Only these" and list the ones you want. Chosen apps open without asking in Accept edits and Auto; Manual, other apps, web links and Obsidian links that create notes still ask, and Plan refuses. Turning it on asks you in a confirm window. It runs no shell and names no files. Until you turn it on, the tool isn't offered.
- **The working horse shows while Claude Code writes a long tool call.** When the model spent minutes writing one big call (a whole file, say), the reply showed no sign of work. The call now appears as soon as the model starts writing it.
- **A slash menu in the floating note.** Type `/` at the start of a line (or after a space) to pick a heading, bold, italic, strikethrough, code, a link, a bulleted, numbered or to-do list, a quote, a code block or a divider. Keep typing to narrow the list, use the arrows and Enter (or click) to pick, and Esc to close it. It writes ordinary Markdown.
- **To-do lists in the note.** `- [ ]` lines are drawn as a box you can click to tick; a ticked item is dimmed and crossed out. The "To-do list" command in the slash menu starts one, and Enter continues it.
- **Fold headings in the note.** Each heading that has something under it has an arrow in the left margin: click it to hide everything down to the next heading of the same or a higher level, and again to show it. A heading's `#` is no longer shown when your cursor is on it; Backspace at the start of its words turns it back into plain text.
- **Dictation goes only to the window you are in.** With the floating note focused, the main window's message box no longer also showed "Listening…".
- **The floating note is called Notepad** in the note list and the title. Its file is still `Notes/Floating note.md`.
- **The note's dictation pill matches the new pill.** While you dictate into the floating note, a small frosted pill with a waveform (then dots while your words are written) shows at the bottom, like the one shown over other apps.

## 0.13.0 — 2026-12-17

- **A small pill while you dictate into another app's text field.** When the talk key finds a text field to type into, a small pill with a waveform shows in the lower right of the screen instead of the quick action window, so nothing covers what you are writing. It shows dots while your words are written out and a tick once they are typed. When there is no field (or the Accessibility permission is off), the quick action window opens as before. Choose where the pill shows in Settings › Voice (any corner or the top or bottom middle), or drag it: it remembers where you dropped it.

## 0.12.0 — 2026-12-17

- **The floating window is darker in dark mode.** Its glass is now close to black, like Raycast's notes window, so text stands out more over a busy desktop.
- **A button to the Calendars privacy page.** When an Apple Calendar call fails and macOS isn't letting Interfacer read your calendars, the chat shows why with a button that opens System Settings › Privacy & Security › Calendars (or asks macOS for access if it hasn't been asked yet).
- **Connector tools load when needed.** Every tool's description is sent with every message, and connectors like Apple Calendar and Task App add dozens, which made replies slow (one chat sent 80 tools, about 85% of each request). Now, once connector tools are big, the assistant is sent only its own tools and a short list of connectors. It loads a connector's tools when it needs them, and the chat keeps them loaded for its next replies. With Claude Code the assistant runs a held-back tool through `use_tool`, and the chat shows the tool's own name. Change it in Settings › General › Tools: Automatic (the default), Always, or Never to send every tool as before. Providers set to load tools on demand keep doing so.
- **Behind the scenes: see what a chat sends.** In a chat's ⋯ menu, "Behind the scenes…" opens a tab in the side panel with a read-only view of what your next message would send to the model: the system prompt in parts (instructions and memory, project and folders, the chat's or default prompt), every tool with its size, how many messages go, a rough token count, and the chat's own file with a copy button. Use it to find out why a chat is slow or doesn't know about your notes. Nothing is sent or changed.
- **The browser is a tab in the side panel.** When the assistant opens a page, the browser opens as a tab beside your artifacts instead of squeezing in under the chat when the side panel was already open. Switching to an artifact's tab hides the page (it keeps where it was), closing the Browser tab closes it, and the Browser row on the panel's home view opens it. The panel is the only thing that takes the column now.
- **An approval prompt no longer stays after its call has ended.** When a reply stopped or the connection to Claude Code dropped while a call waited for you, its Allow/Deny prompt stayed on screen and clicking it only said "That call isn't waiting for approval any more". The prompt now goes away when the call ends, and a click on one that is already gone removes it instead of bringing it back.
- **The chat's scroll bar shows only while you scroll.** Like the sidebar's, it appears as the messages scroll and fades a moment after you stop.
- **A dot beside a chat that is replying.** In the sidebar, a chat you aren't looking at shows a pulsing dot while its reply is being written, and a still dot once it has finished, until you open it. A chat you have open never shows one. The dots are kept only while the app is open: quitting forgets them, and nothing is written to the chat file.
- **A side panel with a tab for each artifact.** The button at the top right opens a panel beside the chat. Its home view lists the artifacts made in the chat you are looking at (it reads them back from the chat's own tool calls, so they are there when you reopen the chat), a link to all artifacts, and the Browser. Click one to open it in a tab; each tab has a close button and "Open full size" goes to the Artifacts page. When the assistant makes or changes an artifact in the chat on screen, its tab opens by itself, and a changed page reloads. The panel shares its column with the browser (opening one closes the other), and its edge drags to resize it. A chat you aren't looking at, such as a scheduled run, opens nothing.
- **Artifacts: pages the assistant builds for you.** Ask for something to look at or use, such as "make an HTML page that shows my design system", and the assistant saves it as a `.html` file with the new `create_artifact` tool. In a chat that belongs to a project (or when you name the project), the page goes in that project's `Artifacts` folder; any other goes in your agent folder's `Artifacts` folder. The new Artifacts page in the sidebar shows them all as cards with a live preview, and a page opens full size, where you can copy its path or delete it (it moves to the library's `.trash`). The assistant can change one it made with `update_artifact`. Saving asks the same as any note: Manual asks first, Accept edits and Bypass let it through, Auto's reviewer decides, and Plan refuses. A page runs in a sandbox with no network and no access to the app, so it can't load anything from the internet (the assistant is told to put everything inside the file) or read your notes.
- **The note's drag handle hides when the pointer leaves.** It used to stay beside the cursor's bullet; now it shows only while the pointer is over the text.
- **Scroll bars hide until you scroll, and the floating windows are less see-through.** In the sidebar's chat list and in the floating windows (chat, notes, quick action), the scroll bar appears while the list scrolls and goes away a moment after you stop. The floating windows' tint is a little stronger (about 40% instead of 25% in light, 42% instead of 30% in dark), so they sit closer to Raycast's notes window.
- **Switches for the Dashboard and Channels.** Settings › General › Experimental now has a switch for each, and both are off until you turn them on. Off, the Dashboard link is hidden and the page says it is off (your widgets and layout are kept), and the Channels section (Everything and your channels) is hidden from the sidebar; the chats stay in your folder and in Search. The sidebar follows the switch at once. The Schedules link in the sidebar now also follows the Scheduled tasks switch: it is hidden while that is off.
- **Projects as a list or a board, with your task app's status.** The Projects page groups projects by status (Planned, In progress, Paused, Completed, Canceled) as a list, or as a board with a column for each, and you can filter to Active ones. With the Task App (or Linear) connected, a project shows its status, target date and progress, and projects that exist only in the task app are listed too, marked "Task App only". Open a project and pick "Linked project" to link it; the link is a `task-app-project:` line in its note, and the task app's status then wins over the note's own `status:`. Reading projects is a read-only `list_projects` call, and nothing is changed in the task app. Progress shows only if the task app sends it.
- **A tidier Projects page.** Projects are now cards showing the name, a short description, the library and how many chats each has. The list narrows to a column when you open one. "New project" is a button at the top that opens a dialog, and the page uses the same buttons, fields and empty state as Schedules.
- **The project picker is with the model pickers.** It moved from the top of a chat to the row under the message box, beside the provider, model and mode, so you can pick a project before you send the first message.
- **Projects without a `PROJECT.md`.** A folder under `Projects` now counts as a project when it has a home note named after the folder (`Projects/Task App/Task App.md`), as well as when it has a `PROJECT.md`. The folder name is the project's name unless the note sets `name:`, the note's text is the project's instructions, and `pinned-notes` and `description` work as before. Other notes in the folder, such as `CONTEXT.md`, aren't read. The first time you change such a project in the app, it adds an `id:` line to the home note's frontmatter so chats can join it, and nothing else in the note changes (no empty `name:` or `pinned-notes:` lines). New projects are still made with a `PROJECT.md`.
- **Switches for the newest features.** Settings › General › Experimental now has a switch for each of: scheduled tasks, helpers for side tasks, summarizing long chats, commands that keep running, and "Always allow" for commands. All are off until you turn them on, so one that misbehaves can be taken away again. Off, scheduled tasks don't run (Run now does nothing, and the Schedules page says so), the assistant doesn't have the helper or background-command tools, long chats are sent as they are, and prompts don't offer "Always allow" and ignore patterns you saved earlier. Background commands also still need "Let the assistant run commands" in Integrations; turned off, one already running can still be read and stopped. Settings › Permissions says when saved "Always allow" patterns aren't used, Check setup says when schedule files won't run, and a window left open picks up a changed switch when you come back to it.
- **A model server that's off no longer shows a red bar over Settings.** If the server behind Auto's reviewer (a local llama.cpp, for example) isn't running, Settings now puts a mark beside Models instead of an error across whatever page you have open. The Models page says what happened, with Try again, Open (the provider) and Change reviewer, and the reviewer setting in Permissions says the same beside its model.
- **Run a command in the background.** With shell commands turned on, the assistant can start a long-running command, such as a dev server or a slow build, and check on it later instead of waiting for it to finish. Starting one asks every time (Plan and scheduled tasks refuse it) and the prompt says it keeps running. Reading its output, listing and stopping don't ask. A strip under the message box lists what is running in the chat, with a Stop button for each. They end when you stop the reply, leave or close the chat (renaming or moving it doesn't end them), quit the app, or after an hour at most. A normal quit leaves nothing running; a force quit or a crash can leave one running until its time limit. At most 3 per chat. It gets no input, and it runs with your account's access like any command, so a server it starts may be reachable from other computers on your network.
- **A persona for your assistant.** Put a `Persona.md` in your agent folder to set its voice and manner (how it addresses you, how long answers are, what tone). It is sent with chat replies, before your `AGENTS.md`, and never overrides the rules in `AGENTS.md`, your permissions or what you ask. Subagents and scheduled runs don't use it, and the assistant always asks before changing it.
- **See what the app's model calls used.** Settings › Usage shows tokens and calls for today, the last 7 days and the last 30, by model and by what the call was for (chat replies, scheduled tasks, subagents, titles and checks, compaction), with a bar per day. It is a count of what providers reported, not a bill, and it leaves out calls made outside Interfacer. The log stays on your Mac and holds no chat text, chat names or library names; you can turn it off or clear it on the same page.
- **Install skills from GitHub.** Settings › Skills has a new "Add from GitHub" card. Paste a public repository or a folder in one (`github.com/owner/repo/tree/main/skills`) and it lists the skills there, with what each would copy and what it leaves out; "Show SKILL.md" lets you read one first. Pick one, or select all for a bundle, and they are copied into your agent folder's Skills folder, never over one that is already there. Installing copies files and runs nothing; only you can do it, not the assistant. GitHub sees your IP address and which repository you asked for. A skill installed this way shows where it came from on its page, with "Check for updates" (it never checks by itself) and "Update", which only replaces a skill you haven't changed and names the files you changed otherwise.
- **Import skills and memory from other tools.** Settings › Libraries › Agent has a new "Import from other tools" button. It lists the skills Claude Code, Codex, Cursor and Hermes keep on this Mac, and their instruction or memory files, and copies nothing until you pick. A picked skill is copied into your agent folder's Skills folder and never replaces one that is already there; hidden files and links are left out, and a skill with scripts is marked (copying doesn't run them). A memory file isn't copied over your memory: "Merge into memory" puts a request quoting the file in a new chat's message box, and you approve each change the assistant makes.
- **More ways to answer an approval prompt.** A prompt can now say "Allow for this chat", so the same call (for a shell command, the same command) doesn't ask again in that chat until you quit the app. "Allow for this chat" covers that command, that file or that exact call, not the whole tool. For a shell command that only reads (`git status`, `git diff`, `git log`, `git show`, `ls`, `pwd`, `date`, `whoami`), "Always allow `git status`" trusts commands that start that way, in every chat; it never trusts a command with `;`, `&`, `|`, redirects or substitution in it, and never `pnpm test` or `cargo build`, which run the project's own code. A connector's tool also gets "Never allow this tool", which turns it off and tells the assistant. Settings › Permissions has a new "Approvals you've given" list where you can take each one back. Notes the assistant learns from still always ask, Plan still refuses, and scheduled tasks and helpers still skip anything that would ask.
- **A helper model for background work.** Settings › Models has a new Helper model: pick a smaller, faster model and it writes the summary of an old part of a long chat and does the work when the assistant hands a task to a helper. Replies you read, scheduled tasks and Auto's reviewer don't use it, and without one the chat's own model does everything as before. The helper model is sent text from your chats and the notes, files and search results a helper reads, even in a chat that uses a local model, so pick a provider you trust with all of it. If its summary comes back empty, the chat's own model writes it.
- **Long chats no longer run out of room.** Any chat is now trimmed before it fills the model's context, not only the quick chat and channels. Old tool results are cleared first, then the oldest messages are summarized, and the chat shows a notice when that happens. Every message stays in the chat file. Inside one long reply, older tool results are cleared as it goes, and if the server still says the request is too long, the reply is tried once more with less instead of failing. This needs the server to report the model's context window (llama.cpp, Anthropic and Google do); otherwise a chat is trimmed only after the server refuses it.
- **Helpers for big jobs.** The assistant can hand a task to a helper with a new `delegate` tool. The helper works in a clean conversation and gives back only its final answer, so a long read through many notes or chats doesn't fill your chat. Each helper is its own chat, tagged `subagent` and saved next to the chat that started it, so you can open it from the tool line and see what it did; helper chats stay out of the main sidebar list (a "Show helper chats" group at the bottom lists them, so you can delete them) and out of the assistant's chat search. A helper can't ask you anything and never has more permission than your chat: in Manual, Plan or Auto it can only read, in Accept edits or Bypass it can also write notes, and what would need your approval is skipped. It keeps the folder limits of your chat and can use web search or the browser if you already allowed them there. It takes at most ten steps and five minutes, one at a time, and can't start helpers of its own.
- **Scheduled tasks.** A schedule is a prompt that runs by itself on a timetable (a cron line such as `0 9 * * 1-5`) while the app is open. Add one on the new Schedules page, or ask the assistant to ("every Monday at 9, summarize last week's chats"; it always asks you first). Each schedule is a Markdown file in your agent folder's `Schedules` folder (a file made by hand in Obsidian works too), and each run is a chat in your chat folder, tagged `scheduled`. With no one there to approve anything, a run is limited to Plan (read only) or Accept edits (also writes notes), and anything that would ask you is skipped and the assistant says so. A run that was due while the app was closed runs once when it opens and says it was late. One runs at a time, a run stops after ten minutes, and a schedule turns itself off after three failed runs in a row. Writing to a schedule file always asks you, even in Accept edits and Auto.
- **The assistant can search your past chats.** A new `search_chats` tool looks through your chats with the same index as the search box: best matches first, with each chat's date and the words around the match, and optional start and end dates ("what did we decide about the launch last week?"). It searches only chats, not other notes, only the chat folders the chat is allowed to use, and it doesn't read every file in a library on each call. The assistant is told to use it, then open a chat with `read_note`, when you refer to something from before.
- **A slash menu in the message box.** Type `/` in an empty box, in the main chat, the side chat and the floating window, to pick from a short list: **/remember**, **/search** (look through your past chats and notes), **/save-skill** (turn the chat into a skill), **/prompt** (edit the chat's system prompt) and each skill in your agent folder, such as **/weekly-report**. Keep typing to narrow the list, use the arrow keys, Enter or Tab to pick and Escape to close it. **/save-skill** and **/prompt** act at once. The others stay in the box as `/remember`, in the accent colour, for you to add your words after; when you send, `/remember I like tea` becomes "Remember that I like tea", and that is what the chat keeps and the model reads. A command with nothing after it can't be sent yet. A command only shows when it can work, for example the memory and skill ones need an agent folder and a model that is given tools. A message that merely starts with a slash, such as `/etc/hosts`, sends as usual.
- **Save a chat as a skill.** With an agent folder chosen, a chat's "⋯" menu has **Save as skill**. The assistant writes a short name, a line on when to use it and numbered steps from what the chat did, and you see the whole skill in the approval before it is saved to `Skills/<name>/SKILL.md`. It never replaces a skill. Saving any `SKILL.md` always asks you, even in Accept edits and Auto, because later chats read skills as instructions.
- **The assistant keeps memory in your agent folder.** `Memory/MEMORY.md` holds what it learns about the work and `Memory/USER.md` what it learns about you, one short line each, so you can read and edit them in Obsidian. Every chat starts with both, as background rather than instructions. A new `memory` tool adds, replaces and removes lines; each file has a size limit (2,200 and 1,400 characters), so a full file makes it merge old lines first. Changes show as a diff, and Accept edits and Auto always ask you before they are made. Memory needs an agent folder: quick chats and channels now use it too, and the assistant no longer writes to "Quick chat memory.md". That note is still sent as older notes, so nothing you saved is lost, and the assistant moves a line into the new memory when it is still worth keeping.
- **Notes draw ~~strikethrough~~.** Text between double tildes is crossed out in the floating note, and the tildes fade when your cursor is elsewhere.
- **The side chat over a note knows what you have highlighted, and can suggest changes to it.** Ask it to cross out a to-do or remove the highlighted words, and its reply has a card with an Apply button. Nothing changes until you press Apply, and only when the words appear in the note exactly once.
- **Choose where side chats are saved.** Settings › Floating window › Side chat: with your other chats (the default), in a particular chat folder, or not kept. Chats you don't keep move to the folder's `.trash` when you start a new side chat. Side chat messages keep their space at the left edge.
- **"Create task in task app…" is in the floating window's ⌘K menu from every view.** It opens the same dialog as "Create task" in the floating note, so you can make an issue in Task App or Linear without leaving what you are doing. The action only shows when a connected task app can make issues, and when the dialog finds none it has an "Open Integrations" button. In the Tasks view the menu also has "Show tasks from…" when you have more than one task source.
- **The task filter is the same menu as the others.** It has the same keyboard behaviour (arrows, Home, End, Escape), and its sources and repositories show a tick box you can switch without closing it.
- **"Looking…" buttons show a spinner** while models are being listed or local models are detected.
- **Every menu is the same menu.** The help menu, a chat row's actions, a task's actions, the chat's "⋯" menu (with Move to), the connector menus and the floating window's view and task menus now share one component. They all move with the arrow keys, Home and End, close with Escape (which no longer also closes the window behind them), and close when you press outside them or leave the window.
- **Shared interface components.** Buttons, badges, notices, empty states, switches, dropdowns, text fields, segmented controls, menus, tooltips and toasts now exist once, in `components/ui`, and the style guide (`#/styleguide`) shows each one. They follow the standard keyboard and screen reader patterns: menus move with the arrow keys, Home and End, tooltips close with Escape, and error toasts stay until you dismiss them. Settings notices, the provider badge, empty states and the confirmation dialogs already use them.
- **Widgets and the provider form use the same card layout as the rest of Settings.** Each widget is a card with a switch per tool it can run. The provider page has Connection, Model and Tools cards. Every button in Settings is the same height.
- **The "Make vault" button is gone from Libraries.** To change what a folder is, remove it and add it again as a chat folder or a vault.
- **Add buttons are a quiet "+" next to the list's title.** On Libraries (chat folders and vaults) and Skills, the blue Add button below the list is now a "+" at the right of the title. Chat folders and vaults are rows in cards, and inputs and dropdowns in Settings match the buttons' shape.
- **Integrations, Models and the settings sidebar follow the new look.** Integrations are rows with their icon, a one-line summary, a status dot (Enabled, Needs attention or Off) and an arrow. Providers on Models share one card, with a green dot when a key is saved. Each page in the settings sidebar has an icon, and more cards have a one-line summary under their title. The Skills link is gone from the app sidebar: find skills in Settings › Skills.
- **You can make a skill in Settings.** Settings › Skills lists the skills in your libraries and has a **New skill** form: a name, an optional line on when to use it, and the instructions. It saves `Skills/<name>/SKILL.md` in the library you pick (your agent folder by default) and never replaces an existing skill.
- **Settings are easier to scan and safer to change.** The sections are grouped in the sidebar (App, Assistant, Quick access). A "Saved" note appears when a change is kept, and errors stay in view while you scroll. Making a folder a vault, removing a folder or a model provider, and turning on shell commands now ask in a dialog whose buttons say what they do. Long explanations are shorter, with the browser's privacy details and Voice troubleshooting folded away. Disabled controls say why: the reports folder needs an agent folder, and Auto mode says it needs a reviewer.
- **Settings has a search box, reset buttons and switches.** Type in the sidebar to find a setting and jump to its page. General and the starting permission modes can be put back to their defaults. On/off options that apply at once look like switches. Error messages say what wasn't saved and why. Settings on General, Libraries (agent folder), Permissions, Launcher, Floating window, Voice and the web search, browser and shell pages are laid out as rows in cards, with the name and a one-line description on the left and the control on the right. Other pages share one fieldset look, and the Remove and Edit buttons name the folder or provider they act on for screen readers.
- **Tools are off for local models that can't use them.** Your tools' definitions are sent with every message and can run to over a hundred thousand tokens, which a small model on a local server (such as Bonsai) can't read, so its replies failed. Providers now have a **Tools** setting (Settings › Models › Edit): **Automatic** sends them everywhere except local servers running a model not known to use them, **Always on**, **Off** and **Selected tools…** decide it yourself. Selected tools shows your tools grouped by app (the app's own, then each connected app) with checkboxes and an estimate of how many tokens the chosen ones add to every message, so a small model can be given just a few. When you switch to a model that gets no tools, the chat says so. A request that is too big for the model's context now says so and points to this setting instead of showing the server's raw error.
- **Chats stay with their provider.** After you connect a service from a Connect card, the chat carries on with the provider that asked for it, and a chat whose saved provider can't be found goes back to the one that wrote its last reply, not the first provider in your list. Before, a chat could quietly move to another provider (for example Claude Code) after connecting.
- **Fewer wasted tool loads.** When a model asks to load a tool it already has, it is told to call it instead, and when it asks for a name that doesn't exist (such as `task_app_create_issue`) it is told the real one (`create_issue`). Before, small models could reload the same tools again and again. An app's name now matches however it is written (`task-app`, `task_app`, `Task App`).
- **Clearer Auto prompts.** When Auto asks you because no reviewer model is picked, the prompt now says so and where to pick one.
- **Highlight toolbar stays inside the floating window.** The toolbar over highlighted text (Add to checklist, Ask in side chat) used to be cut off at the window's edge for words near the left or right side. It now shifts over to fit.
- **Create a task from a highlight.** In the floating note, highlight a line and choose **Create task**. A dialog asks for the team (and the task app, if you have more than one), priority, due date and description, makes the issue in Task App or Linear, and replaces the line with a chip showing its status, identifier and title. Click the chip to open the issue; put the cursor on its line to see the link's words.
- **Skills.** A new **Skills** page in the sidebar lists the skills in your libraries (folders with a `SKILL.md` in a `Skills` folder, `.agents/skills` or `.claude/skills`), with the agent folder's first, and lets you read each one and its files. Models are told which skills the agent folder has and read them with a new `read_skill` tool.
- **An agent folder.** Settings › Libraries has a new **Agent folder**: the one folder every model starts from. Its `AGENTS.md` is sent to the model as instructions with every reply, and the model is told to save the reports and files it makes there, under `Reports/`. Pick any of your libraries, or choose a new folder (it is added as a vault). You can also choose which folder inside it reports go in (default `Reports`).
- **The app is now called Interfacer.** The name changes in the window, menu bar, dialogs, permission prompts and the macOS app bundle (`Interfacer.app`). Your chats, settings, saved keys and the default chats folder (`Documents/Local Chat`) stay where they are.
- **Load tools as needed.** A provider's page has a **Load tools as needed** choice. The model is sent a short list of its tools plus a `load_tools` tool, and each tool's full definition goes out only once the model asks for it. This keeps a small local model, which can't read every tool's definition, within its context.
- **Each provider has its own page.** In Settings › Models, **Edit** and **Add provider** open a page for that provider instead of a long form in the list, with **Connection**, **Model** and **Tools** sections and a ‹ Models link back. The tool checklist has a search box, and a llama.cpp server's models show by file name in the list too, not as a path.
- **Detect local models.** Settings › Models has a new **Detect local models** button. It looks for Ollama, LM Studio, GPT4All and a llama.cpp server (for example Bonsai's) running on this computer, lists what it finds with their models, and adds one with a click. It only looks at your own computer.
- **Local model files show their name, not their path.** A llama.cpp server (such as Bonsai's) reports its model as the path of the file it loaded. The model box, reply labels and Settings › Models now show just the file's name, like "Ternary-Bonsai-2-9B-PQ2_0". What is sent to the server doesn't change.

## 0.11.0 — 2026-12-10

- **The message box is bordered, with its tools inside.** In the side chat and the floating window's chat, the box now has a thin border instead of a fill, with corners that sit evenly inside the window's. The + and send buttons are at its lower right, and a gear there holds the provider, model and mode.
- **View › Reload (⌘R).** The View menu can now reload the page in the window you are using.
- **Highlight text in a note to act on it.** A small toolbar appears over the words with **Add to checklist** (one item per highlighted line) and **Ask in side chat**, which quotes them in the side chat.
- **A side chat in the floating window's Notes and Tasks views.** The round button at the lower right opens a small chat. Every reply is sent with what the view holds at that moment (the note's text, or your open tasks) as context. Press Esc to close it; its + starts a new chat.
- **The floating note's top fade is stronger.** Text that scrolls up under the header is now much fainter behind the title and buttons, but still visible, as in Raycast, and fades back in just below them, so they stand out.
- **Enter in a note no longer adds a blank line between bullets.** In a list that already had a blank line between some items, pressing Enter at the end of a bullet used to leave an empty line before the next bullet. It now starts the next bullet right below.
- **Nested bullets in notes are indented.** An indented bullet now has its dot moved in under its parent's text, as in Raycast, and shows as a hollow dot. Before, every dot sat at the left edge and only the text moved.
- **The + in the floating window's bar adds tasks.** In the Tasks view, the add box and its + button are gone. Click the + in the top bar (or press its shortcut) and a new line opens at the top of the list with the cursor in it: type, press Enter to add it, or Escape to cancel. The filter button now sits alone above the list when you have task apps.
- **Drag tasks by the whole row, and put them in the order you like.** In the floating window's Tasks view, press anywhere on a row and drag it: a line shows where it will land. Drop it in another day's section to change its due date, or within its own section to reorder it. The order is kept on this computer. The handle is gone, and task titles are no longer underlined when you point at them.
- **A title menu in the floating window's Tasks view.** Click the title, as in the note view, to choose Checklist, a task app (Linear, Task App, GitHub) or All Tasks from the top bar. Only the apps you have connected are offered, and All Tasks appears once there is at least one. With no apps connected, the title just says Checklist. The checklist's own icon now shows only in All Tasks, where it tells your items from the apps' issues. The add box follows the choice: in Checklist it adds to the checklist, and in an app's list it adds to that app.
- **Tasks view controls match the header.** In the floating window, the add-a-task field, the filter button and the + button are now as tall as the View and Actions buttons.

## 0.10.0 — 2026-12-08

- **A Browser view in the floating window (⌘6).** Back, forward and the address bar sit in the window's top bar, with reload inside the address field; the back and forward arrows show only while the pointer is over the window. Type something that isn't a web address and it searches; choose the engine in Settings › Floating window › Browser (it follows the launcher's unless you pick one). The page opens under the bar and scrolls beneath it, and the bar takes the page's colour, solid at the top of the page and a blurred tint once you scroll, as Safari's does. It is your own browser, apart from the one the assistant uses in the main window. It keeps no cookies or logins, and it opens only public web pages, not ones on your own computer or network. The page steps aside while the ⌘K panel or the view menu is open, and comes back when they close. While the page has the keyboard, click the address bar before using ⌘K or ⌘1 to ⌘6. Some sites don't fit a narrow window. When a page is wider than the window, the phone button in the address field lights up; click it to load that site with its phone layout, and click again to go back. The choice is kept for each site.
- **The view switcher is in the floating window's top right button group,** and the centered view title is gone.

## 0.9.0 — 2026-12-08

- **A Canvas view in the floating window (⌘5).** Paste or drop images, or double-click to add a note card, and they stay on the board like a clipboard you can see. Drag a card to move it, drag its corner to resize it, scroll to pan and pinch to zoom. Select an image and press Copy (or ⌘C) to put it back on the clipboard; Delete moves it to the library's `.trash`. The board is a [JSON Canvas](https://jsoncanvas.org) file, `Canvas/Clipboard.canvas` in your first chat folder, with the images beside it in `Canvas/attachments/`, so Obsidian opens the same canvas.

## 0.8.0 — 2026-12-08

- **Notes look more like Raycast's floating note.** Bullets are larger, a bullet that wraps continues under its text instead of under the dot, the window is more see-through, and a task row's ⋯ button blends into the row, with the title fading out beneath it.

- **Frosted-glass buttons in the floating window.** The buttons in the header, the Add a task field, its filter and add buttons, and the view switcher on hover now blur what is behind them, with a light fill and a bright top edge. The chat picker, the notes picker, the ⌘ actions panel, the view menu, the task menus and every field and button on a task's page are frosted glass too, and a hovered button gets a darker fill with no outline, like Raycast. Light and dark both have their own tints.
- **A clearer message when Calendar can't read your calendar.** Instead of macOS's raw error, Calendar says which calendar is blocked and offers one button: Allow access if macOS hasn't asked you yet, or Open System Settings if it has been told no. Other errors get a Try again link.
- **Tasks shows when your apps are loading.** A small moving figure, picked at random like the one while a chat is thinking, shows under the list while tasks from Linear, GitHub or your Task App are still being fetched. With reduced motion on, it stays still.
- **Link a checklist item to a website or an issue.** On a checklist item's page, paste a web address, or pick a task from your apps, to link it, for example to a Linear or GitHub issue. Links show as small site icons on the row and open in your browser. They are saved as `🔗` lines under the item in the Markdown file.
- **Click a task to open its page.** In Tasks, a task opens in place of the list, with a back button. You can change its title, details, priority and due date, as far as its app lets you (GitHub issues are read-only), and open it in its app. Edits save by themselves. Checklist items get details too, saved as indented lines under the item in the Markdown file.

- **Calendar shows everything with a due date.** Items from your task apps and your checklist appear on their day, even with no calendar connected.

- **Drag a task to another day.** In Tasks, hover a row and drag its handle on the left to Today, Upcoming (tomorrow) or No date, and its due date changes in its app or checklist. GitHub issues have no due date, so they have no handle.

- **Tasks shows your GitHub issues and lets you choose where tasks come from.** Connect GitHub in Integrations and the issues assigned to you appear in Tasks. You can open them on GitHub, but can't close them or set a due date from here. A filter button beside the add box opens a menu to show or hide each task app and your checklist, and to pick which GitHub repositories and which Linear or Task App teams appear. The choice is remembered, and a hidden task app isn't asked for anything.

- **Tasks has a Recently completed section.** It lists the issues you finished in the last week, from your task apps, and the items you've ticked off in your checklist. A task you tick off moves there at once. Clear removes the ticked checklist items.

- **Each task in Tasks has a ⋯ menu and shows where it comes from.** The menu appears when you hover a task, and lets you open it in its app or change its due date (today, tomorrow, in a week, a date you pick, or none). Each task shows its app's icon, so issues from several apps and your own checklist can sit in one list. A checklist item's due date is saved in its line as `📅 2026-12-08`, the way Obsidian's Tasks plugin writes it.

- **Add a task saves to your own checklist, and you can change where.** In the floating window's Tasks view, a task you add now goes to the Local Chat checklist and is shown next to your task app's issues. Settings › Floating window › New tasks lets you send new tasks to Linear or the Task App instead.

- **Tasks suggests task apps when your checklist is empty.** The floating window's Tasks view now shows Linear, GitHub and Task App as cards under the checklist. Click one to open its page in Settings › Integrations and connect it, and your issues replace the checklist.

- **Long chats keep a summary of what they leave out.** In Everything and channels, the oldest messages that no longer fit are folded into a short summary, written by the chat's own model. It is kept in the chat file (the `summary` key in its frontmatter), so you can read it or change it, and it is sent with each reply. It is updated only after several more messages have dropped out, and if it can't be written the reply goes ahead with the earlier one.

- **Long chats clear old tool results first.** In Everything and channels, when a conversation gets too big to send, the oldest tool results (file reads, searches, connector answers) are replaced by a short note before any of your messages are left out. The newest four stay whole, and the chat file keeps everything. The assistant is told how many were cleared.

- **Channels can run for months.** A channel you make in the sidebar now sends the model only its newest messages (up to 60, or about 80,000 characters), as Everything does. Every message stays in the chat file, and the assistant is told how many were left out and where to find them.

- **A suggested task in Everything (experimental).** Settings › General › Experimental › Suggest a task in Everything puts a card in the empty Everything thread. It picks your overdue issues, or today's, from a connected task app (Linear or the Task App), with Hide to dismiss it and Start to hand it to the assistant. It is off until you turn it on.

- **Everything looks like a channel.** The main thread now starts with the assistant's orb at the top, a welcome message with Yes, No and Not now, and a message box that reads "Message Everything".

- **A menu bar icon.** The app icon's hexagon shows in the menu bar while Local Chat is running, including when its windows are closed. Its menu opens the app, the launcher, the floating window or Settings, and quits Local Chat. Settings › General › Menu bar turns it off.

- **Web search in the launcher.** Type anything and the last row reads "Search Google for …"; pick it, or press Enter when no app matches, to search the web. Settings › Launcher › Web search chooses the search engine (Google, DuckDuckGo, Bing, Brave Search, Ecosia, Startpage, Kagi, or an address of your own with {query} in it) and the browser that opens the results (the system's browser, or any installed browser).

- **App icons in the launcher.** Each app in the results shows its own icon, in the launcher and in the floating window's ⌘K box. An app whose icon can't be read shows a plain square. Icons are made once and kept in the app's cache folder.

- **A launcher: a search window for opening apps.** Press Alt+Space from any app, type a name, and press Enter to open the app; Esc, or clicking away, closes it. Typing the first letters of each word works too ("vsc" finds Visual Studio Code). It lists apps from /Applications, /System/Applications and ~/Applications, and an app you've just installed shows up within a minute.

- **Settings has a Launcher page and a Floating window page,** each with its own shortcut (Record, type one in, or Reset). The launcher is Alt+Space. The floating window used to be on Alt+Space, so if you never chose a shortcut for it, it moves to Alt+Shift+Space once; one you chose yourself stays. The two can't be the same. Settings › Voice no longer has the floating window's shortcut.

- **Open apps from the floating window too.** In its ⌘K box, type an app's name; matching apps appear under "Applications" after any matching actions, and Enter opens the highlighted one.

- **An action panel in the floating window.** Press ⌘K, or click the ⌘ button in the title bar, to search the actions for the open view (new chat or note, browse, open in the app) and to jump to another view. Arrow keys move, Enter runs, Esc closes. In Notes, ⌘N starts a new note and ⌘P browses notes.

- **A + button in the floating window's title bar for whatever the open view makes.** It starts a new chat, note, task or calendar event. A new task puts the cursor in the add box; a new event opens Google Calendar's new-event page on the day you're looking at.

- **The view button no longer shows a chevron.**

- **Create a note from the note list.** When your search finds no note, the floating note offers "Create “name”" in each Obsidian vault you allowed, and opens the new note. A note never replaces one with the same name.

- **Choose where new notes go in each vault.** Settings › Obsidian has a "New notes in" folder for every allowed vault (the vault root if left empty).

- **Arrow keys work in the chat and note lists.** Down from the search box walks the rows, up from the first row returns to it, and Enter opens the row.

- **Drag bullets to move them.** In a note, a grip appears in the left margin beside the bullet under the pointer. Drag it to move the bullet with everything nested under it; a line shows where it will land, and it takes the indent of the bullet it's dropped beside. The text is still plain Markdown, and Undo puts it back.

- **The note and chat lists are floating cards.** They sit under the title bar like the action panel, with a "Notes" section, each note's vault and folder under its name, a dot on the open note, and a "Create" section. The highlight follows the arrow keys while the cursor stays in the search box, and Enter opens the highlighted row, so typing a new name and pressing Enter creates it.

- **No more stray white dot in the floating note.** An empty button group was left in the title bar when the window showed a note. It is now hidden there.

## 0.7.0 — 2026-12-06

- **The talk key now dictates into the floating note.** Hold it while the note has the cursor and what you say is typed at the cursor, as it is in the main window's message box. A small bar over the note shows what is being heard. It used to open the quick action chat instead.

- **Settings › Voice has a Fix permissions button.** After an update macOS can keep an old Input Monitoring or Accessibility entry that shows as on but no longer applies, so the talk key does nothing. The button starts both permissions over and asks again; then restart Local Chat from the button that appears.

- **Releases are signed with the same certificate every time,** so updates keep the permissions you gave the app. Until now each build was signed differently, which is why permissions stopped applying after an update. `scripts/setup-signing.sh` makes the certificate once; the first update that carries it needs Fix permissions once more.

## 0.6.0 — 2026-12-06

- **The floating window has no pin button and one view button.** It always floats above other windows, so the pin is gone. The four view buttons (chat, note, tasks, calendar) are one button with a menu; ⌘1 to ⌘4 still switch.

- **The floating window's title is faint whenever the pointer is outside it,** as in Raycast's note, even while you're typing in it. It was only faint when the window wasn't active.

- **The floating note's text fades under its header again,** and the quick action window shows its traffic lights under the pointer, as the floating chat does. They had stopped appearing when they were changed to show only under the pointer.

- **Connectors are now on the Integrations page.** The Connectors tab is gone. Each service's page (Linear, GitHub, Notion, the calendars, Task App, Penpot) now has what the tab had: its sign-in and connection problems with Sign in, Reconnect or Allow calendar access, a switch for each of its tools, Edit, Turn off and Remove, and Add another account for Linear and Notion. Tiles that need you are listed first under "Needs attention", with a count in the menu. A connector you added yourself has its own tile, and the new **Add custom connector** tile adds one by address, by local command, or by importing from other apps. Old `#/settings/connectors` and `#/settings/mcp` links open Integrations.

- **Widgets have their own page in Settings.** Which connector tools each widget may run, and its hidden Connect prompts, moved from Connectors › Widgets to Settings › Widgets. Connect… there opens the connector's page.

## 0.5.1 — 2026-12-06

- **A small release to try updating.** Nothing changes in how the app works. If you got here from Help › Check for updates, the update worked.

## 0.5.0 — 2026-12-06

- **Update the app from inside it.** Help › Check for updates looks for a newer version, shows what
  changed, and on your click downloads it, checks its signature, replaces the app and restarts. The app
  also looks when it starts (turn that off in Settings › General) and asks before installing. Version
  0.4.0 can't do this, so the first version with it has to be installed by hand once.

## 0.4.0 — 2026-12-06

- **A built-in browser you can watch.** In Settings › Integrations › Browser, choose "Built-in browser" and the assistant's browser opens in a pane beside the chat (this computer's web view, WebKit on a Mac) instead of hidden Ladybird. Drag the pane's left edge to resize it, ask sites for their phone layouts if you like, and open it yourself from the button in the top right. It has none of your sign-ins or cookies, refuses addresses on your own network, and asks the same questions before it opens, clicks or types. Ladybird stays the default.

- **Task App, GitHub, Penpot, Linear, Notion and the calendars are on the Integrations page.** Click a tile, then Connect. Penpot also needs a design file open in your browser with MCP › Connect chosen in its toolbar.

- **An Integrations page in Settings.** Obsidian, web search, the browser and shell commands, the optional
  features that are off until you turn them on, are tiles on one page. Click a tile to see what it does
  and change its settings. Tiles show the site's favicon when one is found. Permissions keeps the
  starting mode and the Auto mode reviewer.

- **Clicking the sidebar no longer sets off the background animation** on the new chat screen. Nor do the message box, buttons or links; only the empty background of the chat pane does.

- **Connecting Penpot works.** Its server refused the sign-in request the app sent; the app now asks for less when that happens.

- **"Open floating window" is in the help menu** (the corner button in the sidebar).

- **Open and edit your Obsidian notes in the floating note.** Turn on Settings › Integrations › Obsidian, tick the
  vaults you want, and the Notes mode's title becomes a note chooser with a search box. Your edits
  save to the note's file as you type. Off by default, and the assistant can't read these vaults.

- **The floating window looks like Raycast's note in each state.** Inactive with the pointer away,
  it is just its text with a faint title and no traffic lights. With the pointer over it, it shows
  its buttons and the window's traffic lights, grey when the window is inactive and in full color
  when it is active. The traffic lights are hidden whenever the pointer is away.

- **The floating window follows its height again.** Dragging it shorter used to push the message
  box off the bottom; now the messages shrink and the box stays in view.
- **The floating window shows its buttons on hover even when it isn't the active window.**

- **Connect cards show the service's icon.** The icon is the favicon of the service's own website,
  fetched from that site only (no icon service is asked), with the first letter as a fallback.

- **The Connect card is shorter.** It shows the service's name and a Connect button, and asks for
  an address only when none is saved. The "MCP endpoint" wording is gone from the card and from
  what the assistant tells you.

- **The Connect card remembers the address.** If you added a service by its address (Task App, for
  example) and it later needs you to sign in again, the card now fills in the saved address, so
  you only click Connect. Before, it asked for the address again.

- **Sign in to Claude Code from the chat.** When Claude Code's sign-in has been revoked or has
  expired, the reply now says so once, in plain words, with a "Sign in and try again" button. It
  opens your browser to sign in, then sends your last message again. Before, the raw "401 OAuth
  token revoked" error showed twice and the only fix was to use a terminal.

- **The floating window is quieter.** Its buttons (mode switch, new chat, pin) show only while the
  pointer is over the window, the note's text fades out at the bottom edge, and the button that moved
  the window back to the lower right is gone.

- **"Move to" is in the chat's ⋯ menu.** It was a separate dropdown in the chat's header; it's now a
  submenu of the ⋯ menu.

- **The assistant can search the web.** Turn on Settings › Integrations › Web search › "Let the assistant search
  the web" and point it at a SearXNG instance you run (`http://127.0.0.1:8080` by default; its
  `settings.yml` must list `json` under `search.formats`). It's off until you turn it on, asks
  the first time each chat searches, and only talks to that one address.
- **Getting web search working is easier.** Settings › Integrations › Web search has a **Test** button that says
  whether SearXNG answers and whether its JSON output is on, and in a chat, a search that fails
  because SearXNG isn't there now shows a setup card instead of a quiet "1 failed". If Docker is
  installed, one button starts Docker if needed, runs SearXNG for you (on this computer only) and
  points web search at it.
  Nothing runs until you press it.
- **The assistant can open and read web pages.** Turn on Settings › Integrations › Browser › "Let the assistant
  browse the web" (it needs Ladybird; the app finds `Ladybird.app` in Applications, or you choose its
  WebDriver program). The assistant opens pages in a private browser with nothing of yours in it,
  and reads their text and links. It asks the first time a chat opens a page, and refuses pages on
  your own computer or network. The browser stops after five idle minutes and when you quit.
- **The assistant can click and type on a page.** Clicking a button or link and typing into a text
  box ask every time (Manual and Accept edits), are refused in Plan, and show you the exact text
  before anything is typed. There is no "press Enter": Ladybird doesn't send it, so the assistant
  clicks the button instead.

## 0.3.2 — 2026-12-03

- **The message box is wider than the chat.** Messages now sit slightly inside the box's edges.
- **Pick a Claude Code model from a list.** The model box under a Claude Code chat is now a menu
  of Sonnet, Opus and Haiku instead of a text field, and the models show their version (5.5)
  instead of "latest".
- **The Claude Code option is just called "Claude Code".** Providers you already added keep the
  name they were saved with; rename them in Settings › Providers.
- **The Help menu no longer lists the style guide.** It's still under Settings › General.

## 0.3.1 — 2026-12-03

- **Dictation works in Claude, Slack, VS Code and browsers.** In these apps the text is pasted
  into the field you're in (your clipboard is put back once the text has appeared), since they
  don't report their text fields reliably. A second dictation continues after a space. If the field
  doesn't take the paste, the text opens in the quick chat instead. With no field focused, the
  talk key still opens the quick chat.

## 0.3.0 — 2026-12-02

- **Tasks and Calendar in the floating window.** Two more buttons in the mode switch (⌘3 and ⌘4).
  Tasks lists your open issues from a connected Task App or Linear under Overdue, Today, Upcoming
  and No date, has a field to add one (assigned to you, due today if "Today" is ticked), and a
  circle to mark one done. With no task app connected it is a plain checklist, kept as `- [ ]`
  lines in `Notes/Checklist.md` in your first chat folder. Calendar shows today and the next six
  days: events from Google Calendar or Apple Calendar, and task due dates, with a "Next" line for the
  event coming up. It asks you to connect a calendar if there is none, and is read-only. Nothing
  needs setting up: connect the connector in Settings › Connectors and the view uses it.
- **The floating note is styled as you write.** Headings are larger, `- ` shows as a bullet,
  addresses and links are underlined, and bold, italic and code are drawn (the Markdown marks fade
  except on the line you're on). Tab indents a list item and Enter continues the list. The file is
  still plain Markdown.
- **Choose the keys for the floating window.** In Settings › Voice, press Record and then the keys
  you want (with ⌘, Ctrl or Alt held); Reset puts back Alt+Space. The shortcut now works with
  hold-to-talk off, and it appears in the shortcuts list either way.
- **Opening a chat in the floating window shows the chat.** It used to stay on the note if that was
  the mode you'd left it in.
- **The floating window stays frosted when it isn't the active window.**
- **Notes mode in the floating window.** A two-icon switch beside the window's buttons (or ⌘1 and
  ⌘2) flips between chat and a plain note. The note saves as you type to `Notes/Floating note.md` in
  your first chat folder, so Obsidian sees it, and it comes back as you left it. The window opens in
  the mode you last used.
- **The floating chat's buttons fit at any width.** When you make the window narrow, the chat title
  shortens instead of pushing the buttons out of view.

## 0.2.1 — 2026-12-02

- **Tasks in a reply look like Linear's.** A link to an issue in your task app (an address ending in
  `/issue/TAS-4`) shows as a chip with the issue's status icon, identifier and title, and opens it
  in your browser. An issue a reply just made also gets a card with its status and priority. The
  title and status come from the task tool's own results in the chat. Replies that use a task tool
  are asked to link each issue they mention.

## 0.2.0 — 2026-12-01

- **Widgets follow the app's dark theme.** The app now also tells a widget whether it is in light
  or dark mode, so the browser no longer paints a white page behind a widget in dark mode. The
  example widgets use it.
- **Widgets (early preview).** A new Widgets page shows small web pages that live in a folder in
  the app's config folder (`widgets/<id>/`, with a `widget.json`). A widget runs in a sandbox with
  no network and no access to your chats or keys. It can only read data by running MCP tools you
  allow for it, and you see the list before you allow anything. `examples/widgets/` has an active
  projects widget to copy. If a widget needs a connector you haven't connected, its card has a Connect button
  instead of an empty frame, and the widget loads once you're connected. A widget's files are never cached, so editing one shows up on the
  next load. A widget can list the connectors it declares, so one widget can show several —
  the example shows each connector's active projects in its own section, and a second Linear for
  another workspace connects as "Linear (Fielder)" from the widget's card.
- **A Dashboard for your widgets.** The Widgets page in the sidebar is now the Dashboard, a hub
  where widgets sit on a grid. Press Edit layout, then drag a widget by its grip to move it and
  drag its corner to resize it (or use the arrow keys on the grip or corner). The layout is kept
  between launches, and a widget can ask for the size it starts at in its `widget.json`.
- **Google Calendar and Apple Calendar connectors.** Settings › Connectors › Discover lists both.
  Apple Calendar connects with one click (macOS asks to let Local Chat read your calendars the first
  time), and it also shows Google events if your Google account is in System Settings › Internet
  Accounts. Google Calendar uses Google's own connector: you make a Google sign-in client once (the
  card shows the redirect address to add and links to how), paste its ID and secret, and Connect
  opens your browser to sign in. The sign-in is kept and renewed, and only reads your calendar. A
  local-server alternative needs Node.js and a credentials file.
  Local Chat now asks macOS for calendar access itself before it connects Apple Calendar, so it
  shows up under System Settings › Privacy & Security › Calendars to switch on, and an Apple Calendar
  that isn't working has an Allow calendar access button. If access was denied, the error opens
  Privacy settings for you.
  With Apple Calendar set up, Local Chat also asks once when it starts, an Apple Calendar row says
  right on it when calendar access hasn't been given, and the calendar widget shows a failing
  source's error as text under its legend.
- **Hide a widget's Connect card.** The Connect card a widget shows for a connector you haven't set
  up now has a × to hide it, and the widget keeps working with the connectors it has. The widget's
  header then offers "Show hidden prompts", and Settings › Connectors › Widgets has Show the Connect
  prompt for each, plus Connect…, which takes you to that connector in Discover.
- **A calendar widget.** `examples/widgets/calendar/` is a month calendar for the Dashboard. It
  shows events from Google Calendar and Apple Calendar, and due dates from your Task App and Linear
  (one connector per workspace), each in its own colour, with an agenda for the day you pick and a
  chip per source to switch it off. List the connectors you use in its `widget.json`.
- **MCP servers are now Connectors.** Settings › MCP servers is Settings › Connectors, and
  Providers is Models. Each connector has a badge and says how it signs in. One that needs you
  shows its Sign in or Reconnect button in the row, with a count beside Connectors in the menu and a
  "Needs attention" filter. Several connections to one service, like two Linear workspaces, sit
  together, and Discover has Add another for services with accounts or workspaces (Linear, Notion).
  A Widgets tab next to Connectors lists your widgets and lets you allow or take back each tool.
- **Connect your Task App without setup files.** In Settings › Connectors › Discover, Task App
  asks for the address of your own Task App (it ends in /mcp) and has a Connect button. It adds
  the server and opens your browser to sign in, so there is no folder to pick and no database to
  start. The assistant's Connect card in a chat asks the same way. Services with one address, like
  Linear and Notion, connect with one click; ones that need a token, like GitHub, still use Add.
- **Claude Code can use your connectors again.** Chats on "Claude Code (your Claude plan)" were
  told they had no tools, so asking about your Task App, Linear or your notes got "I don't have
  access". The tools are now offered to it directly. Each call still asks you first, as before.
- **Your messages fit their text.** In the main window, your message is now as wide as its text,
  on the right in line with the message box, instead of stretching across the whole column. A long
  message wraps before the edge, and editing a message still uses the full width.
- **The small windows' message box grows evenly.** It keeps one corner size as you type instead of
  turning into an oval, the buttons stay level with the last line, and it stops growing at about six
  lines and scrolls.
- **Tool lists read the same in the small windows.** The line beside a reply's tools, and the
  boxes and tables inside a reply, were nearly invisible on the small windows' tinted cards. They
  now use the same stronger line colour the main window shows.
- **The horse is drawn at an exact size.** It is 30 pixels wide, one screen pixel per pixel of the
  art, so it no longer looks thick with its legs run together.
- **A tool call written as text now counts as a failed reply.** When a model has tools but writes
  a call out as text (`<tool_call>…`) instead of using one, nothing runs, yet it used to go on to say
  the task was done. The reply is now marked failed, says that nothing ran, and isn't sent back to
  the model on the next turn.

## 0.1.4 — 2026-11-30

- **Auto is remembered.** A chat you put in Auto stays in Auto after you quit and reopen the app.
  The app keeps that choice itself, so a chat file still can't switch Auto on by itself.
- **A channel's own folders.** In a channel's ⋯ menu, Folders… chooses which of your chat folders
  and vaults the assistant can read and change there. Everything else is blocked in every
  permission mode, and the assistant is told which folders it has. The choice is saved in the
  channel's file.
- **A chat can't change its own file.** The assistant can still edit, merge and delete other
  chats, but never the chat it's in, so it can't widen its own folders.
- **Vaults.** Settings › Libraries now has two kinds of folder. Chat folders hold your chats, as
  before. Vaults are for the assistant to work in: it can read and change their notes, but Local
  Chat doesn't look through them for chats or save new chats there, so a large Obsidian vault
  doesn't slow the chat list. Your existing folders stay chat folders; switch one with Make vault.
- **A greeting in new channels.** An empty channel says hello and offers to suggest tasks it can
  do there, with Yes, No and Not now. No hides it for that channel for good. The message box
  reads "Message #channel", and the channel's header shows the assistant's horse, galloping while
  it replies, as in the quick chat.
- **Smaller chat text.** Messages and the message box use 15px text instead of 16px, the same
  size as the quick action window, with a little more room between lines for link chips.
- **Fixed:** holding the talk key while you're typing in Local Chat's message box puts the words in
  that box, as the mic button does, instead of opening the quick action window.
- **No warning when dictation hears nothing.** The message box just goes back to how it was.
- **Fixed:** with the sidebar collapsed, the chat title no longer sits under the window buttons
  and the sidebar toggle.
- **Fixed:** a long chat's messages no longer shift left of the message box when the scroll bar
  shows.
- **A Latest button.** When you scroll up in a chat, a Latest button above the message box takes
  you back to the newest text; while a reply is still being written, dots pulse in place of its
  arrow. Messages also fade out as they reach the message box.
- **Longer chat titles in the sidebar.** Titles run to the sidebar's edge, and fade out under the
  ⋯ button when it shows.
- **Message tools under the message.** Edit (on your messages) and Regenerate (on replies) are
  now small icons under the message, shown while you point at it.
- **Your messages line up with the message box.** Their bubble is now exactly as wide as the
  box under them.
- **Thinner scroll bars.** Scroll bars are a thin rounded thumb that darkens when you point at it.

## 0.1.3 — 2026-11-30

- **A new start screen.** New chats greet you by the time of day beside a slowly turning Platonic
  solid, picked at random each time, and list your recent chats under the message box. Chats
  waiting on you come first.
- **A redesigned message box.** Attach on the left and a round send button on the right; stop
  takes its place while a reply is written. The provider, model and permission mode sit under the
  box as plain text.
- **Dictate in the main window.** A mic button next to send listens until you press Done, then
  puts the text in the box to edit or send.
- **A help menu.** The corner of the sidebar opens Settings (⌘,), Keyboard shortcuts (⌘/), this
  changelog and the style guide.
- **A quieter sidebar.** Chats are grey until you point at them, the open chat is marked in grey
  rather than indigo, and the library tag under each one is gone (every chat is on this computer
  for now). A chat's ⋯ menu sits right after its title, and reply buttons line up with the
  message text.
- **System prompts moved.** A chat's system prompt is in its ⋯ menu, or under the message box
  before a new chat is saved.
- **Connect services from the chat.** The assistant can walk you through connecting a service,
  and says what an MCP server answered when connecting fails.
- **Dictation types into other apps.** With a text field focused in another app, dictated text is
  typed there.
- **Apple speech recognition** as a second speech-to-text engine.
- A new logo and app icon, and new loading dots.
- Fixes: the chat-folder dialog no longer hides behind the chat, the background glyphs stay
  behind the message box, and menus close when you press anywhere outside them (including the
  title bar, or another app).

## 0.1.2 — 2026-11-30

- The floating chat stays pinned, and voice messages can wait for you to press Send.
- The small windows can be resized.
- Live dictation: what you say shows as you say it.
- Tidier tool calls and chat chips.

## 0.1.1 — 2026-11-24

- The quick chat windows are redesigned as a phone-style floating chat.
- Channels in the sidebar.
- A reworked sidebar, with Settings pinned to the bottom.
- Choose the starting permission mode for new chats and quick chats.
- Reply in the quick action window by typing or dictating.
- Fixed the macOS release build.

## 0.1.0 — 2026-11-23

The first release.

- Chat with OpenAI, Anthropic, Google, Mistral, OpenRouter, DeepInfra and local models (Ollama, LM
  Studio, GPT4All or any OpenAI-compatible server), and switch models mid-chat.
- Chats are markdown files, with attachments, system prompts, edit and regenerate with branches,
  and search across every chat folder.
- Projects: shared instructions and reference files for a group of chats.
- Tools the assistant can use with your permission: your notes, shell commands (off by default)
  and MCP servers.
- Permission modes, from asking before every change to an AI reviewer.
- API keys stay in the macOS Keychain or the Linux Secret Service.
- Hold-to-talk dictation that runs on your computer.
