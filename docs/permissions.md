# How permissions work

The assistant can use tools: your notes, shell commands, web search, a browser and connectors (MCP servers). Every tool call goes
through a permission check in the app's Rust backend before anything happens. The check has two
layers: **hard limits**, which nothing can turn off, and the chat's **permission mode**, which
you choose.

## Hard limits

These apply in every mode, Bypass and Auto included. The chat window can't change them, and
neither can a chat file or the assistant.

- **Only your approved folders.** The app reads and writes only inside the folders you add in
  Settings › Libraries.
- **Not its own file.** A chat can read its own chat file, but never change or delete it, so it
  can't change its own settings (such as its folders). It can still change, merge and delete
  other chats.
- **A chat's own folders.** A chat with a `folders` list (chosen in a channel's ⋯ menu ›
  Folders…) can only use those folders. The app reads the list from the chat file on every call.
  Commands and MCP tools aren't covered: they don't name folders the app can check.
- **Never `.obsidian`.** A vault's settings folder is never read or written, however the path is
  written.
- **No escaping.** Paths with `..`, links that lead outside an approved folder, and absolute paths
  outside them are refused.
- **Keys stay in the keychain.** API keys and MCP secrets are kept in the macOS Keychain or the
  Linux Secret Service and only used by the app's backend. They're never written to chat files,
  sent to the chat window, or logged.

A call that breaks a hard limit is **blocked**: it doesn't run, you aren't asked, and the
assistant is told why.

## Permission modes

Choose the mode in the menu above the message box, or with Alt+1 to Alt+5. Each chat keeps its
own mode. **New chats start in Manual** unless you change it in **Settings › Permissions ›
Starting mode**, which has two pickers:

- **New chats:** Manual, Accept edits, Plan or Auto.
- **Quick chats** (the talk-key action window and the floating panel): the same choices, or
  "Same as new chats". Stored as `voice.quickPermissionMode`; the global one is
  `defaultPermissionMode`.

Bypass can never be a starting mode. A chat you put in Auto yourself, or that starts in Auto,
stays in Auto after a restart: the app remembers your choice on this Mac, outside the chat file.
A file that only says `auto` (D5) opens in Manual until you choose Auto there.

| Mode                     | Reading and searching notes | Changing notes | Commands and MCP tools |
| ------------------------ | --------------------------- | -------------- | ---------------------- |
| **Manual** (Alt+1)       | Runs                        | Asks first     | Asks first             |
| **Accept edits** (Alt+2) | Runs                        | Runs           | Asks first             |
| **Plan** (Alt+3)         | Runs                        | Refused        | Refused                |
| **Bypass** (Alt+4)       | Runs                        | Runs           | Runs                   |
| **Auto** (Alt+5)         | Runs                        | Reviewed       | Reviewed               |

- **Manual.** Reads can't change anything, so they run. Everything else shows you exactly what
  will happen (the file, the text, the command) and waits for **Allow** or **Deny**. You can give
  a reason when you deny; the assistant sees it.
- **Accept edits.** Creating, editing, moving and deleting notes run without asking. Commands
  still ask every time. An MCP tool asks the first time it's used; you can answer "Always allow
  this tool in Accept edits", and take that back in Settings › Permissions.
- **Plan.** For working out what to do before doing it. The assistant can read but not change
  anything. When you're happy with its plan, **Approve plan** switches back to your previous mode
  and tells it to go ahead.
- **Bypass.** Nothing asks first. It only turns on after you confirm a warning, for that chat,
  and only until you turn it off or quit the app. A chat file set to Bypass opens in Manual until
  you confirm again.
- **Auto.** Described next.

Deleting a note always moves it to the library's `.trash` folder, where you can recover it.

## Auto mode

Auto decides most calls for you, in three steps:

1. **Fixed rules.** Reads and searches inside your folders run. Anything that breaks a hard limit
   is blocked. Everything else (changes, commands, MCP tools) goes to the reviewer.
2. **The reviewer.** A second model, the one you pick in Settings › Permissions › Auto mode
   reviewer, sees the recent conversation and exactly what the assistant wants to do. It answers
   allow, deny or ask, with a short reason. Ask shows you the normal prompt with its reason. If
   its answer can't be read, it times out or no reviewer is picked, you're asked, as in Manual.
3. **Prompt-injection screen.** Every tool result (a note, an MCP answer, a command's output) is checked before the assistant sees it, for text that tries to give it instructions.
   A flagged result is held and shown to you: **Withhold it** or **Pass it to the assistant**.
   Either way, the rest of that reply runs in Manual.
   If the reviewer model that does the second check can't answer (too slow, unreachable, an answer that can't be read), that result is held once and you decide. Nothing suspicious was found, so the chat stays in Auto and doesn't fall back to Manual. The rest of that chat's results, until you quit the app, are checked by the fixed patterns only, so a slow reviewer costs one question and not a wait on every result. A pattern match still holds the result and falls back to Manual as above.

