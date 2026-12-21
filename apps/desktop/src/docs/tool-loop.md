---
title: The tool loop
section: Developers
order: 71
icon: code
parent: architecture
summary: How one reply is built: messages in, model calls, tool calls, results back.
---

`apps/desktop/src/lib/streamReply.ts` writes an assistant reply into a chat file. It is the loop every chat, quick chat, scheduled run and helper goes through.

## One reply

1. **Prepare the messages.** The chat's messages become provider messages. When the chat is long, old tool results are cleared first, then the oldest messages are left out and folded into the rolling summary. The file keeps every message.
2. **Call the model** through a provider from `packages/providers`, with the tool definitions and the system text (instructions, memory, project, the chat's prompt). Secrets are redacted from the request.
3. **Stream events** into the chat file while they arrive, marked `status: streaming`. If the app crashes, the file keeps the partial text and the chat shows it as interrupted.
4. **Run the tool calls.** Each call goes through the gate in Rust. A call that asks shows an approval prompt; a denied call goes back to the model with the reason. Results are capped and redacted before they are stored and sent.
5. **Loop.** The results go back to the model for the next step, until it answers without a tool call or the step limit is reached. The default limit is 25 steps, and the chat tells you when a reply stopped there.

## Details worth knowing

- **Compaction is cheapest first.** Clear old tool results, then fold messages into the summary. Inside one reply the oldest results are cleared again as the conversation grows. If the server still says the request is too long, the step is retried once with less.
- **The model's reasoning goes back with its tool calls.** Some models think before they answer or call a tool. DeepSeek's reasoning models refuse the next request in a tool loop unless that reasoning is sent back, and Claude does the same with extended thinking. Interfacer keeps each step's reasoning in memory for the rest of that reply and sends it back with the tool calls it led to. It is not shown or saved in the chat file, and a new message starts without it. Servers that send it as `reasoning_content` (DeepSeek, vLLM and others) get it echoed; Ollama's `reasoning` field is read but not sent back.
- **A to-do list keeps long tasks on track.** The `todo` tool lets the model write the steps of a long task down and mark each one as it starts and finishes. Every call carries the whole list and replaces the last one, so the newest call in the chat is the current list; the app stores nothing else. The tool only reads (it touches nothing), so it never asks for approval, and a provider limited to a few tools in Settings › Models is still offered it. If the model ends its reply while items are still open, the app reminds it once to carry on or update the list. Small models tend to stop after the first step of a long request; this is the push to keep going. The reminder is sent once per reply, so a model that is truly blocked can still stop.
- **The step limit ends with a summary.** A reply may use up to 25 tool steps. When it reaches the limit, the app makes one more request with no tools and tells the model to say what it did, what it found and what is left, so the reply doesn't just stop. A notice says the limit was reached; send a message to let it continue.
- **The same call isn't run over and over.** If the model makes an exact call (same tool, same input) and gets the same result twice in a row, a third identical call is not run. The model is told so and has to try something different or answer. A call whose result changes (waiting on a task, for example) is never blocked.
- **A reply that hits the length limit carries on.** When a model stops because it ran out of room to write (`max_tokens`), the app adds a note asking it to continue exactly where it stopped, and the new text joins the old. It does this up to three times, then shows an error and keeps what was written. Before this, a cut-off reply was saved as if it were finished.
- **An empty reply is tried again.** If a model returns nothing at all, the same request is sent again, up to twice. If it is still empty and no tools ran, the reply shows "The model returned an empty reply." If tools did run, the work stands as it is.
- **A call written as text is not a call.** If the model writes a tool call as plain text while tools are on offer, the reply says nothing ran.
- **Providers that run their own tools** (Claude Code) report each call as it starts and finishes; it still goes through the gate.
- **Auto screens results.** In Auto mode each tool result is checked for hidden instructions before the model sees it.
- **A new message can wrap a reply up.** `streamReply` takes a `shouldYield` callback, which `redirectStream` in `lib/streams.ts` sets. While text arrives, between tool calls and every 150 ms it asks whether you sent a new message. If so, the model's stream is ended through its own `AbortController` (not Stop's), a tool that is already running finishes, the calls after it are skipped with a reason the model reads later, and the reply is saved as `complete` so the next request shows what it did. If nothing had been written yet, it is saved as cancelled instead. `ChatView` then sends the held message as an ordinary one. See [Sending while it works](sending-while-it-works.md).
- **Tools may load on demand.** With many connector tools, the model gets a short list and loads a connector's tools when it needs them.

The tests that cover the loop are `toolLoop.test.ts` and the `streamReply.*.test.ts` files next to it.
