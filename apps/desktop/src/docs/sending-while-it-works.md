---
title: Sending while it works
section: Using Interfacer
order: 16
icon: message-square
summary: Redirect a running reply, or line up your next message, without stopping it.
---

A reply can take a while, especially when the assistant is using tools. You can type your next message at any time.

## Two ways to send

- **Enter: redirect it.** The assistant wraps up at its next safe point. A step that is already running (a search, a command) finishes; the steps after it are skipped. What it wrote and did so far stays in the chat, and your message goes next, so the model knows where it got to.
- **Cmd+Enter (Ctrl+Enter on Windows and Linux): send when it's done.** The reply is not interrupted. Your message waits and goes as soon as the reply ends.

Either way the message shows in a strip above the box. **Undo** puts it back in the box. If you press **Stop**, the waiting message goes back in the box too, so nothing is lost.

## Good to know

- Several messages sent while it works are joined into one.
- If the reply fails, the message goes back in the box instead of being sent into the error.
- If you move to another chat first, the message is kept as that chat's draft.
- A redirect keeps the reply as complete. If the assistant had not written anything yet, there is nothing to keep, and it behaves like Stop.
- Attachments waiting in the box go with the message when it is sent.
- Voice, the quick window and scheduled runs behave as before: a spoken message while a reply runs still asks you to wait.

## For developers

How the loop wraps a reply up is in [The tool loop](tool-loop.md). The pieces are `shouldYield` in `lib/streamReply.ts`, `redirectStream` in `lib/streams.ts`, and the queue and flush in `components/ChatView.svelte`. The tests are `streamReply.redirect.test.ts` and `ChatView.redirect.test.ts`.