Each reviewed call in the chat shows "Auto reviewer: allowed", "asked you" or "denied", with the
reason.

**Falling back to Manual.** If the reviewer denies 3 calls in a row, or 20 in a session, the chat
switches to Manual and tells you. Choosing Auto again turns it back on.

Auto is never saved as confirmed: a chat file set to Auto opens in Manual until you choose Auto.

## Shell commands

The assistant can't run commands until you turn on Settings › Integrations › "Let the assistant
run shell commands". Even then, every command asks first in every mode except Bypass, and Plan
refuses them (the same goes for starting a command in the background, which keeps running until you
stop it, you stop the reply, you leave or close the chat or you quit the app; reading its output, listing and
stopping don't ask, since they only look at or end what you approved), unless you chose "Allow for this chat" for that exact command (until you quit the
app) or "Always allow" for a command pattern. A command runs in one of your library folders with a time limit, without your API
keys in its environment, and stops when you press Stop.

A command can still reach anything your user account can, so read each one before you allow it.

## Opening apps

`open_app` opens an app by name, or an `http`, `https` or `obsidian://` link. It is off until you
turn on **Offer** in Settings › Permissions › Open apps, and the assistant is only told how to turn
it on before that. Like the Mac actions it also has **Without asking**; with that on you choose
**Any app** or **Only these**, and list the apps for the second. It is an execute tool, so it asks
in Manual and Accept edits, with one difference from commands: with Without asking on, an allowed
app opens without asking in Accept edits and Auto, skipping Auto's reviewer. That holds only when the call has no link, or an
`obsidian://` link that just opens or searches (`open`, `search`, `choose-vault`). Web links
always ask, even given to an allowed app, since an address can carry text from the chat to a
server, and so do Obsidian links that create things (`new`, plugin links), since they can write
to vaults you never approved. Manual still asks, Plan refuses, and a scheduled run can't use the
choice. The name goes to macOS `open -a` as an argument, never through a shell, and it can't be
a path. This is how a quick voice chat can "open Obsidian" without being given the shell.

## Mac actions

