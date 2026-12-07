# Launcher roadmap

Features the launcher (`Alt+Space`) could grow into. This is a list of ideas, not a promise or an order.

**Clean-room rule.** Local Chat is MIT. Each feature here is written fresh from its one-line description. Don't copy or translate code from Asyar or the Launcher fork (GPL-3.0), including its `crates/*`. Public crates are fine.

The ideas come from the feature lists in Asyar's and Launcher's READMEs, and from what Local Chat already has.

## Done

- App search: scan, rank, open, with icons.
- Its own window, shortcut and Settings page.
- Web search: a last row in the results, with a choice of engine and of browser in Settings.

## Search and open

- **Calculator.** Math in the search box, with unit and currency conversion.
- **File search.** Find files in your home folder, with a local index so each keystroke stays fast, then open or reveal them.
- **Folders and recent files.**
- **Window switcher.** Fuzzy-search open windows and jump to one.
- **Chat search.** Find a chat or note from the launcher and open it. Local Chat's chats are Markdown files, so this reuses the existing search.
- **Quicklinks.** A prefix or a saved link with a `{query}` slot opens a URL (web search is done; this adds your own).
- **Context modes.** A prefix (for example `ask`) switches the box into one job, with a chip showing which.
- **Query history.** Remember what you opened for a typed query and rank it first next time.
- **Aliases and per-app hotkeys.** A short name or a key for an app you open all day.

## Do things

- **Clipboard history.** Search what you copied. Skip items the system marks private and apps on a password-manager list; redact known secret formats (API keys, tokens, private keys, card numbers).
- **Snippets.** Saved text you paste by keyword, with date and clipboard placeholders. Expanding while you type in other apps is a later step.
- **Window management.** Halves, quarters, thirds, maximize, center, move to another display, and undo the last move.
- **Scripts.** Run a shell script from the launcher, with a title, an icon and prompted arguments. Local Chat's approval prompts apply (`docs/permissions.md`).
- **System commands.** Lock, sleep, empty trash, toggle dark mode, quit an app.
- **Color picker.** Pick a color from the screen and copy it.
- **Screen text (OCR).** Copy text from a screen region using the system's text recognition.
- **Heads-up messages.** A small message that fades ("Copied", the layout name) instead of opening a window.
- **Deep links.** A `localchat://` URL opens a launcher command from a browser, terminal or script.

## Where Local Chat is different

Local Chat already has providers, MCP servers, a shell tool, web search, a browser pane, calendar access and approvals. These would use them instead of adding another AI stack.

- **Ask from the launcher.** Tab from an empty box starts a chat or sends a question to the floating window.
- **Silent text commands.** Run an agent on your selection or clipboard ("fix grammar", "translate") and replace the text in place, with no window.
- **Run tracking.** Show chats and scripts that are still working as status dots in the launcher.
- **Chat actions from the launcher.** Run an existing chat action (the ⌘K panel in the floating window) without opening the floating window first.
- **Voice from the launcher.** Dictate a query with the existing voice settings.

## Customizing

- **Themes** for the launcher window.
- **Extensions.** Only if the built-in set stops being enough. They need a permission design first, so don't start here.
- **Backup and restore** of launcher data (snippets, quicklinks, aliases).
- **Onboarding.** A first-run tip that shows the shortcut.

## Left out on purpose

- An extension store and a bundled extension SDK: large, and the part most tied to Asyar's code.
- Cloud sync and accounts: Local Chat's data is local files.
- Importing from Raycast: skip unless you used it.

## Before building any of these

- Settings, window and shortcut go through the launcher's existing pieces (`launcher.rs`, `LauncherSettings.svelte`).
- Anything that reads files, the clipboard or the screen, or runs code, gets an entry in `docs/permissions.md` first.
- Add a changelog line under "Unreleased" for each one that ships.
