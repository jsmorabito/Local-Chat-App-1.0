# OpenAI-compatible stream fixtures

**These are hand-written, not captured from live APIs.** No API keys are available to this
project's automated loop (build plan, Human checkpoint B). Each file follows the chunk format the
service documents for streaming Chat Completions, including the quirks noted in the build plan
and in `docs/decisions.md`:

| File | What it covers |
| --- | --- |
| `openai-text.sse` | Text deltas, an empty first delta, a 4-byte emoji, a trailing usage chunk with `choices: []`, `[DONE]`. |
| `openai-tools.sse` | Two parallel tool calls whose argument fragments are interleaved by `index`. |
| `mistral-tools.sse` | A whole tool call in one chunk with a 9-character id, usage on the last chunk. |
| `deepinfra-quirks.sse` | Tool-call deltas without `index`, the id repeated on every chunk, `finish_reason: "stop"` with tool calls, an extra usage field, and no `[DONE]` or final blank line. |
| `openrouter-comments-error.sse` | `: OPENROUTER PROCESSING` comment lines and an error object mid-stream. |
| `lmstudio-crlf.sse` | CRLF line endings, no usage. |
| `ollama-tools.sse` | Ollama's `/v1` stream: a whole tool call in one chunk, `system_fingerprint`. |
| `gpt4all-completion.json` | GPT4All's non-streaming `/v1/chat/completions` response. |
| `*-models.json` | `GET /models` responses, including an entry without an `id`. |

Replace or add real captures when live tests run (`LIVE_TESTS=1`, task 1.4 follow-up), and
remove any keys or account ids from them first.