Settings › Permissions › Mac actions has seven groups: open files, quit/hide/switch apps, volume,
clipboard, notifications, Shortcuts and screenshots (`mac_actions.rs`). Each is off until you turn
on **Offer**, and the assistant isn't given its tools before that. They are execute tools, so
they ask in Manual and Accept edits and Plan refuses them. **Without asking** lets a group run
unasked in Accept edits and Auto (skipping Auto's reviewer); Manual always asks, and a scheduled
run never runs one unasked. Nothing goes through a shell: values are program arguments, or
AppleScript `argv`. They run outside the lock on your folders, with a 60 second limit, and Stop
ends the program. Tools that name a file (open and screenshot) use library paths, so the hard
limits above apply. Opening a file never starts code: scripts, apps, installers and anything
marked executable can be shown in Finder but not opened. Quit and hide only act on an app that is
running. macOS asks you to allow Local Chat (Automation or Screen Recording) the first time a
group needs it.

**Turning these on asks you in a window of the app.** Turning Open apps or a Mac action group
on, letting it run without asking, choosing "Any app", or adding an app to the list each
shows a confirm window that the page can't click for itself. Turning something off doesn't ask,
and a plain settings update can't change any of it.

## Web search and the browser

`web_search` (your own SearXNG instance) and the browser tools (`browser_open`, `browser_read`,
`browser_click`, `browser_type`, through Ladybird) are off until you turn them on in Settings ›
Permissions. They reach the internet, so they have a rule of their own, on top of the modes:

- **Searching and reading ask the first time.** The first time a chat searches or opens a page, in
  any mode except Bypass, you're asked (Plan and Auto too). After you allow it, that chat's later
  searches and page reads run as the mode says, until you quit the app. Searching and opening a
  page count as reads, so Plan allows them after that first question.
- **Clicking and typing are commands.** They ask every time in Manual and Accept edits, Plan refuses
  them, Auto's reviewer decides, and only Bypass runs them unasked. The prompt shows the exact text
  that would be typed and the page it goes to.
- **What they can reach.** Search goes only to the address you set. The browser can open any public
  http or https page, but not pages on your own computer or network, and it holds none of your
  sign-ins, cookies or files.
- **What comes back is text, not instructions.** Results and page text are marked as coming from the
  internet; the assistant is told to read them as data.

The **floating window's browser** (⌘6) is yours, not the assistant's: the assistant can't use it. It is
a private web view that keeps no cookies, sign-ins or files, and it opens only public http or https
pages, not pages on your own computer or network. Text you type in its address bar that isn't an
address is sent to the search engine you chose in Settings › Floating window › Browser.

The **Set up with Docker** button in Settings and in the chat's setup card runs SearXNG in Docker on
your computer. Only your click starts it (the assistant can't), and it does a fixed set of things: it
writes SearXNG's settings in the app's own folder and runs one container, reachable from this
computer only.

See D21 and D22 in [decisions](decisions.md) for the details.

## Obsidian vaults

Settings › Integrations › Obsidian is off by default. With it on, the floating note can open and edit notes in the
vaults you tick there, taken from Obsidian's own list; the page can't name a folder. Each approved vault
is a guarded folder, so the hard limits above apply (never `.obsidian`, nothing outside the vault). It
isn't a chat folder, so the assistant's tools don't reach it. Details in D23.

**Open file** on a project's page opens the project's file in Obsidian when it is in a vault, and in your system's app for Markdown files otherwise. With this setting off, Interfacer
doesn't read Obsidian's list of vaults: it only checks whether a `.obsidian` folder exists in the project's own chat folder, never above it, and reads nothing in it. With the setting on it uses the list too. Only a
project's own file can be opened this way, and only when you click.

## Opening apps from the launcher

The launcher window (its own shortcut, Alt+Space by default) and the ⌘K panel in the floating window list the apps in `/Applications`, `/System/Applications` and
`~/Applications` as you type, and opens the one you pick. This is you acting from a button or
Enter, not the assistant, so it doesn't go through the gate and the assistant has no tool for it.
Rust opens only a path that is in its own list of installed apps (`apps.rs`), so the page can't
ask for any other program or file. App icons are made the same way, only for an installed app, and kept as small PNGs in the app's cache folder.

## Other things the launcher reads and opens

These happen only because you typed in the launcher; none are offered to a model.

- **Notes:** Markdown files in your library folders, matched by name. Only a `.md` file inside a library can be opened.
- **Files:** off until you turn on Settings › Launcher › Search files. Names under your home folder (not hidden or build folders) are kept in memory, never written to disk or sent anywhere. Only a path in that list can be opened, with your system's default app.
- **What you pick** is remembered with the text you typed, on this computer, to rank it first next time. File picks are not remembered.
- **Quicklinks:** the address you saved, with your words in it, opens in the launcher's browser.
- **Currency rates:** asked from `api.frankfurter.app` only when you type a conversion. The request holds nothing you typed.
- **Copying a sum's answer** puts it on the clipboard when you press Enter.

## Web search from the launcher

The launcher's last row searches the web for what you typed. Like opening an app, this is you
pressing Enter, not the assistant, so it doesn't go through the gate and the assistant has no tool
for it. The search address comes from the engine you chose in Settings › Launcher: a built-in
engine, or an address of your own that must be `http` or `https` with `{query}` in it, and no user
name or password. What you typed is percent-encoded into that one place and is limited to 500
characters. The results open in the system's browser, or in a browser you chose. Rust starts a
chosen browser only if it is in the installed-apps list (`apps.rs`) and passes it just the address
(`web.rs`). Because it names an app the app starts, the browser changes only through its own
command (`set_web_browser`), never through a plain settings update. If it is uninstalled later,
searches use the system's browser.

## Connectors (MCP servers)

Connectors are MCP servers: programs or web services you add in Settings › Integrations. Their tools count as
commands: they ask first in Manual and Accept edits (Accept edits can be told to stop asking for
one tool), are refused in Plan, and run unasked only in Bypass. You can turn off any single tool.
What a server says about its own tools (for example "read only") isn't trusted.

## Where this is enforced

All of the above is checked in the Rust backend, not the chat window, so a bug or a compromised
page can't skip it: `apps/desktop/src-tauri/src/pathguard.rs` (hard limits), `gate.rs` (modes,
approvals, Bypass, the Auto fallback) and `rules.rs` (Auto's fixed rules). Each hard limit has
tests that try to break it; see [the security review](security-review.md).

## Remembering an answer

A prompt can offer more than Allow and Deny:

- **Allow for this chat.** The same call doesn't ask again in this chat until you quit the app. For
  a shell command "the same" means the exact command text; for an edit, the same file; for any
  other call, the same input. It is not offered for notes the
  assistant learns from (memory, skills, schedules, and the agent folder's top-level
  `Persona.md`), and Plan still refuses.
- **Always allow `git status`.** Offered for a shell command that only reads, from a short fixed
  list (`git status`, `git diff`, `git log`, `git show`, `ls`, `pwd`, `date`, `whoami`). Commands that run the project's own code
  (`pnpm test`, `cargo build`) are not on it, since the assistant could have edited that code
  without asking, and git options that run programs (`--ext-diff`, `--textconv`) are refused. Commands that start that way run without asking in every chat. A command with `;`, `&`,
  `|`, `<`, `>`, a backtick, `$`, brackets, a backslash or a line break never matches, so
  `git status; rm -rf ~` still asks. Scheduled tasks and helpers don't use patterns: anything that
  would ask is skipped there.
- **Never allow this tool.** For a connector's tool: it is turned off and the assistant is told.

Settings › Permissions › "Approvals you've given" lists the patterns, always-allowed tools and
turned-off tools, with a button to take each back.
