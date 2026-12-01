# Changelog

What changed in each version of Local Chat, newest first. The app shows this file under Help ›
Changelog.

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
