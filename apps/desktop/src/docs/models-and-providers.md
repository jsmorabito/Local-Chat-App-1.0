---
title: Models and providers
section: Using Interfacer
order: 30
icon: cpu
summary: Which models Interfacer can talk to, where keys are kept, and the helper model.
---

A **provider** is a place that serves models. Add and edit them in **Settings › Models**.

## Providers you can add

| Provider                       | Notes                                                         |
| ------------------------------ | ------------------------------------------------------------- |
| Anthropic, OpenAI, Google      | Hosted models; you paste an API key.                          |
| Mistral, DeepInfra, OpenRouter | Hosted, through their OpenAI-style APIs.                      |
| Ollama, LM Studio, GPT4All     | Models running on this computer. No key needed.               |
| Other OpenAI-compatible server | Any server that speaks that API; you give its address.        |
| Claude Code                    | Runs Claude Code as the model; its tools go through the gate. |

Each chat remembers its own model, and you can switch model in the middle of a chat. The chat file records which model wrote each reply.

## Where keys live

API keys are kept in the system keychain (the macOS Keychain, or the Linux Secret Service) and used only by the app's Rust backend. Provider requests are made by the backend, not by the chat window, so a key is never written to a chat file, shown in the window or logged. A development build keeps its secrets in a file instead, because macOS asks for the keychain password again after each rebuild of a self-signed app.

## Hiding secrets

Settings › General can redact things that look like secrets from the text before it is sent to a model. Redaction hides secrets, not notes: the notes and files the assistant reads are still sent.

## When a provider is busy

If a request fails because the provider is rate limiting you, overloaded, timing out or unreachable, Interfacer waits and tries again, up to three times (an unreachable server only once, after a second, since it is usually off rather than busy), with a longer wait each time (2, 4, then 8 seconds, with a little variation). If the provider says how long to wait (a `Retry-After` header), it waits that long, unless that is over a minute, which means waiting won't help, and you see the error at once. While it waits, the chat shows "Rate limited, trying again in 4s (1 of 3)" where it normally says "Thinking".

It only retries before any of the reply has arrived, so text is never repeated. Wrong keys, bad requests and unknown models are not retried; waiting won't fix them. Stop cancels a wait. This covers the OpenAI-compatible providers (OpenAI, OpenRouter, DeepSeek, local servers and so on) and Google Gemini. The Anthropic provider already retries inside its own SDK, and Claude Code handles its own.

## Long chats

When a chat would fill the model's context, Interfacer keeps every message in the file but sends only the newest ones, plus a rolling summary of the rest. Old tool results are cleared first. The reply tells you when this happens. See [The tool loop](tool-loop.md).

## Helper model

**Settings › Models** has an optional **Helper model**. When it is set, background work uses it instead of the chat's model: the rolling summary and the helpers started by [subagents](subagents.md). The reply you read is always written by the chat's own model. Because chat text goes to the helper model, a local-model chat could send its history to a hosted helper; the setting says so, and it is off until you choose one.

## Tools on demand

Every tool's description is sent with each message. When connectors add many tools, Interfacer can send only a short list and let the assistant load a connector's tools when it needs them. Change this in **Settings › General › Tools**.
